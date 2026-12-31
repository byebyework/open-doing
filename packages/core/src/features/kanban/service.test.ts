import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { generateJoinCode } from "../../lib/join-code";
import { generateUid } from "../../lib/uid";
import type { DbClient } from "../../server/db/client";
import {
  projects,
  tasks,
  users,
  workspaceGuestProjects,
  workspaceMemberships,
  workspaces,
} from "../../server/db/schema";
import { closeTestDb, setupTestDb } from "../../server/db/testing";

import {
  getOlderDoneWorkspaceTasks,
  getWorkspaceBoard,
  getWorkspaceKanbanProjectProgress,
  getWorkspaceKanbanStats,
} from "./service";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[kanban/service.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL 执行 `pnpm test`。",
  );
}

const TODAY = "2026-10-21";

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
  return { id, username, nickname: `nick-${username}` };
}

async function createWorkspace(db: DbClient, ownerId: string, slug: string) {
  const id = crypto.randomUUID();
  await db.insert(workspaces).values({
    id,
    name: `workspace-${slug}`,
    slug,
    prefix: `W${id.replaceAll("-", "").slice(0, 4).toUpperCase()}`,
    ownerId,
    joinCode: generateJoinCode(),
  });
  await db.insert(workspaceMemberships).values({
    workspaceId: id,
    userId: ownerId,
    role: "owner",
  });
  return { id, slug };
}

async function createProject(db: DbClient, workspaceId: string, slug: string) {
  const id = crypto.randomUUID();
  await db.insert(projects).values({
    id,
    workspaceId,
    name: `project-${slug}`,
    slug,
  });
  return { id, slug };
}

async function createTask(
  db: DbClient,
  input: Omit<typeof tasks.$inferInsert, "id" | "createdById" | "number"> & { createdById: string },
) {
  const id = crypto.randomUUID();
  const number = nextTaskNumber();
  await db.insert(tasks).values({ id, ...input, number });
  return { id, ...input, number };
}

async function seed(db: DbClient) {
  const owner = await createUser(db, "owner");
  const member = await createUser(db, "member");
  const guest = await createUser(db, "guest");
  const outsider = await createUser(db, "outsider");

  const workspace = await createWorkspace(db, owner.id, "growth-squad");
  await db.insert(workspaceMemberships).values([
    { workspaceId: workspace.id, userId: member.id, role: "member" },
    { workspaceId: workspace.id, userId: guest.id, role: "guest" },
  ]);

  const p1 = await createProject(db, workspace.id, "p1");
  const p2 = await createProject(db, workspace.id, "p2");
  const empty = await createProject(db, workspace.id, "empty");

  const p1Overdue = await createTask(db, {
    workspaceId: workspace.id,
    projectId: p1.id,
    title: "P1 逾期",
    status: "todo",
    dueDate: "2026-10-01",
    assigneeId: member.id,
    createdById: owner.id,
  });
  const looseTodo = await createTask(db, {
    workspaceId: workspace.id,
    title: "零散待办",
    status: "todo",
    dueDate: "2026-10-10",
    assigneeId: member.id,
    createdById: owner.id,
  });
  const p2InProgress = await createTask(db, {
    workspaceId: workspace.id,
    projectId: p2.id,
    title: "P2 进行中",
    status: "in_progress",
    dueDate: TODAY,
    assigneeId: member.id,
    createdById: owner.id,
  });
  const p1InProgress = await createTask(db, {
    workspaceId: workspace.id,
    projectId: p1.id,
    title: "P1 进行中",
    status: "in_progress",
    assigneeId: null,
    createdById: owner.id,
  });
  const p1DoneRecent = await createTask(db, {
    workspaceId: workspace.id,
    projectId: p1.id,
    title: "P1 近期完成",
    status: "done",
    assigneeId: member.id,
    createdById: owner.id,
    completedAt: new Date("2026-10-20T10:00:00+08:00"),
    updatedAt: new Date("2026-10-20T10:00:00+08:00"),
  });
  const p1DoneBoundary = await createTask(db, {
    workspaceId: workspace.id,
    projectId: p1.id,
    title: "P1 边界完成",
    status: "done",
    assigneeId: member.id,
    createdById: owner.id,
    completedAt: new Date("2026-10-15T00:00:00+08:00"),
    updatedAt: new Date("2026-10-15T00:00:00+08:00"),
  });
  const p1DoneOlder = await createTask(db, {
    workspaceId: workspace.id,
    projectId: p1.id,
    title: "P1 更早完成",
    status: "done",
    assigneeId: member.id,
    createdById: owner.id,
    completedAt: new Date("2026-10-05T10:00:00+08:00"),
    updatedAt: new Date("2026-10-05T10:00:00+08:00"),
  });
  const p2DoneOlder = await createTask(db, {
    workspaceId: workspace.id,
    projectId: p2.id,
    title: "P2 早期完成",
    status: "done",
    assigneeId: member.id,
    createdById: owner.id,
    completedAt: new Date("2026-10-10T10:00:00+08:00"),
    updatedAt: new Date("2026-10-10T10:00:00+08:00"),
  });

  const otherWorkspace = await createWorkspace(db, outsider.id, "other-ws");
  const otherProject = await createProject(db, otherWorkspace.id, "other-project");
  const otherTask = await createTask(db, {
    workspaceId: otherWorkspace.id,
    projectId: otherProject.id,
    title: "外部任务",
    status: "todo",
    assigneeId: member.id,
    createdById: outsider.id,
  });

  const [guestMembership] = await db
    .select({ id: workspaceMemberships.id })
    .from(workspaceMemberships)
    .where(
      and(
        eq(workspaceMemberships.workspaceId, workspace.id),
        eq(workspaceMemberships.userId, guest.id),
      ),
    );
  await db.insert(workspaceGuestProjects).values({
    membershipId: guestMembership!.id,
    projectId: p1.id,
  });

  return {
    owner,
    member,
    guest,
    outsider,
    workspace,
    p1,
    p2,
    empty,
    otherWorkspace,
    otherTask,
    tasks: {
      p1Overdue,
      looseTodo,
      p2InProgress,
      p1InProgress,
      p1DoneRecent,
      p1DoneBoundary,
      p1DoneOlder,
      p2DoneOlder,
    },
  };
}

describe.skipIf(!hasTestDatabase)("工作空间看板", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("member 看板包含项目任务与零散任务，不含其他工作空间", async () => {
    const { workspace, member, otherTask, tasks } = await seed(db);

    const board = await getWorkspaceBoard(workspace.id, member.id, TODAY, db);

    expect(board.todo.map((item) => item.title)).toEqual(["P1 逾期", "零散待办"]);
    expect(board.inProgress.map((item) => item.title)).toEqual(["P2 进行中", "P1 进行中"]);
    expect(board.doneRecent.map((item) => item.title)).toEqual([
      "P1 近期完成",
      "P1 边界完成",
    ]);
    expect(board.doneOlderCount).toBe(2);
    expect(board.doneTotal).toBe(4);

    const loose = board.todo.find((item) => item.id === tasks.looseTodo.id)!;
    expect(loose).toMatchObject({ projectId: "", projectName: "", assigneeName: "nick-member" });
    expect(board.todo.some((item) => item.id === otherTask.id)).toBe(false);
  });

  it("guest 看板仅含白名单项目任务（不含零散任务与其他项目）", async () => {
    const { workspace, guest, tasks } = await seed(db);

    const board = await getWorkspaceBoard(workspace.id, guest.id, TODAY, db);

    expect(board.todo.map((item) => item.title)).toEqual(["P1 逾期"]);
    expect(board.inProgress.map((item) => item.title)).toEqual(["P1 进行中"]);
    expect(board.doneRecent.map((item) => item.title)).toEqual([
      "P1 近期完成",
      "P1 边界完成",
    ]);
    expect(board.doneOlderCount).toBe(1);
    expect(board.doneTotal).toBe(3);
    expect(board.todo[0]!.id).toBe(tasks.p1Overdue.id);
  });

  it("guest 无白名单与非成员返回空看板", async () => {
    const { owner, outsider, workspace, guest } = await seed(db);
    await db.delete(workspaceGuestProjects);

    const emptyGuest = await getWorkspaceBoard(workspace.id, guest.id, TODAY, db);
    expect(emptyGuest).toEqual({
      todo: [],
      inProgress: [],
      doneRecent: [],
      doneOlderCount: 0,
      doneTotal: 0,
    });

    const outsiderBoard = await getWorkspaceBoard(workspace.id, outsider.id, TODAY, db);
    expect(outsiderBoard).toEqual({
      todo: [],
      inProgress: [],
      doneRecent: [],
      doneOlderCount: 0,
      doneTotal: 0,
    });
    void owner;
  });

  it("筛选条件同时作用于三列与 done 计数，guest 越权项目筛选结果为空", async () => {
    const { workspace, member, guest, p1, p2, tasks } = await seed(db);

    const p1Board = await getWorkspaceBoard(workspace.id, member.id, TODAY, db, {
      projectId: p1.id,
    });
    expect(p1Board.todo.map((item) => item.title)).toEqual(["P1 逾期"]);
    expect(p1Board.inProgress.map((item) => item.title)).toEqual(["P1 进行中"]);
    expect(p1Board.doneOlderCount).toBe(1);

    const unassigned = await getWorkspaceBoard(workspace.id, member.id, TODAY, db, {
      projectId: p1.id,
      unassignedOnly: true,
    });
    expect(unassigned.inProgress.map((item) => item.title)).toEqual(["P1 进行中"]);
    expect(unassigned.todo).toEqual([]);

    const p2FilterForGuest = await getWorkspaceBoard(workspace.id, guest.id, TODAY, db, {
      projectId: p2.id,
    });
    expect(p2FilterForGuest.todo).toEqual([]);
    expect(p2FilterForGuest.inProgress).toEqual([]);
    expect(p2FilterForGuest.doneRecent).toEqual([]);

    expect(tasks.p1Overdue.id).toBeTruthy();
  });

  it("getOlderDoneWorkspaceTasks：窗口外 done 按 completedAt 降序，guest 仅白名单项目", async () => {
    const { workspace, member, guest, tasks } = await seed(db);

    const memberOlder = await getOlderDoneWorkspaceTasks(
      workspace.id,
      member.id,
      TODAY,
      db,
    );
    expect(memberOlder.map((item) => item.title)).toEqual([
      "P2 早期完成",
      "P1 更早完成",
    ]);

    const guestOlder = await getOlderDoneWorkspaceTasks(
      workspace.id,
      guest.id,
      TODAY,
      db,
    );
    expect(guestOlder.map((item) => item.title)).toEqual(["P1 更早完成"]);
    expect(guestOlder[0]!.id).toBe(tasks.p1DoneOlder.id);
  });

  it("看板统计：member 全量、guest 仅白名单项目、非成员全 0", async () => {
    const { workspace, member, guest, outsider } = await seed(db);

    expect(await getWorkspaceKanbanStats(workspace.id, member.id, TODAY, db)).toEqual({
      todo: 2,
      inProgress: 2,
      doneRecent: 2,
      overdue: 2,
      dueSoon: 1,
    });

    expect(await getWorkspaceKanbanStats(workspace.id, guest.id, TODAY, db)).toEqual({
      todo: 1,
      inProgress: 1,
      doneRecent: 2,
      overdue: 1,
      dueSoon: 0,
    });

    expect(await getWorkspaceKanbanStats(workspace.id, outsider.id, TODAY, db)).toEqual({
      todo: 0,
      inProgress: 0,
      doneRecent: 0,
      overdue: 0,
      dueSoon: 0,
    });
  });

  it("项目进度：member 含全部项目（含空项目），guest 仅白名单项目，非成员为空", async () => {
    const { workspace, member, guest, outsider, p1, p2, empty } = await seed(db);

    const memberProgress = await getWorkspaceKanbanProjectProgress(
      workspace.id,
      member.id,
      TODAY,
      db,
    );
    const byId = new Map(memberProgress.map((entry) => [entry.projectId, entry]));
    // P1：todo 0 + in_progress 0.5 + done 1 × 3 = 3.5 / 5 = 0.7。
    expect(byId.get(p1.id)?.progress).toBeCloseTo(0.7, 10);
    // P2：in_progress 0.5 + done 1 = 1.5 / 2 = 0.75。
    expect(byId.get(p2.id)?.progress).toBeCloseTo(0.75, 10);
    expect(byId.get(empty.id)?.progress).toBe(0);
    expect(memberProgress).toHaveLength(3);

    const guestProgress = await getWorkspaceKanbanProjectProgress(
      workspace.id,
      guest.id,
      TODAY,
      db,
    );
    expect(guestProgress.map((entry) => entry.projectId)).toEqual([p1.id]);

    expect(
      await getWorkspaceKanbanProjectProgress(workspace.id, outsider.id, TODAY, db),
    ).toEqual([]);
  });
});

let testTaskNumberSeq = 1000;
function nextTaskNumber(): number {
  testTaskNumberSeq += 1;
  return testTaskNumberSeq;
}
