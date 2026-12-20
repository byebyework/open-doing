import { and, eq, inArray } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { createPersonalProject } from "../personal/projects/service";
import { createPersonalTask } from "../personal/tasks/service";
import { createTeamProject, deleteTeamProject, deleteTeamProjects } from "../projects/service";
import { createTeam } from "../teams/service";
import { generateUid } from "../../lib/uid";
import type { DbClient } from "../../server/db/client";
import {
  documentLinks,
  documentPins,
  documents,
  projectActivities,
  tasks,
  teamMemberships,
  users,
} from "../../server/db/schema";
import { closeTestDb, setupTestDb } from "../../server/db/testing";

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

/** 同一用例内多次建团队 / 项目时名称需唯一，用递增序号兜底。 */
let sequence = 0;

function uniqueName(prefix: string): string {
  sequence += 1;
  return `${prefix}-${sequence}`;
}

async function addTeamTask(
  db: DbClient,
  projectId: string,
  userId: string,
): Promise<string> {
  const [row] = await db
    .insert(tasks)
    .values({
      projectId,
      spaceType: "team",
      title: uniqueName("task"),
      assigneeId: userId,
      createdById: userId,
    })
    .returning({ id: tasks.id });
  return row!.id;
}

interface Fixture {
  linxia: { id: string; username: string };
  chenmo: { id: string; username: string };
  team: { id: string; slug: string };
  project: { id: string; slug: string };
  otherTeam: { id: string; slug: string };
  otherProject: { id: string; slug: string };
  personalProjectId: string;
  personalTaskId: string;
  teamTaskId: string;
}

/** 林夏（团队 owner）+ 陈默（成员、另一团队 owner）+ 双侧对象，覆盖跨空间矩阵。 */
async function setupFixture(db: DbClient): Promise<Fixture> {
  const linxia = await createUser(db, uniqueName("linxia"));
  const chenmo = await createUser(db, uniqueName("chenmo"));

  const team = await createTeam({ name: uniqueName("Team") }, linxia.id, db);
  await db.insert(teamMemberships).values({ teamId: team.id, userId: chenmo.id, role: "member" });
  const project = await createTeamProject(
    { teamId: team.id, actorId: linxia.id, name: uniqueName("Project") },
    db,
  );

  const otherTeam = await createTeam({ name: uniqueName("Other") }, chenmo.id, db);
  const otherProject = await createTeamProject(
    { teamId: otherTeam.id, actorId: chenmo.id, name: uniqueName("OtherProject") },
    db,
  );

  const personalProject = await createPersonalProject(linxia.id, { name: uniqueName("Personal") }, db);
  const personalTask = await createPersonalTask(linxia.id, { title: uniqueName("ptask") }, db);
  const teamTaskId = await addTeamTask(db, project.id, linxia.id);

  return { linxia, chenmo, team, project, otherTeam, otherProject, personalProjectId: personalProject.id, personalTaskId: personalTask.id, teamTaskId };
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
    it("个人空间默认建私有空标题文档，归属作者", async () => {
      const doc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "personal", ownerId: fx.linxia.id },
        client: db,
      });
      expect(doc.locationType).toBe("private");
      expect(doc.title).toBe("");
      expect(doc.ownerId).toBe(fx.linxia.id);
      expect(doc.teamId).toBeNull();
      expect(doc.createdById).toBe(fx.linxia.id);
    });

    it("团队空间指定 project location：归属团队并校验项目属于该团队", async () => {
      const doc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        locationType: "project",
        locationProjectId: fx.project.id,
        title: "设计稿",
        client: db,
      });
      expect(doc.locationType).toBe("project");
      expect(doc.locationProjectId).toBe(fx.project.id);
      expect(doc.teamId).toBe(fx.team.id);
      expect(doc.ownerId).toBeNull();
    });

    it("project location 指向别队项目 → notFound", async () => {
      await expect(
        createDocument({
          actorId: fx.linxia.id,
          space: { kind: "team", teamId: fx.team.id },
          locationType: "project",
          locationProjectId: fx.otherProject.id,
        client: db,
        }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
    });

    it("个人空间不能建 team/project location（跨空间 → notFound）", async () => {
      await expect(
        createDocument({
          actorId: fx.linxia.id,
          space: { kind: "personal", ownerId: fx.linxia.id },
          locationType: "team",
        client: db,
        }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      await expect(
        createDocument({
          actorId: fx.linxia.id,
          space: { kind: "personal", ownerId: fx.linxia.id },
          locationType: "project",
          locationProjectId: fx.personalProjectId,
        client: db,
        }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
    });

    it("子文档冗余复制父文档 location（团队与私有两种父）", async () => {
      const root = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        locationType: "project",
        locationProjectId: fx.project.id,
        client: db,
      });
      const child = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        parentId: root.id,
        title: "子页",
        client: db,
      });
      expect(child.parentId).toBe(root.id);
      expect(child.locationType).toBe("project");
      expect(child.locationProjectId).toBe(fx.project.id);
      expect(child.teamId).toBe(fx.team.id);
      expect(child.ownerId).toBeNull();

      const privateRoot = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "personal", ownerId: fx.linxia.id },
        client: db,
      });
      const privateChild = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "personal", ownerId: fx.linxia.id },
        parentId: privateRoot.id,
        client: db,
      });
      expect(privateChild.locationType).toBe("private");
      expect(privateChild.ownerId).toBe(fx.linxia.id);
      expect(privateChild.teamId).toBeNull();
    });

    it("parentId 跨空间（拿别队父文档当父）→ notFound", async () => {
      const otherRoot = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "team", teamId: fx.otherTeam.id },
        locationType: "team",
        client: db,
      });
      await expect(
        createDocument({
          actorId: fx.linxia.id,
          space: { kind: "team", teamId: fx.team.id },
          parentId: otherRoot.id,
        client: db,
        }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
    });
  });

  describe("可见性矩阵", () => {
    it("陈默的 private 文档与子文档，林夏一律 notFound；团队文档成员可见", async () => {
      const privateRoot = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "personal", ownerId: fx.chenmo.id },
        title: "陈默私房",
        client: db,
      });
      const privateChild = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "personal", ownerId: fx.chenmo.id },
        parentId: privateRoot.id,
        client: db,
      });

      await expect(getDocument(privateRoot.id, fx.linxia.id, db)).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      await expect(getDocument(privateChild.id, fx.linxia.id, db)).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      await expect(getDocument(crypto.randomUUID(), fx.linxia.id, db)).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });

      const teamDoc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        locationType: "team",
        title: "团队文档",
        client: db,
      });
      const member = await getDocument(teamDoc.id, fx.chenmo.id, db);
      expect(member.title).toBe("团队文档");
      expect(member.createdByName).toContain("nick-");
      expect(member.createdById).toBe(fx.linxia.id);
    });
  });

  describe("updateDocument", () => {
    it("成员可编辑团队文档并刷新 updatedAt；显式空标题 → titleRequired", async () => {
      const doc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        locationType: "team",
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
        space: { kind: "personal", ownerId: fx.chenmo.id },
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
    it("跨空间挂靠双向 + 别队 + 别人个人对象 → notFound", async () => {
      const teamDoc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        locationType: "team",
        client: db,
      });
      const otherTeamDoc = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "team", teamId: fx.otherTeam.id },
        locationType: "team",
        client: db,
      });
      const privateDocOfLinxia = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "personal", ownerId: fx.linxia.id },
        client: db,
      });

      await expect(
        linkDocument({ documentId: teamDoc.id, actorId: fx.linxia.id, target: { projectId: fx.personalProjectId },
        client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      await expect(
        linkDocument({ documentId: privateDocOfLinxia.id, actorId: fx.linxia.id, target: { projectId: fx.otherProject.id },
        client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      await expect(
        linkDocument({ documentId: teamDoc.id, actorId: fx.chenmo.id, target: { projectId: fx.otherProject.id },
        client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      await expect(
        linkDocument({ documentId: otherTeamDoc.id, actorId: fx.chenmo.id, target: { projectId: fx.project.id },
        client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      await expect(
        linkDocument({
          documentId: privateDocOfLinxia.id,
          actorId: fx.chenmo.id,
          target: { projectId: fx.personalProjectId },
        client: db,
        }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      await expect(
        linkDocument({ documentId: crypto.randomUUID(), actorId: fx.linxia.id, target: { projectId: fx.project.id },
        client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
    });

    it("私有挂靠两阶段：未确认抛 privateLinkUpgradeRequired，确认后 location 迁移为 project；个人对象不升级", async () => {
      const doc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "personal", ownerId: fx.linxia.id },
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
      expect(upgraded.teamId).toBe(fx.team.id);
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

      const privateAgain = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "personal", ownerId: fx.linxia.id },
        client: db,
      });
      await expect(
        linkDocument({
          documentId: privateAgain.id,
          actorId: fx.linxia.id,
          target: { taskId: fx.personalTaskId },
          allowShareUpgrade: false,
        client: db,
        }),
      ).resolves.toBeUndefined();
      const staysPrivate = await getDocument(privateAgain.id, fx.linxia.id, db);
      expect(staysPrivate.locationType).toBe("private");
    });

    it("项目侧挂靠写 document_linked activity；解除写 document_unlinked；任务侧不写", async () => {
      const doc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        locationType: "team",
        title: "需求稿",
        client: db,
      });

      await linkDocument({
        documentId: doc.id, actorId: fx.linxia.id, target: { projectId: fx.project.id },
        client: db,
      });
      await linkDocument({
        documentId: doc.id, actorId: fx.chenmo.id, target: { taskId: fx.teamTaskId },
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
        .where(and(eq(documentLinks.documentId, doc.id), eq(documentLinks.taskId, fx.teamTaskId)));
      expect(remaining).toHaveLength(1);

      await expect(
        unlinkDocument({ documentId: doc.id, actorId: fx.linxia.id, target: { projectId: fx.project.id },
        client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
    });

    it("listProjectDocuments / listTaskDocuments 按挂靠返回，目标不可见 → notFound", async () => {
      const docA = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        locationType: "team",
        title: "A",
        client: db,
      });
      const docB = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "team", teamId: fx.team.id },
        locationType: "team",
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
        documentId: docA.id, actorId: fx.linxia.id, target: { taskId: fx.teamTaskId },
        client: db,
      });

      const projectDocs = await listProjectDocuments(fx.project.id, fx.chenmo.id, db);
      expect(projectDocs.map((doc) => doc.title).sort()).toEqual(["A", "B"]);
      const taskDocs = await listTaskDocuments(fx.teamTaskId, fx.linxia.id, db);
      expect(taskDocs.map((doc) => doc.title)).toEqual(["A"]);

      await expect(listProjectDocuments(fx.otherProject.id, fx.linxia.id, db)).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
    });

    it("挂靠后迁回私有的文档不出现在他人列表，作者自己的列表仍含它", async () => {
      const doc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        locationType: "team",
        title: "先共享后私有",
        client: db,
      });
      await linkDocument({ documentId: doc.id, actorId: fx.linxia.id, target: { projectId: fx.project.id }, client: db });
      await linkDocument({ documentId: doc.id, actorId: fx.linxia.id, target: { taskId: fx.teamTaskId }, client: db });
      await migrateLocation({ documentId: doc.id, actorId: fx.linxia.id, locationType: "private", client: db });

      const otherProjectView = await listProjectDocuments(fx.project.id, fx.chenmo.id, db);
      expect(otherProjectView.map((item) => item.id)).not.toContain(doc.id);
      const otherTaskView = await listTaskDocuments(fx.teamTaskId, fx.chenmo.id, db);
      expect(otherTaskView.map((item) => item.id)).not.toContain(doc.id);

      const ownProjectView = await listProjectDocuments(fx.project.id, fx.linxia.id, db);
      expect(ownProjectView.map((item) => item.id)).toContain(doc.id);
      const ownTaskView = await listTaskDocuments(fx.teamTaskId, fx.linxia.id, db);
      expect(ownTaskView.map((item) => item.id)).toContain(doc.id);
    });

    it("listLinkableDocuments 排除已挂文档并按标题搜索", async () => {
      const docAlpha = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        locationType: "team",
        title: "alpha 计划",
        client: db,
      });
      const docBeta = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        locationType: "team",
        title: "beta 复盘",
        client: db,
      });
      const child = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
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
        space: { kind: "team", teamId: fx.team.id },
        excludeTarget: { projectId: fx.project.id },
        client: db,
      });
      expect(linkable.map((doc) => doc.id).sort()).toEqual([docAlpha.id].sort());

      const searched = await listLinkableDocuments({
        viewerId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        excludeTarget: { projectId: fx.project.id },
        search: "alpha",
        client: db,
      });
      expect(searched.map((doc) => doc.id).sort()).toEqual([docAlpha.id].sort());
      expect(searched.map((doc) => doc.id)).not.toContain(child.id);
    });
  });

  describe("migrateLocation", () => {
    it("迁入别队项目 → notFound；子文档不可迁移", async () => {
      const doc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        locationType: "team",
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
        space: { kind: "team", teamId: fx.team.id },
        parentId: doc.id,
        client: db,
      });
      await expect(
        migrateLocation({ documentId: child.id, actorId: fx.linxia.id, locationType: "team",
        client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
    });

    it("迁移后子树 location 冗余字段同步；迁回私有/转团队均成立", async () => {
      const root = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        locationType: "team",
        client: db,
      });
      const child = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        parentId: root.id,
        title: "子页",
        client: db,
      });
      const grandchild = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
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
        expect(refreshed.teamId).toBe(fx.team.id);
      }

      const backToTeam = await migrateLocation({
        documentId: root.id,
        actorId: fx.linxia.id,
        locationType: "team",
        client: db,
      });
      expect(backToTeam.locationType).toBe("team");
      expect(backToTeam.locationProjectId).toBeNull();

      const toPrivate = await migrateLocation({
        documentId: root.id,
        actorId: fx.linxia.id,
        locationType: "private",
        client: db,
      });
      expect(toPrivate.locationType).toBe("private");
      expect(toPrivate.ownerId).toBe(fx.linxia.id);
      expect(toPrivate.teamId).toBeNull();
      const privateChild = await getDocument(child.id, fx.linxia.id, db);
      expect(privateChild.locationType).toBe("private");
      await expect(getDocument(child.id, fx.chenmo.id, db)).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });

      await expect(
        migrateLocation({ documentId: root.id, actorId: fx.chenmo.id, locationType: "team",
        client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
    });

    it("非作者不能把团队文档迁私有（防「可见者删不掉」孤儿）；作者私有化后可删", async () => {
      const doc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        locationType: "team",
        title: "作者的团队文档",
        client: db,
      });

      await expect(
        migrateLocation({ documentId: doc.id, actorId: fx.chenmo.id, locationType: "private", client: db }),
      ).rejects.toMatchObject({ i18n: { key: "documents.notFound" } });
      const unchanged = await getDocument(doc.id, fx.chenmo.id, db);
      expect(unchanged.locationType).toBe("team");
      expect(unchanged.teamId).toBe(fx.team.id);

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
        space: { kind: "team", teamId: fx.team.id },
        locationType: "team",
        title: "我的规划",
        client: db,
      });
      const shared = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "team", teamId: fx.team.id },
        locationType: "team",
        title: "陈默的复盘",
        client: db,
      });
      await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "team", teamId: fx.team.id },
        parentId: shared.id,
        title: "子页不算",
        client: db,
      });
      const privateMine = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "personal", ownerId: fx.linxia.id },
        title: "私密清单",
        client: db,
      });

      const mineDocs = await listSpaceDocuments({
        viewerId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        tab: "mine",
        client: db,
      });
      expect(mineDocs.map((doc) => doc.id).sort()).toEqual([mine.id, privateMine.id].sort());

      const sharedDocs = await listSpaceDocuments({
        viewerId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        tab: "shared",
        client: db,
      });
      expect(sharedDocs.map((doc) => doc.id)).toEqual([shared.id]);

      const recent = await listSpaceDocuments({
        viewerId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        client: db,
      });
      expect(recent.map((doc) => doc.id).sort()).toEqual([mine.id, shared.id, privateMine.id].sort());

      const searched = await listSpaceDocuments({
        viewerId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        search: "规划",
        client: db,
      });
      expect(searched.map((doc) => doc.id)).toEqual([mine.id]);
    });

    it("搜索按字面匹配 % 与 _（LIKE 通配符转义）", async () => {
      const percent = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        locationType: "team",
        title: "100% 增长",
        client: db,
      });
      const noPercent = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        locationType: "team",
        title: "100 增长",
        client: db,
      });
      const underscore = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        locationType: "team",
        title: "Q1_计划",
        client: db,
      });
      const noUnderscore = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        locationType: "team",
        title: "Q1 计划",
        client: db,
      });

      const percentHit = await listSpaceDocuments({
        viewerId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        search: "100%",
        client: db,
      });
      expect(percentHit.map((doc) => doc.id)).toEqual([percent.id]);
      expect(percentHit.map((doc) => doc.id)).not.toContain(noPercent.id);

      const underscoreHit = await listSpaceDocuments({
        viewerId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        search: "1_",
        client: db,
      });
      expect(underscoreHit.map((doc) => doc.id)).toEqual([underscore.id]);
      expect(underscoreHit.map((doc) => doc.id)).not.toContain(noUnderscore.id);

      const linkableHit = await listLinkableDocuments({
        viewerId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        excludeTarget: { projectId: fx.project.id },
        search: "100%",
        client: db,
      });
      expect(linkableHit.map((doc) => doc.id)).toEqual([percent.id]);
    });

    it("个人空间列表只见自己的私有根文档", async () => {
      const mine = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "personal", ownerId: fx.linxia.id },
        title: "个人",
        client: db,
      });
      const chenmoPrivate = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "personal", ownerId: fx.chenmo.id },
        title: "陈默",
        client: db,
      });
      await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "personal", ownerId: fx.linxia.id },
        parentId: mine.id,
        title: "子页",
        client: db,
      });

      const docs = await listSpaceDocuments({
        viewerId: fx.linxia.id,
        space: { kind: "personal", ownerId: fx.linxia.id },
        client: db,
      });
      expect(docs.map((doc) => doc.id)).toEqual([mine.id]);
      expect(docs).not.toContainEqual(expect.objectContaining({ id: chenmoPrivate.id }));
    });

    it("listChildDocuments 只返回直接子文档；父不可见 → notFound", async () => {
      const root = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "personal", ownerId: fx.chenmo.id },
        title: "根",
        client: db,
      });
      const child = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "personal", ownerId: fx.chenmo.id },
        parentId: root.id,
        title: "子",
        client: db,
      });
      await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "personal", ownerId: fx.chenmo.id },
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
        space: { kind: "personal", ownerId: fx.chenmo.id },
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

    it("子文档不可置顶（按不存在拒绝）；根文档置顶不受影响", async () => {
      const root = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "personal", ownerId: fx.chenmo.id },
        title: "根",
        client: db,
      });
      const child = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "personal", ownerId: fx.chenmo.id },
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
    it("删除项目前降级 project-location 文档：项目可删且文档存续为 team location", async () => {
      const doc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        locationType: "project",
        locationProjectId: fx.project.id,
        title: "项目文档",
        client: db,
      });
      const child = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        parentId: doc.id,
        title: "子页",
        client: db,
      });

      await deleteTeamProject({ teamId: fx.team.id, projectId: fx.project.id, actorId: fx.linxia.id }, db);

      const survived = await getDocument(doc.id, fx.linxia.id, db);
      expect(survived.locationType).toBe("team");
      expect(survived.locationProjectId).toBeNull();
      expect(survived.teamId).toBe(fx.team.id);
      const childDoc = await getDocument(child.id, fx.chenmo.id, db);
      expect(childDoc.locationType).toBe("team");
    });

    it("批量删除项目同样先降级 project-location 文档", async () => {
      const doc = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        locationType: "project",
        locationProjectId: fx.project.id,
        title: "批量删除文档",
        client: db,
      });

      const deleted = await deleteTeamProjects(
        { teamId: fx.team.id, actorId: fx.linxia.id, ids: [fx.project.id] },
        db,
      );
      expect(deleted).toBe(1);
      const survived = await getDocument(doc.id, fx.chenmo.id, db);
      expect(survived.locationType).toBe("team");
      expect(survived.locationProjectId).toBeNull();
    });
  });

  describe("deleteDocument", () => {
    it("删除父文档级联删子树且 links 清空；非作者成员 deleteDenied", async () => {
      const root = await createDocument({
        actorId: fx.linxia.id,
        space: { kind: "team", teamId: fx.team.id },
        locationType: "team",
        title: "根",
        client: db,
      });
      const child = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "team", teamId: fx.team.id },
        parentId: root.id,
        title: "子",
        client: db,
      });
      await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "team", teamId: fx.team.id },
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

    it("owner 可删成员文档；作者本人可删自己的 private 文档", async () => {
      const memberDoc = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "team", teamId: fx.team.id },
        locationType: "team",
        title: "成员文档",
        client: db,
      });
      await deleteDocument({ documentId: memberDoc.id, actorId: fx.linxia.id, client: db });

      const privateDoc = await createDocument({
        actorId: fx.chenmo.id,
        space: { kind: "personal", ownerId: fx.chenmo.id },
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
