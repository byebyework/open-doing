import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { generateUid } from "../../lib/uid";
import type { DbClient } from "../../server/db/client";
import {
  documentLinks,
  documentPins,
  documents,
  projectActivities,
  users,
  workspaceGuestProjects,
  workspaceMemberships,
} from "../../server/db/schema";
import { closeTestDb, setupTestDb } from "../../server/db/testing";
import { createProject, deleteProject, deleteProjects } from "../projects/service";
import { createTask } from "../tasks/service";
import { createWorkspace } from "../workspaces/service";

import {
  createDocument,
  deleteDocument,
  getDocument,
  linkDocument,
  listChildDocuments,
  listLinkableDocuments,
  listPinnedDocuments,
  listProjectDocuments,
  listSpaceDocuments,
  listTaskDocuments,
  migrateLocation,
  toggleDocumentPin,
  unlinkDocument,
  updateDocument,
} from "./service";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[documents/service.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL 执行 `pnpm test`。",
  );
}

/** 直插用户，避免每个用例都走 better-auth 密码哈希。 */
async function createUser(
  db: DbClient,
  username: string,
): Promise<{ id: string; username: string }> {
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

/** 同一用例内多次建工作空间 / 项目时名称需唯一，用递增序号兜底。 */
let sequence = 0;

function uniqueName(prefix: string): string {
  sequence += 1;
  return `${prefix}-${sequence}`;
}

interface Fixture {
  linxia: { id: string; username: string };
  chenmo: { id: string; username: string };
  guest: { id: string; username: string };
  workspace: { id: string; slug: string };
  project: { id: string; slug: string };
  restrictedProject: { id: string; slug: string };
  otherWorkspace: { id: string; slug: string };
  otherProject: { id: string; slug: string };
  taskId: string;
}

/**
 * 林夏（工作空间 owner）+ 陈默（成员、另一工作空间 owner）+ 游客（白名单
 * project、看不到 restrictedProject）+ 双侧对象，覆盖跨空间与游客矩阵。
 */
async function setupFixture(db: DbClient): Promise<Fixture> {
  const linxia = await createUser(db, uniqueName("linxia"));
  const chenmo = await createUser(db, uniqueName("chenmo"));
  const guest = await createUser(db, uniqueName("guest"));

  const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: uniqueName("Workspace") }, linxia.id, db);
  await db
    .insert(workspaceMemberships)
    .values({ workspaceId: workspace.id, userId: chenmo.id, role: "member" });
  const [guestMembership] = await db
    .insert(workspaceMemberships)
    .values({ workspaceId: workspace.id, userId: guest.id, role: "guest" })
    .returning();

  const project = await createProject(
    { workspaceId: workspace.id, actorId: linxia.id, name: uniqueName("Project") },
    db,
  );
  const restrictedProject = await createProject(
    { workspaceId: workspace.id, actorId: linxia.id, name: uniqueName("Restricted") },
    db,
  );
  await db
    .insert(workspaceGuestProjects)
    .values({ membershipId: guestMembership!.id, projectId: project.id });

  const otherWorkspace = await createWorkspace({ prefix: nextTestPrefix(), name: uniqueName("Other") }, chenmo.id, db);
  const otherProject = await createProject(
    { workspaceId: otherWorkspace.id, actorId: chenmo.id, name: uniqueName("OtherProject") },
    db,
  );

  const task = await createTask(
    {
      workspaceId: workspace.id,
      projectId: project.id,
      actorId: linxia.id,
      title: uniqueName("task"),
    },
    db,
  );

  return {
    linxia,
    chenmo,
    guest,
    workspace,
    project,
    restrictedProject,
    otherWorkspace,
    otherProject,
    taskId: task.id,
  };
}

describe.skipIf(!hasTestDatabase)("文档 service", () => {
  let db: DbClient;
  let fx: Fixture;

  beforeEach(async () => {
    db = await setupTestDb();
    fx = await setupFixture(db);
  });

  afterAll(async () => {
    await closeTestDb();
  });

  describe("createDocument", () => {
    it("私有空间默认建私有空标题文档，归属作者", async () => {
      const doc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "private", ownerId: fx.linxia.id },
        client: db,
      });
      expect(doc.locationType).toBe("private");
      expect(doc.title).toBe("");
      expect(doc.ownerId).toBe(fx.linxia.id);
      expect(doc.workspaceId).toBeNull();
      expect(doc.createdById).toBe(fx.linxia.id);
    });

    it("无法代他人建私有文档（space owner 不匹配 → notFound）", async () => {
      await expect(
        createDocument({
          actorId: fx.linxia.id,
          space: { kind: "private", ownerId: fx.chenmo.id },
          client: db,
        }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
    });

    it("工作空间指定 project location：归属工作空间并校验项目属于该工作空间", async () => {
      const doc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "project",
        locationProjectId: fx.project.id,
        title: "设计稿",
        client: db,
      });
      expect(doc.locationType).toBe("project");
      expect(doc.locationProjectId).toBe(fx.project.id);
      expect(doc.workspaceId).toBe(fx.workspace.id);
      expect(doc.ownerId).toBeNull();
    });

    it("member 可建 workspace / project 文档；guest 与非成员不能", async () => {
      const memberDoc = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "workspace",
        title: "成员文档",
        client: db,
      });
      expect(memberDoc.locationType).toBe("workspace");
      expect(memberDoc.workspaceId).toBe(fx.workspace.id);
      expect(memberDoc.ownerId).toBeNull();

      await expect(
        createDocument({
          actorId: fx.guest.id,
          space: { kind: "workspace", workspaceId: fx.workspace.id },
          locationType: "workspace",
          client: db,
        }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      await expect(
        createDocument({
          actorId: fx.guest.id,
          space: { kind: "workspace", workspaceId: fx.workspace.id },
          locationType: "project",
          locationProjectId: fx.project.id,
          client: db,
        }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      await expect(
        createDocument({
          actorId: fx.linxia.id,
          space: { kind: "workspace", workspaceId: fx.otherWorkspace.id },
          locationType: "workspace",
          client: db,
        }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
    });

    it("project location 指向别工作空间项目 → notFound", async () => {
      await expect(
        createDocument({
          actorId: fx.linxia.id,
          space: { kind: "workspace", workspaceId: fx.workspace.id },
          locationType: "project",
          locationProjectId: fx.otherProject.id,
          client: db,
        }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
    });

    it("私有空间不能建 workspace/project location（跨空间 → notFound）", async () => {
      await expect(
        createDocument({
          actorId: fx.linxia.id,
          space: { kind: "private", ownerId: fx.linxia.id },
          locationType: "workspace",
          client: db,
        }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      await expect(
        createDocument({
          actorId: fx.linxia.id,
          space: { kind: "private", ownerId: fx.linxia.id },
          locationType: "project",
          locationProjectId: fx.project.id,
          client: db,
        }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
    });

    it("子文档冗余复制父文档 location（工作空间与私有两种父）", async () => {
      const root = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "project",
        locationProjectId: fx.project.id,
        client: db,
      });
      const child = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        parentId: root.id,
        title: "子页",
        client: db,
      });
      expect(child.parentId).toBe(root.id);
      expect(child.locationType).toBe("project");
      expect(child.locationProjectId).toBe(fx.project.id);
      expect(child.workspaceId).toBe(fx.workspace.id);
      expect(child.ownerId).toBeNull();

      const privateRoot = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "private", ownerId: fx.linxia.id },
        client: db,
      });
      const privateChild = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "private", ownerId: fx.linxia.id },
        parentId: privateRoot.id,
        client: db,
      });
      expect(privateChild.locationType).toBe("private");
      expect(privateChild.ownerId).toBe(fx.linxia.id);
      expect(privateChild.workspaceId).toBeNull();
    });

    it("guest 可见 project 父文档也不能建子文档（只读）", async () => {
      const root = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "project",
        locationProjectId: fx.project.id,
        client: db,
      });
      await expect(
        createDocument({
          actorId: fx.guest.id,
          space: { kind: "workspace", workspaceId: fx.workspace.id },
          parentId: root.id,
          title: "游客子页",
          client: db,
        }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
    });

    it("parentId 跨空间（拿别工作空间父文档当父）→ notFound", async () => {
      const otherRoot = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "workspace", workspaceId: fx.otherWorkspace.id },
        locationType: "workspace",
        client: db,
      });
      await expect(
        createDocument({
          actorId: fx.linxia.id,
          space: { kind: "workspace", workspaceId: fx.workspace.id },
          parentId: otherRoot.id,
          client: db,
        }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
    });
  });

  describe("可见性与游客范围", () => {
    it("陈默的 private 文档与子文档，林夏一律 notFound；工作空间文档成员可见", async () => {
      const privateRoot = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "private", ownerId: fx.chenmo.id },
        title: "陈默私房",
        client: db,
      });
      const privateChild = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "private", ownerId: fx.chenmo.id },
        parentId: privateRoot.id,
        client: db,
      });

      await expect(getDocument(privateRoot.id, fx.linxia.id, db)).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      await expect(getDocument(privateChild.id, fx.linxia.id, db)).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      await expect(getDocument(crypto.randomUUID(), fx.linxia.id, db)).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });

      const workspaceDoc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "workspace",
        title: "工作空间文档",
        client: db,
      });
      const member = await getDocument(workspaceDoc.id, fx.chenmo.id, db);
      expect(member.title).toBe("工作空间文档");
      expect(member.createdByName).toContain("nick-");
      expect(member.createdById).toBe(fx.linxia.id);
    });

    it("guest：白名单项目文档可读不可编辑；workspace 文档与非白名单项目文档 notFound", async () => {
      const workspaceDoc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "workspace",
        title: "工作空间文档",
        client: db,
      });
      const projectDoc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "project",
        locationProjectId: fx.project.id,
        title: "白名单项目文档",
        client: db,
      });
      const restrictedDoc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "project",
        locationProjectId: fx.restrictedProject.id,
        title: "非白名单项目文档",
        client: db,
      });

      const readable = await getDocument(projectDoc.id, fx.guest.id, db);
      expect(readable.title).toBe("白名单项目文档");

      await expect(getDocument(workspaceDoc.id, fx.guest.id, db)).rejects.toMatchObject({
        i18n: { key: "documents.notFound" },
      });
      await expect(getDocument(restrictedDoc.id, fx.guest.id, db)).rejects.toMatchObject({
        i18n: { key: "documents.notFound" },
      });
      await expect(
        updateDocument({
          documentId: projectDoc.id,
          actorId: fx.guest.id,
          title: "游客改写",
          client: db,
        }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      await expect(
        updateDocument({
          documentId: workspaceDoc.id,
          actorId: fx.guest.id,
          title: "游客改写",
          client: db,
        }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });

      const unchanged = await getDocument(projectDoc.id, fx.linxia.id, db);
      expect(unchanged.title).toBe("白名单项目文档");
    });
  });

  describe("updateDocument", () => {
    it("成员可编辑工作空间文档并刷新 updatedAt；显式空标题 → titleRequired", async () => {
      const doc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "workspace",
        client: db,
      });
      // WHY: 以固定基线对比，避免容器时钟与宿主时钟（defaultNow vs new Date）的毫秒漂移误报。
      await db
        .update(documents)
        .set({ updatedAt: new Date("2026-01-01T00:00:00.000Z") })
        .where(eq(documents.id, doc.id));
      const updated = await updateDocument({
        documentId: doc.id,
        actorId: fx.chenmo.id,
        title: "新标题",
        content: "# hello",
        client: db,
      });
      expect(updated.title).toBe("新标题");
      expect(updated.content).toBe("# hello");
      expect(new Date(updated.updatedAt).getTime()).toBeGreaterThan(
        new Date("2026-01-01T00:00:00.000Z").getTime(),
      );

      await expect(
        updateDocument({ documentId: doc.id, actorId: fx.linxia.id, title: "   ",
        client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.titleRequired" } });
    });

    it("private 文档仅作者可编辑，他人按不存在处理", async () => {
      const doc = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "private", ownerId: fx.chenmo.id },
        client: db,
      });
      await expect(
        updateDocument({ documentId: doc.id, actorId: fx.linxia.id, title: "劫持",
        client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      const updated = await updateDocument({
        documentId: doc.id,
        actorId: fx.chenmo.id,
        content: "my",
        client: db,
      });
      expect(updated.content).toBe("my");
    });
  });

  describe("linkDocument / unlinkDocument", () => {
    it("跨空间挂靠 + 别工作空间 + 不存在 → notFound", async () => {
      const workspaceDoc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "workspace",
        client: db,
      });
      const otherWorkspaceDoc = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "workspace", workspaceId: fx.otherWorkspace.id },
        locationType: "workspace",
        client: db,
      });
      const privateDocOfLinxia = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "private", ownerId: fx.linxia.id },
        client: db,
      });

      await expect(
        linkDocument({ documentId: workspaceDoc.id, actorId: fx.linxia.id, target: { projectId: fx.otherProject.id },
        client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      await expect(
        linkDocument({ documentId: privateDocOfLinxia.id, actorId: fx.linxia.id, target: { projectId: fx.otherProject.id },
        client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      await expect(
        linkDocument({ documentId: workspaceDoc.id, actorId: fx.chenmo.id, target: { projectId: fx.otherProject.id },
        client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      await expect(
        linkDocument({ documentId: otherWorkspaceDoc.id, actorId: fx.chenmo.id, target: { projectId: fx.project.id },
        client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      await expect(
        linkDocument({
          documentId: privateDocOfLinxia.id,
          actorId: fx.chenmo.id,
          target: { projectId: fx.restrictedProject.id },
        client: db,
        }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      await expect(
        linkDocument({ documentId: crypto.randomUUID(), actorId: fx.linxia.id, target: { projectId: fx.project.id },
        client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
    });

    it("私有挂靠两阶段：未确认抛 privateLinkUpgradeRequired，确认后 location 迁移为 project", async () => {
      const doc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "private", ownerId: fx.linxia.id },
        title: "会议纪要",
        client: db,
      });

      await expect(
        linkDocument({ documentId: doc.id, actorId: fx.linxia.id, target: { projectId: fx.project.id },
        client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.privateLinkUpgradeRequired" } });

      const [linkRow] = await db
        .select({ id: documentLinks.id })
        .from(documentLinks)
        .where(eq(documentLinks.documentId, doc.id));
      expect(linkRow).toBeUndefined();
      const unchanged = await getDocument(doc.id, fx.linxia.id, db);
      expect(unchanged.locationType).toBe("private");

      await linkDocument({
        documentId: doc.id,
        actorId: fx.linxia.id,
        target: { projectId: fx.project.id },
        allowShareUpgrade: true,
        client: db,
      });
      const upgraded = await getDocument(doc.id, fx.linxia.id, db);
      expect(upgraded.locationType).toBe("project");
      expect(upgraded.locationProjectId).toBe(fx.project.id);
      expect(upgraded.workspaceId).toBe(fx.workspace.id);
      expect(upgraded.ownerId).toBeNull();

      const links = await db
        .select({ id: documentLinks.id })
        .from(documentLinks)
        .where(eq(documentLinks.documentId, doc.id));
      expect(links).toHaveLength(1);

      await expect(
        linkDocument({ documentId: doc.id, actorId: fx.linxia.id, target: { projectId: fx.project.id },
        client: db }),
      ).resolves.toBeUndefined();

      const looseTask = await createTask(
        {
          workspaceId: fx.workspace.id,
          projectId: null,
          actorId: fx.linxia.id,
          title: uniqueName("loose"),
        },
        db,
      );
      const privateAgain = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "private", ownerId: fx.linxia.id },
        client: db,
      });
      await expect(
        linkDocument({
          documentId: privateAgain.id,
          actorId: fx.linxia.id,
          target: { taskId: looseTask.id },
          allowShareUpgrade: true,
        client: db,
        }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      const staysPrivate = await getDocument(privateAgain.id, fx.linxia.id, db);
      expect(staysPrivate.locationType).toBe("private");
    });

    it("私有文档升级到 project 位置须 workspace:manage_projects：guest 自有私有文档与普通 member 均拒绝", async () => {
      const guestPrivate = await createDocument({
        actorId: fx.guest.id,
        space: { kind: "private", ownerId: fx.guest.id },
        title: "游客私有文档",
        client: db,
      });
      await expect(
        linkDocument({
          documentId: guestPrivate.id,
          actorId: fx.guest.id,
          target: { projectId: fx.project.id },
          allowShareUpgrade: true,
          client: db,
        }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      const guestDocAfter = await getDocument(guestPrivate.id, fx.guest.id, db);
      expect(guestDocAfter.locationType).toBe("private");
      expect(guestDocAfter.workspaceId).toBeNull();
      const guestLinks = await db
        .select({ id: documentLinks.id })
        .from(documentLinks)
        .where(eq(documentLinks.documentId, guestPrivate.id));
      expect(guestLinks).toHaveLength(0);

      const memberPrivate = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "private", ownerId: fx.chenmo.id },
        title: "成员私有文档",
        client: db,
      });
      await expect(
        linkDocument({
          documentId: memberPrivate.id,
          actorId: fx.chenmo.id,
          target: { projectId: fx.project.id },
          allowShareUpgrade: true,
          client: db,
        }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      const memberDocAfter = await getDocument(memberPrivate.id, fx.chenmo.id, db);
      expect(memberDocAfter.locationType).toBe("private");
      expect(memberDocAfter.workspaceId).toBeNull();
      const memberLinks = await db
        .select({ id: documentLinks.id })
        .from(documentLinks)
        .where(eq(documentLinks.documentId, memberPrivate.id));
      expect(memberLinks).toHaveLength(0);
      const activities = await db
        .select({ id: projectActivities.id })
        .from(projectActivities)
        .where(
          and(
            eq(projectActivities.projectId, fx.project.id),
            eq(projectActivities.type, "document_linked"),
          ),
        );
      expect(activities).toHaveLength(0);
    });

    it("guest 只读：可见 project 文档也不能挂靠 / 解除挂靠", async () => {
      const doc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "project",
        locationProjectId: fx.project.id,
        title: "项目文档",
        client: db,
      });
      await expect(
        linkDocument({ documentId: doc.id, actorId: fx.guest.id, target: { projectId: fx.project.id }, client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });

      await linkDocument({ documentId: doc.id, actorId: fx.linxia.id, target: { taskId: fx.taskId }, client: db });
      await expect(
        unlinkDocument({ documentId: doc.id, actorId: fx.guest.id, target: { taskId: fx.taskId }, client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
    });

    it("项目侧挂靠写 document_linked activity；解除写 document_unlinked；任务侧不写", async () => {
      const doc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "workspace",
        title: "需求稿",
        client: db,
      });

      await linkDocument({
        documentId: doc.id, actorId: fx.linxia.id, target: { projectId: fx.project.id },
        client: db,
      });
      await linkDocument({
        documentId: doc.id, actorId: fx.chenmo.id, target: { taskId: fx.taskId },
        client: db,
      });

      const activities = await db
        .select({ type: projectActivities.type, payload: projectActivities.payload })
        .from(projectActivities)
        .where(
          and(
            eq(projectActivities.projectId, fx.project.id),
            inArray(projectActivities.type, ["document_linked", "document_unlinked"]),
          ),
        );
      expect(activities).toHaveLength(1);
      expect(activities[0]!.type).toBe("document_linked");
      expect(activities[0]!.payload).toMatchObject({ kind: "document_linked", name: "需求稿" });

      await unlinkDocument({
        documentId: doc.id, actorId: fx.linxia.id, target: { projectId: fx.project.id },
        client: db,
      });
      const afterUnlink = await db
        .select({ type: projectActivities.type })
        .from(projectActivities)
        .where(
          and(
            eq(projectActivities.projectId, fx.project.id),
            inArray(projectActivities.type, ["document_linked", "document_unlinked"]),
          ),
        );
      expect(afterUnlink.map((row) => row.type)).toEqual(["document_linked", "document_unlinked"]);
      const remaining = await db
        .select({ id: documentLinks.id })
        .from(documentLinks)
        .where(and(eq(documentLinks.documentId, doc.id), eq(documentLinks.taskId, fx.taskId)));
      expect(remaining).toHaveLength(1);

      await expect(
        unlinkDocument({ documentId: doc.id, actorId: fx.linxia.id, target: { projectId: fx.project.id },
        client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
    });

    it("listProjectDocuments / listTaskDocuments 按挂靠返回，目标不可见 → notFound", async () => {
      const docA = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "workspace",
        title: "A",
        client: db,
      });
      const docB = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "workspace",
        title: "B",
        client: db,
      });
      await linkDocument({
        documentId: docA.id, actorId: fx.linxia.id, target: { projectId: fx.project.id },
        client: db,
      });
      await linkDocument({
        documentId: docB.id, actorId: fx.chenmo.id, target: { projectId: fx.project.id },
        client: db,
      });
      await linkDocument({
        documentId: docA.id, actorId: fx.linxia.id, target: { taskId: fx.taskId },
        client: db,
      });

      const projectDocs = await listProjectDocuments(fx.project.id, fx.chenmo.id, db);
      expect(projectDocs.map((doc) => doc.title).sort()).toEqual(["A", "B"]);
      const taskDocs = await listTaskDocuments(fx.taskId, fx.linxia.id, db);
      expect(taskDocs.map((doc) => doc.title)).toEqual(["A"]);

      await expect(listProjectDocuments(fx.otherProject.id, fx.linxia.id, db)).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
    });

    it("guest 项目文档 / 任务文档列表只含白名单项目的 project 位置文档；非白名单项目 notFound", async () => {
      const workspaceDoc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "workspace",
        title: "空间文档",
        client: db,
      });
      const projectDoc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "project",
        locationProjectId: fx.project.id,
        title: "项目文档",
        client: db,
      });
      await linkDocument({ documentId: workspaceDoc.id, actorId: fx.linxia.id, target: { projectId: fx.project.id }, client: db });
      await linkDocument({ documentId: workspaceDoc.id, actorId: fx.linxia.id, target: { taskId: fx.taskId }, client: db });
      await linkDocument({ documentId: projectDoc.id, actorId: fx.linxia.id, target: { projectId: fx.project.id }, client: db });
      await linkDocument({ documentId: projectDoc.id, actorId: fx.linxia.id, target: { taskId: fx.taskId }, client: db });

      const guestProjectDocs = await listProjectDocuments(fx.project.id, fx.guest.id, db);
      expect(guestProjectDocs.map((doc) => doc.id)).toEqual([projectDoc.id]);
      const guestTaskDocs = await listTaskDocuments(fx.taskId, fx.guest.id, db);
      expect(guestTaskDocs.map((doc) => doc.id)).toEqual([projectDoc.id]);

      await expect(
        listProjectDocuments(fx.restrictedProject.id, fx.guest.id, db),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
    });

    it("挂靠后迁回私有的文档不出现在他人列表，作者自己的列表仍含它", async () => {
      const doc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "workspace",
        title: "先共享后私有",
        client: db,
      });
      await linkDocument({ documentId: doc.id, actorId: fx.linxia.id, target: { projectId: fx.project.id }, client: db });
      await linkDocument({ documentId: doc.id, actorId: fx.linxia.id, target: { taskId: fx.taskId }, client: db });
      await migrateLocation({ documentId: doc.id, actorId: fx.linxia.id, locationType: "private", client: db });

      const otherProjectView = await listProjectDocuments(fx.project.id, fx.chenmo.id, db);
      expect(otherProjectView.map((item) => item.id)).not.toContain(doc.id);
      const otherTaskView = await listTaskDocuments(fx.taskId, fx.chenmo.id, db);
      expect(otherTaskView.map((item) => item.id)).not.toContain(doc.id);

      const ownProjectView = await listProjectDocuments(fx.project.id, fx.linxia.id, db);
      expect(ownProjectView.map((item) => item.id)).toContain(doc.id);
      const ownTaskView = await listTaskDocuments(fx.taskId, fx.linxia.id, db);
      expect(ownTaskView.map((item) => item.id)).toContain(doc.id);
    });

    it("listLinkableDocuments 排除已挂文档并按标题搜索", async () => {
      const docAlpha = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "workspace",
        title: "alpha 计划",
        client: db,
      });
      const docBeta = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "workspace",
        title: "beta 复盘",
        client: db,
      });
      const child = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        parentId: docAlpha.id,
        title: "alpha 子页",
        client: db,
      });
      await linkDocument({
        documentId: docBeta.id, actorId: fx.linxia.id, target: { projectId: fx.project.id },
        client: db,
      });

      const linkable = await listLinkableDocuments({
        viewerId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        excludeTarget: { projectId: fx.project.id },
        client: db,
      });
      expect(linkable.map((doc) => doc.id).sort()).toEqual([docAlpha.id].sort());

      const searched = await listLinkableDocuments({
        viewerId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        excludeTarget: { projectId: fx.project.id },
        search: "alpha",
        client: db,
      });
      expect(searched.map((doc) => doc.id).sort()).toEqual([docAlpha.id].sort());
      expect(searched.map((doc) => doc.id)).not.toContain(child.id);
    });
  });

  describe("migrateLocation", () => {
    it("迁入别工作空间项目 → notFound；子文档不可迁移", async () => {
      const doc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "workspace",
        client: db,
      });
      await expect(
        migrateLocation({
          documentId: doc.id,
          actorId: fx.linxia.id,
          locationType: "project",
          locationProjectId: fx.otherProject.id,
        client: db,
        }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });

      const child = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        parentId: doc.id,
        client: db,
      });
      await expect(
        migrateLocation({ documentId: child.id, actorId: fx.linxia.id, locationType: "workspace",
        client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
    });

    it("guest 不可迁移可见 project 文档", async () => {
      const doc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "project",
        locationProjectId: fx.project.id,
        title: "项目文档",
        client: db,
      });
      await expect(
        migrateLocation({ documentId: doc.id, actorId: fx.guest.id, locationType: "workspace", client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      await expect(
        migrateLocation({
          documentId: doc.id,
          actorId: fx.guest.id,
          locationType: "project",
          locationProjectId: fx.restrictedProject.id,
          client: db,
        }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      const unchanged = await getDocument(doc.id, fx.linxia.id, db);
      expect(unchanged.locationType).toBe("project");
      expect(unchanged.locationProjectId).toBe(fx.project.id);
    });

    it("迁入 project 位置须 workspace:manage_projects：普通 member 与私有文档作者均拒绝", async () => {
      const workspaceDoc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "workspace",
        title: "工作空间文档",
        client: db,
      });
      await expect(
        migrateLocation({
          documentId: workspaceDoc.id,
          actorId: fx.chenmo.id,
          locationType: "project",
          locationProjectId: fx.project.id,
          client: db,
        }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      const workspaceDocAfter = await getDocument(workspaceDoc.id, fx.linxia.id, db);
      expect(workspaceDocAfter.locationType).toBe("workspace");
      expect(workspaceDocAfter.locationProjectId).toBeNull();

      const memberPrivate = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "private", ownerId: fx.chenmo.id },
        title: "成员私有文档",
        client: db,
      });
      await expect(
        migrateLocation({
          documentId: memberPrivate.id,
          actorId: fx.chenmo.id,
          locationType: "project",
          locationProjectId: fx.project.id,
          client: db,
        }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      const memberPrivateAfter = await getDocument(memberPrivate.id, fx.chenmo.id, db);
      expect(memberPrivateAfter.locationType).toBe("private");
      expect(memberPrivateAfter.workspaceId).toBeNull();
    });

    it("迁移后子树 location 冗余字段同步；迁回私有/转 workspace 均成立", async () => {
      const root = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "workspace",
        client: db,
      });
      const child = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        parentId: root.id,
        title: "子页",
        client: db,
      });
      const grandchild = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        parentId: child.id,
        title: "孙页",
        client: db,
      });

      const migrated = await migrateLocation({
        documentId: root.id,
        actorId: fx.linxia.id,
        locationType: "project",
        locationProjectId: fx.project.id,
        client: db,
      });
      expect(migrated.locationType).toBe("project");
      expect(migrated.locationProjectId).toBe(fx.project.id);

      for (const doc of [child, grandchild]) {
        const refreshed = await getDocument(doc.id, fx.chenmo.id, db);
        expect(refreshed.locationType).toBe("project");
        expect(refreshed.locationProjectId).toBe(fx.project.id);
        expect(refreshed.workspaceId).toBe(fx.workspace.id);
      }

      const backToWorkspace = await migrateLocation({
        documentId: root.id,
        actorId: fx.linxia.id,
        locationType: "workspace",
        client: db,
      });
      expect(backToWorkspace.locationType).toBe("workspace");
      expect(backToWorkspace.locationProjectId).toBeNull();

      const toPrivate = await migrateLocation({
        documentId: root.id,
        actorId: fx.linxia.id,
        locationType: "private",
        client: db,
      });
      expect(toPrivate.locationType).toBe("private");
      expect(toPrivate.ownerId).toBe(fx.linxia.id);
      expect(toPrivate.workspaceId).toBeNull();
      const privateChild = await getDocument(child.id, fx.linxia.id, db);
      expect(privateChild.locationType).toBe("private");
      await expect(getDocument(child.id, fx.chenmo.id, db)).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });

      await expect(
        migrateLocation({ documentId: root.id, actorId: fx.chenmo.id, locationType: "workspace",
        client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      await expect(
        migrateLocation({ documentId: root.id, actorId: fx.linxia.id, locationType: "workspace",
        client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
    });

    it("非作者不能把工作空间文档迁私有（防「可见者删不掉」孤儿）；作者私有化后可删", async () => {
      const doc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "workspace",
        title: "作者的工作空间文档",
        client: db,
      });

      await expect(
        migrateLocation({ documentId: doc.id, actorId: fx.chenmo.id, locationType: "private", client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      const unchanged = await getDocument(doc.id, fx.chenmo.id, db);
      expect(unchanged.locationType).toBe("workspace");
      expect(unchanged.workspaceId).toBe(fx.workspace.id);

      await migrateLocation({ documentId: doc.id, actorId: fx.linxia.id, locationType: "private", client: db });
      const privatized = await getDocument(doc.id, fx.linxia.id, db);
      expect(privatized.locationType).toBe("private");
      expect(privatized.ownerId).toBe(fx.linxia.id);
      expect(privatized.createdById).toBe(fx.linxia.id);
      await deleteDocument({ documentId: doc.id, actorId: fx.linxia.id, client: db });
      const remaining = await db
        .select({ id: documents.id })
        .from(documents)
        .where(eq(documents.id, doc.id));
      expect(remaining).toHaveLength(0);
    });
  });

  describe("列表", () => {
    it("tab=mine/shared 过滤且只含根文档；搜索按标题", async () => {
      const mine = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "workspace",
        title: "我的规划",
        client: db,
      });
      const shared = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "workspace",
        title: "陈默的复盘",
        client: db,
      });
      await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        parentId: shared.id,
        title: "子页不算",
        client: db,
      });
      const privateMine = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "private", ownerId: fx.linxia.id },
        title: "私密清单",
        client: db,
      });

      const mineDocs = await listSpaceDocuments({
        viewerId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        tab: "mine",
        client: db,
      });
      expect(mineDocs.map((doc) => doc.id).sort()).toEqual([mine.id, privateMine.id].sort());

      const sharedDocs = await listSpaceDocuments({
        viewerId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        tab: "shared",
        client: db,
      });
      expect(sharedDocs.map((doc) => doc.id)).toEqual([shared.id]);

      const recent = await listSpaceDocuments({
        viewerId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        client: db,
      });
      expect(recent.map((doc) => doc.id).sort()).toEqual([mine.id, shared.id, privateMine.id].sort());

      const searched = await listSpaceDocuments({
        viewerId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        search: "规划",
        client: db,
      });
      expect(searched.map((doc) => doc.id)).toEqual([mine.id]);
    });

    it("guest 工作空间列表只见白名单项目的 project 位置文档，不见 workspace 文档", async () => {
      const workspaceDoc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "workspace",
        title: "空间文档",
        client: db,
      });
      const projectDoc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "project",
        locationProjectId: fx.project.id,
        title: "白名单项目文档",
        client: db,
      });
      const restrictedDoc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "project",
        locationProjectId: fx.restrictedProject.id,
        title: "非白名单项目文档",
        client: db,
      });
      await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "private", ownerId: fx.chenmo.id },
        title: "他人私有",
        client: db,
      });

      const listed = await listSpaceDocuments({
        viewerId: fx.guest.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        client: db,
      });
      expect(listed.map((doc) => doc.id)).toEqual([projectDoc.id]);
      expect(listed.map((doc) => doc.id)).not.toContain(workspaceDoc.id);
      expect(listed.map((doc) => doc.id)).not.toContain(restrictedDoc.id);
    });

    it("搜索按字面匹配 % 与 _（LIKE 通配符转义）", async () => {
      const percent = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "workspace",
        title: "100% 增长",
        client: db,
      });
      const noPercent = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "workspace",
        title: "100 增长",
        client: db,
      });
      const underscore = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "workspace",
        title: "Q1_计划",
        client: db,
      });
      const noUnderscore = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "workspace",
        title: "Q1 计划",
        client: db,
      });

      const percentHit = await listSpaceDocuments({
        viewerId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        search: "100%",
        client: db,
      });
      expect(percentHit.map((doc) => doc.id)).toEqual([percent.id]);
      expect(percentHit.map((doc) => doc.id)).not.toContain(noPercent.id);

      const underscoreHit = await listSpaceDocuments({
        viewerId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        search: "1_",
        client: db,
      });
      expect(underscoreHit.map((doc) => doc.id)).toEqual([underscore.id]);
      expect(underscoreHit.map((doc) => doc.id)).not.toContain(noUnderscore.id);

      const linkableHit = await listLinkableDocuments({
        viewerId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        excludeTarget: { projectId: fx.project.id },
        search: "100%",
        client: db,
      });
      expect(linkableHit.map((doc) => doc.id)).toEqual([percent.id]);
    });

    it("私有空间列表只见自己的私有根文档", async () => {
      const mine = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "private", ownerId: fx.linxia.id },
        title: "个人",
        client: db,
      });
      const chenmoPrivate = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "private", ownerId: fx.chenmo.id },
        title: "陈默",
        client: db,
      });
      await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "private", ownerId: fx.linxia.id },
        parentId: mine.id,
        title: "子页",
        client: db,
      });

      const docs = await listSpaceDocuments({
        viewerId: fx.linxia.id,
        space: { kind: "private", ownerId: fx.linxia.id },
        client: db,
      });
      expect(docs.map((doc) => doc.id)).toEqual([mine.id]);
      expect(docs).not.toContainEqual(expect.objectContaining({ id: chenmoPrivate.id }));

      const wrongOwner = await listSpaceDocuments({
        viewerId: fx.linxia.id,
        space: { kind: "private", ownerId: fx.chenmo.id },
        client: db,
      });
      expect(wrongOwner).toEqual([]);
    });

    it("listChildDocuments 只返回直接子文档；父不可见 → notFound", async () => {
      const root = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "private", ownerId: fx.chenmo.id },
        title: "根",
        client: db,
      });
      const child = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "private", ownerId: fx.chenmo.id },
        parentId: root.id,
        title: "子",
        client: db,
      });
      await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "private", ownerId: fx.chenmo.id },
        parentId: child.id,
        title: "孙",
        client: db,
      });

      await expect(listChildDocuments(root.id, fx.linxia.id, db)).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      const children = await listChildDocuments(root.id, fx.chenmo.id, db);
      expect(children.map((doc) => doc.id)).toEqual([child.id]);
    });
  });

  describe("置顶", () => {
    it("toggle 幂等翻转，列表只含可见文档", async () => {
      const doc = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "private", ownerId: fx.chenmo.id },
        title: "私房",
        client: db,
      });
      await expect(
        toggleDocumentPin({ documentId: doc.id, userId: fx.linxia.id,
        client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });

      expect(await toggleDocumentPin({ documentId: doc.id, userId: fx.chenmo.id,
      client: db })).toEqual({ pinned: true });
      expect(await toggleDocumentPin({ documentId: doc.id, userId: fx.chenmo.id,
      client: db })).toEqual({ pinned: false });
      await toggleDocumentPin({
        documentId: doc.id, userId: fx.chenmo.id,
        client: db,
      });

      const pinned = await listPinnedDocuments(fx.chenmo.id, db);
      expect(pinned.map((item) => item.id)).toEqual([doc.id]);
      expect(await listPinnedDocuments(fx.linxia.id, db)).toEqual([]);
    });

    it("guest 可置顶白名单项目文档，不能置顶 workspace 文档", async () => {
      const workspaceDoc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "workspace",
        client: db,
      });
      const projectDoc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "project",
        locationProjectId: fx.project.id,
        client: db,
      });

      await expect(
        toggleDocumentPin({ documentId: workspaceDoc.id, userId: fx.guest.id, client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      expect(
        await toggleDocumentPin({ documentId: projectDoc.id, userId: fx.guest.id, client: db }),
      ).toEqual({ pinned: true });
      const pinned = await listPinnedDocuments(fx.guest.id, db);
      expect(pinned.map((item) => item.id)).toEqual([projectDoc.id]);
    });

    it("子文档不可置顶（按不存在拒绝）；根文档置顶不受影响", async () => {
      const root = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "private", ownerId: fx.chenmo.id },
        title: "根",
        client: db,
      });
      const child = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "private", ownerId: fx.chenmo.id },
        parentId: root.id,
        title: "子",
        client: db,
      });

      await expect(
        toggleDocumentPin({ documentId: child.id, userId: fx.chenmo.id, client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      expect(
        await toggleDocumentPin({ documentId: root.id, userId: fx.chenmo.id, client: db }),
      ).toEqual({ pinned: true });
    });
  });

  describe("项目删除联动", () => {
    it("删除项目前降级 project-location 文档：项目可删且文档存续为 workspace location", async () => {
      const doc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "project",
        locationProjectId: fx.project.id,
        title: "项目文档",
        client: db,
      });
      const child = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        parentId: doc.id,
        title: "子页",
        client: db,
      });

      await deleteProject({ workspaceId: fx.workspace.id, projectId: fx.project.id, actorId: fx.linxia.id }, db);

      const survived = await getDocument(doc.id, fx.linxia.id, db);
      expect(survived.locationType).toBe("workspace");
      expect(survived.locationProjectId).toBeNull();
      expect(survived.workspaceId).toBe(fx.workspace.id);
      const childDoc = await getDocument(child.id, fx.chenmo.id, db);
      expect(childDoc.locationType).toBe("workspace");
    });

    it("批量删除项目同样先降级 project-location 文档", async () => {
      const doc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "project",
        locationProjectId: fx.project.id,
        title: "批量删除文档",
        client: db,
      });

      const deleted = await deleteProjects(
        { workspaceId: fx.workspace.id, actorId: fx.linxia.id, ids: [fx.project.id] },
        db,
      );
      expect(deleted).toBe(1);
      const survived = await getDocument(doc.id, fx.chenmo.id, db);
      expect(survived.locationType).toBe("workspace");
      expect(survived.locationProjectId).toBeNull();
    });
  });

  describe("deleteDocument", () => {
    it("删除父文档级联删子树且 links 清空；非作者成员 deleteDenied", async () => {
      const root = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "workspace",
        title: "根",
        client: db,
      });
      const child = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        parentId: root.id,
        title: "子",
        client: db,
      });
      await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        parentId: child.id,
        title: "孙",
        client: db,
      });
      await linkDocument({
        documentId: root.id, actorId: fx.linxia.id, target: { projectId: fx.project.id },
        client: db,
      });

      await expect(
        deleteDocument({ documentId: root.id, actorId: fx.chenmo.id, client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.deleteDenied" } });

      await deleteDocument({ documentId: root.id, actorId: fx.linxia.id, client: db });
      const remaining = await db
        .select({ id: documents.id })
        .from(documents)
        .where(eq(documents.id, root.id));
      expect(remaining).toHaveLength(0);
      const children = await db
        .select({ id: documents.id })
        .from(documents)
        .where(eq(documents.parentId, root.id));
      expect(children).toHaveLength(0);
      const links = await db
        .select({ id: documentLinks.id })
        .from(documentLinks)
        .where(eq(documentLinks.documentId, root.id));
      expect(links).toHaveLength(0);
    });

    it("owner 可删成员文档；guest 删除可见项目文档 deleteDenied；作者本人可删自己的 private 文档", async () => {
      const memberDoc = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "workspace",
        title: "成员文档",
        client: db,
      });
      await deleteDocument({ documentId: memberDoc.id, actorId: fx.linxia.id, client: db });

      const projectDoc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "workspace", workspaceId: fx.workspace.id },
        locationType: "project",
        locationProjectId: fx.project.id,
        title: "项目文档",
        client: db,
      });
      await expect(
        deleteDocument({ documentId: projectDoc.id, actorId: fx.guest.id, client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.deleteDenied" } });

      const privateDoc = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "private", ownerId: fx.chenmo.id },
        title: "私房",
        client: db,
      });
      await deleteDocument({ documentId: privateDoc.id, actorId: fx.chenmo.id, client: db });
      const pins = await db
        .select({ id: documentPins.documentId })
        .from(documentPins)
        .where(eq(documentPins.documentId, privateDoc.id));
      expect(pins).toHaveLength(0);
    });
  });
});

let testPrefixSeq = 0;
function nextTestPrefix(): string {
  testPrefixSeq += 1;
  return `P${testPrefixSeq.toString(36).toUpperCase().padStart(2, "0")}`;
}
