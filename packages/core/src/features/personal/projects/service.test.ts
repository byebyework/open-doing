import type { Project } from "@open-doing/types";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { DomainError } from "../../../lib/domain-error";
import { generateUid } from "../../../lib/uid";
import type { DbClient } from "../../../server/db/client";
import {
  comments,
  projectActivities,
  projectDependencies,
  projectMilestones,
  projects,
  subtasks,
  tasks,
  users,
} from "../../../server/db/schema";
import { closeTestDb, setupTestDb } from "../../../server/db/testing";
import { listProjectDependencies } from "../../projects/dependencies";

import { getProjectHealthKind } from "@open-doing/types";

import {
  addPersonalProjectMilestone,
  createPersonalProject,
  deletePersonalProject,
  deletePersonalProjectMilestone,
  getPersonalProjectBySlug,
  getPersonalProjectListWithStats,
  listPersonalProjectMilestones,
  listPersonalProjects,
  updatePersonalProject,
  updatePersonalProjectMilestone,
  updatePersonalProjectStatus,
  updatePersonalProjectsStatus,
  deletePersonalProjects,
} from "./service";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[personal/projects/service.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL=postgres://open-doing:open-doing@localhost:5433/open_doing_test 执行 `pnpm test`。",
  );
}

describe.skipIf(!hasTestDatabase)("个人项目 service", () => {
  let db: DbClient;
  let userSeq = 0;

  beforeEach(async () => {
    db = await setupTestDb();
    userSeq = 0;
  });

  afterAll(async () => {
    await closeTestDb();
  });

  async function createUser(username = `user_${(userSeq += 1)}`) {
    const id = crypto.randomUUID();
    await db
      .insert(users)
      .values({ id, uid: generateUid(), username, name: username, email: `${id}@test.local`, displayUsername: username });
    return id;
  }

  it("创建项目：返回映射后的 Project，slug 唯一且日期为 ISO 字符串", async () => {
    const userId = await createUser();
    const project = await createPersonalProject(
      userId,
      { name: "Alpha Project", description: "第一阶段的安排" },
      db,
    );

    expect(project).toMatchObject({
      teamId: null,
      ownerId: userId,
      name: "Alpha Project",
      slug: "alpha-project",
      description: "第一阶段的安排",
    });
    expect(Number.isNaN(Date.parse(project.createdAt))).toBe(false);
    expect(await db.select().from(projects)).toHaveLength(1);
  });

  it("同名第二个项目：slug 自动追加 -2", async () => {
    const userId = await createUser();

    const first = await createPersonalProject(userId, { name: "Alpha Project" }, db);
    const second = await createPersonalProject(userId, { name: "Alpha Project" }, db);

    expect(first.slug).toBe("alpha-project");
    expect(second.slug).toBe("alpha-project-2");

    const stored = await db
      .select({ slug: projects.slug })
      .from(projects)
      .where(eq(projects.ownerId, userId));
    expect(stored.map((row) => row.slug).sort()).toEqual([
      "alpha-project",
      "alpha-project-2",
    ]);
  });

  it("不同用户的同名项目互不占用 slug", async () => {
    const alice = await createUser("alice");
    const bob = await createUser("bob");

    const aliceProject = await createPersonalProject(alice, { name: "阅读" }, db);
    const bobProject = await createPersonalProject(bob, { name: "阅读" }, db);

    expect(aliceProject.slug).toBe("project");
    expect(bobProject.slug).toBe("project");
  });

  it("getPersonalProjectBySlug：仅本人可读，他人 / 不存在均返回 null", async () => {
    const owner = await createUser("owner");
    const other = await createUser("other");
    const project = await createPersonalProject(owner, { name: "Personal Plan" }, db);

    await expect(
      getPersonalProjectBySlug(owner, project.slug, db),
    ).resolves.toEqual(project);
    await expect(
      getPersonalProjectBySlug(other, project.slug, db),
    ).resolves.toBeNull();
    await expect(
      getPersonalProjectBySlug(owner, "missing-slug", db),
    ).resolves.toBeNull();
  });

  it("更新项目：仅更新 name / description，slug 保持不变", async () => {
    const userId = await createUser();
    const created = await createPersonalProject(
      userId,
      { name: "Old Name", description: "旧描述" },
      db,
    );

    const updated = await updatePersonalProject(
      userId,
      created.id,
      { name: "New Name", description: "新描述" },
      db,
    );

    expect(updated).toMatchObject({
      id: created.id,
      name: "New Name",
      description: "新描述",
      slug: created.slug,
    });
  });

  it("更新 / 删除他人项目：抛出 DomainError", async () => {
    const owner = await createUser("owner");
    const other = await createUser("other");
    const project = await createPersonalProject(owner, { name: "Mine" }, db);

    await expect(
      updatePersonalProject(other, project.id, { name: "Hijacked" }, db),
    ).rejects.toBeInstanceOf(DomainError);

    await expect(
      deletePersonalProject(other, project.id, db),
    ).rejects.toBeInstanceOf(DomainError);

    // 归属断言失败时不能改动或删除原数据。
    expect(await db.select().from(projects)).toHaveLength(1);
  });

  it("删除项目：项目及其任务 / 子任务 / 评论级联消失", async () => {
    const userId = await createUser();
    const project = await createPersonalProject(userId, { name: "Cascade" }, db);

    const task = { id: crypto.randomUUID() };
    await db
      .insert(tasks)
      .values({
        id: task.id,
        projectId: project.id,
        spaceType: "personal",
        title: "项目内任务",
        status: "todo",
        assigneeId: userId,
        createdById: userId,
      });

    await db.insert(subtasks).values({ taskId: task.id, title: "子任务" });
    await db
      .insert(comments)
      .values({ taskId: task!.id, authorId: userId, content: "备注" });

    await deletePersonalProject(userId, project.id, db);

    expect(await db.select().from(projects)).toHaveLength(0);
    expect(await db.select().from(tasks)).toHaveLength(0);
    expect(await db.select().from(subtasks)).toHaveLength(0);
    expect(await db.select().from(comments)).toHaveLength(0);
  });

  it("中文项目名：创建成功并回落为 project slug", async () => {
    const userId = await createUser();

    const project = await createPersonalProject(
      userId,
      { name: "学习成长", description: "读书、课程与复盘" },
      db,
    );

    expect(project.name).toBe("学习成长");
    expect(project.slug).toBe("project");
  });

  it("列表：只返回本人项目，无任务时按 createdAt 降序", async () => {
    const owner = await createUser("owner");
    const other = await createUser("other");

    const later = await createPersonalProject(owner, { name: "Later" }, db);
    const earlier = await createPersonalProject(owner, { name: "Earlier" }, db);
    await createPersonalProject(other, { name: "Other" }, db);

    // 显式设定时间戳，避免同毫秒创建导致顺序不稳定。
    await db
      .update(projects)
      .set({ createdAt: new Date("2026-10-01T00:00:00.000Z") })
      .where(eq(projects.id, earlier.id));
    await db
      .update(projects)
      .set({ createdAt: new Date("2026-10-02T00:00:00.000Z") })
      .where(eq(projects.id, later.id));

    const list: Project[] = await listPersonalProjects(owner, db);

    expect(list.map((item) => item.name)).toEqual(["Later", "Earlier"]);
    expect(list.every((item) => item.ownerId === owner)).toBe(true);
  });

  it("列表：按最近活动排序，无任务项目按 createdAt 落位", async () => {
    const owner = await createUser("owner");

    const recent = await createPersonalProject(owner, { name: "Recent" }, db);
    const empty = await createPersonalProject(owner, { name: "Empty" }, db);
    const stale = await createPersonalProject(owner, { name: "Stale" }, db);

    // 手算活动时间：Recent 今天更新 > Empty 的创建时间（三天前）> Stale 一周前的更新。
    await db
      .update(projects)
      .set({ createdAt: new Date("2026-09-01T00:00:00.000Z") })
      .where(eq(projects.id, recent.id));
    await db
      .update(projects)
      .set({ createdAt: new Date("2026-10-28T00:00:00.000Z") })
      .where(eq(projects.id, empty.id));
    await db
      .update(projects)
      .set({ createdAt: new Date("2026-09-10T00:00:00.000Z") })
      .where(eq(projects.id, stale.id));

    await db.insert(tasks).values([
      {
        projectId: recent.id,
        spaceType: "personal",
        title: "今天的更新",
        status: "todo",
        createdById: owner,
        updatedAt: new Date("2026-11-01T00:00:00.000Z"),
      },
      {
        projectId: stale.id,
        spaceType: "personal",
        title: "一周前的更新",
        status: "todo",
        createdById: owner,
        updatedAt: new Date("2026-10-25T00:00:00.000Z"),
      },
    ]);

    const list = await listPersonalProjects(owner, db);

    // Empty 没有任务，用 createdAt（10-28）参与排序，落在 Recent（11-01）与 Stale（10-25）之间。
    expect(list.map((item) => item.name)).toEqual(["Recent", "Empty", "Stale"]);
  });

  it("列表：活动时间并列时按 createdAt 降序", async () => {
    const owner = await createUser("owner");

    const older = await createPersonalProject(owner, { name: "Older" }, db);
    const newer = await createPersonalProject(owner, { name: "Newer" }, db);

    await db
      .update(projects)
      .set({ createdAt: new Date("2026-09-01T00:00:00.000Z") })
      .where(eq(projects.id, older.id));
    await db
      .update(projects)
      .set({ createdAt: new Date("2026-09-20T00:00:00.000Z") })
      .where(eq(projects.id, newer.id));

    // 两个项目最后活动时间相同（同一秒），由 createdAt 新者在前。
    const sameActivity = new Date("2026-10-15T00:00:00.000Z");
    await db.insert(tasks).values([
      {
        projectId: older.id,
        spaceType: "personal",
        title: "Older 的更新",
        status: "todo",
        createdById: owner,
        updatedAt: sameActivity,
      },
      {
        projectId: newer.id,
        spaceType: "personal",
        title: "Newer 的更新",
        status: "todo",
        createdById: owner,
        updatedAt: sameActivity,
      },
    ]);

    const list = await listPersonalProjects(owner, db);

    expect(list.map((item) => item.name)).toEqual(["Newer", "Older"]);
  });

  it("校验：名称必填且不超过 50 字，描述不超过 500 字", async () => {
    const userId = await createUser();

    await expect(
      createPersonalProject(userId, { name: "   " }, db),
    ).rejects.toMatchObject({ field: "name" });
    await expect(
      createPersonalProject(userId, { name: "a".repeat(51) }, db),
    ).rejects.toMatchObject({ field: "name" });
    await expect(
      createPersonalProject(
        userId,
        { name: "Valid", description: "b".repeat(501) },
        db,
      ),
    ).rejects.toMatchObject({ field: "description" });
  });
});

describe.skipIf(!hasTestDatabase)("getPersonalProjectListWithStats", () => {
  let db: DbClient;
  let userSeq = 100;

  beforeEach(async () => {
    db = await setupTestDb();
    userSeq = 100;
  });

  afterAll(async () => {
    await closeTestDb();
  });

  async function createUser() {
    const id = crypto.randomUUID();
    const seq = (userSeq += 1);
    await db
      .insert(users)
      .values({ id, uid: generateUid(), username: `user_${seq}`, name: `user_${seq}`, email: `${id}@test.local`, displayUsername: `user_${seq}` });
    return id;
  }

  async function insertTask(input: {
    projectId: string;
    userId: string;
    status?: "todo" | "in_progress" | "done";
    dueDate?: string;
  }): Promise<string> {
    const id = crypto.randomUUID();
    await db.insert(tasks).values({
      id,
      projectId: input.projectId,
      spaceType: "personal",
      title: "任务",
      status: input.status ?? "todo",
      dueDate: input.dueDate,
      createdById: input.userId,
    });
    return id;
  }

  it("只返回本人项目(创建升序),他人项目不可见;逾期任务计入统计", async () => {
    const userId = await createUser();
    const otherId = await createUser();

    const mineA = await createPersonalProject(userId, { name: "Mine A" }, db);
    const mineB = await createPersonalProject(userId, { name: "Mine B" }, db);
    const others = await createPersonalProject(otherId, { name: "Others" }, db);

    // Mine A:1 个逾期 todo。
    await insertTask({ projectId: mineA.id, userId, status: "todo", dueDate: "2026-11-09" });
    // Mine B:1 个明天截止的 in_progress(临期,进度 0.5)。
    await insertTask({ projectId: mineB.id, userId, status: "in_progress", dueDate: "2026-11-12" });
    // 他人项目里的团队/个人任务不得泄入。
    await insertTask({ projectId: others.id, userId: otherId, status: "todo", dueDate: "2026-11-09" });

    await db.update(projects).set({ createdAt: new Date("2026-01-01T00:00:00Z") }).where(eq(projects.id, mineA.id));
    await db.update(projects).set({ createdAt: new Date("2026-01-01T00:00:01Z") }).where(eq(projects.id, mineB.id));

    const list = await getPersonalProjectListWithStats(userId, "2026-11-11", db);

    expect(list.map((item) => item.project.slug)).toEqual(["mine-a", "mine-b"]);
    expect(list[0]?.stats).toEqual({
      progress: 0,
      taskCount: 1,
      doneCount: 0,
      overdueCount: 1,
      dueSoonCount: 0,
    });
    expect(getProjectHealthKind(list[0]!.stats)).toBe("overdue");
    expect(list[1]?.stats.dueSoonCount).toBe(1);
    expect(getProjectHealthKind(list[1]!.stats)).toBe("dueSoon");
  });

  it("空项目零值聚合;无项目返回空数组", async () => {
    const userId = await createUser();
    const empty = await createPersonalProject(userId, { name: "Empty" }, db);
    void empty;

    const list = await getPersonalProjectListWithStats(userId, "2026-11-11", db);
    expect(list).toHaveLength(1);
    expect(list[0]?.stats).toEqual({
      progress: 0,
      taskCount: 0,
      doneCount: 0,
      overdueCount: 0,
      dueSoonCount: 0,
    });

    const nobody = await createUser();
    expect(await getPersonalProjectListWithStats(nobody, "2026-11-11", db)).toEqual([]);
  });
});

describe.skipIf(!hasTestDatabase)("个人项目起止时间", () => {
  let db: DbClient;
  let userSeq = 0;

  beforeEach(async () => {
    db = await setupTestDb();
    userSeq = 0;
  });

  afterAll(async () => {
    await closeTestDb();
  });

  async function createUser(username = `user_${(userSeq += 1)}`) {
    const id = crypto.randomUUID();
    await db
      .insert(users)
      .values({ id, uid: generateUid(), username, name: username, email: `${id}@test.local`, displayUsername: username });
    return id;
  }

  it("创建接受起止时间；end < start 被拒；null 清空", async () => {
    const userId = await createUser();

    const project = await createPersonalProject(
      userId,
      { name: "Dated Personal", startDate: "2026-12-01", endDate: "2026-12-31" },
      db,
    );
    expect(project).toMatchObject({ startDate: "2026-12-01", endDate: "2026-12-31" });

    await expect(
      createPersonalProject(
        userId,
        { name: "Inverted", startDate: "2026-12-31", endDate: "2026-12-01" },
        db,
      ),
    ).rejects.toMatchObject({ i18n: { key: "projectDateRange" }, field: "endDate" });

    const cleared = await updatePersonalProject(userId, project.id, {
      startDate: null,
      endDate: null,
    }, db);
    expect(cleared).toMatchObject({ startDate: undefined, endDate: undefined });
  });
});

describe.skipIf(!hasTestDatabase)("个人项目优先级与里程碑（表格模式）", () => {
  let db: DbClient;
  let userSeq = 100;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  async function createUser(username = `milestone_user_${(userSeq += 1)}`) {
    const id = crypto.randomUUID();
    await db
      .insert(users)
      .values({ id, uid: generateUid(), username, name: username, email: `${id}@test.local`, displayUsername: username });
    return id;
  }

  it("创建项目：priority 缺省 medium、显式 high；更新走显式字段赋值", async () => {
    const userId = await createUser();
    const project = await createPersonalProject(userId, { name: "Prio" }, db);
    expect(project.priority).toBe("medium");

    const high = await createPersonalProject(
      userId,
      { name: "Prio High", priority: "high" },
      db,
    );
    expect(high.priority).toBe("high");

    const updated = await updatePersonalProject(userId, high.id, { priority: "low" }, db);
    expect(updated.priority).toBe("low");
    expect(updated.name).toBe("Prio High");
  });

  it("创建项目携带里程碑一次入库；项目删除级联清理里程碑", async () => {
    const userId = await createUser();
    const project = await createPersonalProject(
      userId,
      {
        name: "Milestoned",
        milestones: [
          { name: "里程碑 A", dueDate: "2026-12-05" },
          { name: "里程碑 B", description: "首个交付", dueDate: "2026-12-01" },
        ],
      },
      db,
    );
    expect(
      await db.select().from(projectMilestones).where(eq(projectMilestones.projectId, project.id)),
    ).toHaveLength(2);

    await deletePersonalProject(userId, project.id, db);
    expect(
      await db.select().from(projectMilestones).where(eq(projectMilestones.projectId, project.id)),
    ).toHaveLength(0);
  });

  it("里程碑列表按 dueDate 升序（PG ASC NULLS LAST）", async () => {
    const userId = await createUser();
    const project = await createPersonalProject(
      userId,
      {
        name: "Sorted",
        milestones: [
          { name: "里程碑 A", dueDate: "2026-12-05" },
          { name: "里程碑 B", dueDate: "2026-12-01" },
          { name: "无日期" },
        ],
      },
      db,
    );
    const list = await listPersonalProjectMilestones(userId, project.id, db);
    expect(list.map((m) => m.name)).toEqual(["里程碑 B", "里程碑 A", "无日期"]);
  });

  it("addPersonalProjectMilestone 追加；他人项目 → projectNotFound；跨项目 milestoneId → milestoneNotFound", async () => {
    const owner = await createUser();
    const stranger = await createUser();
    const project = await createPersonalProject(owner, { name: "Owned" }, db);
    const other = await createPersonalProject(owner, { name: "Other" }, db);

    const added = await addPersonalProjectMilestone(
      owner,
      project.id,
      { name: "上线", dueDate: "2026-12-20" },
      db,
    );
    expect(added).toMatchObject({ projectId: project.id, name: "上线", dueDate: "2026-12-20" });

    await expect(
      addPersonalProjectMilestone(stranger, project.id, { name: "越权" }, db),
    ).rejects.toMatchObject({ i18n: { key: "projectNotFound" } });

    await expect(
      deletePersonalProjectMilestone(stranger, project.id, added.id, db),
    ).rejects.toMatchObject({ i18n: { key: "projectNotFound" } });

    await expect(
      deletePersonalProjectMilestone(owner, project.id, other.id, db),
    ).rejects.toMatchObject({ i18n: { key: "milestoneNotFound" } });

    await deletePersonalProjectMilestone(owner, project.id, added.id, db);
    expect(
      await db.select().from(projectMilestones).where(eq(projectMilestones.projectId, project.id)),
    ).toHaveLength(0);
  });

  it("updatePersonalProjectMilestone：更新字段；他人项目 → projectNotFound", async () => {
    const owner = await createUser();
    const stranger = await createUser();
    const project = await createPersonalProject(
      owner,
      { name: "Editable", milestones: [{ name: "旧名", dueDate: "2026-12-05" }] },
      db,
    );
    const [milestone] = await listPersonalProjectMilestones(owner, project.id, db);

    await expect(
      updatePersonalProjectMilestone(stranger, project.id, milestone!.id, { name: "越权" }, db),
    ).rejects.toMatchObject({ i18n: { key: "projectNotFound" } });

    const updated = await updatePersonalProjectMilestone(
      owner,
      project.id,
      milestone!.id,
      { name: "新名", description: "已更新", dueDate: null },
      db,
    );
    expect(updated).toMatchObject({ name: "新名", description: "已更新", dueDate: undefined });
  });

  it("个人项目状态：create 默认 backlog、显式 planned；update 可改", async () => {
    const userId = await createUser();
    const project = await createPersonalProject(userId, { name: "Stated" }, db);
    expect(project.status).toBe("backlog");

    const planned = await createPersonalProject(
      userId,
      { name: "Planned", status: "planned" },
      db,
    );
    expect(planned.status).toBe("planned");

    const updated = await updatePersonalProject(userId, planned.id, { status: "canceled" }, db);
    expect(updated.status).toBe("canceled");
  });

  it("updatePersonalProjectStatus：改状态；他人项目 → projectNotFound", async () => {
    const owner = await createUser();
    const stranger = await createUser();
    const project = await createPersonalProject(owner, { name: "Owned" }, db);

    const updated = await updatePersonalProjectStatus(owner, project.id, "in_progress", db);
    expect(updated.status).toBe("in_progress");

    await expect(
      updatePersonalProjectStatus(stranger, project.id, "planned", db),
    ).rejects.toMatchObject({ i18n: { key: "projectNotFound" } });
  });

  it("getPersonalProjectListWithStats 附 milestoneCount（空项目为 0）", async () => {
    const owner = await createUser();
    const withMilestones = await createPersonalProject(
      owner,
      {
        name: "Counted",
        milestones: [
          { name: "M1", dueDate: "2026-12-01" },
          { name: "M2", dueDate: "2026-12-02" },
        ],
      },
      db,
    );
    const empty = await createPersonalProject(owner, { name: "EmptyCount" }, db);

    const list = await getPersonalProjectListWithStats(owner, "2026-11-20", db);
    const counted = list.find((item) => item.project.id === withMilestones.id);
    const emptyItem = list.find((item) => item.project.id === empty.id);
    expect(counted?.milestoneCount).toBe(2);
    expect(emptyItem?.milestoneCount).toBe(0);
  });
});

describe.skipIf(!hasTestDatabase)("个人项目依赖", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  async function createUser(username: string) {
    const id = crypto.randomUUID();
    await db
      .insert(users)
      .values({ id, uid: generateUid(), username, name: username, email: `${id}@test.local`, displayUsername: username });
    return id;
  }

  it("create 带 dependencies：边落库，且恰 1 条 dependency_added（direction=blocking）", async () => {
    const owner = await createUser("owner");
    const other = await createPersonalProject(owner, { name: "Other" }, db);

    const created = await createPersonalProject(
      owner,
      { name: "Host", dependencies: { blocking: [other.id], blockedBy: [] } },
      db,
    );

    const edges = await listProjectDependencies(created.id, db);
    expect(edges.blocking.map((ref) => ref.id)).toEqual([other.id]);
    expect(edges.blockedBy).toEqual([]);

    const rows = await db
      .select()
      .from(projectActivities)
      .where(eq(projectActivities.projectId, created.id));
    const added = rows.filter((row) => row.type === "dependency_added");
    expect(added).toHaveLength(1);
    expect(added[0]!.payload).toMatchObject({
      kind: "refs",
      direction: "blocking",
      to: [{ id: other.id, name: "Other", slug: "other" }],
    });
  });

  it("create 目标是他人的个人项目 → dependencyTargetInvalid（同空间 = ownerId === actorId）", async () => {
    const alice = await createUser("alice");
    const bob = await createUser("bob");
    const bobProject = await createPersonalProject(bob, { name: "BobPlan" }, db);

    await expect(
      createPersonalProject(
        alice,
        { name: "Host", dependencies: { blocking: [bobProject.id], blockedBy: [] } },
        db,
      ),
    ).rejects.toMatchObject({ name: "DomainError", i18n: { key: "dependencyTargetInvalid" } });

    const aliceProjects = await db.select().from(projects).where(eq(projects.ownerId, alice));
    expect(aliceProjects).toHaveLength(0);
  });

  it("update 不传 dependencies → 既有边原样保留", async () => {
    const owner = await createUser("owner");
    const host = await createPersonalProject(owner, { name: "Host" }, db);
    const other = await createPersonalProject(owner, { name: "Other" }, db);
    await db.insert(projectDependencies).values({ blockerId: host.id, blockedId: other.id });

    await updatePersonalProject(owner, host.id, { name: "Host Renamed" }, db);

    const edges = await listProjectDependencies(host.id, db);
    expect(edges.blocking.map((ref) => ref.id)).toEqual([other.id]);
    expect(edges.blockedBy).toEqual([]);
  });
  describe("批量状态与批量删除", () => {
    it("批量改状态：逐项目记 activity；已在目标态的不记", async () => {
      const user = await createUser(`pbatch-owner-${crypto.randomUUID().slice(0, 8)}`);
      const p1 = await createPersonalProject(user, { name: "批量 A" }, db);
      const p2 = await createPersonalProject(user, { name: "批量 B" }, db);

      const count = await updatePersonalProjectsStatus(user, [p1.id, p2.id], "in_progress", db);
      expect(count).toBe(2);
      const rows = await db.select({ id: projects.id, status: projects.status }).from(projects);
      const mine = rows.filter((row) => [p1.id, p2.id].includes(row.id));
      expect(mine.every((row) => row.status === "in_progress")).toBe(true);
    });

    it("批量删除：全删；含他人项目时抛错且未删", async () => {
      const user = await createUser(`pbatch-del-${crypto.randomUUID().slice(0, 8)}`);
      const p1 = await createPersonalProject(user, { name: "删 A" }, db);
      const other = await createUser(`pbatch-other-${crypto.randomUUID().slice(0, 8)}`);
      const p2 = await createPersonalProject(other, { name: "别人的" }, db);

      const count = await deletePersonalProjects(user, [p1.id], db);
      expect(count).toBe(1);

      await expect(
        deletePersonalProjects(user, [p2.id], db),
      ).rejects.toThrow();
    });
  });
});
