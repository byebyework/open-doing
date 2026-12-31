import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { generateUid } from "../../lib/uid";
import type { DbClient } from "../../server/db/client";
import {
  taskAttachments,
  users,
  workspaceGuestProjects,
  workspaceMemberships,
} from "../../server/db/schema";
import { closeTestDb, setupTestDb } from "../../server/db/testing";
import { createProject } from "../projects/service";
import { createTask } from "../tasks/service";
import { createWorkspace } from "../workspaces/service";
import {
  MAX_TASK_ATTACHMENT_FILE_SIZE,
  createTaskAttachment,
  deleteTaskAttachment,
  getTaskAttachmentForDownload,
  isAllowedTaskAttachmentFileName,
  listTaskAttachments,
  type TaskAttachmentStorage,
} from "./service";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[task-attachments/service.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。",
  );
}

async function createUser(db: DbClient, username: string) {
  const id = crypto.randomUUID();
  await db.insert(users).values({
    id,
    uid: generateUid(),
    username,
    name: `nick-${username}`,
    email: `${id}@test.local`,
    displayUsername: username,
  });
  return { id, username };
}

let sequence = 0;
function uniqueName(prefix: string): string {
  sequence += 1;
  return `${prefix}-${sequence}`;
}

async function addMember(
  db: DbClient,
  workspaceId: string,
  userId: string,
  role: "admin" | "member",
) {
  await db.insert(workspaceMemberships).values({ workspaceId, userId, role });
}

async function addGuest(
  db: DbClient,
  workspaceId: string,
  userId: string,
  projectIds: string[],
) {
  const [membership] = await db
    .insert(workspaceMemberships)
    .values({ workspaceId, userId, role: "guest" })
    .returning();
  if (projectIds.length > 0) {
    await db.insert(workspaceGuestProjects).values(
      projectIds.map((projectId) => ({ membershipId: membership!.id, projectId })),
    );
  }
}

function memoryStorage(): TaskAttachmentStorage & { store: Map<string, Buffer>; removed: string[] } {
  const store = new Map<string, Buffer>();
  const removed: string[] = [];
  return {
    store,
    removed,
    async put({ key, body }) {
      store.set(key, Buffer.isBuffer(body) ? body : Buffer.from(String(body)));
    },
    async get(key) {
      const buffer = store.get(key);
      if (!buffer) throw new Error(`missing ${key}`);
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
      removed.push(key);
      store.delete(key);
    },
  };
}

function testFile(overrides: Partial<{ name: string; mimeType: string; size: number; body: Buffer }> = {}) {
  return {
    name: "需求文档.pdf",
    mimeType: "application/pdf",
    size: 10,
    body: Buffer.from("attachment-bytes"),
    ...overrides,
  };
}

describe("task attachment filename validation", () => {
  it("accepts the whitelist case-insensitively and rejects executable or extensionless names", () => {
    expect(isAllowedTaskAttachmentFileName("SPEC.PDF")).toBe(true);
    expect(isAllowedTaskAttachmentFileName("table.xlsx")).toBe(true);
    expect(isAllowedTaskAttachmentFileName("archive.ZIP")).toBe(true);
    expect(isAllowedTaskAttachmentFileName("evil.exe")).toBe(false);
    expect(isAllowedTaskAttachmentFileName("no-extension")).toBe(false);
    expect(isAllowedTaskAttachmentFileName(".hidden")).toBe(false);
  });
});

describe.skipIf(!hasTestDatabase)("task attachment service", () => {
  let db: DbClient;
  let storage: ReturnType<typeof memoryStorage>;

  beforeEach(async () => {
    db = await setupTestDb();
    storage = memoryStorage();
  });

  afterAll(async () => closeTestDb());

  it("validates size and type before touching storage", async () => {
    const owner = await createUser(db, uniqueName("owner"));
    const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: uniqueName("Workspace") }, owner.id, db);
    const task = await createTask(
      { workspaceId: workspace.id, actorId: owner.id, title: "工作空间任务" },
      db,
    );

    await expect(
      createTaskAttachment({
        actorId: owner.id,
        taskId: task.id,
        storage,
        client: db,
        file: testFile({ size: MAX_TASK_ATTACHMENT_FILE_SIZE + 1 }),
      }),
    ).rejects.toMatchObject({ i18n: { key: "taskAttachments.fileTooLarge" } });

    await expect(
      createTaskAttachment({
        actorId: owner.id,
        taskId: task.id,
        storage,
        client: db,
        file: testFile({ name: "evil.exe" }),
      }),
    ).rejects.toMatchObject({ i18n: { key: "taskAttachments.typeNotAllowed" } });

    expect(storage.store.size).toBe(0);
  });

  it("uploads, lists and downloads a workspace task attachment for its owner; outsiders notFound", async () => {
    const owner = await createUser(db, uniqueName("owner"));
    const stranger = await createUser(db, uniqueName("stranger"));
    const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: uniqueName("Workspace") }, owner.id, db);
    const task = await createTask(
      { workspaceId: workspace.id, actorId: owner.id, title: "工作空间任务" },
      db,
    );

    const attachment = await createTaskAttachment({
      actorId: owner.id,
      taskId: task.id,
      storage,
      client: db,
      file: testFile({ name: "需求 文档.pdf" }),
    });

    expect(attachment).toMatchObject({
      taskId: task.id,
      uploaderId: owner.id,
      uploaderName: `nick-${owner.username}`,
      fileName: "需求 文档.pdf",
      sizeBytes: 10,
      canDelete: true,
    });
    expect([...storage.store.keys()][0]).toMatch(
      new RegExp(`^task-attachments/${attachment.id}/需求 文档\\.pdf$`),
    );

    const listed = await listTaskAttachments(task.id, owner.id, db);
    expect(listed.map((item) => item.id)).toEqual([attachment.id]);

    const download = await getTaskAttachmentForDownload(attachment.id, owner.id, db);
    expect(download.objectKey).toBe([...storage.store.keys()][0]);
    expect(download.meta.fileName).toBe("需求 文档.pdf");

    await expect(listTaskAttachments(task.id, stranger.id, db)).rejects.toMatchObject({
      i18n: { key: "taskAttachments.notFound" },
    });
    await expect(getTaskAttachmentForDownload(attachment.id, stranger.id, db)).rejects.toMatchObject({
      i18n: { key: "taskAttachments.notFound" },
    });
  });

  it("allows workspace members to upload/download but only uploader or managers to delete", async () => {
    const owner = await createUser(db, uniqueName("workspace-owner"));
    const uploader = await createUser(db, uniqueName("uploader"));
    const otherMember = await createUser(db, uniqueName("other-member"));
    const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: uniqueName("Workspace") }, owner.id, db);
    const project = await createProject(
      { workspaceId: workspace.id, actorId: owner.id, name: uniqueName("Project") },
      db,
    );
    await addMember(db, workspace.id, uploader.id, "member");
    await addMember(db, workspace.id, otherMember.id, "member");
    const task = await createTask(
      {
        workspaceId: workspace.id,
        projectId: project.id,
        actorId: owner.id,
        title: "项目任务",
      },
      db,
    );

    const attachment = await createTaskAttachment({
      actorId: uploader.id,
      taskId: task.id,
      storage,
      client: db,
      file: testFile(),
    });
    const objectKey = [...storage.store.keys()][0]!;

    await expect(listTaskAttachments(task.id, otherMember.id, db)).resolves.toHaveLength(1);
    await expect(
      deleteTaskAttachment({
        actorId: otherMember.id,
        attachmentId: attachment.id,
        storage,
        client: db,
      }),
    ).rejects.toMatchObject({ i18n: { key: "taskAttachments.deleteDenied" } });
    expect(storage.store.size).toBe(1);

    await expect(
      deleteTaskAttachment({
        actorId: uploader.id,
        attachmentId: attachment.id,
        storage,
        client: db,
      }),
    ).resolves.toMatchObject({ id: attachment.id });
    expect(storage.store.size).toBe(0);
    expect(storage.removed).toContain(objectKey);
    expect(
      await db.select({ id: taskAttachments.id }).from(taskAttachments).where(eq(taskAttachments.id, attachment.id)),
    ).toHaveLength(0);
  });

  it("allows whitelisted guests to list/download project task attachments but rejects upload and delete", async () => {
    const owner = await createUser(db, uniqueName("workspace-owner"));
    const guest = await createUser(db, uniqueName("guest"));
    const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: uniqueName("Workspace") }, owner.id, db);
    const project = await createProject(
      { workspaceId: workspace.id, actorId: owner.id, name: uniqueName("Project") },
      db,
    );
    const restrictedProject = await createProject(
      { workspaceId: workspace.id, actorId: owner.id, name: uniqueName("Restricted") },
      db,
    );
    await addGuest(db, workspace.id, guest.id, [project.id]);

    const task = await createTask(
      { workspaceId: workspace.id, projectId: project.id, actorId: owner.id, title: "白名单任务" },
      db,
    );
    const restrictedTask = await createTask(
      {
        workspaceId: workspace.id,
        projectId: restrictedProject.id,
        actorId: owner.id,
        title: "非白名单任务",
      },
      db,
    );
    const looseTask = await createTask(
      { workspaceId: workspace.id, actorId: owner.id, title: "零散任务" },
      db,
    );

    const attachment = await createTaskAttachment({
      actorId: owner.id,
      taskId: task.id,
      storage,
      client: db,
      file: testFile(),
    });
    const restrictedAttachment = await createTaskAttachment({
      actorId: owner.id,
      taskId: restrictedTask.id,
      storage,
      client: db,
      file: testFile(),
    });

    const listed = await listTaskAttachments(task.id, guest.id, db);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({ id: attachment.id, canDelete: false });

    const download = await getTaskAttachmentForDownload(attachment.id, guest.id, db);
    expect(download.meta.id).toBe(attachment.id);
    expect(download.objectKey).toBe([...storage.store.keys()][0]);

    const storeSizeBefore = storage.store.size;
    await expect(
      createTaskAttachment({
        actorId: guest.id,
        taskId: task.id,
        storage,
        client: db,
        file: testFile({ name: "guest.pdf" }),
      }),
    ).rejects.toMatchObject({ i18n: { key: "taskAttachments.notFound" } });
    expect(storage.store.size).toBe(storeSizeBefore);

    await expect(
      deleteTaskAttachment({
        actorId: guest.id,
        attachmentId: attachment.id,
        storage,
        client: db,
      }),
    ).rejects.toMatchObject({ i18n: { key: "taskAttachments.deleteDenied" } });
    expect(storage.store.size).toBe(storeSizeBefore);

    await expect(listTaskAttachments(restrictedTask.id, guest.id, db)).rejects.toMatchObject({
      i18n: { key: "taskAttachments.notFound" },
    });
    await expect(
      getTaskAttachmentForDownload(restrictedAttachment.id, guest.id, db),
    ).rejects.toMatchObject({ i18n: { key: "taskAttachments.notFound" } });
    await expect(listTaskAttachments(looseTask.id, guest.id, db)).rejects.toMatchObject({
      i18n: { key: "taskAttachments.notFound" },
    });
  });

  it("returns not found for invalid task or attachment ids", async () => {
    const owner = await createUser(db, uniqueName("owner"));

    await expect(listTaskAttachments("not-a-uuid", owner.id, db)).rejects.toMatchObject({
      i18n: { key: "taskAttachments.notFound" },
    });
    await expect(getTaskAttachmentForDownload("not-a-uuid", owner.id, db)).rejects.toMatchObject({
      i18n: { key: "taskAttachments.notFound" },
    });
  });

  it("removes the uploaded object when database insertion fails", async () => {
    const owner = await createUser(db, uniqueName("owner"));
    const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: uniqueName("Workspace") }, owner.id, db);
    const task = await createTask(
      { workspaceId: workspace.id, actorId: owner.id, title: "工作空间任务" },
      db,
    );
    const failingClient = {
      select: db.select.bind(db),
      insert: () => {
        throw new Error("insert failed");
      },
    } as unknown as DbClient;

    await expect(
      createTaskAttachment({
        actorId: owner.id,
        taskId: task.id,
        storage,
        client: failingClient,
        file: testFile(),
      }),
    ).rejects.toThrow("insert failed");

    expect(storage.removed).toHaveLength(1);
    expect(storage.store.size).toBe(0);
  });
});

let testPrefixSeq = 0;
function nextTestPrefix(): string {
  testPrefixSeq += 1;
  return `P${testPrefixSeq.toString(36).toUpperCase().padStart(2, "0")}`;
}
