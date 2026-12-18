import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { createPersonalProject } from "../personal/projects/service";
import { createPersonalTask } from "../personal/tasks/service";
import { createTeamProject } from "../projects/service";
import { createTeamTask } from "../tasks/service";
import { createTeam } from "../teams/service";
import { generateUid } from "../../lib/uid";
import type { DbClient } from "../../server/db/client";
import { attachments, projectActivities, teamMemberships, users } from "../../server/db/schema";
import { closeTestDb, setupTestDb } from "../../server/db/testing";
import type { AttachmentStorage } from "./storage";
import {
  createProjectAttachment,
  createTaskAttachment,
  deleteAttachment,
  getAttachmentForDownload,
  listProjectAttachments,
  listTaskAttachments,
  MAX_FILE_SIZE,
} from "./service";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[attachments/service.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL 执行 `pnpm test`。",
  );
}

/** 直插用户，避免每个用例都走 better-auth 密码哈希；昵称与用户名区分，覆盖展示名规则。 */
async function createUser(
  db: DbClient,
  username: string,
): Promise<{ id: string; username: string; nickname: string }> {
  const id = crypto.randomUUID();
  const nickname = `nick-${username}`;
  await db.insert(users).values({
    id,
    uid: generateUid(),
    username,
    name: nickname,
    email: `${id}@test.local`,
    displayUsername: username,
  });
  return { id, username, nickname };
}

/** 同一用例内多次建团队时用户名需唯一，用递增序号兜底。 */
let sequence = 0;

function uniqueName(prefix: string): string {
  sequence += 1;
  return `${prefix}-${sequence}`;
}

/** 内存版 AttachmentStorage（Map 存 Buffer），供不依赖真实 MinIO 的 service 用例使用。 */
function createMemoryStorage(): AttachmentStorage & { store: Map<string, Buffer> } {
  const store = new Map<string, Buffer>();
  return {
    store,
    async put({ key, body }) {
      const buffer = Buffer.isBuffer(body) ? body : Buffer.from(String(body));
      store.set(key, buffer);
    },
    async get(key) {
      const buffer = store.get(key);
      if (!buffer) throw new Error(`对象不存在: ${key}`);
      return {
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(buffer));
            controller.close();
          },
        }),
        contentType: "application/octet-stream",
        contentLength: buffer.length,
      };
    },
    async remove(key) {
      store.delete(key);
    },
  };
}

interface TeamFixture {
  owner: { id: string; username: string; nickname: string };
  team: { id: string; slug: string };
  project: { id: string; slug: string };
}

/** 建团队 + 一个团队项目（owner 由 createTeam 自动写入成员关系）。 */
async function setupTeamWithProject(db: DbClient): Promise<TeamFixture> {
  const owner = await createUser(db, uniqueName("owner"));
  const team = await createTeam({ name: uniqueName("Team") }, owner.id, db);
  const project = await createTeamProject(
    { teamId: team.id, actorId: owner.id, name: uniqueName("Project") },
    db,
  );
  return { owner, team, project };
}

/** 直插成员关系（owner 由 createTeam 自动建立，其他角色用本函数）。 */
async function addMember(
  db: DbClient,
  teamId: string,
  userId: string,
  role: "owner" | "admin" | "member",
): Promise<void> {
  await db.insert(teamMemberships).values({ teamId, userId, role });
}

async function createTeamTaskFixture(
  db: DbClient,
  teamId: string,
  projectId: string,
  actorId: string,
): Promise<{ id: string }> {
  const task = await createTeamTask({ teamId, projectId, actorId, title: "团队任务" }, db);
  return { id: task.id };
}

function testFile(
  overrides: Partial<{ name: string; mimeType: string; size: number }> = {},
) {
  return {
    name: "需求文档.pdf",
    mimeType: "application/pdf",
    size: 10,
    body: Buffer.from("attachment-bytes"),
    ...overrides,
  };
}

describe.skipIf(!hasTestDatabase)("附件 service", () => {
  let db: DbClient;
  let storage: ReturnType<typeof createMemoryStorage>;

  beforeEach(async () => {
    db = await setupTestDb();
    storage = createMemoryStorage();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  describe("上传校验", () => {
    it("超过 20MB 拒绝：不留对象、不留行", async () => {
      const { team, project } = await setupTeamWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, team.id, member.id, "member");
      const task = await createTeamTaskFixture(db, team.id, project.id, member.id);

      await expect(
        createTaskAttachment({
          actorId: member.id,
          taskId: task.id,
          file: testFile({ size: MAX_FILE_SIZE + 1 }),
          storage,
          client: db,
        }),
      ).rejects.toMatchObject({ i18n: { key: "attachments.fileTooLarge" } });

      expect(storage.store.size).toBe(0);
      const rows = await db.select({ id: attachments.id }).from(attachments);
      expect(rows).toHaveLength(0);
    });

    it("扩展名不在白名单（.exe）拒绝", async () => {
      const { team, project } = await setupTeamWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, team.id, member.id, "member");
      const task = await createTeamTaskFixture(db, team.id, project.id, member.id);

      await expect(
        createTaskAttachment({
          actorId: member.id,
          taskId: task.id,
          file: testFile({ name: "evil.exe", mimeType: "application/x-msdownload" }),
          storage,
          client: db,
        }),
      ).rejects.toMatchObject({ i18n: { key: "attachments.typeNotAllowed" } });

      expect(storage.store.size).toBe(0);
    });

    it("插行失败触发回滚：remove 失败只记日志，原始插行错误照常抛出", async () => {
      const { team, project } = await setupTeamWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, team.id, member.id, "member");
      const task = await createTeamTaskFixture(db, team.id, project.id, member.id);

      const removedKeys: string[] = [];
      const failingRemoveStorage: AttachmentStorage = {
        ...storage,
        async remove(key: string) {
          removedKeys.push(key);
          throw new Error("对象删除失败");
        },
      };
      const failingClient = new Proxy(db, {
        get(target, prop, receiver) {
          if (prop === "insert") {
            return () => {
              throw new Error("插行失败的原始错误");
            };
          }
          const value = Reflect.get(target, prop, receiver);
          return typeof value === "function"
            ? (value as (...args: unknown[]) => unknown).bind(target)
            : value;
        },
      }) as unknown as DbClient;
      const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});

      try {
        await expect(
          createTaskAttachment({
            actorId: member.id,
            taskId: task.id,
            file: testFile(),
            storage: failingRemoveStorage,
            client: failingClient,
          }),
        ).rejects.toThrow("插行失败的原始错误");
      } finally {
        consoleError.mockRestore();
      }

      expect(removedKeys).toHaveLength(1);
      expect(storage.store.has(removedKeys[0]!)).toBe(true);
    });
  });

  describe("任务附件", () => {
    it("成员上传团队任务成功：元数据正确、对象键为 attachments/{id}/ 前缀", async () => {
      const { team, project } = await setupTeamWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, team.id, member.id, "member");
      const task = await createTeamTaskFixture(db, team.id, project.id, member.id);

      const attachment = await createTaskAttachment({
        actorId: member.id,
        taskId: task.id,
        file: testFile(),
        storage,
        client: db,
      });

      expect(attachment).toMatchObject({
        taskId: task.id,
        projectId: null,
        uploaderId: member.id,
        fileName: "需求文档.pdf",
        mimeType: "application/pdf",
        sizeBytes: 10,
      });
      expect(attachment.uploaderName).toBe(`nick-${member.username}`);
      const keys = [...storage.store.keys()];
      expect(keys).toHaveLength(1);
      expect(keys[0]).toMatch(new RegExp(`^attachments/${attachment.id}/需求文档\\.pdf$`));

      const listed = await listTaskAttachments(task.id, member.id, db);
      expect(listed).toHaveLength(1);
      expect(listed[0]?.id).toBe(attachment.id);

      const download = await getAttachmentForDownload(attachment.id, member.id, db);
      expect(download.objectKey).toBe(keys[0]);
      expect(download.contentType).toBe("application/pdf");
      expect(download.sizeBytes).toBe(10);
      expect(download.meta.id).toBe(attachment.id);
    });

    it("个人任务他人不可见：list / download 一律按不存在拒绝", async () => {
      const owner = await createUser(db, uniqueName("owner"));
      const stranger = await createUser(db, uniqueName("stranger"));
      const project = await createPersonalProject(owner.id, { name: uniqueName("Personal") }, db);
      const task = await createPersonalTask(
        owner.id,
        { title: "个人任务", projectId: project.id },
        db,
      );
      const attachment = await createTaskAttachment({
        actorId: owner.id,
        taskId: task.id,
        file: testFile(),
        storage,
        client: db,
      });

      await expect(listTaskAttachments(task.id, stranger.id, db)).rejects.toMatchObject({
        i18n: { key: "attachments.notFound" },
      });
      await expect(
        getAttachmentForDownload(attachment.id, stranger.id, db),
      ).rejects.toMatchObject({ i18n: { key: "attachments.notFound" } });
    });

    it("admin 可删除他人的任务附件：先清对象再删行，返回文件名", async () => {
      const { team, project } = await setupTeamWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, team.id, member.id, "member");
      const admin = await createUser(db, uniqueName("admin"));
      await addMember(db, team.id, admin.id, "admin");
      const task = await createTeamTaskFixture(db, team.id, project.id, member.id);
      const attachment = await createTaskAttachment({
        actorId: member.id,
        taskId: task.id,
        file: testFile(),
        storage,
        client: db,
      });

      await expect(
        deleteAttachment({ fileId: attachment.id, actorId: admin.id, storage, client: db }),
      ).resolves.toEqual({ projectId: null, fileName: "需求文档.pdf" });
      expect(storage.store.size).toBe(0);
      const rows = await db
        .select({ id: attachments.id })
        .from(attachments)
        .where(eq(attachments.id, attachment.id));
      expect(rows).toHaveLength(0);
    });
  });

  describe("项目附件", () => {
    it("成员上传团队项目成功并可列出；member 删他人附件被拒", async () => {
      const { team, project } = await setupTeamWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, team.id, member.id, "member");
      const uploader = await createUser(db, uniqueName("uploader"));
      await addMember(db, team.id, uploader.id, "member");

      const attachment = await createProjectAttachment({
        actorId: uploader.id,
        projectId: project.id,
        file: testFile({ name: "设计稿.png", mimeType: "image/png" }),
        storage,
        client: db,
      });
      expect(attachment.projectId).toBe(project.id);
      expect(attachment.taskId).toBeNull();

      const listed = await listProjectAttachments(project.id, member.id, db);
      expect(listed).toHaveLength(1);
      expect(listed[0]?.fileName).toBe("设计稿.png");

      await expect(
        deleteAttachment({ fileId: attachment.id, actorId: member.id, storage, client: db }),
      ).rejects.toMatchObject({ i18n: { key: "attachments.deleteDenied" } });
      expect(storage.store.size).toBe(1);
    });

    it("项目附件上传 / 删除留痕：attachment_added + attachment_removed 各一行", async () => {
      const { team, project } = await setupTeamWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, team.id, member.id, "member");

      const attachment = await createProjectAttachment({
        actorId: member.id,
        projectId: project.id,
        file: testFile({ name: "设计稿.png", mimeType: "image/png" }),
        storage,
        client: db,
      });

      const rows = () =>
        db.select().from(projectActivities).where(eq(projectActivities.projectId, project.id));

      const added = (await rows()).filter((row) => row.type === "attachment_added");
      expect(added).toHaveLength(1);
      expect(added[0]?.actorId).toBe(member.id);
      expect(added[0]?.payload).toEqual({ kind: "attachment_added", name: "设计稿.png" });

      await deleteAttachment({ fileId: attachment.id, actorId: member.id, storage, client: db });

      const removed = (await rows()).filter((row) => row.type === "attachment_removed");
      expect(removed).toHaveLength(1);
      expect(removed[0]?.actorId).toBe(member.id);
      expect(removed[0]?.payload).toEqual({ kind: "attachment_removed", name: "设计稿.png" });
    });

    it("任务附件上传 / 删除不写项目动态", async () => {
      const { team, project } = await setupTeamWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, team.id, member.id, "member");
      const task = await createTeamTaskFixture(db, team.id, project.id, member.id);

      const attachment = await createTaskAttachment({
        actorId: member.id,
        taskId: task.id,
        file: testFile(),
        storage,
        client: db,
      });
      await deleteAttachment({ fileId: attachment.id, actorId: member.id, storage, client: db });

      const rows = await db
        .select()
        .from(projectActivities)
        .where(eq(projectActivities.projectId, project.id));
      expect(rows.filter((row) => row.type.startsWith("attachment_"))).toHaveLength(0);
    });
  });
});
