import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { generateUid } from "@open-doing/core/lib/uid";
import type { DbClient } from "@open-doing/core/server/db/client";
import {
  projectActivities,
  projectMembers,
  projects,
  tasks,
  users,
  workspaceGuestProjects,
  workspaceMemberships,
} from "@open-doing/core/server/db/schema";
import { closeTestDb, setupTestDb } from "@open-doing/core/server/db/testing";

import { WorkspacePermissionError, getMembership } from "@open-doing/core/features/workspaces/permissions";
import { createWorkspace } from "@open-doing/core/features/workspaces/service";

import { MemberError, WorkspacePolicyError, leaveWorkspace, removeMember } from "./service";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[workspaces/members/service.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL 执行 `pnpm test`。",
  );
}

async function createUser(
  db: DbClient,
  username: string,
  nickname: string | null = null,
): Promise<{ id: string; uid: string }> {
  const id = crypto.randomUUID();
  const uid = generateUid();
  await db.insert(users).values({
    id,
    uid,
    username,
    name: nickname ?? username,
    email: `${id}@test.local`,
    displayUsername: username,
  });
  return { id, uid };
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
  const guest = await createUser(db, "guest");
  const outsider = await createUser(db, "outsider");

  const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: "增长突击队" }, owner.id, db);
  await db.insert(workspaceMemberships).values([
    { workspaceId: workspace.id, userId: admin.id, role: "admin" },
    { workspaceId: workspace.id, userId: member.id, role: "member" },
    { workspaceId: workspace.id, userId: guest.id, role: "guest" },
  ]);

  const projectA = await createProject(db, workspace.id, "project-a");
  const projectB = await createProject(db, workspace.id, "project-b");
  const projectC = await createProject(db, workspace.id, "project-c");

  const otherWorkspace = await createWorkspace({ prefix: nextTestPrefix(), name: "外部工作空间" }, outsider.id, db);
  const otherProject = await createProject(db, otherWorkspace.id, "other-project");

  const taskA = await createTask(db, {
    workspaceId: workspace.id,
    projectId: projectA,
    title: "工作空间任务",
    assigneeId: member.id,
    createdById: owner.id,
  });
  const looseTask = await createTask(db, {
    workspaceId: workspace.id,
    projectId: null,
    title: "零散工作空间任务",
    assigneeId: member.id,
    createdById: owner.id,
  });
  const peerTask = await createTask(db, {
    workspaceId: workspace.id,
    projectId: projectA,
    title: "管理员任务",
    assigneeId: admin.id,
    createdById: owner.id,
  });
  const otherTask = await createTask(db, {
    workspaceId: otherWorkspace.id,
    projectId: otherProject,
    title: "外部工作空间任务",
    assigneeId: member.id,
    createdById: outsider.id,
  });

  return {
    owner,
    admin,
    member,
    guest,
    outsider,
    workspace,
    otherWorkspace,
    projectA,
    projectB,
    projectC,
    otherProject,
    taskA,
    looseTask,
    peerTask,
    otherTask,
  };
}

async function taskById(db: DbClient, id: string) {
  const [row] = await db.select().from(tasks).where(eq(tasks.id, id));
  expect(row).toBeDefined();
  return row!;
}

async function whitelistOfUser(db: DbClient, workspaceId: string, userId: string): Promise<string[]> {
  const rows = await db
    .select({ projectId: workspaceGuestProjects.projectId })
    .from(workspaceGuestProjects)
    .innerJoin(
      workspaceMemberships,
      eq(workspaceGuestProjects.membershipId, workspaceMemberships.id),
    )
    .where(
      and(
        eq(workspaceMemberships.workspaceId, workspaceId),
        eq(workspaceMemberships.userId, userId),
      ),
    );
  return rows.map((row) => row.projectId).sort();
}

describe.skipIf(!hasTestDatabase)("成员移除 / 主动退出 service", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("admin 移除 member：删除成员关系，清空本工作空间内其任务责任人、项目成员与负责人", async () => {
    const ctx = await seedWorkspace(db);
    await db.insert(projectMembers).values([
      { projectId: ctx.projectA, userId: ctx.member.id },
      { projectId: ctx.projectA, userId: ctx.admin.id },
      { projectId: ctx.projectB, userId: ctx.member.id },
      { projectId: ctx.projectC, userId: ctx.owner.id },
      { projectId: ctx.otherProject, userId: ctx.member.id },
    ]);
    await db.update(projects).set({ leadId: ctx.member.id }).where(eq(projects.id, ctx.projectA));
    await db.update(projects).set({ leadId: ctx.member.id }).where(eq(projects.id, ctx.otherProject));

    await removeMember(
      { workspaceId: ctx.workspace.id, targetUserId: ctx.member.id, actorId: ctx.admin.id },
      db,
    );

    expect(await getMembership(ctx.workspace.id, ctx.member.id, db)).toBeNull();

    expect((await taskById(db, ctx.taskA)).assigneeId).toBeNull();
    expect((await taskById(db, ctx.looseTask)).assigneeId).toBeNull();
    expect((await taskById(db, ctx.peerTask)).assigneeId).toBe(ctx.admin.id);
    expect((await taskById(db, ctx.otherTask)).assigneeId).toBe(ctx.member.id);

    const memberRows = await db.select().from(projectMembers);
    expect(memberRows.filter((row) => row.userId === ctx.member.id).map((row) => row.projectId)).toEqual([
      ctx.otherProject,
    ]);
    expect(memberRows.filter((row) => row.projectId === ctx.projectA).map((row) => row.userId)).toEqual([
      ctx.admin.id,
    ]);

    const projectRows = await db.select().from(projects);
    expect(projectRows.find((row) => row.id === ctx.projectA)?.leadId).toBeNull();
    expect(projectRows.find((row) => row.id === ctx.otherProject)?.leadId).toBe(ctx.member.id);
  });

  it("移除 guest：级联清除 workspace_guest_projects 行", async () => {
    const ctx = await seedWorkspace(db);
    const guestMembership = await getMembership(ctx.workspace.id, ctx.guest.id, db);
    await db.insert(workspaceGuestProjects).values({
      membershipId: guestMembership!.id,
      projectId: ctx.projectA,
    });

    await removeMember(
      { workspaceId: ctx.workspace.id, targetUserId: ctx.guest.id, actorId: ctx.owner.id },
      db,
    );

    expect(await getMembership(ctx.workspace.id, ctx.guest.id, db)).toBeNull();
    expect(await whitelistOfUser(db, ctx.workspace.id, ctx.guest.id)).toEqual([]);
  });

  it("重复移除报「成员不存在或已退出」", async () => {
    const ctx = await seedWorkspace(db);
    await removeMember(
      { workspaceId: ctx.workspace.id, targetUserId: ctx.member.id, actorId: ctx.admin.id },
      db,
    );

    const error = await removeMember(
      { workspaceId: ctx.workspace.id, targetUserId: ctx.member.id, actorId: ctx.admin.id },
      db,
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(MemberError);
    expect(error).toMatchObject({ code: "NOT_FOUND", i18n: { key: "memberNotFound" } });
  });

  it("admin 移除 owner 被拒：owner 须先转让", async () => {
    const ctx = await seedWorkspace(db);

    const error = await removeMember(
      { workspaceId: ctx.workspace.id, targetUserId: ctx.owner.id, actorId: ctx.admin.id },
      db,
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(WorkspacePolicyError);
    expect(error).toBeInstanceOf(WorkspacePermissionError);
    expect(error).toMatchObject({ i18n: { key: "removeOwnerFirst" } });
    expect(await getMembership(ctx.workspace.id, ctx.owner.id, db)).not.toBeNull();
  });

  it("admin 移除其他 admin 被拒：只有 owner 能撤销 admin；owner 可移除 admin", async () => {
    const ctx = await seedWorkspace(db);
    const secondAdmin = await createUser(db, "admin2");
    await db.insert(workspaceMemberships).values({
      workspaceId: ctx.workspace.id,
      userId: secondAdmin.id,
      role: "admin",
    });

    await expect(
      removeMember(
        { workspaceId: ctx.workspace.id, targetUserId: secondAdmin.id, actorId: ctx.admin.id },
        db,
      ),
    ).rejects.toBeInstanceOf(WorkspacePermissionError);
    expect(await getMembership(ctx.workspace.id, secondAdmin.id, db)).toMatchObject({
      role: "admin",
    });

    await removeMember(
      { workspaceId: ctx.workspace.id, targetUserId: secondAdmin.id, actorId: ctx.owner.id },
      db,
    );
    expect(await getMembership(ctx.workspace.id, secondAdmin.id, db)).toBeNull();
  });

  it("member 调 removeMember 被拒", async () => {
    const ctx = await seedWorkspace(db);

    await expect(
      removeMember(
        { workspaceId: ctx.workspace.id, targetUserId: ctx.admin.id, actorId: ctx.member.id },
        db,
      ),
    ).rejects.toBeInstanceOf(WorkspacePermissionError);

    expect(await getMembership(ctx.workspace.id, ctx.admin.id, db)).not.toBeNull();
  });

  it("owner 主动退出被拒：须先转让或解散", async () => {
    const ctx = await seedWorkspace(db);

    const error = await leaveWorkspace(
      { workspaceId: ctx.workspace.id, actorId: ctx.owner.id },
      db,
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(WorkspacePolicyError);
    expect(error).toMatchObject({ i18n: { key: "leaveOwnerFirst" } });
    expect(await getMembership(ctx.workspace.id, ctx.owner.id, db)).not.toBeNull();
  });

  it("member 主动退出：成员关系消失，清理语义与移除一致", async () => {
    const ctx = await seedWorkspace(db);
    await db.insert(projectMembers).values([
      { projectId: ctx.projectA, userId: ctx.member.id },
      { projectId: ctx.projectA, userId: ctx.admin.id },
    ]);
    await db.update(projects).set({ leadId: ctx.member.id }).where(eq(projects.id, ctx.projectA));

    await leaveWorkspace({ workspaceId: ctx.workspace.id, actorId: ctx.member.id }, db);

    expect(await getMembership(ctx.workspace.id, ctx.member.id, db)).toBeNull();
    expect((await taskById(db, ctx.taskA)).assigneeId).toBeNull();
    expect((await taskById(db, ctx.looseTask)).assigneeId).toBeNull();
    expect((await taskById(db, ctx.peerTask)).assigneeId).toBe(ctx.admin.id);
    expect((await taskById(db, ctx.otherTask)).assigneeId).toBe(ctx.member.id);

    const projectMemberRows = await db
      .select()
      .from(projectMembers)
      .where(eq(projectMembers.projectId, ctx.projectA));
    expect(projectMemberRows.map((row) => row.userId)).toEqual([ctx.admin.id]);

    const [projectA] = await db.select().from(projects).where(eq(projects.id, ctx.projectA));
    expect(projectA!.leadId).toBeNull();
  });

  it("guest 主动退出：级联清除白名单", async () => {
    const ctx = await seedWorkspace(db);
    const guestMembership = await getMembership(ctx.workspace.id, ctx.guest.id, db);
    await db.insert(workspaceGuestProjects).values({
      membershipId: guestMembership!.id,
      projectId: ctx.projectA,
    });

    await leaveWorkspace({ workspaceId: ctx.workspace.id, actorId: ctx.guest.id }, db);

    expect(await getMembership(ctx.workspace.id, ctx.guest.id, db)).toBeNull();
    expect(await whitelistOfUser(db, ctx.workspace.id, ctx.guest.id)).toEqual([]);
  });

  it("非成员 leaveWorkspace 被拒，任务责任人不因非法调用改变", async () => {
    const ctx = await seedWorkspace(db);

    await expect(
      leaveWorkspace({ workspaceId: ctx.workspace.id, actorId: ctx.outsider.id }, db),
    ).rejects.toBeInstanceOf(WorkspacePermissionError);

    expect((await taskById(db, ctx.taskA)).assigneeId).toBe(ctx.member.id);
  });

  it("removeMember 对受影响项目落 members/lead 事件且 actor 是操作者", async () => {
    const ctx = await seedWorkspace(db);
    await db.insert(projectMembers).values([
      { projectId: ctx.projectA, userId: ctx.member.id },
      { projectId: ctx.projectA, userId: ctx.admin.id },
      { projectId: ctx.projectB, userId: ctx.member.id },
      { projectId: ctx.projectB, userId: ctx.owner.id },
    ]);
    await db.update(projects).set({ leadId: ctx.member.id }).where(eq(projects.id, ctx.projectA));

    await removeMember(
      { workspaceId: ctx.workspace.id, targetUserId: ctx.member.id, actorId: ctx.admin.id },
      db,
    );

    const rowsA = await db
      .select()
      .from(projectActivities)
      .where(eq(projectActivities.projectId, ctx.projectA));
    expect(rowsA).toHaveLength(2);
    expect(rowsA.every((row) => row.actorId === ctx.admin.id)).toBe(true);
    expect(rowsA.find((row) => row.type === "lead")?.payload).toEqual({
      kind: "scalar",
      from: "member",
      to: null,
    });
    expect(rowsA.find((row) => row.type === "members")?.payload).toEqual({
      kind: "refs",
      from: [
        { id: ctx.admin.id, name: "admin" },
        { id: ctx.member.id, name: "member" },
      ],
      to: [{ id: ctx.admin.id, name: "admin" }],
    });

    const rowsB = await db
      .select()
      .from(projectActivities)
      .where(eq(projectActivities.projectId, ctx.projectB));
    expect(rowsB).toHaveLength(1);
    expect(rowsB[0]).toMatchObject({ type: "members", actorId: ctx.admin.id });

    const rowsC = await db
      .select()
      .from(projectActivities)
      .where(eq(projectActivities.projectId, ctx.projectC));
    expect(rowsC).toHaveLength(0);
  });

  it("leaveWorkspace 事件 actor 是退出者本人，未参与的项目零事件", async () => {
    const ctx = await seedWorkspace(db);
    await db.insert(projectMembers).values([
      { projectId: ctx.projectA, userId: ctx.member.id },
      { projectId: ctx.projectA, userId: ctx.owner.id },
    ]);
    await db.update(projects).set({ leadId: ctx.member.id }).where(eq(projects.id, ctx.projectA));

    await leaveWorkspace({ workspaceId: ctx.workspace.id, actorId: ctx.member.id }, db);

    const rows = await db
      .select()
      .from(projectActivities)
      .where(eq(projectActivities.projectId, ctx.projectA));
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.actorId === ctx.member.id)).toBe(true);

    const untouchedRows = await db
      .select()
      .from(projectActivities)
      .where(eq(projectActivities.projectId, ctx.projectC));
    expect(untouchedRows).toHaveLength(0);
  });

  it("目标未参与任何项目时 removeMember 零事件", async () => {
    const ctx = await seedWorkspace(db);

    await removeMember(
      { workspaceId: ctx.workspace.id, targetUserId: ctx.member.id, actorId: ctx.admin.id },
      db,
    );

    const rows = await db.select().from(projectActivities);
    expect(rows).toHaveLength(0);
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
