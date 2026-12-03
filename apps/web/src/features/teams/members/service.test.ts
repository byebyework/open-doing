import { eq, inArray } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { generateUid } from "@open-doing/core/lib/uid";
import type { DbClient } from "@open-doing/core/server/db/client";
import {
  comments,
  notifications,
  projectActivities,
  projectMembers,
  projects,
  subtasks,
  tasks,
  teamInvites,
  teamMemberships,
  teams,
  users,
} from "@open-doing/core/server/db/schema";
import { closeTestDb, setupTestDb } from "@open-doing/core/server/db/testing";

import { TeamPermissionError, getMembership } from "@open-doing/core/features/teams/permissions";
import { createTeam, getTeamBySlug, listMembers } from "@open-doing/core/features/teams/service";
import {
  GovernanceError,
  MemberError,
  dissolveTeam,
  leaveTeam,
  removeMember,
  transferTeam,
} from "./service";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[teams/members/service.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL 执行 `pnpm test`。",
  );
}

async function createUser(db: DbClient, username: string): Promise<{ id: string; uid: string }> {
  const id = crypto.randomUUID();
  const uid = generateUid();
  await db.insert(users).values({ id, uid, username, name: username, email: `${id}@test.local`, displayUsername: username });
  return { id, uid };
}

/**
 * 上下文：owner + admin + member + 外人；member 名下：
 * - 本团队项目内的任务；
 * - 另一团队项目内的任务；
 * - 个人项目任务与零散个人任务（projectId 为空）。
 */
async function seedTeam(db: DbClient) {
  const owner = await createUser(db, "owner");
  const admin = await createUser(db, "admin");
  const member = await createUser(db, "member");
  const outsider = await createUser(db, "outsider");

  const team = await createTeam({ name: "增长突击队" }, owner.id, db);
  await db.insert(teamMemberships).values([
    { teamId: team.id, userId: admin.id, role: "admin" },
    { teamId: team.id, userId: member.id, role: "member" },
  ]);

  const teamProject = { id: crypto.randomUUID() };
  await db
    .insert(projects)
    .values({ id: teamProject.id, teamId: team.id, name: "团队项目", slug: "team-project" });

  // 另一个团队（outsider 创建）及其项目：member 的任务不应被清空。
  const otherTeam = await createTeam({ name: "外部团队" }, outsider.id, db);
  const otherProject = { id: crypto.randomUUID() };
  await db
    .insert(projects)
    .values({ id: otherProject.id, teamId: otherTeam.id, name: "外部项目", slug: "other-project" });

  // 个人项目：同样不应被清空。
  const personalProject = { id: crypto.randomUUID() };
  await db
    .insert(projects)
    .values({
      id: personalProject.id,
      ownerId: member.id,
      name: "个人项目",
      slug: "personal-project",
    });

  const teamTask = { id: crypto.randomUUID() };
  await db.insert(tasks).values({
    id: teamTask.id,
    projectId: teamProject.id,
    spaceType: "team",
    title: "团队任务",
    assigneeId: member.id,
    createdById: owner.id,
  });
  // 同团队项目内其他成员的任务：只清目标成员，不能误伤。
  const peerTask = { id: crypto.randomUUID() };
  await db.insert(tasks).values({
    id: peerTask.id,
    projectId: teamProject.id,
    spaceType: "team",
    title: "管理员任务",
    assigneeId: admin.id,
    createdById: owner.id,
  });
  const otherTeamTask = { id: crypto.randomUUID() };
  await db.insert(tasks).values({
    id: otherTeamTask.id,
    projectId: otherProject.id,
    spaceType: "team",
    title: "外部团队任务",
    assigneeId: member.id,
    createdById: outsider.id,
  });
  const personalTask = { id: crypto.randomUUID() };
  await db.insert(tasks).values({
    id: personalTask.id,
    projectId: personalProject.id,
    spaceType: "personal",
    title: "个人任务",
    assigneeId: member.id,
    createdById: member.id,
  });
  const looseTask = { id: crypto.randomUUID() };
  await db.insert(tasks).values({
    id: looseTask.id,
    projectId: null,
    spaceType: "personal",
    title: "零散个人任务",
    assigneeId: member.id,
    createdById: member.id,
  });

  return {
    owner,
    admin,
    member,
    outsider,
    team,
    otherTeam,
    teamProject: teamProject!,
    teamTask: teamTask!,
    peerTask: peerTask!,
    otherTeamTask: otherTeamTask!,
    personalTask: personalTask!,
    looseTask: looseTask!,
  };
}

/** 按 id 取任务，同时断言任务行仍然存在（退出只清责任人，不删任务）。 */
async function taskById(db: DbClient, id: string) {
  const [row] = await db.select().from(tasks).where(eq(tasks.id, id));
  expect(row).toBeDefined();
  return row!;
}

describe.skipIf(!hasTestDatabase)("成员移除 / 主动退出 service", () => {
  /** 直插项目成员/负责人（本文件原有夹具只造任务，不造项目成员）。 */
  async function staffProject(
    db: DbClient,
    teamId: string,
    projectId: string,
    leadId: string,
    memberIds: string[],
  ): Promise<void> {
    await db
      .update(projects)
      .set({ leadId })
      .where(eq(projects.id, projectId));
    await db
      .insert(projectMembers)
      .values(memberIds.map((userId) => ({ projectId, userId })))
      .onConflictDoNothing();
  }

  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("admin 移除 member：删除成员关系，仅清空本团队项目内其任务责任人", async () => {
    const ctx = await seedTeam(db);

    await removeMember(
      { teamId: ctx.team.id, targetUserId: ctx.member.id, actorId: ctx.admin.id },
      db,
    );

    // 成员关系消失（Review Focus 1）。
    expect(await getMembership(ctx.team.id, ctx.member.id, db)).toBeNull();

    // 本团队项目内其任务仍在、责任人置空。
    const teamTask = await taskById(db, ctx.teamTask.id);
    expect(teamTask).toMatchObject({ title: "团队任务", assigneeId: null });

    // 同团队项目内其他成员的任务不受影响。
    expect((await taskById(db, ctx.peerTask.id)).assigneeId).toBe(ctx.admin.id);

    // 另一团队任务、个人项目任务、零散个人任务均不受影响（Review Focus 2）。
    expect((await taskById(db, ctx.otherTeamTask.id)).assigneeId).toBe(ctx.member.id);
    expect((await taskById(db, ctx.personalTask.id)).assigneeId).toBe(ctx.member.id);
    expect((await taskById(db, ctx.looseTask.id)).assigneeId).toBe(ctx.member.id);

    // 任务数不变：只清责任人，不删除任务。
    const rows = await db
      .select({ id: tasks.id })
      .from(tasks)
      .where(inArray(tasks.id, [ctx.teamTask.id, ctx.peerTask.id]));
    expect(rows).toHaveLength(2);
  });

  it("移除后被移除人 getMembership 为 null；再次移除报「成员不存在或已退出」", async () => {
    const ctx = await seedTeam(db);

    await removeMember(
      { teamId: ctx.team.id, targetUserId: ctx.member.id, actorId: ctx.admin.id },
      db,
    );
    expect(await getMembership(ctx.team.id, ctx.member.id, db)).toBeNull();

    const error = await removeMember(
      { teamId: ctx.team.id, targetUserId: ctx.member.id, actorId: ctx.admin.id },
      db,
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(MemberError);
    expect(error).toMatchObject({ code: "NOT_FOUND", message: "成员不存在或已退出" });
  });

  it("admin 移除 owner 被拒：owner 须先转让（Review Focus 3）", async () => {
    const ctx = await seedTeam(db);

    await expect(
      removeMember(
        { teamId: ctx.team.id, targetUserId: ctx.owner.id, actorId: ctx.admin.id },
        db,
      ),
    ).rejects.toBeInstanceOf(TeamPermissionError);

    // owner 成员关系保持不变。
    expect(await getMembership(ctx.team.id, ctx.owner.id, db)).not.toBeNull();
  });

  it("移除/退出成员：project_members 行删除、其任 lead 的项目 leadId 置空（Review Focus 3）", async () => {
    const ctx = await seedTeam(db);
    // 项目归团队（seedTeam 已建团队项目），成员/负责人由 helper 直插。
    const teamProject = await db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.teamId, ctx.team.id))
      .limit(1);
    const projectId = teamProject[0]!.id;
    await staffProject(db, ctx.team.id, projectId, ctx.member.id, [
      ctx.member.id,
      ctx.admin.id,
    ]);

    await removeMember(
      { teamId: ctx.team.id, targetUserId: ctx.member.id, actorId: ctx.admin.id },
      db,
    );

    // project_members 行被清理，其他成员保留
    const memberRows = await db
      .select()
      .from(projectMembers)
      .where(eq(projectMembers.projectId, projectId));
    expect(memberRows.map((r) => r.userId)).toEqual([ctx.admin.id]);
    // 其任 lead 的项目 leadId 置空
    const updated = await db
      .select({ leadId: projects.leadId })
      .from(projects)
      .where(eq(projects.id, projectId));
    expect(updated[0]!.leadId).toBeNull();
  });

  it("leaveTeam：同样清理 project_members 与 leadId", async () => {
    const ctx = await seedTeam(db);
    const teamProject = await db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.teamId, ctx.team.id))
      .limit(1);
    const projectId = teamProject[0]!.id;
    await staffProject(db, ctx.team.id, projectId, ctx.member.id, [ctx.member.id]);

    await leaveTeam({ teamId: ctx.team.id, actorId: ctx.member.id }, db);

    const memberRows = await db
      .select()
      .from(projectMembers)
      .where(eq(projectMembers.projectId, projectId));
    expect(memberRows).toHaveLength(0);
    const updated = await db
      .select({ leadId: projects.leadId })
      .from(projects)
      .where(eq(projects.id, projectId));
    expect(updated[0]!.leadId).toBeNull();
  });

  it("member 调 removeMember 被拒（Review Focus 5）", async () => {
    const ctx = await seedTeam(db);

    await expect(
      removeMember(
        { teamId: ctx.team.id, targetUserId: ctx.admin.id, actorId: ctx.member.id },
        db,
      ),
    ).rejects.toBeInstanceOf(TeamPermissionError);

    expect(await getMembership(ctx.team.id, ctx.admin.id, db)).not.toBeNull();
    expect(await getMembership(ctx.team.id, ctx.member.id, db)).not.toBeNull();
  });

  it("owner 主动退出被拒：「请先转让团队或解散团队」", async () => {
    const ctx = await seedTeam(db);

    const error = await leaveTeam({ teamId: ctx.team.id, actorId: ctx.owner.id }, db).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(TeamPermissionError);
    expect(error).toHaveProperty("message", "请先转让团队或解散团队");
    expect(await getMembership(ctx.team.id, ctx.owner.id, db)).not.toBeNull();
  });

  it("member 主动退出：成员关系消失，任务处理与移除语义一致", async () => {
    const ctx = await seedTeam(db);

    await leaveTeam({ teamId: ctx.team.id, actorId: ctx.member.id }, db);

    expect(await getMembership(ctx.team.id, ctx.member.id, db)).toBeNull();

    const teamTask = await taskById(db, ctx.teamTask.id);
    expect(teamTask).toMatchObject({ title: "团队任务", assigneeId: null });

    expect((await taskById(db, ctx.peerTask.id)).assigneeId).toBe(ctx.admin.id);
    expect((await taskById(db, ctx.otherTeamTask.id)).assigneeId).toBe(ctx.member.id);
    expect((await taskById(db, ctx.personalTask.id)).assigneeId).toBe(ctx.member.id);
    expect((await taskById(db, ctx.looseTask.id)).assigneeId).toBe(ctx.member.id);
  });

  it("非成员 leaveTeam 被拒（TeamPermissionError）", async () => {
    const ctx = await seedTeam(db);

    await expect(
      leaveTeam({ teamId: ctx.team.id, actorId: ctx.outsider.id }, db),
    ).rejects.toBeInstanceOf(TeamPermissionError);

    // 本团队项目任务责任人不因非法调用而改变。
    expect((await taskById(db, ctx.teamTask.id)).assigneeId).toBe(ctx.member.id);
  });

  it("removeMember 对受影响项目落 members/lead 事件且 actor 是操作者", async () => {
    const ctx = await seedTeam(db);
    // A：member 是负责人兼成员。
    await staffProject(db, ctx.team.id, ctx.teamProject.id, ctx.member.id, [
      ctx.member.id,
      ctx.admin.id,
    ]);
    // B：member 只是普通成员。
    const projectB = { id: crypto.randomUUID() };
    await db
      .insert(projects)
      .values({ id: projectB.id, teamId: ctx.team.id, name: "B", slug: "project-b" });
    await db.insert(projectMembers).values([
      { projectId: projectB.id, userId: ctx.member.id },
      { projectId: projectB.id, userId: ctx.owner.id },
    ]);
    // C：member 未参与 → 零事件。
    const projectC = { id: crypto.randomUUID() };
    await db
      .insert(projects)
      .values({ id: projectC.id, teamId: ctx.team.id, name: "C", slug: "project-c" });
    await db.insert(projectMembers).values([
      { projectId: projectC.id, userId: ctx.owner.id },
      { projectId: projectC.id, userId: ctx.admin.id },
    ]);

    await removeMember(
      { teamId: ctx.team.id, targetUserId: ctx.member.id, actorId: ctx.admin.id },
      db,
    );

    const rowsFor = (projectId: string) =>
      db
        .select()
        .from(projectActivities)
        .where(eq(projectActivities.projectId, projectId));

    const rowsA = await rowsFor(ctx.teamProject.id);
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

    const rowsB = await rowsFor(projectB.id);
    expect(rowsB).toHaveLength(1);
    expect(rowsB[0]).toMatchObject({ type: "members", actorId: ctx.admin.id });

    expect(await rowsFor(projectC.id)).toHaveLength(0);
  });

  it("leaveTeam 事件 actor 是退出者本人，未参与的项目零事件", async () => {
    const ctx = await seedTeam(db);
    await staffProject(db, ctx.team.id, ctx.teamProject.id, ctx.member.id, [
      ctx.member.id,
      ctx.owner.id,
    ]);
    const untouched = { id: crypto.randomUUID() };
    await db
      .insert(projects)
      .values({ id: untouched.id, teamId: ctx.team.id, name: "D", slug: "project-d" });
    await db.insert(projectMembers).values([
      { projectId: untouched.id, userId: ctx.owner.id },
      { projectId: untouched.id, userId: ctx.admin.id },
    ]);

    await leaveTeam({ teamId: ctx.team.id, actorId: ctx.member.id }, db);

    const rows = await db
      .select()
      .from(projectActivities)
      .where(eq(projectActivities.projectId, ctx.teamProject.id));
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.actorId === ctx.member.id)).toBe(true);

    const untouchedRows = await db
      .select()
      .from(projectActivities)
      .where(eq(projectActivities.projectId, untouched.id));
    expect(untouchedRows).toHaveLength(0);
  });

  it("目标未参与任何项目成员时 removeMember 零事件", async () => {
    const ctx = await seedTeam(db);

    await removeMember(
      { teamId: ctx.team.id, targetUserId: ctx.member.id, actorId: ctx.admin.id },
      db,
    );

    const rows = await db
      .select()
      .from(projectActivities)
      .where(eq(projectActivities.projectId, ctx.teamProject.id));
    expect(rows).toHaveLength(0);
  });
});

/**
 * 解散级联上下文：团队下挂齐 projects/tasks/subtasks/comments/
 * team_invites/team_memberships/notifications 七类关联行。
 */
async function seedDissolvableTeam(db: DbClient) {
  const owner = await createUser(db, "dissolve-owner");
  const admin = await createUser(db, "dissolve-admin");
  const member = await createUser(db, "dissolve-member");
  const outsider = await createUser(db, "dissolve-outsider");

  const team = await createTeam({ name: "待解散团队" }, owner.id, db);
  await db.insert(teamMemberships).values([
    { teamId: team.id, userId: admin.id, role: "admin" },
    { teamId: team.id, userId: member.id, role: "member" },
  ]);

  const project = { id: crypto.randomUUID() };
  await db
    .insert(projects)
    .values({ id: project.id, teamId: team.id, name: "待删项目", slug: "dissolve-project" });
  const task = { id: crypto.randomUUID() };
  await db.insert(tasks).values({
    id: task.id,
    projectId: project.id,
    spaceType: "team",
    title: "待删任务",
    assigneeId: member.id,
    createdById: owner.id,
  });
  const subtask = { id: crypto.randomUUID() };
  await db.insert(subtasks).values({ id: subtask.id, taskId: task.id, title: "待删子任务" });
  const comment = { id: crypto.randomUUID() };
  await db
    .insert(comments)
    .values({ id: comment.id, taskId: task.id, authorId: member.id, content: "待删评论" });
  const invite = { id: crypto.randomUUID() };
  await db
    .insert(teamInvites)
    .values({ id: invite.id, teamId: team.id, inviteeId: outsider.id, invitedById: owner.id });
  const notification = { id: crypto.randomUUID() };
  await db.insert(notifications).values({
    id: notification.id,
    userId: outsider.id,
    type: "team_invite",
    teamId: team.id,
    projectId: project.id,
    taskId: task.id,
    actorId: owner.id,
  });

  return {
    owner,
    admin,
    member,
    outsider,
    team,
    project: project!,
    task: task!,
    subtask: subtask!,
    comment: comment!,
    invite: invite!,
    notification: notification!,
  };
}

describe.skipIf(!hasTestDatabase)("转让 / 解散 service", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("owner 转让给 admin：owner_id 变更、角色互换，团队恰一个 owner（Review Focus 3）", async () => {
    const ctx = await seedTeam(db);

    await transferTeam(
      { teamId: ctx.team.id, targetUserId: ctx.admin.id, actorId: ctx.owner.id },
      db,
    );

    const team = await getTeamBySlug(ctx.team.slug, db);
    expect(team!.ownerId).toBe(ctx.admin.id);

    expect(await getMembership(ctx.team.id, ctx.admin.id, db)).toMatchObject({ role: "owner" });
    expect(await getMembership(ctx.team.id, ctx.owner.id, db)).toMatchObject({ role: "admin" });

    const members = await listMembers(ctx.team.id, db);
    expect(members.filter((m) => m.membership.role === "owner")).toHaveLength(1);
    expect(members.find((m) => m.user.id === ctx.admin.id)!.membership.role).toBe("owner");
    // member 角色不受影响。
    expect(await getMembership(ctx.team.id, ctx.member.id, db)).toMatchObject({ role: "member" });
  });

  it("admin / member 调 transferTeam 被拒（TeamPermissionError）", async () => {
    const ctx = await seedTeam(db);

    await expect(
      transferTeam(
        { teamId: ctx.team.id, targetUserId: ctx.member.id, actorId: ctx.admin.id },
        db,
      ),
    ).rejects.toBeInstanceOf(TeamPermissionError);

    await expect(
      transferTeam(
        { teamId: ctx.team.id, targetUserId: ctx.admin.id, actorId: ctx.member.id },
        db,
      ),
    ).rejects.toBeInstanceOf(TeamPermissionError);

    // 拒绝后 owner 与角色均不变。
    expect((await getTeamBySlug(ctx.team.slug, db))!.ownerId).toBe(ctx.owner.id);
    expect(await getMembership(ctx.team.id, ctx.owner.id, db)).toMatchObject({ role: "owner" });
    expect(await getMembership(ctx.team.id, ctx.admin.id, db)).toMatchObject({ role: "admin" });
  });

  it("转让给非成员 → 领域错误，团队状态不变", async () => {
    const ctx = await seedTeam(db);

    const error = await transferTeam(
      { teamId: ctx.team.id, targetUserId: ctx.outsider.id, actorId: ctx.owner.id },
      db,
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(GovernanceError);
    expect(error).toMatchObject({ code: "TARGET_NOT_MEMBER", message: "目标用户不是团队成员" });

    expect((await getTeamBySlug(ctx.team.slug, db))!.ownerId).toBe(ctx.owner.id);
    expect(await getMembership(ctx.team.id, ctx.owner.id, db)).toMatchObject({ role: "owner" });
  });

  it("转让给自己被拒，避免团队失去 owner", async () => {
    const ctx = await seedTeam(db);

    const error = await transferTeam(
      { teamId: ctx.team.id, targetUserId: ctx.owner.id, actorId: ctx.owner.id },
      db,
    ).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(GovernanceError);
    expect(error).toMatchObject({ code: "SELF_TRANSFER", message: "不能转让给自己" });

    const members = await listMembers(ctx.team.id, db);
    expect(members.filter((m) => m.membership.role === "owner")).toHaveLength(1);
    expect((await getTeamBySlug(ctx.team.slug, db))!.ownerId).toBe(ctx.owner.id);
  });

  it("admin / member 调 dissolveTeam 被拒（Review Focus 5）", async () => {
    const ctx = await seedDissolvableTeam(db);

    await expect(
      dissolveTeam({ teamId: ctx.team.id, actorId: ctx.admin.id }, db),
    ).rejects.toBeInstanceOf(TeamPermissionError);
    await expect(
      dissolveTeam({ teamId: ctx.team.id, actorId: ctx.member.id }, db),
    ).rejects.toBeInstanceOf(TeamPermissionError);

    // 团队与关联数据均未删除。
    expect(await getTeamBySlug(ctx.team.slug, db)).not.toBeNull();
    expect(
      await db.select({ id: teams.id }).from(teams).where(eq(teams.id, ctx.team.id)),
    ).toHaveLength(1);
  });

  it("owner 解散：teams 行删除，七类关联行全部级联消失（Review Focus 4）", async () => {
    const ctx = await seedDissolvableTeam(db);

    await dissolveTeam({ teamId: ctx.team.id, actorId: ctx.owner.id }, db);

    // 团队本身。
    expect(await getTeamBySlug(ctx.team.slug, db)).toBeNull();
    expect(
      await db.select({ id: teams.id }).from(teams).where(eq(teams.id, ctx.team.id)),
    ).toHaveLength(0);

    // projects / team_memberships / team_invites / notifications 直接按 team_id。
    expect(
      await db.select({ id: projects.id }).from(projects).where(eq(projects.teamId, ctx.team.id)),
    ).toHaveLength(0);
    expect(
      await db
        .select({ id: teamMemberships.id })
        .from(teamMemberships)
        .where(eq(teamMemberships.teamId, ctx.team.id)),
    ).toHaveLength(0);
    expect(
      await db
        .select({ id: teamInvites.id })
        .from(teamInvites)
        .where(eq(teamInvites.teamId, ctx.team.id)),
    ).toHaveLength(0);
    expect(
      await db
        .select({ id: notifications.id })
        .from(notifications)
        .where(eq(notifications.teamId, ctx.team.id)),
    ).toHaveLength(0);

    // tasks / subtasks / comments 沿 project -> task 级联。
    expect(
      await db.select({ id: tasks.id }).from(tasks).where(eq(tasks.projectId, ctx.project.id)),
    ).toHaveLength(0);
    expect(
      await db.select({ id: subtasks.id }).from(subtasks).where(eq(subtasks.taskId, ctx.task.id)),
    ).toHaveLength(0);
    expect(
      await db.select({ id: comments.id }).from(comments).where(eq(comments.taskId, ctx.task.id)),
    ).toHaveLength(0);
  });

  it("解散后再调 transfer / dissolve → 团队不存在错误", async () => {
    const ctx = await seedDissolvableTeam(db);
    await dissolveTeam({ teamId: ctx.team.id, actorId: ctx.owner.id }, db);

    const transferError = await transferTeam(
      { teamId: ctx.team.id, targetUserId: ctx.admin.id, actorId: ctx.owner.id },
      db,
    ).catch((caught: unknown) => caught);

    expect(transferError).toBeInstanceOf(GovernanceError);
    expect(transferError).toMatchObject({ code: "TEAM_NOT_FOUND", message: "团队不存在" });

    const dissolveError = await dissolveTeam(
      { teamId: ctx.team.id, actorId: ctx.owner.id },
      db,
    ).catch((caught: unknown) => caught);

    expect(dissolveError).toBeInstanceOf(GovernanceError);
    expect(dissolveError).toMatchObject({ code: "TEAM_NOT_FOUND", message: "团队不存在" });
  });
});
