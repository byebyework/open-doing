import type { TagColor, TaskStatus } from "@open-doing/types";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { generateJoinCode } from "../../lib/join-code";
import { generateUid } from "../../lib/uid";
import type { DbClient } from "../../server/db/client";
import {
  projects,
  tags,
  taskTags,
  tasks,
  users,
  workspaceGuestProjects,
  workspaceMemberships,
  workspaces,
} from "../../server/db/schema";
import { closeTestDb, setupTestDb } from "../../server/db/testing";

import { getWorkSummary, getWorkspaceAnalysis } from "./service";

/**
 * service 通过默认参数 `= db` 惰性消费 `@open-doing/core/server/db/client` 的 `db`；
 * 本用例沿用 Proxy 模式：每次属性访问读取 `testDbRef.current`，把默认 db 指向
 * 当前测试库实例。所有调用仍显式传入 `db`，Proxy 只保证导入阶段不建连接池。
 */
const testDbRef = vi.hoisted(() => ({
  current: null as DbClient | null,
}));

vi.mock("../../server/db/client", () => ({
  db: new Proxy(
    {},
    {
      get(_target, property, receiver) {
        if (!testDbRef.current) {
          throw new Error("测试数据库未初始化：先调用 setupTestDb()");
        }
        return Reflect.get(testDbRef.current, property, receiver);
      },
    },
  ),
}));

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[analysis/service.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL 执行 `pnpm test`。",
  );
}

const TODAY = "2026-10-30";

function shanghai(day: string, time = "10:00:00"): Date {
  return new Date(`${day}T${time}+08:00`);
}

async function createUser(db: DbClient, username: string) {
  const id = crypto.randomUUID();
  const uid = generateUid();
  const nickname = `nick-${username}`;
  await db
    .insert(users)
    .values({ id, uid, username, name: nickname, email: `${id}@test.local`, displayUsername: username });
  return { id, username, nickname };
}

async function createWorkspace(
  db: DbClient,
  input: { ownerId: string; name: string; slug: string },
) {
  const id = crypto.randomUUID();
  await db.insert(workspaces).values({
    id,
    name: input.name,
    slug: input.slug,
    prefix: `W${id.replaceAll("-", "").slice(0, 4).toUpperCase()}`,
    ownerId: input.ownerId,
    joinCode: generateJoinCode(),
  });
  await db.insert(workspaceMemberships).values({
    workspaceId: id,
    userId: input.ownerId,
    role: "owner",
  });
  return { id, slug: input.slug, name: input.name };
}

async function addMember(
  db: DbClient,
  workspaceId: string,
  userId: string,
  role: "admin" | "member" | "guest",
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

async function createProject(
  db: DbClient,
  input: { workspaceId: string; name: string; slug: string; createdAt?: Date },
) {
  const id = crypto.randomUUID();
  await db.insert(projects).values({
    id,
    workspaceId: input.workspaceId,
    name: input.name,
    slug: input.slug,
    ...(input.createdAt ? { createdAt: input.createdAt } : {}),
  });
  return { id, name: input.name, slug: input.slug };
}

async function createTask(
  db: DbClient,
  input: {
    workspaceId: string;
    title: string;
    createdById: string;
    assigneeId?: string | null;
    status?: TaskStatus;
    projectId?: string | null;
    dueDate?: string | null;
    createdAt: Date;
    updatedAt: Date;
    completedAt?: Date | null;
  },
) {
  const id = crypto.randomUUID();
  await db.insert(tasks).values({
    id,
    workspaceId: input.workspaceId,
    number: nextTaskNumber(),
    projectId: input.projectId ?? null,
    title: input.title,
    status: input.status ?? "todo",
    dueDate: input.dueDate ?? null,
    assigneeId: input.assigneeId === undefined ? input.createdById : input.assigneeId,
    createdById: input.createdById,
    createdAt: input.createdAt,
    updatedAt: input.updatedAt,
    completedAt:
      input.completedAt !== undefined
        ? input.completedAt
        : input.status === "done"
          ? input.updatedAt
          : null,
  });
  return { id, title: input.title };
}

async function createTagRow(
  db: DbClient,
  input: { workspaceId: string; name: string; color?: TagColor },
) {
  const id = crypto.randomUUID();
  await db.insert(tags).values({
    id,
    workspaceId: input.workspaceId,
    name: input.name,
    color: input.color ?? "purple",
  });
  return { id, name: input.name };
}

async function tagTask(db: DbClient, taskId: string, tagId: string) {
  await db.insert(taskTags).values({ taskId, tagId });
}

describe.skipIf(!hasTestDatabase)("工作空间 Analysis 聚合", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
    testDbRef.current = db;
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("① 空工作空间：统计全 0、按时率 null、趋势全 0 桶、项目概览为空", async () => {
    const owner = await createUser(db, "empty-owner");
    const workspace = await createWorkspace(db, {
      ownerId: owner.id,
      name: "Empty WS",
      slug: "empty-ws",
    });

    const data = await getWorkspaceAnalysis(
      {
        workspaceId: workspace.id,
        workspaceSlug: workspace.slug,
        viewerId: owner.id,
        range: 30,
        today: TODAY,
      },
      db,
    );

    expect(data.stats).toEqual({
      inProgress: 0,
      doneThisWeek: 0,
      overdue: 0,
      onTime: { denominator: 0, onTime: 0, ratePercent: null },
    });
    expect(data.completionTrend).toHaveLength(30);
    expect(data.completionTrend[0]).toEqual({ label: "2026-10-01", count: 0 });
    expect(data.completionTrend[29]).toEqual({ label: "2026-10-30", count: 0 });
    expect(data.createdVsCompleted).toHaveLength(30);
    expect(data.futureDue).toHaveLength(14);
    expect(data.projectOverview).toEqual([]);
    expect(data.zombieTasks).toEqual([]);
    expect(data.tagStats).toEqual([]);
    expect(data.memberLoad).toEqual({
      rows: [
        {
          userId: owner.id,
          username: "empty-owner",
          nickname: "nick-empty-owner",
          inProgress: 0,
          dueSoon: 0,
          overdue: 0,
        },
      ],
      unassignedCount: 0,
    });
  });

  it("② 非成员返回空口径（不泄露任何工作空间数据）", async () => {
    const owner = await createUser(db, "nm-owner");
    const outsider = await createUser(db, "nm-outsider");
    const workspace = await createWorkspace(db, {
      ownerId: owner.id,
      name: "Private WS",
      slug: "private-ws",
    });
    const project = await createProject(db, {
      workspaceId: workspace.id,
      name: "Secret",
      slug: "secret",
    });
    await createTask(db, {
      workspaceId: workspace.id,
      projectId: project.id,
      title: "Secret task",
      createdById: owner.id,
      status: "in_progress",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-02"),
    });

    const data = await getWorkspaceAnalysis(
      {
        workspaceId: workspace.id,
        workspaceSlug: workspace.slug,
        viewerId: outsider.id,
        range: 30,
        today: TODAY,
      },
      db,
    );

    expect(data.stats).toEqual({
      inProgress: 0,
      doneThisWeek: 0,
      overdue: 0,
      onTime: { denominator: 0, onTime: 0, ratePercent: null },
    });
    expect(data.projectOverview).toEqual([]);
    expect(data.zombieTasks).toEqual([]);
    expect(data.tagStats).toEqual([]);
    expect(data.memberLoad).toEqual({ rows: [], unassignedCount: 0 });
  });

  it("③ 统计卡：inProgress / doneThisWeek / overdue / onTime 窗口与边界，跨空间隔离", async () => {
    const owner = await createUser(db, "stat-owner");
    const workspace = await createWorkspace(db, {
      ownerId: owner.id,
      name: "Stat WS",
      slug: "stat-ws",
    });
    const stranger = await createUser(db, "stat-stranger");
    const foreign = await createWorkspace(db, {
      ownerId: stranger.id,
      name: "Foreign WS",
      slug: "foreign-ws",
    });

    // 按时完成（due 10-25，完成 10-20）。
    await createTask(db, {
      workspaceId: workspace.id,
      title: "on time",
      createdById: owner.id,
      status: "done",
      dueDate: "2026-10-25",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-20"),
    });
    // 逾期完成（due 10-25，完成 10-28）。
    await createTask(db, {
      workspaceId: workspace.id,
      title: "late",
      createdById: owner.id,
      status: "done",
      dueDate: "2026-10-25",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-28"),
    });
    // 本周完成（周一 10-26）无截止日：计入 doneThisWeek，不进按时分母。
    await createTask(db, {
      workspaceId: workspace.id,
      title: "this week",
      createdById: owner.id,
      status: "done",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-26", "00:00:01"),
    });
    // 上周完成（周日 10-25）：不计入 doneThisWeek。
    await createTask(db, {
      workspaceId: workspace.id,
      title: "last week",
      createdById: owner.id,
      status: "done",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-25", "23:59:59"),
    });
    // 逾期未完成（due 10-29 < today）与今天到期不计逾期。
    await createTask(db, {
      workspaceId: workspace.id,
      title: "overdue",
      createdById: owner.id,
      status: "todo",
      dueDate: "2026-10-29",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    await createTask(db, {
      workspaceId: workspace.id,
      title: "due today",
      createdById: owner.id,
      status: "todo",
      dueDate: TODAY,
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    await createTask(db, {
      workspaceId: workspace.id,
      title: "wip",
      createdById: owner.id,
      status: "in_progress",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    // 外部工作空间任务不应参与统计。
    await createTask(db, {
      workspaceId: foreign.id,
      title: "foreign wip",
      createdById: stranger.id,
      status: "in_progress",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });

    const data = await getWorkspaceAnalysis(
      {
        workspaceId: workspace.id,
        workspaceSlug: workspace.slug,
        viewerId: owner.id,
        range: 30,
        today: TODAY,
      },
      db,
    );

    expect(data.stats).toEqual({
      inProgress: 1,
      doneThisWeek: 2,
      overdue: 1,
      onTime: { denominator: 2, onTime: 1, ratePercent: 50 },
    });
  });

  it("④ 完成趋势 / 新增 vs 完成：上海日历日与三档窗口，零散任务计入、跨空间排除", async () => {
    const owner = await createUser(db, "trend-owner");
    const workspace = await createWorkspace(db, {
      ownerId: owner.id,
      name: "Trend WS",
      slug: "trend-ws",
    });
    const stranger = await createUser(db, "trend-stranger");
    const foreign = await createWorkspace(db, {
      ownerId: stranger.id,
      name: "Foreign Trend",
      slug: "foreign-trend",
    });

    // 窗口外创建、窗口内完成（零散任务）。
    await createTask(db, {
      workspaceId: workspace.id,
      title: "done 10-15",
      createdById: owner.id,
      status: "done",
      createdAt: shanghai("2026-09-20"),
      updatedAt: shanghai("2026-10-15", "23:59:59"),
    });
    // 同日创建 + 完成。
    await createTask(db, {
      workspaceId: workspace.id,
      title: "same day",
      createdById: owner.id,
      status: "done",
      createdAt: shanghai("2026-10-10", "09:00:00"),
      updatedAt: shanghai("2026-10-10", "20:00:00"),
    });
    await createTask(db, {
      workspaceId: foreign.id,
      title: "foreign done",
      createdById: stranger.id,
      status: "done",
      createdAt: shanghai("2026-10-10"),
      updatedAt: shanghai("2026-10-10"),
    });

    const wide = await getWorkspaceAnalysis(
      {
        workspaceId: workspace.id,
        workspaceSlug: workspace.slug,
        viewerId: owner.id,
        range: 30,
        today: TODAY,
      },
      db,
    );
    const wideByLabel = new Map(wide.completionTrend.map((p) => [p.label, p.count]));
    expect(wideByLabel.get("2026-10-15")).toBe(1);
    expect(wide.completionTrend.reduce((sum, p) => sum + p.count, 0)).toBe(2);
    const flowByLabel = new Map(wide.createdVsCompleted.map((p) => [p.label, p]));
    expect(flowByLabel.get("2026-10-10")).toEqual({
      label: "2026-10-10",
      created: 1,
      completed: 1,
    });
    expect(flowByLabel.get("2026-10-15")).toEqual({
      label: "2026-10-15",
      created: 0,
      completed: 1,
    });

    const narrow = await getWorkspaceAnalysis(
      {
        workspaceId: workspace.id,
        workspaceSlug: workspace.slug,
        viewerId: owner.id,
        range: 7,
        today: TODAY,
      },
      db,
    );
    expect(narrow.completionTrend).toHaveLength(7);
    expect(narrow.completionTrend.every((p) => p.count === 0)).toBe(true);

    const quarterly = await getWorkspaceAnalysis(
      {
        workspaceId: workspace.id,
        workspaceSlug: workspace.slug,
        viewerId: owner.id,
        range: 90,
        today: TODAY,
      },
      db,
    );
    expect(quarterly.completionTrend).toHaveLength(90);
    expect(quarterly.completionTrend[0]).toEqual({ label: "2026-08-02", count: 0 });
    expect(
      quarterly.completionTrend.find((p) => p.label === "2026-10-15")?.count,
    ).toBe(1);
  });

  it("⑤ futureDue：未完成且 dueDate ∈ [today, today+13]", async () => {
    const owner = await createUser(db, "future-owner");
    const workspace = await createWorkspace(db, {
      ownerId: owner.id,
      name: "Future WS",
      slug: "future-ws",
    });
    const make = (
      title: string,
      dueDate: string,
      status: TaskStatus = "todo",
    ) =>
      createTask(db, {
        workspaceId: workspace.id,
        title,
        createdById: owner.id,
        status,
        dueDate,
        createdAt: shanghai("2026-10-01"),
        updatedAt: shanghai("2026-10-01"),
      });
    await make("today", TODAY);
    await make("last", "2026-11-12");
    await make("outside", "2026-11-13");
    await make("past", "2026-10-29");
    await make("done", TODAY, "done");

    const data = await getWorkspaceAnalysis(
      {
        workspaceId: workspace.id,
        workspaceSlug: workspace.slug,
        viewerId: owner.id,
        range: 30,
        today: TODAY,
      },
      db,
    );
    const byLabel = new Map(data.futureDue.map((p) => [p.label, p.count]));
    expect(byLabel.get(TODAY)).toBe(1);
    expect(byLabel.get("2026-11-12")).toBe(1);
    expect(byLabel.get("2026-11-13")).toBeUndefined();
    expect(data.futureDue.reduce((sum, p) => sum + p.count, 0)).toBe(2);
  });

  it("⑥ projectOverview：全部项目（含空项目），进度 / 健康 / 周桶 / 下钻 / 标签总数", async () => {
    const owner = await createUser(db, "overview-owner");
    const workspace = await createWorkspace(db, {
      ownerId: owner.id,
      name: "Overview WS",
      slug: "overview-ws",
    });
    const projectA = await createProject(db, {
      workspaceId: workspace.id,
      name: "Alpha",
      slug: "alpha",
      createdAt: new Date("2026-10-01T00:00:00Z"),
    });
    const projectB = await createProject(db, {
      workspaceId: workspace.id,
      name: "Beta",
      slug: "beta",
      createdAt: new Date("2026-10-02T00:00:00Z"),
    });
    const tag = await createTagRow(db, { workspaceId: workspace.id, name: "design" });

    const overdueTask = await createTask(db, {
      workspaceId: workspace.id,
      projectId: projectA.id,
      title: "overdue",
      createdById: owner.id,
      status: "todo",
      dueDate: "2026-10-29",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    await createTask(db, {
      workspaceId: workspace.id,
      projectId: projectA.id,
      title: "due soon",
      createdById: owner.id,
      status: "in_progress",
      dueDate: "2026-10-31",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    const doneOld = await createTask(db, {
      workspaceId: workspace.id,
      projectId: projectA.id,
      title: "done old",
      createdById: owner.id,
      status: "done",
      dueDate: "2026-10-20",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-19"),
    });
    const doneThisWeek = await createTask(db, {
      workspaceId: workspace.id,
      projectId: projectA.id,
      title: "done this week",
      createdById: owner.id,
      status: "done",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-28"),
    });
    // 零散任务不进入项目概览行。
    await createTask(db, {
      workspaceId: workspace.id,
      title: "loose",
      createdById: owner.id,
      status: "todo",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });

    await tagTask(db, overdueTask.id, tag.id);
    await tagTask(db, doneOld.id, tag.id);
    await tagTask(db, doneThisWeek.id, tag.id);

    const data = await getWorkspaceAnalysis(
      {
        workspaceId: workspace.id,
        workspaceSlug: workspace.slug,
        viewerId: owner.id,
        range: 30,
        today: TODAY,
      },
      db,
    );

    expect(data.projectOverview.map((row) => row.projectName)).toEqual(["Alpha", "Beta"]);
    const alpha = data.projectOverview[0]!;
    expect(alpha).toMatchObject({
      projectId: projectA.id,
      progressPercent: 63,
      hasOverdue: true,
      hasDueSoon: true,
      doneTotal: 2,
      doneInRange: 2,
      taskCount: 4,
    });
    // 近 6 周：10-19 所在周与本周（10-26）各 1。
    expect(alpha.weeklyDone.reduce((sum, n) => sum + n, 0)).toBe(2);
    expect(alpha.weeklyDone.at(-1)).toBe(1);
    expect(alpha.drillDown.statusCounts).toEqual({ todo: 1, inProgress: 1, done: 2 });
    expect(alpha.drillDown.tagStats).toEqual([
      { tagId: tag.id, tagName: "design", color: "purple", doneCount: 2, openCount: 1 },
    ]);
    expect(alpha.tagTotals).toEqual([
      { tagId: tag.id, tagName: "design", color: "purple", totalCount: 3 },
    ]);

    const beta = data.projectOverview[1]!;
    expect(beta).toMatchObject({
      projectId: projectB.id,
      progressPercent: 0,
      hasOverdue: false,
      hasDueSoon: false,
      doneTotal: 0,
      doneInRange: 0,
      taskCount: 0,
    });
    expect(beta.drillDown).toEqual({
      projectId: projectB.id,
      tagStats: [],
      statusCounts: { todo: 0, inProgress: 0, done: 0 },
    });
    expect(beta.tagTotals).toEqual([]);
  });

  it("⑦ 顶层 tagStats：工作空间标签池 × 任务范围，多标签各计一次、窗口与快照分离", async () => {
    const owner = await createUser(db, "tag-owner");
    const workspace = await createWorkspace(db, {
      ownerId: owner.id,
      name: "Tag WS",
      slug: "tag-ws",
    });
    const stranger = await createUser(db, "tag-stranger");
    const foreign = await createWorkspace(db, {
      ownerId: stranger.id,
      name: "Foreign Tag",
      slug: "foreign-tag",
    });
    const t1 = await createTagRow(db, { workspaceId: workspace.id, name: "T1" });
    const t2 = await createTagRow(db, { workspaceId: workspace.id, name: "T2" });
    const foreignTag = await createTagRow(db, { workspaceId: foreign.id, name: "FTag" });

    const doneTask = await createTask(db, {
      workspaceId: workspace.id,
      title: "done in range",
      createdById: owner.id,
      status: "done",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-20"),
    });
    const openTask = await createTask(db, {
      workspaceId: workspace.id,
      title: "open",
      createdById: owner.id,
      status: "todo",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    await tagTask(db, doneTask.id, t1.id);
    await tagTask(db, doneTask.id, t2.id);
    await tagTask(db, openTask.id, t1.id);
    await tagTask(db, openTask.id, foreignTag.id);

    const data = await getWorkspaceAnalysis(
      {
        workspaceId: workspace.id,
        workspaceSlug: workspace.slug,
        viewerId: owner.id,
        range: 30,
        today: TODAY,
      },
      db,
    );

    expect(data.tagStats).toEqual([
      { tagId: t1.id, tagName: "T1", color: "purple", doneCount: 1, openCount: 1 },
      { tagId: t2.id, tagName: "T2", color: "purple", doneCount: 1, openCount: 0 },
    ]);
  });

  it("⑧ 僵尸任务：today-15 出现且 stalledDays=15，today-14 零点不算；含零散任务、跨空间排除", async () => {
    const owner = await createUser(db, "zombie-owner");
    const workspace = await createWorkspace(db, {
      ownerId: owner.id,
      name: "Zombie WS",
      slug: "zombie-ws",
    });
    const project = await createProject(db, {
      workspaceId: workspace.id,
      name: "ZProj",
      slug: "zproj",
    });
    const stranger = await createUser(db, "zombie-stranger");
    const foreign = await createWorkspace(db, {
      ownerId: stranger.id,
      name: "Foreign Zombie",
      slug: "foreign-zombie",
    });

    await createTask(db, {
      workspaceId: workspace.id,
      projectId: project.id,
      title: "15 days",
      createdById: owner.id,
      status: "in_progress",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-15", "23:59:59"),
    });
    // 10-14（today-16）→ stalledDays=16，更早排前。
    await createTask(db, {
      workspaceId: workspace.id,
      title: "loose 16 days",
      createdById: owner.id,
      status: "in_progress",
      createdAt: shanghai("2026-09-20"),
      updatedAt: shanghai("2026-10-14", "08:00:00"),
    });
    // 恰好 today-14 上海零点不算僵尸。
    await createTask(db, {
      workspaceId: workspace.id,
      title: "boundary",
      createdById: owner.id,
      status: "in_progress",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-16", "00:00:00"),
    });
    await createTask(db, {
      workspaceId: workspace.id,
      title: "done old",
      createdById: owner.id,
      status: "done",
      createdAt: shanghai("2026-09-01"),
      updatedAt: shanghai("2026-09-15"),
    });
    await createTask(db, {
      workspaceId: foreign.id,
      title: "foreign zombie",
      createdById: stranger.id,
      status: "in_progress",
      createdAt: shanghai("2026-09-01"),
      updatedAt: shanghai("2026-09-15"),
    });

    const data = await getWorkspaceAnalysis(
      {
        workspaceId: workspace.id,
        workspaceSlug: workspace.slug,
        viewerId: owner.id,
        range: 30,
        today: TODAY,
      },
      db,
    );

    expect(data.zombieTasks.map((item) => item.title)).toEqual([
      "loose 16 days",
      "15 days",
    ]);
    expect(data.zombieTasks.map((item) => item.stalledDays)).toEqual([16, 15]);
    expect(data.zombieTasks[0]).toMatchObject({
      projectName: null,
      assigneeName: "nick-zombie-owner",
    });
    expect(data.zombieTasks[1]).toMatchObject({ projectName: "ZProj" });
  });

  it("⑨ memberLoad / unassignedCount：成员负载按人统计，未指派仅计未完成", async () => {
    const owner = await createUser(db, "load-owner");
    const admin = await createUser(db, "load-admin");
    const member = await createUser(db, "load-member");
    const workspace = await createWorkspace(db, {
      ownerId: owner.id,
      name: "Load WS",
      slug: "load-ws",
    });
    await addMember(db, workspace.id, admin.id, "admin");
    await addMember(db, workspace.id, member.id, "member");

    await createTask(db, {
      workspaceId: workspace.id,
      title: "member overdue",
      createdById: owner.id,
      assigneeId: member.id,
      status: "in_progress",
      dueDate: "2026-10-20",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-20"),
    });
    await createTask(db, {
      workspaceId: workspace.id,
      title: "admin due soon",
      createdById: owner.id,
      assigneeId: admin.id,
      status: "todo",
      dueDate: "2026-10-31",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    await createTask(db, {
      workspaceId: workspace.id,
      title: "unassigned open",
      createdById: owner.id,
      assigneeId: null,
      status: "todo",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    await createTask(db, {
      workspaceId: workspace.id,
      title: "unassigned done",
      createdById: owner.id,
      assigneeId: null,
      status: "done",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-02"),
    });

    const data = await getWorkspaceAnalysis(
      {
        workspaceId: workspace.id,
        workspaceSlug: workspace.slug,
        viewerId: owner.id,
        range: 30,
        today: TODAY,
      },
      db,
    );

    const byName = new Map(data.memberLoad.rows.map((row) => [row.username, row]));
    expect(byName.get("load-member")).toMatchObject({
      inProgress: 1,
      overdue: 1,
      dueSoon: 0,
    });
    expect(byName.get("load-admin")).toMatchObject({
      inProgress: 0,
      overdue: 0,
      dueSoon: 1,
    });
    expect(byName.get("load-owner")).toMatchObject({
      inProgress: 0,
      overdue: 0,
      dueSoon: 0,
    });
    expect(data.memberLoad.unassignedCount).toBe(1);
  });

  it("⑩ guest 仅统计白名单项目；无白名单 / 非成员为空口径", async () => {
    const owner = await createUser(db, "guest-owner");
    const guest = await createUser(db, "guest-viewer");
    const workspace = await createWorkspace(db, {
      ownerId: owner.id,
      name: "Guest WS",
      slug: "guest-ws",
    });
    const p1 = await createProject(db, {
      workspaceId: workspace.id,
      name: "Allowed",
      slug: "allowed",
      createdAt: new Date("2026-10-01T00:00:00Z"),
    });
    const p2 = await createProject(db, {
      workspaceId: workspace.id,
      name: "Blocked",
      slug: "blocked",
      createdAt: new Date("2026-10-02T00:00:00Z"),
    });
    const allowedTag = await createTagRow(db, { workspaceId: workspace.id, name: "G1" });

    const allowedDone = await createTask(db, {
      workspaceId: workspace.id,
      projectId: p1.id,
      title: "allowed done",
      createdById: owner.id,
      status: "done",
      assigneeId: owner.id,
      dueDate: "2026-10-20",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-19"),
    });
    await tagTask(db, allowedDone.id, allowedTag.id);
    await createTask(db, {
      workspaceId: workspace.id,
      projectId: p1.id,
      title: "allowed overdue",
      createdById: owner.id,
      assigneeId: null,
      status: "todo",
      dueDate: "2026-10-29",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    await createTask(db, {
      workspaceId: workspace.id,
      projectId: p2.id,
      title: "blocked done",
      createdById: owner.id,
      status: "done",
      assigneeId: owner.id,
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-25"),
    });
    await createTask(db, {
      workspaceId: workspace.id,
      title: "loose blocked",
      createdById: owner.id,
      status: "in_progress",
      createdAt: shanghai("2026-09-01"),
      updatedAt: shanghai("2026-09-02"),
    });

    await addGuest(db, workspace.id, guest.id, [p1.id]);

    const data = await getWorkspaceAnalysis(
      {
        workspaceId: workspace.id,
        workspaceSlug: workspace.slug,
        viewerId: guest.id,
        range: 30,
        today: TODAY,
      },
      db,
    );

    expect(data.stats).toEqual({
      inProgress: 0,
      doneThisWeek: 0,
      overdue: 1,
      onTime: { denominator: 1, onTime: 1, ratePercent: 100 },
    });
    expect(data.completionTrend.reduce((sum, p) => sum + p.count, 0)).toBe(1);
    expect(data.projectOverview.map((row) => row.projectName)).toEqual(["Allowed"]);
    expect(data.projectOverview[0]).toMatchObject({
      projectId: p1.id,
      taskCount: 2,
      doneTotal: 1,
    });
    expect(data.projectOverview[0]!.drillDown.tagStats).toEqual([
      { tagId: allowedTag.id, tagName: "G1", color: "purple", doneCount: 1, openCount: 0 },
    ]);
    expect(data.zombieTasks).toEqual([]);
    expect(data.tagStats).toEqual([
      { tagId: allowedTag.id, tagName: "G1", color: "purple", doneCount: 1, openCount: 0 },
    ]);
    expect(data.memberLoad).toEqual({ rows: [], unassignedCount: 1 });

    // 移除白名单后 guest 看不到任何数据。
    await db.delete(workspaceGuestProjects);
    const emptyGuest = await getWorkspaceAnalysis(
      {
        workspaceId: workspace.id,
        workspaceSlug: workspace.slug,
        viewerId: guest.id,
        range: 30,
        today: TODAY,
      },
      db,
    );
    expect(emptyGuest.stats).toEqual({
      inProgress: 0,
      doneThisWeek: 0,
      overdue: 0,
      onTime: { denominator: 0, onTime: 0, ratePercent: null },
    });
    expect(emptyGuest.projectOverview).toEqual([]);
    expect(emptyGuest.tagStats).toEqual([]);
    expect(emptyGuest.memberLoad).toEqual({ rows: [], unassignedCount: 0 });
  });
});

describe.skipIf(!hasTestDatabase)("getWorkSummary 工作汇总", () => {
  const FROM = "2026-10-01";
  const TO = "2026-10-31";
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
    testDbRef.current = db;
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("四桶口径：completed / overdue / inProgress / updated，按上海交易日归属", async () => {
    const me = await createUser(db, "summary-me");
    const workspace = await createWorkspace(db, {
      ownerId: me.id,
      name: "Summary WS",
      slug: "summary-ws",
    });

    const completed = await createTask(db, {
      workspaceId: workspace.id,
      title: "completed in range",
      createdById: me.id,
      status: "done",
      createdAt: shanghai("2026-10-01", "09:00:00"),
      updatedAt: shanghai("2026-10-20", "09:00:00"),
    });
    // 完成于 to+1 的不计入 completed，但按 to 时点 overdue（due < to 且完成日 > to）。
    await createTask(db, {
      workspaceId: workspace.id,
      title: "completed after to",
      createdById: me.id,
      status: "done",
      dueDate: "2026-10-15",
      createdAt: shanghai("2026-10-01", "09:00:00"),
      updatedAt: shanghai("2026-11-01", "09:00:00"),
    });
    const overdue = await createTask(db, {
      workspaceId: workspace.id,
      title: "overdue",
      createdById: me.id,
      status: "todo",
      dueDate: "2026-10-20",
      createdAt: shanghai("2026-10-01", "09:00:00"),
      updatedAt: shanghai("2026-10-01", "09:00:00"),
    });
    const wip = await createTask(db, {
      workspaceId: workspace.id,
      title: "wip",
      createdById: me.id,
      status: "in_progress",
      createdAt: shanghai("2026-10-01", "09:00:00"),
      updatedAt: shanghai("2026-10-05", "09:00:00"),
    });
    const touched = await createTask(db, {
      workspaceId: workspace.id,
      title: "touched",
      createdById: me.id,
      status: "todo",
      createdAt: shanghai("2026-10-01", "09:00:00"),
      updatedAt: shanghai("2026-10-25", "09:00:00"),
    });

    const summary = await getWorkSummary(me.id, FROM, TO, undefined, db);

    expect(summary.from).toBe(FROM);
    expect(summary.to).toBe(TO);
    expect(summary.completed.map((item) => item.id)).toEqual([completed.id]);
    expect(summary.completed[0]).toMatchObject({
      date: "2026-10-20",
      workspaceSlug: workspace.slug,
    });
    expect(summary.overdue).toHaveLength(2);
    expect(summary.overdue.map((item) => item.title).sort()).toEqual(
      ["completed after to", "overdue"].sort(),
    );
    expect(summary.overdue.some((item) => item.id === overdue.id)).toBe(true);
    expect(summary.inProgress.map((item) => item.id)).toEqual([wip.id]);
    expect(summary.updated.map((item) => item.id).sort()).toEqual(
      [completed.id, overdue.id, wip.id, touched.id].sort(),
    );
    expect(summary.counts).toEqual({
      completed: summary.completed.length,
      overdue: summary.overdue.length,
      inProgress: summary.inProgress.length,
      updated: summary.updated.length,
    });
  });

  it("只统计本人且仍是非 guest 成员的任务；跨工作空间成员任务一并汇总", async () => {
    const me = await createUser(db, "scope-me");
    const mate = await createUser(db, "scope-mate");
    const stranger = await createUser(db, "scope-stranger");
    const ws1 = await createWorkspace(db, {
      ownerId: mate.id,
      name: "Scope WS 1",
      slug: "scope-ws-1",
    });
    await addMember(db, ws1.id, me.id, "member");
    const ws2 = await createWorkspace(db, {
      ownerId: me.id,
      name: "Scope WS 2",
      slug: "scope-ws-2",
    });
    const foreign = await createWorkspace(db, {
      ownerId: stranger.id,
      name: "Foreign Scope",
      slug: "foreign-scope",
    });

    const inWs1 = await createTask(db, {
      workspaceId: ws1.id,
      title: "ws1 task",
      createdById: mate.id,
      assigneeId: me.id,
      status: "done",
      createdAt: shanghai("2026-10-10"),
      updatedAt: shanghai("2026-10-20"),
    });
    const inWs2 = await createTask(db, {
      workspaceId: ws2.id,
      title: "ws2 loose task",
      createdById: me.id,
      status: "done",
      createdAt: shanghai("2026-10-10"),
      updatedAt: shanghai("2026-10-21"),
    });
    await createTask(db, {
      workspaceId: ws1.id,
      title: "not mine",
      createdById: mate.id,
      assigneeId: mate.id,
      status: "done",
      createdAt: shanghai("2026-10-10"),
      updatedAt: shanghai("2026-10-20"),
    });
    await createTask(db, {
      workspaceId: foreign.id,
      title: "foreign assigned but not member",
      createdById: stranger.id,
      assigneeId: me.id,
      status: "done",
      createdAt: shanghai("2026-10-10"),
      updatedAt: shanghai("2026-10-20"),
    });

    const unscoped = await getWorkSummary(me.id, FROM, TO, undefined, db);
    expect(unscoped.completed.map((item) => item.id).sort()).toEqual(
      [inWs1.id, inWs2.id].sort(),
    );
    expect(
      unscoped.completed.find((item) => item.id === inWs1.id)?.workspaceSlug,
    ).toBe("scope-ws-1");
    expect(
      unscoped.completed.find((item) => item.id === inWs2.id)?.workspaceSlug,
    ).toBe("scope-ws-2");
  });

  it("scope 进 SQL：workspaceId 限定工作空间，projectIds 限定项目白名单", async () => {
    const me = await createUser(db, "ws-scope-me");
    const mate = await createUser(db, "ws-scope-mate");
    const workspace = await createWorkspace(db, {
      ownerId: mate.id,
      name: "WS Scope A",
      slug: "ws-scope-a",
    });
    await addMember(db, workspace.id, me.id, "member");
    const p1 = await createProject(db, {
      workspaceId: workspace.id,
      name: "P1",
      slug: "ws-scope-p1",
    });
    const p2 = await createProject(db, {
      workspaceId: workspace.id,
      name: "P2",
      slug: "ws-scope-p2",
    });
    const other = await createWorkspace(db, {
      ownerId: mate.id,
      name: "WS Scope B",
      slug: "ws-scope-b",
    });
    await addMember(db, other.id, me.id, "member");
    const otherProject = await createProject(db, {
      workspaceId: other.id,
      name: "Other",
      slug: "ws-scope-other",
    });

    const doneWindow = {
      status: "done" as const,
      createdAt: shanghai("2026-10-15"),
      updatedAt: shanghai("2026-10-25"),
    };
    const loose = await createTask(db, {
      workspaceId: workspace.id,
      title: "ws scope loose",
      createdById: me.id,
      ...doneWindow,
    });
    const inP1 = await createTask(db, {
      workspaceId: workspace.id,
      projectId: p1.id,
      title: "ws scope p1",
      createdById: me.id,
      ...doneWindow,
    });
    const inP2 = await createTask(db, {
      workspaceId: workspace.id,
      projectId: p2.id,
      title: "ws scope p2",
      createdById: me.id,
      ...doneWindow,
    });
    const inOther = await createTask(db, {
      workspaceId: other.id,
      projectId: otherProject.id,
      title: "ws scope other",
      createdById: me.id,
      ...doneWindow,
    });

    const unscoped = await getWorkSummary(me.id, FROM, TO, undefined, db);
    expect(unscoped.completed.map((item) => item.id).sort()).toEqual(
      [loose.id, inP1.id, inP2.id, inOther.id].sort(),
    );

    const workspaceScoped = await getWorkSummary(
      me.id,
      FROM,
      TO,
      { workspaceId: workspace.id },
      db,
    );
    expect(workspaceScoped.completed.map((item) => item.id).sort()).toEqual(
      [loose.id, inP1.id, inP2.id].sort(),
    );

    const projectScoped = await getWorkSummary(
      me.id,
      FROM,
      TO,
      { workspaceId: workspace.id, projectIds: [p1.id] },
      db,
    );
    expect(projectScoped.completed.map((item) => item.id)).toEqual([inP1.id]);
  });
});

let testTaskNumberSeq = 1000;
function nextTaskNumber(): number {
  testTaskNumberSeq += 1;
  return testTaskNumberSeq;
}
