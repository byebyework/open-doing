import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { generateUid } from "../../lib/uid";
import type { DbClient } from "../../server/db/client";
import {
  projectActivities,
  projectMembers,
  projects,
  tasks,
  users,
  workspaceGuestProjects,
  workspaceMemberships,
} from "../../server/db/schema";
import { closeTestDb, setupTestDb } from "../../server/db/testing";

import { changeMemberRole } from "./members";
import { WorkspacePermissionError, getMembership } from "./permissions";
import { WorkspaceError, createWorkspace } from "./service";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[workspaces/members.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL 执行 `pnpm test`。",
  );
}

interface TestUser {
  id: string;
  uid: string;
  username: string;
}

async function createUser(db: DbClient, username: string): Promise<TestUser> {
  const id = crypto.randomUUID();
  const uid = generateUid();
  await db.insert(users).values({
    id,
    uid,
    username,
    name: username,
    email: `${id}@test.local`,
    displayUsername: username,
  });
  return { id, uid, username };
}

async function createProject(db: DbClient, workspaceId: string, slug: string): Promise<string> {
  const id = crypto.randomUUID();
  await db.insert(projects).values({ id, workspaceId, name: slug, slug });
  return id;
}

async function createTask(
  db: DbClient,
  input: { workspaceId: string; projectId: string | null; title: string; assigneeId: string; createdById: string },
): Promise<string> {
  const id = crypto.randomUUID();
  await db.insert(tasks).values({ id, ...input, number: nextTaskNumber() });
  return id;
}

async function seedWorkspace(db: DbClient) {
  const owner = await createUser(db, "owner");
  const admin = await createUser(db, "admin");
  const member = await createUser(db, "member");
  const outsider = await createUser(db, "outsider");

  const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: "Growth Squad" }, owner.id, db);
  const [adminMembership] = await db
    .insert(workspaceMemberships)
    .values({ workspaceId: workspace.id, userId: admin.id, role: "admin" })
    .returning();
  const [memberMembership] = await db
    .insert(workspaceMemberships)
    .values({ workspaceId: workspace.id, userId: member.id, role: "member" })
    .returning();

  const projectA = await createProject(db, workspace.id, "alpha");
  const projectB = await createProject(db, workspace.id, "beta");

  const otherWorkspace = await createWorkspace({ prefix: nextTestPrefix(), name: "Other Workspace" }, outsider.id, db);
  const otherProject = await createProject(db, otherWorkspace.id, "other");

  return {
    owner,
    admin,
    member,
    outsider,
    workspace,
    adminMembership: adminMembership!,
    memberMembership: memberMembership!,
    projectA,
    projectB,
    otherWorkspace,
    otherProject,
  };
}

async function whitelistIds(db: DbClient, membershipId: string): Promise<string[]> {
  const rows = await db
    .select({ projectId: workspaceGuestProjects.projectId })
    .from(workspaceGuestProjects)
    .where(eq(workspaceGuestProjects.membershipId, membershipId));
  return rows.map((row) => row.projectId).sort();
}

describe.skipIf(!hasTestDatabase)("changeMemberRole", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("owner 降级 admin→guest：清理 assignee、project_members、lead，并写入游客项目白名单", async () => {
    const ctx = await seedWorkspace(db);

    await db.insert(projectMembers).values([
      { projectId: ctx.projectA, userId: ctx.admin.id },
      { projectId: ctx.projectA, userId: ctx.member.id },
      { projectId: ctx.projectB, userId: ctx.admin.id },
      { projectId: ctx.otherProject, userId: ctx.admin.id },
    ]);
    await db.update(projects).set({ leadId: ctx.admin.id }).where(eq(projects.id, ctx.projectA));
    await db.update(projects).set({ leadId: ctx.owner.id }).where(eq(projects.id, ctx.projectB));
    await db.update(projects).set({ leadId: ctx.admin.id }).where(eq(projects.id, ctx.otherProject));

    const taskA = await createTask(db, {
      workspaceId: ctx.workspace.id,
      projectId: ctx.projectA,
      title: "A 任务",
      assigneeId: ctx.admin.id,
      createdById: ctx.owner.id,
    });
    const taskB = await createTask(db, {
      workspaceId: ctx.workspace.id,
      projectId: ctx.projectB,
      title: "B 任务",
      assigneeId: ctx.admin.id,
      createdById: ctx.owner.id,
    });
    const looseTask = await createTask(db, {
      workspaceId: ctx.workspace.id,
      projectId: null,
      title: "零散任务",
      assigneeId: ctx.admin.id,
      createdById: ctx.owner.id,
    });
    const peerTask = await createTask(db, {
      workspaceId: ctx.workspace.id,
      projectId: ctx.projectA,
      title: "他人任务",
      assigneeId: ctx.member.id,
      createdById: ctx.owner.id,
    });
    const otherTask = await createTask(db, {
      workspaceId: ctx.otherWorkspace.id,
      projectId: ctx.otherProject,
      title: "外部任务",
      assigneeId: ctx.admin.id,
      createdById: ctx.outsider.id,
    });

    await changeMemberRole(
      {
        workspaceId: ctx.workspace.id,
        actorId: ctx.owner.id,
        userId: ctx.admin.id,
        role: "guest",
        projectIds: [ctx.projectA],
      },
      db,
    );

    expect(await getMembership(ctx.workspace.id, ctx.admin.id, db)).toMatchObject({
      role: "guest",
      id: ctx.adminMembership.id,
    });

    const taskRows = await db.select().from(tasks).where(eq(tasks.id, taskA));
    expect(taskRows[0]?.assigneeId).toBeNull();
    expect((await db.select().from(tasks).where(eq(tasks.id, taskB)))[0]?.assigneeId).toBeNull();
    expect((await db.select().from(tasks).where(eq(tasks.id, looseTask)))[0]?.assigneeId).toBeNull();
    expect((await db.select().from(tasks).where(eq(tasks.id, peerTask)))[0]?.assigneeId).toBe(
      ctx.member.id,
    );
    expect((await db.select().from(tasks).where(eq(tasks.id, otherTask)))[0]?.assigneeId).toBe(
      ctx.admin.id,
    );

    const projectMemberRows = await db.select().from(projectMembers);
    expect(
      projectMemberRows
        .filter((row) => row.userId === ctx.admin.id)
        .map((row) => row.projectId)
        .sort(),
    ).toEqual([ctx.otherProject]);
    expect(
      projectMemberRows.filter((row) => row.projectId === ctx.projectA).map((row) => row.userId),
    ).toEqual([ctx.member.id]);

    const projectRows = await db.select().from(projects);
    expect(projectRows.find((row) => row.id === ctx.projectA)?.leadId).toBeNull();
    expect(projectRows.find((row) => row.id === ctx.projectB)?.leadId).toBe(ctx.owner.id);
    expect(projectRows.find((row) => row.id === ctx.otherProject)?.leadId).toBe(ctx.admin.id);

    expect(await whitelistIds(db, ctx.adminMembership.id)).toEqual([ctx.projectA]);

    const activitiesA = await db
      .select()
      .from(projectActivities)
      .where(eq(projectActivities.projectId, ctx.projectA));
    expect(activitiesA.every((row) => row.actorId === ctx.owner.id)).toBe(true);
    expect(activitiesA.find((row) => row.type === "lead")?.payload).toEqual({
      kind: "scalar",
      from: "admin",
      to: null,
    });
    expect(activitiesA.find((row) => row.type === "members")?.payload).toEqual({
      kind: "refs",
      from: [
        { id: ctx.admin.id, name: "admin" },
        { id: ctx.member.id, name: "member" },
      ],
      to: [{ id: ctx.member.id, name: "member" }],
    });
  });

  it.each(["member", "admin"] as const)(
    "guest 升级为 %s：删除 workspace_guest_projects 行",
    async (nextRole) => {
      const ctx = await seedWorkspace(db);
      const [guestMembership] = await db
        .insert(workspaceMemberships)
        .values({ workspaceId: ctx.workspace.id, userId: ctx.outsider.id, role: "guest" })
        .returning();
      await db.insert(workspaceGuestProjects).values([
        { membershipId: guestMembership!.id, projectId: ctx.projectA },
        { membershipId: guestMembership!.id, projectId: ctx.projectB },
      ]);

      await changeMemberRole(
        {
          workspaceId: ctx.workspace.id,
          actorId: ctx.owner.id,
          userId: ctx.outsider.id,
          role: nextRole,
        },
        db,
      );

      expect(await getMembership(ctx.workspace.id, ctx.outsider.id, db)).toMatchObject({
        role: nextRole,
      });
      expect(await whitelistIds(db, guestMembership!.id)).toEqual([]);
    },
  );

  it("guest 调整白名单：替换原有 workspace_guest_projects 行", async () => {
    const ctx = await seedWorkspace(db);
    const [guestMembership] = await db
      .insert(workspaceMemberships)
      .values({ workspaceId: ctx.workspace.id, userId: ctx.outsider.id, role: "guest" })
      .returning();
    await db.insert(workspaceGuestProjects).values({
      membershipId: guestMembership!.id,
      projectId: ctx.projectA,
    });

    await changeMemberRole(
      {
        workspaceId: ctx.workspace.id,
        actorId: ctx.owner.id,
        userId: ctx.outsider.id,
        role: "guest",
        projectIds: [ctx.projectB],
      },
      db,
    );

    expect(await whitelistIds(db, guestMembership!.id)).toEqual([ctx.projectB]);
  });

  it("admin 不能修改 owner 或其他 admin，也不能把人提升为 admin", async () => {
    const ctx = await seedWorkspace(db);
    const secondAdmin = await createUser(db, "admin2");
    await db
      .insert(workspaceMemberships)
      .values({ workspaceId: ctx.workspace.id, userId: secondAdmin.id, role: "admin" });

    await expect(
      changeMemberRole(
        {
          workspaceId: ctx.workspace.id,
          actorId: ctx.admin.id,
          userId: ctx.owner.id,
          role: "member",
        },
        db,
      ),
    ).rejects.toBeInstanceOf(WorkspacePermissionError);

    await expect(
      changeMemberRole(
        {
          workspaceId: ctx.workspace.id,
          actorId: ctx.admin.id,
          userId: secondAdmin.id,
          role: "member",
        },
        db,
      ),
    ).rejects.toBeInstanceOf(WorkspacePermissionError);

    await expect(
      changeMemberRole(
        {
          workspaceId: ctx.workspace.id,
          actorId: ctx.admin.id,
          userId: ctx.member.id,
          role: "admin",
        },
        db,
      ),
    ).rejects.toBeInstanceOf(WorkspacePermissionError);

    expect((await getMembership(ctx.workspace.id, ctx.owner.id, db))?.role).toBe("owner");
    expect((await getMembership(ctx.workspace.id, secondAdmin.id, db))?.role).toBe("admin");
    expect((await getMembership(ctx.workspace.id, ctx.member.id, db))?.role).toBe("member");
  });

  it("owner 不能经改角色任命 owner（只能转让）；member/guest 不能改角色", async () => {
    const ctx = await seedWorkspace(db);

    await expect(
      changeMemberRole(
        {
          workspaceId: ctx.workspace.id,
          actorId: ctx.owner.id,
          userId: ctx.member.id,
          role: "owner",
        },
        db,
      ),
    ).rejects.toBeInstanceOf(WorkspacePermissionError);

    await expect(
      changeMemberRole(
        {
          workspaceId: ctx.workspace.id,
          actorId: ctx.member.id,
          userId: ctx.admin.id,
          role: "member",
        },
        db,
      ),
    ).rejects.toBeInstanceOf(WorkspacePermissionError);

    expect((await getMembership(ctx.workspace.id, ctx.member.id, db))?.role).toBe("member");
    expect((await getMembership(ctx.workspace.id, ctx.admin.id, db))?.role).toBe("admin");
  });

  it("admin 可降级 member→guest（需项目）并升级 guest→member", async () => {
    const ctx = await seedWorkspace(db);

    await changeMemberRole(
      {
        workspaceId: ctx.workspace.id,
        actorId: ctx.admin.id,
        userId: ctx.member.id,
        role: "guest",
        projectIds: [ctx.projectA],
      },
      db,
    );
    expect((await getMembership(ctx.workspace.id, ctx.member.id, db))?.role).toBe("guest");
    expect(await whitelistIds(db, ctx.memberMembership.id)).toEqual([ctx.projectA]);

    await changeMemberRole(
      {
        workspaceId: ctx.workspace.id,
        actorId: ctx.admin.id,
        userId: ctx.member.id,
        role: "member",
      },
      db,
    );
    expect((await getMembership(ctx.workspace.id, ctx.member.id, db))?.role).toBe("member");
    expect(await whitelistIds(db, ctx.memberMembership.id)).toEqual([]);
  });

  it("降级为 guest 时项目必填且必须属于该 workspace", async () => {
    const ctx = await seedWorkspace(db);

    await expect(
      changeMemberRole(
        {
          workspaceId: ctx.workspace.id,
          actorId: ctx.owner.id,
          userId: ctx.member.id,
          role: "guest",
        },
        db,
      ),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      field: "projectIds",
      i18n: { key: "guestProjectsRequired" },
    });

    await expect(
      changeMemberRole(
        {
          workspaceId: ctx.workspace.id,
          actorId: ctx.owner.id,
          userId: ctx.member.id,
          role: "guest",
          projectIds: [ctx.otherProject],
        },
        db,
      ),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      field: "projectIds",
      i18n: { key: "guestProjectsInvalid" },
    });

    await expect(
      changeMemberRole(
        {
          workspaceId: ctx.workspace.id,
          actorId: ctx.owner.id,
          userId: ctx.member.id,
          role: "guest",
          projectIds: [crypto.randomUUID()],
        },
        db,
      ),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      field: "projectIds",
      i18n: { key: "guestProjectsInvalid" },
    });

    await expect(
      changeMemberRole(
        {
          workspaceId: ctx.workspace.id,
          actorId: ctx.owner.id,
          userId: ctx.member.id,
          role: "guest",
          projectIds: ["not-a-uuid"],
        },
        db,
      ),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      field: "projectIds",
      i18n: { key: "guestProjectsInvalid" },
    });

    expect((await getMembership(ctx.workspace.id, ctx.member.id, db))?.role).toBe("member");
    expect(await whitelistIds(db, ctx.memberMembership.id)).toEqual([]);
  });

  it("目标不是成员 / 工作空间不存在 / 角色非法分别报错", async () => {
    const ctx = await seedWorkspace(db);

    await expect(
      changeMemberRole(
        {
          workspaceId: ctx.workspace.id,
          actorId: ctx.owner.id,
          userId: ctx.outsider.id,
          role: "member",
        },
        db,
      ),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
      field: "form",
      i18n: { key: "memberNotFound" },
    });

    await expect(
      changeMemberRole(
        {
          workspaceId: crypto.randomUUID(),
          actorId: ctx.owner.id,
          userId: ctx.member.id,
          role: "member",
        },
        db,
      ),
    ).rejects.toMatchObject({
      code: "NOT_FOUND",
      field: "form",
      i18n: { key: "workspaceMissing" },
    });

    await expect(
      changeMemberRole(
        {
          workspaceId: ctx.workspace.id,
          actorId: ctx.owner.id,
          userId: ctx.member.id,
          role: "superuser" as never,
        },
        db,
      ),
    ).rejects.toBeInstanceOf(WorkspaceError);
  });

  it("非成员操作者被拒（WorkspacePermissionError）", async () => {
    const ctx = await seedWorkspace(db);

    await expect(
      changeMemberRole(
        {
          workspaceId: ctx.workspace.id,
          actorId: ctx.outsider.id,
          userId: ctx.member.id,
          role: "guest",
          projectIds: [ctx.projectA],
        },
        db,
      ),
    ).rejects.toBeInstanceOf(WorkspacePermissionError);

    expect((await getMembership(ctx.workspace.id, ctx.member.id, db))?.role).toBe("member");
  });

  it("校验失败不改变角色与白名单", async () => {
    const ctx = await seedWorkspace(db);
    const [guestMembership] = await db
      .insert(workspaceMemberships)
      .values({ workspaceId: ctx.workspace.id, userId: ctx.outsider.id, role: "guest" })
      .returning();
    await db.insert(workspaceGuestProjects).values({
      membershipId: guestMembership!.id,
      projectId: ctx.projectA,
    });

    // 模拟事务内失败：目标项目 id 合法但不属于本 workspace。
    await expect(
      changeMemberRole(
        {
          workspaceId: ctx.workspace.id,
          actorId: ctx.owner.id,
          userId: ctx.outsider.id,
          role: "guest",
          projectIds: [ctx.projectB, ctx.otherProject],
        },
        db,
      ),
    ).rejects.toMatchObject({ field: "projectIds" });

    expect((await getMembership(ctx.workspace.id, ctx.outsider.id, db))?.role).toBe("guest");
    expect(await whitelistIds(db, guestMembership!.id)).toEqual([ctx.projectA]);
  });
});

describe.skipIf(!hasTestDatabase)("changeMemberRole 并发", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("并发角色变更串行执行：workspace 行锁保证最终状态与串行顺序一致", async () => {
    const ctx = await seedWorkspace(db);
    const secondAdmin = await createUser(db, "admin2");
    await db
      .insert(workspaceMemberships)
      .values({ workspaceId: ctx.workspace.id, userId: secondAdmin.id, role: "admin" });

    const results = await Promise.allSettled([
      changeMemberRole(
        {
          workspaceId: ctx.workspace.id,
          actorId: ctx.owner.id,
          userId: ctx.member.id,
          role: "admin",
        },
        db,
      ),
      changeMemberRole(
        {
          workspaceId: ctx.workspace.id,
          actorId: ctx.admin.id,
          userId: ctx.member.id,
          role: "guest",
          projectIds: [ctx.projectA],
        },
        db,
      ),
    ]);

    // owner 先提升为 admin → admin 的降级被角色边界拒绝；或 admin 先降级为 guest
    // → owner 再提升为 admin 并清空白名单。两种串行顺序最终都是 admin + 空白名单；
    // 无行锁时两者可交错成「guest + 白名单」的越界状态。
    expect((await getMembership(ctx.workspace.id, ctx.member.id, db))?.role).toBe("admin");
    expect(await whitelistIds(db, ctx.memberMembership.id)).toEqual([]);
    expect(
      results.filter((result) => result.status === "fulfilled").length,
    ).toBeGreaterThanOrEqual(1);
  });
});

let testTaskNumberSeq = 1000;
function nextTaskNumber(): number {
  testTaskNumberSeq += 1;
  return testTaskNumberSeq;
}

let testPrefixSeq = 0;
function nextTestPrefix(): string {
  testPrefixSeq += 1;
  return `P${testPrefixSeq.toString(36).toUpperCase().padStart(2, "0")}`;
}
