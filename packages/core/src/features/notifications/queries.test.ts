import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { generateJoinCode } from "../../lib/join-code";
import { generateUid } from "../../lib/uid";
import type { DbClient } from "../../server/db/client";
import {
  notifications,
  projects,
  tasks,
  users,
  workspaceMemberships,
  workspaces,
} from "../../server/db/schema";
import { closeTestDb, setupTestDb } from "../../server/db/testing";

import {
  buildNotificationHref,
  getUnreadNotificationCount,
  listNotifications,
  markAllNotificationsRead,
  markNotificationRead,
  markTeamInviteNotificationsRead,
} from "./queries";
import { createNotification } from "./service";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[notifications/queries.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL 执行 `pnpm test`。",
  );
}

async function createUser(
  db: DbClient,
  username: string,
  nickname: string | null = null,
) {
  const id = crypto.randomUUID();
  const uid = generateUid();
  await db
    .insert(users)
    .values({ id, uid, username, name: nickname ?? username, email: `${id}@test.local`, displayUsername: username });
  return { id, uid, username, nickname };
}

/** 造数上下文：owner + member、一个工作空间（含项目 / 任务），以及 member 的零散任务。 */
async function seed(db: DbClient) {
  // 触发者带昵称：通知读模型应解析出展示名（昵称优先）。
  const owner = await createUser(db, "owner", "周牧");
  const member = await createUser(db, "member");

  const workspace = { id: crypto.randomUUID(), slug: "growth-squad" };
  await db.insert(workspaces).values({
    id: workspace.id,
    name: "增长突击队",
    slug: workspace.slug,
    prefix: "GROW",
    ownerId: owner.id,
    joinCode: generateJoinCode(),
  });
  await db.insert(workspaceMemberships).values([
    { workspaceId: workspace.id, userId: owner.id, role: "owner" },
    { workspaceId: workspace.id, userId: member.id, role: "member" },
  ]);
  await db
    .update(users)
    .set({ defaultWorkspaceId: workspace.id })
    .where(eq(users.id, member.id));

  const workspaceProject = { id: crypto.randomUUID() };
  await db.insert(projects).values({
    id: workspaceProject.id,
    workspaceId: workspace.id,
    name: "官网改版",
    slug: "website-revamp",
  });
  const projectTask = { id: crypto.randomUUID(), number: nextTaskNumber() };
  await db.insert(tasks).values({
    id: projectTask.id,
    workspaceId: workspace.id,
    number: projectTask.number,
    projectId: workspaceProject.id,
    title: "上线落地页",
    createdById: owner.id,
    assigneeId: member.id,
  });
  const looseTask = { id: crypto.randomUUID(), number: nextTaskNumber() };
  await db.insert(tasks).values({
    id: looseTask.id,
    workspaceId: workspace.id,
    number: looseTask.number,
    title: "写周报",
    createdById: member.id,
    assigneeId: member.id,
  });

  return { owner, member, workspace, workspaceProject, projectTask, looseTask };
}

describe.skipIf(!hasTestDatabase)("通知查询与已读 service", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("createNotification 未传 workspaceId 时回填用户默认工作空间", async () => {
    const { member, workspace, looseTask } = await seed(db);
    await createNotification(
      { userId: member.id, type: "task_overdue", taskId: looseTask.id },
      db,
    );

    const [row] = await db
      .select()
      .from(notifications)
      .where(eq(notifications.taskId, looseTask.id));
    expect(row?.workspaceId).toBe(workspace.id);
  });

  it("getUnreadNotificationCount 只统计本人未读条数", async () => {
    const { owner, member, workspace, workspaceProject, projectTask, looseTask } =
      await seed(db);

    await createNotification(
      { userId: member.id, type: "team_invite", workspaceId: workspace.id, actorId: owner.id },
      db,
    );
    await createNotification(
      {
        userId: member.id,
        type: "task_assigned",
        workspaceId: workspace.id,
        projectId: workspaceProject.id,
        taskId: projectTask.id,
        actorId: owner.id,
      },
      db,
    );
    await createNotification(
      { userId: member.id, type: "task_due_soon", taskId: looseTask.id, read: true },
      db,
    );
    await createNotification(
      { userId: owner.id, type: "team_invite", workspaceId: workspace.id, actorId: member.id },
      db,
    );

    expect(await getUnreadNotificationCount(member.id, db)).toBe(2);
    expect(await getUnreadNotificationCount(owner.id, db)).toBe(1);
  });

  it("listNotifications 按 createdAt 降序并受 limit 限制", async () => {
    const { owner, member, looseTask } = await seed(db);
    const base = new Date("2026-10-01T00:00:00Z").getTime();

    // 显式写入 createdAt，保证排序断言稳定。
    await db.insert(notifications).values([
      {
        userId: member.id,
        type: "task_overdue",
        taskId: looseTask.id,
        createdAt: new Date(base + 1000),
      },
      {
        userId: member.id,
        type: "task_commented",
        taskId: looseTask.id,
        createdAt: new Date(base + 2000),
      },
      {
        userId: member.id,
        type: "task_changed_by_admin",
        taskId: looseTask.id,
        createdAt: new Date(base + 3000),
      },
      {
        userId: owner.id,
        type: "task_overdue",
        taskId: looseTask.id,
        createdAt: new Date(base + 4000),
      },
    ]);

    const limited = await listNotifications({ userId: member.id, limit: 2 }, db);
    expect(limited.map((item) => item.type)).toEqual(["task_changed_by_admin", "task_commented"]);
    expect(limited.map((item) => item.id)).toHaveLength(2);

    const all = await listNotifications({ userId: member.id }, db);
    expect(all.map((item) => item.type)).toEqual([
      "task_changed_by_admin",
      "task_commented",
      "task_overdue",
    ]);
  });

  it("listNotifications：team_invite 条目带 /invites、工作空间名与触发者展示名", async () => {
    const { owner, member, workspace } = await seed(db);
    await createNotification(
      { userId: member.id, type: "team_invite", workspaceId: workspace.id, actorId: owner.id },
      db,
    );

    const [item] = await listNotifications({ userId: member.id }, db);

    expect(item).toMatchObject({
      type: "team_invite",
      read: false,
      actorName: "周牧",
      workspaceName: "增长突击队",
      taskTitle: null,
      href: "/invites",
    });
    expect(new Date(item!.createdAt).toISOString()).toBe(item!.createdAt);
  });

  it("listNotifications：任务通知链接按工作空间 slug 构造，零散任务也归工作空间", async () => {
    const { owner, member, workspace, workspaceProject, projectTask, looseTask } =
      await seed(db);

    await createNotification(
      {
        userId: member.id,
        type: "task_assigned",
        workspaceId: workspace.id,
        projectId: workspaceProject.id,
        taskId: projectTask.id,
        actorId: owner.id,
      },
      db,
    );
    // 系统产生（cron）通知没有 actorId，且未显式传 workspaceId。
    await createNotification({ userId: member.id, type: "task_overdue", taskId: looseTask.id }, db);

    const items = await listNotifications({ userId: member.id }, db);
    const byType = new Map(items.map((item) => [item.type, item]));

    expect(byType.get("task_assigned")).toMatchObject({
      actorName: "周牧",
      workspaceName: "增长突击队",
      taskTitle: "上线落地页",
      href: `/space/${workspace.slug}/tasks/GROW-${projectTask.number}`,
    });
    expect(byType.get("task_overdue")).toMatchObject({
      actorName: null,
      workspaceName: "增长突击队",
      taskTitle: "写周报",
      href: `/space/${workspace.slug}/tasks/GROW-${looseTask.number}`,
    });
  });

  it("listNotifications：通知行缺 workspaceId 时按任务所属工作空间回落", async () => {
    const { member, workspace, looseTask } = await seed(db);
    await db.insert(notifications).values({
      userId: member.id,
      type: "task_overdue",
      workspaceId: null,
      taskId: looseTask.id,
    });

    const [item] = await listNotifications({ userId: member.id }, db);
    expect(item).toMatchObject({
      workspaceName: "增长突击队",
      taskTitle: "写周报",
      href: `/space/${workspace.slug}/tasks/GROW-${looseTask.number}`,
    });
  });

  it("markNotificationRead：本人置已读返回 true；他人 / 不存在返回 false 且不落库", async () => {
    const { owner, member, workspace } = await seed(db);
    await createNotification(
      { userId: member.id, type: "team_invite", workspaceId: workspace.id, actorId: owner.id },
      db,
    );
    await createNotification(
      { userId: owner.id, type: "team_invite", workspaceId: workspace.id, actorId: member.id },
      db,
    );

    const [mine] = await db
      .select()
      .from(notifications)
      .where(and(eq(notifications.userId, member.id), eq(notifications.type, "team_invite")));
    const [others] = await db
      .select()
      .from(notifications)
      .where(and(eq(notifications.userId, owner.id), eq(notifications.type, "team_invite")));

    expect(await markNotificationRead({ userId: member.id, notificationId: mine!.id }, db)).toBe(true);
    const [readRow] = await db.select().from(notifications).where(eq(notifications.id, mine!.id));
    expect(readRow!.read).toBe(true);

    expect(await markNotificationRead({ userId: member.id, notificationId: others!.id }, db)).toBe(false);
    const [untouched] = await db.select().from(notifications).where(eq(notifications.id, others!.id));
    expect(untouched!.read).toBe(false);

    expect(
      await markNotificationRead({ userId: member.id, notificationId: crypto.randomUUID() }, db),
    ).toBe(false);
  });

  it("markAllNotificationsRead：只动本人并返回条数，二次调用返回 0", async () => {
    const { owner, member, workspace, looseTask } = await seed(db);
    await createNotification(
      { userId: member.id, type: "team_invite", workspaceId: workspace.id, actorId: owner.id },
      db,
    );
    await createNotification({ userId: member.id, type: "task_overdue", taskId: looseTask.id }, db);
    await createNotification(
      { userId: owner.id, type: "team_invite", workspaceId: workspace.id, actorId: member.id },
      db,
    );

    expect(await markAllNotificationsRead(member.id, db)).toBe(2);
    expect(await getUnreadNotificationCount(member.id, db)).toBe(0);
    expect(await getUnreadNotificationCount(owner.id, db)).toBe(1);

    expect(await markAllNotificationsRead(member.id, db)).toBe(0);
  });

  it("markTeamInviteNotificationsRead：只置指定工作空间的邀请通知为已读", async () => {
    const { owner, member, workspace, looseTask } = await seed(db);
    const otherWorkspace = { id: crypto.randomUUID() };
    await db.insert(workspaces).values({
      id: otherWorkspace.id,
      name: "效率工程部",
      slug: "efficiency-lab",
      prefix: "EFFI",
      ownerId: owner.id,
      joinCode: generateJoinCode(),
    });

    await createNotification(
      { userId: member.id, type: "team_invite", workspaceId: workspace.id, actorId: owner.id },
      db,
    );
    await createNotification(
      { userId: member.id, type: "team_invite", workspaceId: otherWorkspace.id, actorId: owner.id },
      db,
    );
    await createNotification({ userId: member.id, type: "task_overdue", taskId: looseTask.id }, db);

    await markTeamInviteNotificationsRead({ userId: member.id, workspaceId: workspace.id }, db);

    const rows = await db.select().from(notifications).where(eq(notifications.userId, member.id));
    expect(
      rows.find((row) => row.type === "team_invite" && row.workspaceId === workspace.id)?.read,
    ).toBe(true);
    expect(
      rows.find((row) => row.type === "team_invite" && row.workspaceId === otherWorkspace.id)?.read,
    ).toBe(false);
    expect(rows.find((row) => row.type === "task_overdue")?.read).toBe(false);
  });
});

describe("buildNotificationHref", () => {
  const cases: {
    name: string;
    item: Parameters<typeof buildNotificationHref>[0];
    expected: string | null;
  }[] = [
    {
      name: "team_invite 一律指向 /invites（无需其他参数）",
      item: { type: "team_invite" },
      expected: "/invites",
    },
    {
      name: "team_invite 即使带 workspaceSlug 也指向 /invites",
      item: { type: "team_invite", workspaceSlug: "growth-squad" },
      expected: "/invites",
    },
    {
      name: "工作空间任务：拼接 workspaceSlug 与任务编号",
      item: {
        type: "task_assigned",
        taskIdentifier: "ENG-1",
        workspaceSlug: "growth-squad",
      },
      expected: "/space/growth-squad/tasks/ENG-1",
    },
    {
      name: "工作空间任务缺 workspaceSlug → null",
      item: { type: "task_due_soon", taskIdentifier: "ENG-1" },
      expected: null,
    },
    {
      name: "工作空间任务缺 taskIdentifier → null",
      item: { type: "task_overdue", workspaceSlug: "growth-squad" },
      expected: null,
    },
    {
      name: "task_changed_by_admin 工作空间任务",
      item: {
        type: "task_changed_by_admin",
        taskIdentifier: "ENG-3",
        workspaceSlug: "growth-squad",
      },
      expected: "/space/growth-squad/tasks/ENG-3",
    },
    {
      name: "team_join_requested：有 workspaceSlug → 工作空间设置页",
      item: { type: "team_join_requested", workspaceSlug: "growth" },
      expected: "/space/growth/settings",
    },
    {
      name: "team_join_requested：缺 workspaceSlug → null",
      item: { type: "team_join_requested" },
      expected: null,
    },
    {
      name: "team_join_approved：指向 /invites（无 workspaceSlug）",
      item: { type: "team_join_approved" },
      expected: "/invites",
    },
    {
      name: "team_join_approved：带 workspaceSlug 也指向 /invites",
      item: { type: "team_join_approved", workspaceSlug: "growth" },
      expected: "/invites",
    },
    {
      name: "team_join_declined：指向 /invites（无 workspaceSlug）",
      item: { type: "team_join_declined" },
      expected: "/invites",
    },
    {
      name: "team_join_declined：带 workspaceSlug 也指向 /invites",
      item: { type: "team_join_declined", workspaceSlug: "growth" },
      expected: "/invites",
    },
  ];

  for (const { name, item, expected } of cases) {
    it(name, () => {
      expect(buildNotificationHref(item)).toBe(expected);
    });
  }
});

let testTaskNumberSeq = 1000;
function nextTaskNumber(): number {
  testTaskNumberSeq += 1;
  return testTaskNumberSeq;
}
