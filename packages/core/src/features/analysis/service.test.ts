import type { SpaceType, TagColor, TaskStatus } from "@open-doing/types";
import { eq, isNotNull } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { generateJoinCode } from "../../lib/join-code";
import { generateUid } from "../../lib/uid";
import type { DbClient } from "../../server/db/client";
import {
  projects,
  tags,
  taskTags,
  tasks,
  teamMemberships,
  teams,
  users,
} from "../../server/db/schema";
import { closeTestDb, setupTestDb } from "../../server/db/testing";

import {
  getPersonalSpaceAnalysis,
  getTeamSpaceAnalysis,
  getWorkSummary,
} from "./service";

/**
 * service 通过默认参数 `= db` 惰性消费 `@open-doing/core/server/db/client` 的 `db`；本用例
 * 沿用 calendar / kanban `service.test.ts` 的 Proxy 模式：每次属性访问读取
 * `testDbRef.current`，把默认 db 指向当前测试库实例。
 *
 * 所有调用仍显式传入 `db`，Proxy 只是保证模块导入阶段不会创建真实连接池。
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

/**
 * 基准日 2026-10-30（周五）：
 * - range 30 窗口 = 2026-10-01 ~ 2026-10-30，逐日 30 桶；
 * - range 7 窗口 = 2026-10-24 ~ 2026-10-30，逐日 7 桶；
 * - range 90 窗口 = 2026-08-02 ~ 2026-10-30，逐日 90 桶；
 * - 本周一（上海）= 2026-10-26；
 * - 近 6 周桶 = 09-21 / 09-28 / 10-05 / 10-12 / 10-19 / 10-26（末桶下标 5）；
 * - 按时率固定窗口 = 2026-10-01 ~ 2026-10-30；
 * - 未来截止 14 桶 = 2026-10-30 ~ 2026-11-12；
 * - 僵尸边界 = 2026-10-16 上海零点。
 */
const TODAY = "2026-10-30";

/** 构造上海时区某天某时刻的 `Date`（写入 timestamptz）。 */
function shanghai(day: string, time = "10:00:00"): Date {
  return new Date(`${day}T${time}+08:00`);
}

async function createUser(db: DbClient, username: string) {
  const id = crypto.randomUUID();
  const uid = generateUid();
  const nickname = `nick-${username}`;
  await db
    .insert(users)
    .values({ id, uid, username, name: nickname ?? username, email: `${id}@test.local`, displayUsername: username });
  return { id, username, nickname };
}

async function createPersonalProject(
  db: DbClient,
  input: { ownerId: string; name: string; slug: string },
) {
  const id = crypto.randomUUID();
  await db
    .insert(projects)
    .values({ id, ownerId: input.ownerId, name: input.name, slug: input.slug });
  return { id };
}

async function createTeam(db: DbClient, input: { ownerId: string; name: string; slug: string }) {
  const id = crypto.randomUUID();
  await db.insert(teams).values({ id, ...input, joinCode: generateJoinCode() });
  return { id, slug: input.slug };
}

async function createTeamProject(
  db: DbClient,
  input: { teamId: string; name: string; slug: string; createdAt?: Date },
) {
  const id = crypto.randomUUID();
  await db.insert(projects).values({
    id,
    teamId: input.teamId,
    name: input.name,
    slug: input.slug,
    ...(input.createdAt ? { createdAt: input.createdAt } : {}),
  });
  return { id };
}

/** 团队成员关系夹具：joinedAt 显式给定，保证 `listMembers` 的排序稳定。 */
async function addTeamMember(
  db: DbClient,
  input: {
    teamId: string;
    userId: string;
    role: "owner" | "admin" | "member";
    joinedAt: Date;
  },
) {
  await db.insert(teamMemberships).values({
    teamId: input.teamId,
    userId: input.userId,
    role: input.role,
    joinedAt: input.joinedAt,
  });
}

/** 任务夹具：createdAt / updatedAt 必须显式给定，避免依赖数据库 now()。 */
async function createTask(
  db: DbClient,
  input: {
    title: string;
    createdById: string;
    assigneeId?: string | null;
    status?: TaskStatus;
    spaceType?: SpaceType;
    projectId?: string | null;
    dueDate?: string | null;
    createdAt: Date;
    updatedAt: Date;
    /** done 任务的完成时刻；缺省回落到 updatedAt（与迁移回填同口径）。 */
    completedAt?: Date | null;
  },
) {
  const id = crypto.randomUUID();
  await db.insert(tasks).values({
    id,
    spaceType: input.spaceType ?? "personal",
    projectId: input.projectId ?? null,
    title: input.title,
    status: input.status ?? "todo",
    dueDate: input.dueDate ?? null,
    // 显式 `null` 表示未指派；只有省略字段时才回落到创建人。
    assigneeId:
      input.assigneeId === undefined ? input.createdById : input.assigneeId,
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
  return { id };
}

/** 直插空间级标签（个人池 / 团队池共用夹具）。 */
async function createTagRow(
  db: DbClient,
  input: {
    teamId?: string | null;
    ownerId?: string | null;
    name: string;
    color?: TagColor;
  },
) {
  const id = crypto.randomUUID();
  await db.insert(tags).values({
    id,
    teamId: input.teamId ?? null,
    ownerId: input.ownerId ?? null,
    name: input.name,
    color: input.color ?? "purple",
  });
  return { id, name: input.name };
}

async function tagTask(db: DbClient, taskId: string, tagId: string) {
  await db.insert(taskTags).values({ taskId, tagId });
}

describe.skipIf(!hasTestDatabase)("个人空间 Analysis 聚合", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
    testDbRef.current = db;
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("① 空库：统计全 0、按时率 null、趋势全 0 桶、项目概览为空", async () => {
    const member = await createUser(db, "member");

    const data = await getPersonalSpaceAnalysis(member.id, 30, TODAY, db);

    expect(data.variant).toBe("personal");
    expect(data.stats).toEqual({
      inProgress: 0,
      doneThisWeek: 0,
      overdue: 0,
      onTime: { denominator: 0, onTime: 0, ratePercent: null },
    });

    // range 30 → 30 个逐日桶（含 0）。
    expect(data.completionTrend).toHaveLength(30);
    expect(data.completionTrend[0]).toEqual({ label: "2026-10-01", count: 0 });
    expect(data.completionTrend[29]).toEqual({ label: "2026-10-30", count: 0 });
    expect(data.completionTrend.every((point) => point.count === 0)).toBe(true);

    expect(data.createdVsCompleted).toHaveLength(30);
    expect(
      data.createdVsCompleted.every(
        (point) => point.created === 0 && point.completed === 0,
      ),
    ).toBe(true);

    // 未来截止固定 14 个逐日桶。
    expect(data.futureDue).toHaveLength(14);
    expect(data.futureDue[0]).toEqual({ label: "2026-10-30", count: 0 });
    expect(data.futureDue[13]).toEqual({ label: "2026-11-12", count: 0 });
    expect(data.futureDue.every((point) => point.count === 0)).toBe(true);

    expect(data.projectOverview).toEqual([]);
    expect(data.zombieTasks).toEqual([]);
    expect(data.tagStats).toEqual([]);
  });

  it("② 完成趋势按上海完成日落桶；三档（7/30/90）均为逐日，窗口外不计入", async () => {
    const member = await createUser(db, "member");
    await createTask(db, {
      title: "十月十五完成",
      createdById: member.id,
      status: "done",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-15"),
    });

    const wide = await getPersonalSpaceAnalysis(member.id, 30, TODAY, db);
    const wideByLabel = new Map(wide.completionTrend.map((point) => [point.label, point.count]));
    // 上海 2026-10-15 落 10-15 桶（不是 UTC 日期的 10-14/10-15 漂移）。
    expect(wideByLabel.get("2026-10-15")).toBe(1);
    expect(wide.completionTrend.reduce((sum, point) => sum + point.count, 0)).toBe(1);

    // range 7 窗口 = 10-24 ~ 10-30，10-15 不在其中。
    const narrow = await getPersonalSpaceAnalysis(member.id, 7, TODAY, db);
    expect(narrow.completionTrend).toHaveLength(7);
    expect(narrow.completionTrend.every((point) => point.count === 0)).toBe(true);

    // range 90 也逐日：桶数 = 窗口天数（90），10-15 落自己的日期桶。
    const quarterly = await getPersonalSpaceAnalysis(member.id, 90, TODAY, db);
    expect(quarterly.completionTrend).toHaveLength(90);
    expect(quarterly.completionTrend[0]).toEqual({ label: "2026-08-02", count: 0 });
    const quarterlyByLabel = new Map(
      quarterly.completionTrend.map((point) => [point.label, point.count]),
    );
    expect(quarterlyByLabel.get("2026-10-15")).toBe(1);
    expect(quarterly.completionTrend.reduce((sum, point) => sum + point.count, 0)).toBe(1);
  });

  it("③ 新增与完成按各自上海日分桶，互不干扰", async () => {
    const member = await createUser(db, "member");

    // 同日创建 + 完成：同一桶两点都计数。
    await createTask(db, {
      title: "同日创建并完成",
      createdById: member.id,
      status: "done",
      createdAt: shanghai("2026-10-10", "09:00:00"),
      updatedAt: shanghai("2026-10-10", "18:00:00"),
    });
    // 只创建未完成：只进 created。
    await createTask(db, {
      title: "只创建",
      createdById: member.id,
      status: "todo",
      createdAt: shanghai("2026-10-12"),
      updatedAt: shanghai("2026-10-12"),
    });
    // 窗口外创建、窗口内完成：只进 completed。
    await createTask(db, {
      title: "窗口外创建窗口内完成",
      createdById: member.id,
      status: "done",
      createdAt: shanghai("2026-09-20"),
      updatedAt: shanghai("2026-10-13"),
    });

    const data = await getPersonalSpaceAnalysis(member.id, 30, TODAY, db);
    const byLabel = new Map(data.createdVsCompleted.map((point) => [point.label, point]));

    expect(byLabel.get("2026-10-10")).toEqual({ label: "2026-10-10", created: 1, completed: 1 });
    expect(byLabel.get("2026-10-12")).toEqual({ label: "2026-10-12", created: 1, completed: 0 });
    // 09-20 不在窗口内：该桶 created 必须为 0，completed 只来自完成日。
    expect(byLabel.get("2026-10-13")).toEqual({ label: "2026-10-13", created: 0, completed: 1 });

    expect(data.createdVsCompleted.reduce((sum, point) => sum + point.created, 0)).toBe(2);
    expect(data.createdVsCompleted.reduce((sum, point) => sum + point.completed, 0)).toBe(2);
  });

  it("④ 按时率固定近 30 天：分母只含有截止的 done，ratePercent 四舍五入", async () => {
    const member = await createUser(db, "member");

    // 按时：完成日 = 截止日。
    await createTask(db, {
      title: "按时完成",
      createdById: member.id,
      status: "done",
      dueDate: "2026-10-20",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-19"),
    });
    // 按时：完成日 = 截止日边界（<= 含等号）。
    await createTask(db, {
      title: "截止当天完成",
      createdById: member.id,
      status: "done",
      dueDate: "2026-10-25",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-25"),
    });
    // 逾期完成：完成日晚于截止日。
    await createTask(db, {
      title: "逾期完成",
      createdById: member.id,
      status: "done",
      dueDate: "2026-10-10",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-11"),
    });
    // 无截止：不进分母。
    await createTask(db, {
      title: "无截止完成",
      createdById: member.id,
      status: "done",
      dueDate: null,
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-15"),
    });
    // 固定窗口外（09-20 完成）：即使按时也不进分母。
    await createTask(db, {
      title: "窗口外按时完成",
      createdById: member.id,
      status: "done",
      dueDate: "2026-09-21",
      createdAt: shanghai("2026-09-01"),
      updatedAt: shanghai("2026-09-20"),
    });
    // 边界：完成日恰为 today-29（2026-10-01）→ 进分母。
    // 若窗口起点被误写成 today-30（09-30），下面这条 09-30 完成会混入分母。
    await createTask(db, {
      title: "窗口起点完成",
      createdById: member.id,
      status: "done",
      dueDate: "2026-10-05",
      createdAt: shanghai("2026-09-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    // 边界：完成日恰为 today-30（2026-09-30）→ 不进分母。
    await createTask(db, {
      title: "窗口前一天完成",
      createdById: member.id,
      status: "done",
      dueDate: "2026-10-01",
      createdAt: shanghai("2026-09-01"),
      updatedAt: shanghai("2026-09-30"),
    });

    // 用 range=7 调用：按时率固定近 30 天，不随 range 缩小。
    // 分母 = 10-19 / 10-25 / 10-11 / 10-01 四条有截止的 done；09-30 与 09-20 被窗口排除。
    const data = await getPersonalSpaceAnalysis(member.id, 7, TODAY, db);
    expect(data.stats.onTime).toEqual({
      denominator: 4,
      onTime: 3,
      ratePercent: 75,
    });

    // 删除全部有截止的任务后：分母 0 → ratePercent null（无除零 / NaN）。
    await db.delete(tasks).where(isNotNull(tasks.dueDate));
    const after = await getPersonalSpaceAnalysis(member.id, 7, TODAY, db);
    expect(after.stats.onTime).toEqual({
      denominator: 0,
      onTime: 0,
      ratePercent: null,
    });
  });

  it("⑤ overdue：未完成且 dueDate < today（当天不算），done 不算；doneThisWeek 只看本周", async () => {
    const member = await createUser(db, "member");

    await createTask(db, {
      title: "昨天到期未完成",
      createdById: member.id,
      dueDate: "2026-10-29",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    await createTask(db, {
      title: "今天到期",
      createdById: member.id,
      dueDate: "2026-10-30",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    await createTask(db, {
      title: "进行中已逾期",
      createdById: member.id,
      status: "in_progress",
      dueDate: "2026-10-28",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    await createTask(db, {
      title: "过去已完成的截止",
      createdById: member.id,
      status: "done",
      dueDate: "2026-10-01",
      createdAt: shanghai("2026-09-01"),
      updatedAt: shanghai("2026-09-30"),
    });
    // 本周完成（上海 10-27）：`doneThisWeek` 应为非 0。
    await createTask(db, {
      title: "本周完成",
      createdById: member.id,
      status: "done",
      dueDate: null,
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-27"),
    });

    const data = await getPersonalSpaceAnalysis(member.id, 30, TODAY, db);

    // 昨天到期 + 进行中逾期 = 2；今天到期、done 过期任务都不算。
    expect(data.stats.overdue).toBe(2);
    // 进行中 1 条；本周完成 1 条（09-30 完成的旧任务不算本周）。
    expect(data.stats.inProgress).toBe(1);
    expect(data.stats.doneThisWeek).toBe(1);
  });

  it("⑥ futureDue：未完成且 dueDate ∈ [today, today+13]，首末桶含端点", async () => {
    const member = await createUser(db, "member");

    await createTask(db, {
      title: "今天到期",
      createdById: member.id,
      dueDate: "2026-10-30",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    await createTask(db, {
      title: "末桶到期",
      createdById: member.id,
      dueDate: "2026-11-12",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    // 说明：查询里的 `lte(tasks.dueDate, futureEnd)` 是 SQL 侧纵深防御。
    // 即使去掉该条件，窗口外的日期也会被 `bucketIndexForDay` 丢弃（返回 -1），
    // 输出层无法观察到差异——本夹具只作语义备忘，上界保护由 SQL 条件承担。
    await createTask(db, {
      title: "超出窗口",
      createdById: member.id,
      dueDate: "2026-11-13",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    await createTask(db, {
      title: "未来但已完成",
      createdById: member.id,
      status: "done",
      dueDate: "2026-11-01",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    await createTask(db, {
      title: "已逾期不进入未来分布",
      createdById: member.id,
      dueDate: "2026-10-29",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });

    const data = await getPersonalSpaceAnalysis(member.id, 30, TODAY, db);

    expect(data.futureDue).toHaveLength(14);
    expect(data.futureDue[0]).toEqual({ label: "2026-10-30", count: 1 });
    expect(data.futureDue[13]).toEqual({ label: "2026-11-12", count: 1 });
    expect(data.futureDue.reduce((sum, point) => sum + point.count, 0)).toBe(2);
  });

  it("个人项目概览：任意状态任务的项目成行（快照口径），零完成项目 progress=0", async () => {
    const member = await createUser(db, "member");
    const onlyOpen = await createPersonalProject(db, {
      ownerId: member.id,
      name: "OnlyOpen",
      slug: "only-open",
    });

    // 只有 open 任务：旧对比口径（窗口内有完成才成行）不会出现，快照口径必须出现。
    await createTask(db, {
      title: "唯一待办",
      createdById: member.id,
      projectId: onlyOpen.id,
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });

    const data = await getPersonalSpaceAnalysis(member.id, 30, TODAY, db);

    expect(data.projectOverview).toEqual([
      {
        projectId: onlyOpen.id,
        projectName: "OnlyOpen",
        spaceType: "personal",
        progressPercent: 0,
        hasOverdue: false,
        hasDueSoon: false,
        doneInRange: 0,
        weeklyDone: [0, 0, 0, 0, 0, 0],
        doneTotal: 0,
        taskCount: 1,
        drillDown: {
          projectId: onlyOpen.id,
          tagStats: [],
          statusCounts: { todo: 1, inProgress: 0, done: 0 },
        },
        tagTotals: [],
      },
    ]);
  });

  it("个人项目概览「无项目」聚合行：projectId=null，进度/健康/周桶按无项目任务集计算", async () => {
    const member = await createUser(db, "member");
    const mate = await createUser(db, "mate");
    const team = await createTeam(db, { ownerId: mate.id, name: "T", slug: "t" });

    // 个人散任务（done + 逾期待办）与被指派的团队散任务：不按 spaceType 分行，
    // 个人视角只有一个「无项目」聚合行。
    await createTask(db, {
      title: "个人散完成",
      createdById: member.id,
      status: "done",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-27"),
    });
    await createTask(db, {
      title: "个人散逾期",
      createdById: member.id,
      dueDate: "2026-10-29",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    await createTask(db, {
      title: "团队散进行中",
      createdById: mate.id,
      assigneeId: member.id,
      spaceType: "team",
      status: "in_progress",
      dueDate: "2026-10-30",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-28"),
    });

    const data = await getPersonalSpaceAnalysis(member.id, 30, TODAY, db);

    // 手算：1/3 完成 → 33%；逾期 + 临期各 1；完成日 10-27 落末周桶与 range 30 窗口。
    expect(data.projectOverview).toEqual([
      {
        projectId: null,
        projectName: "",
        spaceType: "personal",
        progressPercent: 33,
        hasOverdue: true,
        hasDueSoon: true,
        doneInRange: 1,
        weeklyDone: [0, 0, 0, 0, 0, 1],
        doneTotal: 1,
        taskCount: 3,
        drillDown: {
          projectId: null,
          tagStats: [],
          statusCounts: { todo: 1, inProgress: 1, done: 1 },
        },
        tagTotals: [],
      },
    ]);
  });

  it("个人项目概览：进度=我的 done/我的全部，hasOverdue/hasDueSoon 用 isDueSoon", async () => {
    const member = await createUser(db, "member");
    const mate = await createUser(db, "mate");
    const team = await createTeam(db, { ownerId: mate.id, name: "T", slug: "t" });
    const alpha = await createTeamProject(db, {
      teamId: team.id,
      name: "Alpha",
      slug: "alpha",
      createdAt: shanghai("2026-10-01"),
    });
    const beta = await createTeamProject(db, {
      teamId: team.id,
      name: "Beta",
      slug: "beta",
      createdAt: shanghai("2026-10-02"),
    });

    // Alpha（指派给我的团队项目）：我的 1 done + 1 逾期未完成 → 进度 50、hasOverdue。
    await createTask(db, {
      title: "Alpha 完成",
      createdById: mate.id,
      assigneeId: member.id,
      spaceType: "team",
      projectId: alpha.id,
      status: "done",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-05"),
    });
    await createTask(db, {
      title: "Alpha 我的逾期",
      createdById: mate.id,
      assigneeId: member.id,
      spaceType: "team",
      projectId: alpha.id,
      dueDate: "2026-10-29",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    // Beta：我的临期（今天到期 → isDueSoon）+ mate 自己的逾期（不算我的行）。
    await createTask(db, {
      title: "Beta 今天到期",
      createdById: mate.id,
      assigneeId: member.id,
      spaceType: "team",
      projectId: beta.id,
      dueDate: "2026-10-30",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    await createTask(db, {
      title: "Beta 他人的逾期",
      createdById: mate.id,
      assigneeId: mate.id,
      spaceType: "team",
      projectId: beta.id,
      dueDate: "2026-10-29",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });

    const data = await getPersonalSpaceAnalysis(member.id, 30, TODAY, db);

    expect(data.projectOverview).toEqual([
      {
        projectId: alpha.id,
        projectName: "Alpha",
        spaceType: "team",
        progressPercent: 50,
        hasOverdue: true,
        hasDueSoon: false,
        doneInRange: 1,
        weeklyDone: [0, 0, 1, 0, 0, 0],
        doneTotal: 1,
        taskCount: 2,
        drillDown: {
          projectId: alpha.id,
          tagStats: [],
          statusCounts: { todo: 1, inProgress: 0, done: 1 },
        },
        tagTotals: [],
      },
      {
        projectId: beta.id,
        projectName: "Beta",
        spaceType: "team",
        progressPercent: 0,
        hasOverdue: false,
        hasDueSoon: true,
        doneInRange: 0,
        weeklyDone: [0, 0, 0, 0, 0, 0],
        doneTotal: 0,
        taskCount: 1,
        drillDown: {
          projectId: beta.id,
          tagStats: [],
          statusCounts: { todo: 1, inProgress: 0, done: 0 },
        },
        tagTotals: [],
      },
    ]);
  });

  it("⑧ 范围谓词只看 assigneeId：指派给我的团队任务计入，他人的个人任务不计入", async () => {
    const member = await createUser(db, "member");
    const other = await createUser(db, "other");
    const team = await createTeam(db, {
      ownerId: member.id,
      name: "增长突击队",
      slug: "growth-squad",
    });
    const teamProject = await createTeamProject(db, {
      teamId: team.id,
      name: "团队项目",
      slug: "growth",
    });

    await createTask(db, {
      title: "指派给我的团队完成",
      createdById: other.id,
      assigneeId: member.id,
      spaceType: "team",
      projectId: teamProject.id,
      status: "done",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-05"),
    });
    await createTask(db, {
      title: "他人的个人完成",
      createdById: other.id,
      assigneeId: other.id,
      spaceType: "personal",
      status: "done",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-05"),
    });

    const data = await getPersonalSpaceAnalysis(member.id, 30, TODAY, db);

    expect(data.completionTrend.reduce((sum, point) => sum + point.count, 0)).toBe(1);
    expect(data.projectOverview).toEqual([
      {
        projectId: teamProject.id,
        projectName: "团队项目",
        spaceType: "team",
        progressPercent: 100,
        hasOverdue: false,
        hasDueSoon: false,
        doneInRange: 1,
        weeklyDone: [0, 0, 1, 0, 0, 0],
        doneTotal: 1,
        taskCount: 1,
        drillDown: {
          projectId: teamProject.id,
          tagStats: [],
          statusCounts: { todo: 0, inProgress: 0, done: 1 },
        },
        tagTotals: [],
      },
    ]);
  });

  it("个人僵尸任务：含无项目个人任务，projectName=null；其余口径与团队一致", async () => {
    const member = await createUser(db, "member");
    const other = await createUser(db, "other");
    const solo = await createPersonalProject(db, {
      ownerId: member.id,
      name: "Solo",
      slug: "solo",
    });
    const mate = await createUser(db, "mate");
    const team = await createTeam(db, { ownerId: mate.id, name: "T", slug: "t" });
    const teamProject = await createTeamProject(db, {
      teamId: team.id,
      name: "TeamProj",
      slug: "tp",
    });

    // 插入顺序故意打乱，排序必须由 updatedAt 决定（升序、最久在前）。
    const teamZombie = await createTask(db, {
      title: "团队指派僵尸",
      createdById: mate.id,
      assigneeId: member.id,
      spaceType: "team",
      projectId: teamProject.id,
      status: "in_progress",
      createdAt: shanghai("2026-09-01"),
      updatedAt: shanghai("2026-10-13"),
    });
    const loose = await createTask(db, {
      title: "无项目僵尸",
      createdById: member.id,
      status: "in_progress",
      createdAt: shanghai("2026-09-01"),
      updatedAt: shanghai("2026-10-14"),
    });
    const inProject = await createTask(db, {
      title: "项目内僵尸",
      createdById: member.id,
      status: "in_progress",
      projectId: solo.id,
      createdAt: shanghai("2026-09-01"),
      updatedAt: shanghai("2026-10-15"),
    });
    // 边界：today-14 当天凌晨不算僵尸（同团队口径）。
    const boundary = await createTask(db, {
      title: "边界当日凌晨",
      createdById: member.id,
      status: "in_progress",
      createdAt: shanghai("2026-09-01"),
      updatedAt: shanghai("2026-10-16", "00:05"),
    });
    // 非进行中 / 他人任务不算。
    await createTask(db, {
      title: "陈年待办",
      createdById: member.id,
      status: "todo",
      createdAt: shanghai("2026-09-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    await createTask(db, {
      title: "他人僵尸",
      createdById: other.id,
      status: "in_progress",
      createdAt: shanghai("2026-09-01"),
      updatedAt: shanghai("2026-10-01"),
    });

    const data = await getPersonalSpaceAnalysis(member.id, 30, TODAY, db);

    expect(data.zombieTasks).toEqual([
      {
        id: teamZombie.id,
        title: "团队指派僵尸",
        projectName: "TeamProj",
        assigneeName: "nick-member",
        stalledDays: 17,
      },
      {
        id: loose.id,
        title: "无项目僵尸",
        projectName: null,
        assigneeName: "nick-member",
        stalledDays: 16,
      },
      {
        id: inProject.id,
        title: "项目内僵尸",
        projectName: "Solo",
        assigneeName: "nick-member",
        stalledDays: 15,
      },
    ]);
    expect(data.zombieTasks.some((task) => task.id === boundary.id)).toBe(false);
  });

  it("个人下钻：团队项目行走团队标签池（我任务上的标签）；个人池规则只约束顶层 tagStats", async () => {
    const me = await createUser(db, "me");
    const mate = await createUser(db, "mate");
    const team = await createTeam(db, { ownerId: mate.id, name: "T", slug: "t" });
    const teamProject = await createTeamProject(db, {
      teamId: team.id,
      name: "TeamProj",
      slug: "tp",
    });
    const personalProject = await createPersonalProject(db, {
      ownerId: me.id,
      name: "MineProj",
      slug: "mp",
    });
    const teamTag = await createTagRow(db, { teamId: team.id, name: "TTag" });
    const personalTag = await createTagRow(db, { ownerId: me.id, name: "MTag", color: "mint" });

    // 我在团队项目上的 done，挂团队池标签 → 进该团队行的下钻。
    const mineTeamTask = await createTask(db, {
      title: "我的团队完成",
      createdById: mate.id,
      assigneeId: me.id,
      spaceType: "team",
      projectId: teamProject.id,
      status: "done",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-20"),
    });
    await tagTask(db, mineTeamTask.id, teamTag.id);
    // mate 自己的团队任务：即使挂同一团队标签，也不进「我的」下钻。
    const mateTeamTask = await createTask(db, {
      title: "他人的团队待办",
      createdById: mate.id,
      assigneeId: mate.id,
      spaceType: "team",
      projectId: teamProject.id,
      status: "todo",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    await tagTask(db, mateTeamTask.id, teamTag.id);
    // 我的个人任务挂个人池标签 → 进个人行下钻与顶层 tagStats。
    const personalTask = await createTask(db, {
      title: "个人待办",
      createdById: me.id,
      projectId: personalProject.id,
      status: "todo",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    await tagTask(db, personalTask.id, personalTag.id);

    const data = await getPersonalSpaceAnalysis(me.id, 30, TODAY, db);

    const teamRow = data.projectOverview.find((row) => row.projectId === teamProject.id);
    expect(teamRow?.drillDown.tagStats).toEqual([
      { tagId: teamTag.id, tagName: "TTag", color: "purple", doneCount: 1, openCount: 0 },
    ]);
    const personalRow = data.projectOverview.find(
      (row) => row.projectId === personalProject.id,
    );
    expect(personalRow?.drillDown.tagStats).toEqual([
      { tagId: personalTag.id, tagName: "MTag", color: "mint", doneCount: 0, openCount: 1 },
    ]);

    // 顶层 tagStats 维持个人池 × 个人任务：团队池标签不入。
    expect(data.tagStats).toHaveLength(1);
    expect(data.tagStats[0]).toMatchObject({ tagName: "MTag", openCount: 1 });
  });

  it("⑨ 范围谓词覆盖 stats / createdVsCompleted / futureDue：他人任务不进任何聚合", async () => {
    const member = await createUser(db, "member");
    const other = await createUser(db, "other");

    // 给 member 与 other 各造一组形状相同的任务：只要任一查询漏掉
    // `eq(tasks.assigneeId, userId)`，计数就会翻倍 / 对对碰。
    const seedScopeFixture = async (ownerId: string) => {
      await createTask(db, { title: "进行中", createdById: ownerId, assigneeId: ownerId, status: "in_progress", createdAt: shanghai("2026-10-01"), updatedAt: shanghai("2026-10-01") });
      await createTask(db, { title: "逾期", createdById: ownerId, assigneeId: ownerId, dueDate: "2026-10-29", createdAt: shanghai("2026-10-01"), updatedAt: shanghai("2026-10-01") });
      await createTask(db, { title: "未来到期", createdById: ownerId, assigneeId: ownerId, dueDate: "2026-11-02", createdAt: shanghai("2026-10-01"), updatedAt: shanghai("2026-10-01") });
      await createTask(db, { title: "窗口内创建", createdById: ownerId, assigneeId: ownerId, createdAt: shanghai("2026-10-20"), updatedAt: shanghai("2026-10-20") });
    };
    await seedScopeFixture(member.id);
    await seedScopeFixture(other.id);

    const data = await getPersonalSpaceAnalysis(member.id, 30, TODAY, db);

    // 进行中 / 逾期各恰好 1（member 的那条）。
    expect(data.stats.inProgress).toBe(1);
    expect(data.stats.overdue).toBe(1);

    // 4 条 member 任务均在窗口内创建；other 的 4 条不得计入。
    const createdByLabel = new Map(
      data.createdVsCompleted.map((point) => [point.label, point.created]),
    );
    expect(data.createdVsCompleted.reduce((sum, point) => sum + point.created, 0)).toBe(4);
    expect(createdByLabel.get("2026-10-20")).toBe(1);

    // 未来到期分布只有 member 的 1 条。
    expect(data.futureDue.reduce((sum, point) => sum + point.count, 0)).toBe(1);
  });

  it("⑩ 上海日换算跨 UTC 日期边界：完成日 / 创建日按 Asia/Shanghai 归属", async () => {
    const member = await createUser(db, "member");
    // 上海 2026-10-15 00:30 = UTC 2026-10-14T16:30Z；
    // 上海 2026-10-16 00:30 = UTC 2026-10-15T16:30Z。
    // 若会话时区不是 +08:00（如容器默认 UTC），两条会各自提前一天落到
    // 10-14 / 10-15。
    await createTask(db, {
      title: "跨 UTC 边界完成",
      createdById: member.id,
      status: "done",
      createdAt: shanghai("2026-10-16", "00:30:00"),
      updatedAt: shanghai("2026-10-15", "00:30:00"),
    });

    const data = await getPersonalSpaceAnalysis(member.id, 30, TODAY, db);

    const trendByLabel = new Map(
      data.completionTrend.map((point) => [point.label, point.count]),
    );
    expect(trendByLabel.get("2026-10-15")).toBe(1);
    expect(trendByLabel.get("2026-10-14")).toBe(0);

    const byLabel = new Map(data.createdVsCompleted.map((point) => [point.label, point]));
    expect(byLabel.get("2026-10-16")).toEqual({ label: "2026-10-16", created: 1, completed: 0 });
    expect(byLabel.get("2026-10-15")).toEqual({ label: "2026-10-15", created: 0, completed: 1 });
    expect(byLabel.get("2026-10-14")).toEqual({ label: "2026-10-14", created: 0, completed: 0 });
  });

  it("编辑已完成任务不移动完成日", async () => {
    const member = await createUser(db, "member");
    const { id } = await createTask(db, {
      title: "完成于十月五日",
      createdById: member.id,
      status: "done",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-05"),
      completedAt: shanghai("2026-10-05"),
    });

    // 模拟编辑标题：写入点推进 updatedAt，completed_at 保持不变。
    await db
      .update(tasks)
      .set({ title: "改过标题的任务", updatedAt: shanghai("2026-10-20") })
      .where(eq(tasks.id, id));

    const data = await getPersonalSpaceAnalysis(member.id, 30, TODAY, db);
    const trendByLabel = new Map(
      data.completionTrend.map((point) => [point.label, point.count]),
    );
    expect(trendByLabel.get("2026-10-05")).toBe(1);
    expect(trendByLabel.get("2026-10-20")).toBe(0);
  });
});

describe.skipIf(!hasTestDatabase)("团队空间 Analysis 聚合", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
    testDbRef.current = db;
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("① 空团队：统计全 0、完成趋势全 0 桶、成员负载全 0、无项目 / 僵尸", async () => {
    const owner = await createUser(db, "林夏");
    const team = await createTeam(db, {
      ownerId: owner.id,
      name: "分析小队",
      slug: "analysis-squad",
    });
    await addTeamMember(db, {
      teamId: team.id,
      userId: owner.id,
      role: "owner",
      joinedAt: shanghai("2026-10-01"),
    });

    const data = await getTeamSpaceAnalysis(
      { teamId: team.id, teamSlug: team.slug, range: 30, today: TODAY },
      db,
    );

    expect(data.variant).toBe("team");
    expect(data.stats).toEqual({
      inProgress: 0,
      doneThisWeek: 0,
      overdue: 0,
      onTime: { denominator: 0, onTime: 0, ratePercent: null },
    });
    expect(data.completionTrend).toHaveLength(30);
    expect(data.completionTrend[0]).toEqual({ label: "2026-10-01", count: 0 });
    expect(data.completionTrend[29]).toEqual({ label: "2026-10-30", count: 0 });
    expect(data.completionTrend.every((point) => point.count === 0)).toBe(true);
    expect(data.createdVsCompleted.every((point) => point.created === 0 && point.completed === 0)).toBe(true);
    expect(data.futureDue.every((point) => point.count === 0)).toBe(true);
    expect(data.memberLoad).toEqual({
      rows: [
        {
          userId: owner.id,
          username: "林夏",
          nickname: "nick-林夏",
          inProgress: 0,
          dueSoon: 0,
          overdue: 0,
        },
      ],
      unassignedCount: 0,
    });
    expect(data.projectOverview).toEqual([]);
    expect(data.zombieTasks).toEqual([]);
  });

  it("② 快照映射：成员负载与项目概览透传，健康徽标 / 状态计数随行", async () => {
    const owner = await createUser(db, "林夏");
    const member = await createUser(db, "阿泽");
    const team = await createTeam(db, {
      ownerId: owner.id,
      name: "分析小队",
      slug: "analysis-squad",
    });
    // 成员加入顺序决定 members 行序：owner 在前。
    await addTeamMember(db, {
      teamId: team.id,
      userId: owner.id,
      role: "owner",
      joinedAt: shanghai("2026-10-01"),
    });
    await addTeamMember(db, {
      teamId: team.id,
      userId: member.id,
      role: "member",
      joinedAt: shanghai("2026-10-02"),
    });

    // 项目 createdAt 显式给定：getTeamOverview 按 createdAt 升序输出。
    const product = await createTeamProject(db, {
      teamId: team.id,
      name: "产品迭代",
      slug: "product",
      createdAt: shanghai("2026-10-01", "09:00:00"),
    });
    const growth = await createTeamProject(db, {
      teamId: team.id,
      name: "增长实验",
      slug: "growth",
      createdAt: shanghai("2026-10-02", "09:00:00"),
    });
    const empty = await createTeamProject(db, {
      teamId: team.id,
      name: "空项目",
      slug: "empty",
      createdAt: shanghai("2026-10-03", "09:00:00"),
    });

    // 产品迭代：done(1) + in_progress(0.5) + todo(0) → 项目进度 0.5。
    await createTask(db, {
      title: "产品完成",
      createdById: owner.id,
      assigneeId: owner.id,
      spaceType: "team",
      projectId: product.id,
      status: "done",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-27"),
    });
    await createTask(db, {
      title: "产品进行中",
      createdById: owner.id,
      assigneeId: owner.id,
      spaceType: "team",
      projectId: product.id,
      status: "in_progress",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-28"),
    });
    await createTask(db, {
      title: "产品逾期待办",
      createdById: owner.id,
      assigneeId: owner.id,
      spaceType: "team",
      projectId: product.id,
      status: "todo",
      dueDate: "2026-10-29",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-29"),
    });
    // 增长实验：单条 in_progress(0.5)，明天到期 → hasDueSoon。
    await createTask(db, {
      title: "增长进行中",
      createdById: owner.id,
      assigneeId: member.id,
      spaceType: "team",
      projectId: growth.id,
      status: "in_progress",
      dueDate: "2026-10-31",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-28"),
    });

    const data = await getTeamSpaceAnalysis(
      { teamId: team.id, teamSlug: team.slug, range: 30, today: TODAY },
      db,
    );

    // 手算：inProgress = 2；本周完成 1（10-27）；逾期 1；done 任务无截止 → 按时率分母 0。
    expect(data.stats).toEqual({
      inProgress: 2,
      doneThisWeek: 1,
      overdue: 1,
      onTime: { denominator: 0, onTime: 0, ratePercent: null },
    });

    // 成员负载逐行裁成 DTO（丢弃 tasks / href / email）。
    expect(data.memberLoad.rows).toEqual([
      {
        userId: owner.id,
        username: "林夏",
        nickname: "nick-林夏",
        inProgress: 1,
        dueSoon: 0,
        overdue: 1,
      },
      {
        userId: member.id,
        username: "阿泽",
        nickname: "nick-阿泽",
        inProgress: 1,
        dueSoon: 1,
        overdue: 0,
      },
    ]);
    expect(data.memberLoad.unassignedCount).toBe(0);

    expect(data.projectOverview).toEqual([
      {
        projectId: product.id,
        projectName: "产品迭代",
        spaceType: "team",
        progressPercent: 50,
        hasOverdue: true,
        hasDueSoon: false,
        doneInRange: 1,
        weeklyDone: [0, 0, 0, 0, 0, 1],
        doneTotal: 1,
        taskCount: 3,
        drillDown: {
          projectId: product.id,
          tagStats: [],
          statusCounts: { todo: 1, inProgress: 1, done: 1 },
        },
        tagTotals: [],
      },
      {
        projectId: growth.id,
        projectName: "增长实验",
        spaceType: "team",
        progressPercent: 50,
        hasOverdue: false,
        hasDueSoon: true,
        doneInRange: 0,
        weeklyDone: [0, 0, 0, 0, 0, 0],
        doneTotal: 0,
        taskCount: 1,
        drillDown: {
          projectId: growth.id,
          tagStats: [],
          statusCounts: { todo: 0, inProgress: 1, done: 0 },
        },
        tagTotals: [],
      },
      {
        projectId: empty.id,
        projectName: "空项目",
        spaceType: "team",
        progressPercent: 0,
        hasOverdue: false,
        hasDueSoon: false,
        doneInRange: 0,
        weeklyDone: [0, 0, 0, 0, 0, 0],
        doneTotal: 0,
        taskCount: 0,
        drillDown: {
          projectId: empty.id,
          tagStats: [],
          statusCounts: { todo: 0, inProgress: 0, done: 0 },
        },
        tagTotals: [],
      },
    ]);

    // 完成趋势：10-27 完成 1 条。
    expect(
      data.completionTrend.reduce((sum, point) => sum + point.count, 0),
    ).toBe(1);
  });

  it("③ doneThisWeek：本周一上海零点起算，上周 / 非 done / 他空间不计数", async () => {
    const owner = await createUser(db, "林夏");
    const team = await createTeam(db, {
      ownerId: owner.id,
      name: "分析小队",
      slug: "analysis-squad",
    });
    const project = await createTeamProject(db, {
      teamId: team.id,
      name: "主项目",
      slug: "main",
    });

    const seedDone = (title: string, updatedAt: Date) =>
      createTask(db, {
        title,
        createdById: owner.id,
        assigneeId: owner.id,
        spaceType: "team",
        projectId: project.id,
        status: "done",
        createdAt: shanghai("2026-10-01"),
        updatedAt,
      });

    // 本周一边界：上海 2026-10-26 00:00 整计入。
    await seedDone("本周一零点整", shanghai("2026-10-26", "00:00:00"));
    // 上海 00:30 = UTC 前一日 16:30：若会话时区为 UTC（未固定 +08:00），
    // 这条会被错判到上周。
    await seedDone("本周一凌晨", shanghai("2026-10-26", "00:30:00"));
    // 上周日深夜：上周起点之前，不计数。
    await seedDone("上周日深夜", shanghai("2026-10-25", "23:59:59"));
    await seedDone("上周完成", shanghai("2026-10-20"));

    // 非 done 即使本周更新也不计数。
    await createTask(db, {
      title: "本周更新进行中",
      createdById: owner.id,
      assigneeId: owner.id,
      spaceType: "team",
      projectId: project.id,
      status: "in_progress",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-28"),
    });

    // 其他团队的 done 与本团队无关。
    const otherTeam = await createTeam(db, {
      ownerId: owner.id,
      name: "别的团队",
      slug: "other-team",
    });
    const otherProject = await createTeamProject(db, {
      teamId: otherTeam.id,
      name: "别队项目",
      slug: "other",
    });
    await createTask(db, {
      title: "他队完成",
      createdById: owner.id,
      assigneeId: owner.id,
      spaceType: "team",
      projectId: otherProject.id,
      status: "done",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-28"),
    });

    // 个人任务不属于 teamScope。
    await createTask(db, {
      title: "个人完成",
      createdById: owner.id,
      assigneeId: owner.id,
      spaceType: "personal",
      status: "done",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-28"),
    });

    const data = await getTeamSpaceAnalysis(
      { teamId: team.id, teamSlug: team.slug, range: 30, today: TODAY },
      db,
    );

    expect(data.stats.doneThisWeek).toBe(2);
  });

  it("④ completionTrend：range 窗口边界归属；三档均为逐日", async () => {
    const owner = await createUser(db, "林夏");
    const team = await createTeam(db, {
      ownerId: owner.id,
      name: "分析小队",
      slug: "analysis-squad",
    });
    const project = await createTeamProject(db, {
      teamId: team.id,
      name: "主项目",
      slug: "main",
    });

    const seedDone = (title: string, updatedAt: Date) =>
      createTask(db, {
        title,
        createdById: owner.id,
        assigneeId: owner.id,
        spaceType: "team",
        projectId: project.id,
        status: "done",
        createdAt: shanghai("2026-07-01"),
        updatedAt,
      });

    // range 7 窗口起点（10-24）与前一天（10-23）。
    await seedDone("七天窗口起点", shanghai("2026-10-24", "12:00:00"));
    await seedDone("七天窗口前一天", shanghai("2026-10-23", "12:00:00"));
    // range 30 窗口起点（10-01）前一天（09-30）。
    await seedDone("三十天窗口前一天", shanghai("2026-09-30", "12:00:00"));
    // range 90 窗口起点（08-02）与前一天（08-01）。
    await seedDone("九十天窗口起点", shanghai("2026-08-02", "12:00:00"));
    await seedDone("九十天窗口前一天", shanghai("2026-08-01", "12:00:00"));

    const seven = await getTeamSpaceAnalysis(
      { teamId: team.id, teamSlug: team.slug, range: 7, today: TODAY },
      db,
    );
    expect(seven.completionTrend).toHaveLength(7);
    expect(seven.completionTrend[0]).toEqual({ label: "2026-10-24", count: 1 });
    expect(seven.completionTrend.every((point, index) => point.count === (index === 0 ? 1 : 0))).toBe(true);

    const thirty = await getTeamSpaceAnalysis(
      { teamId: team.id, teamSlug: team.slug, range: 30, today: TODAY },
      db,
    );
    const thirtyByLabel = new Map(
      thirty.completionTrend.map((point) => [point.label, point.count]),
    );
    expect(thirty.completionTrend).toHaveLength(30);
    expect(thirtyByLabel.get("2026-10-24")).toBe(1);
    expect(thirtyByLabel.get("2026-10-23")).toBe(1);
    // 09-30 是 30 天窗口起点（10-01）前一天，只能落在 90 天窗口。
    expect(thirtyByLabel.has("2026-09-30")).toBe(false);
    expect(
      thirty.completionTrend.reduce((sum, point) => sum + point.count, 0),
    ).toBe(2);

    const ninety = await getTeamSpaceAnalysis(
      { teamId: team.id, teamSlug: team.slug, range: 90, today: TODAY },
      db,
    );
    const ninetyByLabel = new Map(
      ninety.completionTrend.map((point) => [point.label, point.count]),
    );
    expect(ninety.completionTrend).toHaveLength(90);
    expect(ninety.completionTrend[0]).toEqual({ label: "2026-08-02", count: 1 });
    expect(ninetyByLabel.get("2026-08-01")).toBeUndefined();
    expect(ninetyByLabel.get("2026-09-30")).toBe(1);
    expect(ninetyByLabel.get("2026-10-23")).toBe(1);
    expect(ninetyByLabel.get("2026-10-24")).toBe(1);
    expect(
      ninety.completionTrend.reduce((sum, point) => sum + point.count, 0),
    ).toBe(4);
  });

  it("⑤ weeklyDone：末桶为本周、上周落前桶；窗口外不计入分桶但计入 doneTotal", async () => {
    const owner = await createUser(db, "林夏");
    const team = await createTeam(db, {
      ownerId: owner.id,
      name: "分析小队",
      slug: "analysis-squad",
    });
    const alpha = await createTeamProject(db, {
      teamId: team.id,
      name: "项目甲",
      slug: "alpha",
      createdAt: shanghai("2026-10-01", "09:00:00"),
    });
    const beta = await createTeamProject(db, {
      teamId: team.id,
      name: "项目乙",
      slug: "beta",
      createdAt: shanghai("2026-10-02", "09:00:00"),
    });

    const seedDone = (title: string, projectId: string, updatedAt: Date) =>
      createTask(db, {
        title,
        createdById: owner.id,
        assigneeId: owner.id,
        spaceType: "team",
        projectId,
        status: "done",
        createdAt: shanghai("2026-09-01"),
        updatedAt,
      });

    // 项目甲：本周 2、上周 1、10-05 周 1。
    await seedDone("本周一完成", alpha.id, shanghai("2026-10-27", "10:00:00"));
    await seedDone("本周四完成", alpha.id, shanghai("2026-10-29", "10:00:00"));
    await seedDone("上周完成", alpha.id, shanghai("2026-10-20", "10:00:00"));
    await seedDone("更早一周完成", alpha.id, shanghai("2026-10-07", "10:00:00"));
    // 六周窗口起点（09-21）前一天：不计入分桶，但计入 doneTotal。
    await seedDone("窗口外完成", alpha.id, shanghai("2026-09-20", "10:00:00"));

    const data = await getTeamSpaceAnalysis(
      { teamId: team.id, teamSlug: team.slug, range: 30, today: TODAY },
      db,
    );

    expect(data.projectOverview).toEqual([
      {
        projectId: alpha.id,
        projectName: "项目甲",
        spaceType: "team",
        progressPercent: 100,
        hasOverdue: false,
        hasDueSoon: false,
        // range 30 窗口 = 10-01 ~ 10-30：4 条完成全在窗口内。
        doneInRange: 4,
        weeklyDone: [0, 0, 1, 0, 1, 2],
        // 手算：5 条 done（4 条窗口内 + 1 条 09-20 窗口外）。
        doneTotal: 5,
        taskCount: 5,
        drillDown: {
          projectId: alpha.id,
          tagStats: [],
          statusCounts: { todo: 0, inProgress: 0, done: 5 },
        },
        tagTotals: [],
      },
      {
        projectId: beta.id,
        projectName: "项目乙",
        spaceType: "team",
        progressPercent: 0,
        hasOverdue: false,
        hasDueSoon: false,
        doneInRange: 0,
        weeklyDone: [0, 0, 0, 0, 0, 0],
        doneTotal: 0,
        taskCount: 0,
        drillDown: {
          projectId: beta.id,
          tagStats: [],
          statusCounts: { todo: 0, inProgress: 0, done: 0 },
        },
        tagTotals: [],
      },
    ]);
  });

  it("⑥ 僵尸任务：today-15 出现且 stalledDays=15，today-14 凌晨不出现；状态 / 空间 / 指派过滤", async () => {
    const owner = await createUser(db, "林夏");
    const member = await createUser(db, "阿泽");
    const team = await createTeam(db, {
      ownerId: owner.id,
      name: "分析小队",
      slug: "analysis-squad",
    });
    const project = await createTeamProject(db, {
      teamId: team.id,
      name: "主项目",
      slug: "main",
    });

    const seed = (input: {
      title: string;
      assigneeId?: string | null;
      status?: "todo" | "in_progress" | "done";
      spaceType?: "personal" | "team";
      projectId?: string | null;
      updatedAt: Date;
    }) =>
      createTask(db, {
        title: input.title,
        createdById: owner.id,
        assigneeId: input.assigneeId,
        spaceType: input.spaceType ?? "team",
        projectId: input.projectId === undefined ? project.id : input.projectId,
        status: input.status ?? "in_progress",
        createdAt: shanghai("2026-09-01"),
        updatedAt: input.updatedAt,
      });

    // 插入顺序故意打乱，排序必须由 updatedAt 决定。
    const z2 = await seed({ title: "停留十五天", assigneeId: owner.id, updatedAt: shanghai("2026-10-15", "23:00:00") });
    const z1 = await seed({ title: "停留十六天", assigneeId: owner.id, updatedAt: shanghai("2026-10-14", "10:00:00") });
    const boundary = await seed({ title: "边界当日凌晨", assigneeId: owner.id, updatedAt: shanghai("2026-10-16", "00:05:00") });
    const z3 = await seed({ title: "未指派僵尸", assigneeId: null, updatedAt: shanghai("2026-10-15", "09:00:00") });
    // 上海 10-15 00:30 = UTC 10-14 16:30：stalledDays 必须按上海日算。
    const z4 = await seed({ title: "凌晨更新仍十五天", assigneeId: member.id, updatedAt: shanghai("2026-10-15", "00:30:00") });

    // 非僵尸：状态不对、空间不对、团队不对。
    await seed({ title: "陈年待办", status: "todo", assigneeId: owner.id, updatedAt: shanghai("2026-10-01") });
    await seed({ title: "陈年完成", status: "done", assigneeId: owner.id, updatedAt: shanghai("2026-10-01") });
    await seed({ title: "个人进行中", spaceType: "personal", projectId: null, assigneeId: owner.id, updatedAt: shanghai("2026-10-01") });
    const otherTeam = await createTeam(db, {
      ownerId: owner.id,
      name: "别的团队",
      slug: "other-team",
    });
    const otherProject = await createTeamProject(db, {
      teamId: otherTeam.id,
      name: "别队项目",
      slug: "other",
    });
    await seed({ title: "他队进行中", projectId: otherProject.id, assigneeId: owner.id, updatedAt: shanghai("2026-10-01") });

    const data = await getTeamSpaceAnalysis(
      { teamId: team.id, teamSlug: team.slug, range: 30, today: TODAY },
      db,
    );

    expect(data.zombieTasks.map((task) => task.id)).toEqual([
      z1.id,
      z4.id,
      z3.id,
      z2.id,
    ]);
    expect(data.zombieTasks).toEqual([
      {
        id: z1.id,
        title: "停留十六天",
        projectName: "主项目",
        assigneeName: "nick-林夏",
        stalledDays: 16,
      },
      {
        id: z4.id,
        title: "凌晨更新仍十五天",
        projectName: "主项目",
        assigneeName: "nick-阿泽",
        stalledDays: 15,
      },
      {
        id: z3.id,
        title: "未指派僵尸",
        projectName: "主项目",
        assigneeName: null,
        stalledDays: 15,
      },
      {
        id: z2.id,
        title: "停留十五天",
        projectName: "主项目",
        assigneeName: "nick-林夏",
        stalledDays: 15,
      },
    ]);
    expect(data.zombieTasks.some((task) => task.id === boundary.id)).toBe(false);
  });

  it("⑦ 僵尸任务最多 10 条：按 updatedAt 升序保留最久 10 条", async () => {
    const owner = await createUser(db, "林夏");
    const team = await createTeam(db, {
      ownerId: owner.id,
      name: "分析小队",
      slug: "analysis-squad",
    });
    const project = await createTeamProject(db, {
      teamId: team.id,
      name: "主项目",
      slug: "main",
    });

    const seeded: { id: string; title: string }[] = [];
    // 倒序插入 12 条（00:00 ~ 11:00），输出的前 10 条应为 00~09。
    for (let hour = 11; hour >= 0; hour--) {
      const title = `僵尸 ${String(hour).padStart(2, "0")}`;
      const row = await createTask(db, {
        title,
        createdById: owner.id,
        assigneeId: owner.id,
        spaceType: "team",
        projectId: project.id,
        status: "in_progress",
        createdAt: shanghai("2026-09-01"),
        updatedAt: shanghai("2026-10-15", `${String(hour).padStart(2, "0")}:00:00`),
      });
      seeded.push({ id: row.id, title });
    }
    const byId = new Map(seeded.map((task) => [task.id, task.title]));

    const data = await getTeamSpaceAnalysis(
      { teamId: team.id, teamSlug: team.slug, range: 30, today: TODAY },
      db,
    );

    expect(data.zombieTasks).toHaveLength(10);
    expect(data.zombieTasks.map((task) => byId.get(task.id))).toEqual([
      "僵尸 00",
      "僵尸 01",
      "僵尸 02",
      "僵尸 03",
      "僵尸 04",
      "僵尸 05",
      "僵尸 06",
      "僵尸 07",
      "僵尸 08",
      "僵尸 09",
    ]);
    expect(data.zombieTasks.every((task) => task.stalledDays === 15)).toBe(true);
  });

  it("⑧ 完成口径：未指派的团队 done 计入，个人 / 他队 done 不计入", async () => {
    const owner = await createUser(db, "林夏");
    const team = await createTeam(db, {
      ownerId: owner.id,
      name: "分析小队",
      slug: "analysis-squad",
    });
    const project = await createTeamProject(db, {
      teamId: team.id,
      name: "主项目",
      slug: "main",
    });

    // 未指派团队 done：teamScope 不看 assignee。
    await createTask(db, {
      title: "未指派完成",
      createdById: owner.id,
      assigneeId: null,
      spaceType: "team",
      projectId: project.id,
      status: "done",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-27", "10:00:00"),
    });
    // 个人 done 不属于 teamScope。
    await createTask(db, {
      title: "个人完成",
      createdById: owner.id,
      assigneeId: owner.id,
      spaceType: "personal",
      status: "done",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-28", "10:00:00"),
    });
    // 他队 done 不属于本团队。
    const otherTeam = await createTeam(db, {
      ownerId: owner.id,
      name: "别的团队",
      slug: "other-team",
    });
    const otherProject = await createTeamProject(db, {
      teamId: otherTeam.id,
      name: "别队项目",
      slug: "other",
    });
    await createTask(db, {
      title: "他队完成",
      createdById: owner.id,
      assigneeId: owner.id,
      spaceType: "team",
      projectId: otherProject.id,
      status: "done",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-27", "10:00:00"),
    });

    const data = await getTeamSpaceAnalysis(
      { teamId: team.id, teamSlug: team.slug, range: 30, today: TODAY },
      db,
    );

    const trendByLabel = new Map(
      data.completionTrend.map((point) => [point.label, point.count]),
    );
    expect(trendByLabel.get("2026-10-27")).toBe(1);
    expect(
      data.completionTrend.reduce((sum, point) => sum + point.count, 0),
    ).toBe(1);
    expect(data.stats.doneThisWeek).toBe(1);
    expect(data.projectOverview).toEqual([
      {
        projectId: project.id,
        projectName: "主项目",
        spaceType: "team",
        progressPercent: 100,
        hasOverdue: false,
        hasDueSoon: false,
        doneInRange: 1,
        weeklyDone: [0, 0, 0, 0, 0, 1],
        doneTotal: 1,
        taskCount: 1,
        drillDown: {
          projectId: project.id,
          tagStats: [],
          statusCounts: { todo: 0, inProgress: 0, done: 1 },
        },
        tagTotals: [],
      },
    ]);
    expect(data.zombieTasks).toEqual([]);
  });

  it("⑨ memberLoad.unassignedCount：只计未指派且未完成的团队任务，done / 已指派 / 个人空间不计", async () => {
    const owner = await createUser(db, "林夏");
    const team = await createTeam(db, {
      ownerId: owner.id,
      name: "分析小队",
      slug: "analysis-squad",
    });
    const project = await createTeamProject(db, {
      teamId: team.id,
      name: "主项目",
      slug: "main",
    });

    // 未指派 + todo / in_progress：计入（2 条）。
    await createTask(db, {
      title: "未指派待办",
      createdById: owner.id,
      assigneeId: null,
      spaceType: "team",
      projectId: project.id,
      status: "todo",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-28"),
    });
    await createTask(db, {
      title: "未指派进行中",
      createdById: owner.id,
      assigneeId: null,
      spaceType: "team",
      projectId: project.id,
      status: "in_progress",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-29"),
    });
    // 未指派但 done：不再需要指派，不计入。
    await createTask(db, {
      title: "未指派完成",
      createdById: owner.id,
      assigneeId: null,
      spaceType: "team",
      projectId: project.id,
      status: "done",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-27"),
    });
    // 已指派进行中：不计入。
    await createTask(db, {
      title: "已指派进行中",
      createdById: owner.id,
      assigneeId: owner.id,
      spaceType: "team",
      projectId: project.id,
      status: "in_progress",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-29"),
    });
    // 个人空间未指派：不属于团队概览。
    await createTask(db, {
      title: "个人未指派",
      createdById: owner.id,
      assigneeId: null,
      spaceType: "personal",
      projectId: null,
      status: "todo",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-29"),
    });

    const data = await getTeamSpaceAnalysis(
      { teamId: team.id, teamSlug: team.slug, range: 30, today: TODAY },
      db,
    );

    // 手算：只有「未指派待办」与「未指派进行中」两条。
    expect(data.memberLoad.unassignedCount).toBe(2);
  });

  it("团队 onTime：分母只含本团队有截止的 done；个人空间 / 他团队任务不计入", async () => {
    const owner = await createUser(db, "林夏");
    const team = await createTeam(db, {
      ownerId: owner.id,
      name: "分析小队",
      slug: "analysis-squad",
    });
    const project = await createTeamProject(db, {
      teamId: team.id,
      name: "主项目",
      slug: "main",
    });

    // 本团队按时 done：完成日 ≤ 截止日。
    await createTask(db, {
      title: "团队按时完成",
      createdById: owner.id,
      assigneeId: owner.id,
      spaceType: "team",
      projectId: project.id,
      status: "done",
      dueDate: "2026-10-20",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-19"),
    });
    // 本团队逾期 done（有截止）：进分母不进分子。
    await createTask(db, {
      title: "团队逾期完成",
      createdById: owner.id,
      assigneeId: owner.id,
      spaceType: "team",
      projectId: project.id,
      status: "done",
      dueDate: "2026-10-10",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-11"),
    });
    // 本团队 done 但无截止：不进分母。
    await createTask(db, {
      title: "团队无截止完成",
      createdById: owner.id,
      assigneeId: owner.id,
      spaceType: "team",
      projectId: project.id,
      status: "done",
      dueDate: null,
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-15"),
    });
    // 个人空间 done（有截止）：不属于 teamScope。
    await createTask(db, {
      title: "个人按时完成",
      createdById: owner.id,
      assigneeId: owner.id,
      spaceType: "personal",
      status: "done",
      dueDate: "2026-10-15",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-15"),
    });
    // 他团队 done（有截止）：不属于本团队。
    const otherTeam = await createTeam(db, {
      ownerId: owner.id,
      name: "别的团队",
      slug: "other-team",
    });
    const otherProject = await createTeamProject(db, {
      teamId: otherTeam.id,
      name: "别队项目",
      slug: "other",
    });
    await createTask(db, {
      title: "他队按时完成",
      createdById: owner.id,
      assigneeId: owner.id,
      spaceType: "team",
      projectId: otherProject.id,
      status: "done",
      dueDate: "2026-10-18",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-18"),
    });

    // 用 range=7 调用：按时率固定近 30 天，不随 range 缩小。
    const data = await getTeamSpaceAnalysis(
      { teamId: team.id, teamSlug: team.slug, range: 7, today: TODAY },
      db,
    );

    expect(data.stats.onTime).toEqual({ denominator: 2, onTime: 1, ratePercent: 50 });
  });

  it("团队 hasDueSoon：仅今天或明天到期且未完成（isDueSoon 同口径）", async () => {
    const owner = await createUser(db, "林夏");
    const team = await createTeam(db, {
      ownerId: owner.id,
      name: "分析小队",
      slug: "analysis-squad",
    });
    const todayProject = await createTeamProject(db, {
      teamId: team.id,
      name: "今天到期项目",
      slug: "due-today",
    });
    const tomorrowProject = await createTeamProject(db, {
      teamId: team.id,
      name: "明天到期项目",
      slug: "due-tomorrow",
    });
    const laterProject = await createTeamProject(db, {
      teamId: team.id,
      name: "后天生效项目",
      slug: "due-later",
    });
    const doneProject = await createTeamProject(db, {
      teamId: team.id,
      name: "当天完成项目",
      slug: "done-today",
    });

    const seed = (input: { projectId: string; status?: TaskStatus; dueDate: string; updatedAt: Date }) =>
      createTask(db, {
        title: "到期任务",
        createdById: owner.id,
        assigneeId: owner.id,
        spaceType: "team",
        projectId: input.projectId,
        status: input.status ?? "todo",
        dueDate: input.dueDate,
        createdAt: shanghai("2026-10-01"),
        updatedAt: input.updatedAt,
      });

    // due = today（10-30）未完成 → true。
    await seed({ projectId: todayProject.id, dueDate: TODAY, updatedAt: shanghai("2026-10-01") });
    // due = today+1（10-31）未完成 → true。
    await seed({ projectId: tomorrowProject.id, dueDate: "2026-10-31", updatedAt: shanghai("2026-10-01") });
    // due = today+2（11-01）未完成 → false。
    await seed({ projectId: laterProject.id, dueDate: "2026-11-01", updatedAt: shanghai("2026-10-01") });
    // done 且 due = today → false。
    await seed({ projectId: doneProject.id, status: "done", dueDate: TODAY, updatedAt: shanghai("2026-10-30") });

    const data = await getTeamSpaceAnalysis(
      { teamId: team.id, teamSlug: team.slug, range: 7, today: TODAY },
      db,
    );

    const hasDueSoonByProject = new Map(
      data.projectOverview.map((row) => [row.projectId, row.hasDueSoon]),
    );
    expect(hasDueSoonByProject.get(todayProject.id)).toBe(true);
    expect(hasDueSoonByProject.get(tomorrowProject.id)).toBe(true);
    expect(hasDueSoonByProject.get(laterProject.id)).toBe(false);
    expect(hasDueSoonByProject.get(doneProject.id)).toBe(false);
  });

  it("团队 createdVsCompleted / futureDue：teamScope 过滤，桶与个人同法", async () => {
    const owner = await createUser(db, "林夏");
    const team = await createTeam(db, {
      ownerId: owner.id,
      name: "分析小队",
      slug: "analysis-squad",
    });
    const project = await createTeamProject(db, {
      teamId: team.id,
      name: "主项目",
      slug: "main",
    });
    const otherTeam = await createTeam(db, {
      ownerId: owner.id,
      name: "别的团队",
      slug: "other-team",
    });
    const otherProject = await createTeamProject(db, {
      teamId: otherTeam.id,
      name: "别队项目",
      slug: "other",
    });

    // 本团队：窗口内创建并完成 → created 与 completed 各落一天的桶。
    await createTask(db, {
      title: "团队创建并完成",
      createdById: owner.id,
      assigneeId: owner.id,
      spaceType: "team",
      projectId: project.id,
      status: "done",
      createdAt: shanghai("2026-10-05"),
      updatedAt: shanghai("2026-10-20"),
    });
    // 本团队：只创建未完成。
    await createTask(db, {
      title: "团队只创建",
      createdById: owner.id,
      assigneeId: owner.id,
      spaceType: "team",
      projectId: project.id,
      status: "todo",
      createdAt: shanghai("2026-10-10"),
      updatedAt: shanghai("2026-10-10"),
    });
    // 个人空间：窗口内创建 → 不进 createdVsCompleted。
    await createTask(db, {
      title: "个人创建",
      createdById: owner.id,
      assigneeId: owner.id,
      spaceType: "personal",
      createdAt: shanghai("2026-10-10"),
      updatedAt: shanghai("2026-10-10"),
    });
    // 他团队：窗口内创建 → 不进 createdVsCompleted。
    await createTask(db, {
      title: "他队创建",
      createdById: owner.id,
      assigneeId: owner.id,
      spaceType: "team",
      projectId: otherProject.id,
      createdAt: shanghai("2026-10-10"),
      updatedAt: shanghai("2026-10-10"),
    });
    // 本团队：未来 14 天内到期未完成 → 进 futureDue（createdAt 在 range 窗口外，
    // 不污染 createdVsCompleted）。
    await createTask(db, {
      title: "团队未来到期",
      createdById: owner.id,
      assigneeId: owner.id,
      spaceType: "team",
      projectId: project.id,
      status: "todo",
      dueDate: "2026-11-02",
      createdAt: shanghai("2026-09-10"),
      updatedAt: shanghai("2026-09-10"),
    });
    // 个人空间：同样到期 → 不进 futureDue。
    await createTask(db, {
      title: "个人未来到期",
      createdById: owner.id,
      assigneeId: owner.id,
      spaceType: "personal",
      status: "todo",
      dueDate: "2026-11-02",
      createdAt: shanghai("2026-09-10"),
      updatedAt: shanghai("2026-09-10"),
    });

    const data = await getTeamSpaceAnalysis(
      { teamId: team.id, teamSlug: team.slug, range: 30, today: TODAY },
      db,
    );

    const byLabel = new Map(
      data.createdVsCompleted.map((point) => [point.label, point]),
    );
    expect(byLabel.get("2026-10-05")).toEqual({ label: "2026-10-05", created: 1, completed: 0 });
    expect(byLabel.get("2026-10-10")).toEqual({ label: "2026-10-10", created: 1, completed: 0 });
    expect(byLabel.get("2026-10-20")).toEqual({ label: "2026-10-20", created: 0, completed: 1 });
    expect(data.createdVsCompleted.reduce((sum, point) => sum + point.created, 0)).toBe(2);
    expect(data.createdVsCompleted.reduce((sum, point) => sum + point.completed, 0)).toBe(1);

    expect(data.futureDue).toHaveLength(14);
    expect(data.futureDue[3]).toEqual({ label: "2026-11-02", count: 1 });
    expect(data.futureDue.reduce((sum, point) => sum + point.count, 0)).toBe(1);
  });

  it("doneInRange 只看 range 窗口，weeklyDone 恒为近 6 周；range=7 与 range=30 的 weeklyDone 相同", async () => {
    const owner = await createUser(db, "林夏");
    const team = await createTeam(db, {
      ownerId: owner.id,
      name: "分析小队",
      slug: "analysis-squad",
    });
    const project = await createTeamProject(db, {
      teamId: team.id,
      name: "主项目",
      slug: "main",
    });

    const seedDone = (title: string, updatedAt: Date) =>
      createTask(db, {
        title,
        createdById: owner.id,
        assigneeId: owner.id,
        spaceType: "team",
        projectId: project.id,
        status: "done",
        createdAt: shanghai("2026-09-01"),
        updatedAt,
      });

    // 本周 1 条、三周前 1 条、六周窗口外 1 条。
    await seedDone("本周完成", shanghai("2026-10-27", "10:00:00"));
    await seedDone("三周前完成", shanghai("2026-10-07", "10:00:00"));
    await seedDone("窗口外完成", shanghai("2026-09-20", "10:00:00"));

    const narrow = await getTeamSpaceAnalysis(
      { teamId: team.id, teamSlug: team.slug, range: 7, today: TODAY },
      db,
    );
    const wide = await getTeamSpaceAnalysis(
      { teamId: team.id, teamSlug: team.slug, range: 30, today: TODAY },
      db,
    );

    const narrowRow = narrow.projectOverview.find(
      (row) => row.projectId === project.id,
    )!;
    const wideRow = wide.projectOverview.find(
      (row) => row.projectId === project.id,
    )!;

    // range 7 窗口 = 10-24 ~ 10-30：只有本周完成；range 30 再加三周前完成。
    expect(narrowRow.doneInRange).toBe(1);
    expect(wideRow.doneInRange).toBe(2);
    // weeklyDone 恒为近 6 周，与 range 无关。
    expect(narrowRow.weeklyDone).toEqual([0, 0, 1, 0, 0, 1]);
    expect(wideRow.weeklyDone).toEqual([0, 0, 1, 0, 0, 1]);
    // doneTotal 不限窗口。
    expect(narrowRow.doneTotal).toBe(3);
    expect(wideRow.doneTotal).toBe(3);
  });
});

describe.skipIf(!hasTestDatabase)("分析标签维度统计", () => {
  let db: DbClient;
  let seq = 0;

  beforeEach(async () => {
    db = await setupTestDb();
    seq = 0;
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("多标签任务在每个标签下各计一次；窗口与快照口径分开（团队下钻）", async () => {
    seq += 1;
    const user = await createUser(db, `tagme-${seq}`);
    const team = await createTeam(db, { ownerId: user.id, name: "TagTeam", slug: `tag-team-${seq}` });
    const project = await createTeamProject(db, { teamId: team.id, name: "P", slug: "p" });
    const tagA = await createTagRow(db, { teamId: team.id, name: "A" });
    const tagB = await createTagRow(db, { teamId: team.id, name: "B", color: "coral" });

    // 窗口内完成 + 挂双标签 → A/B 各 +1
    const both = await createTask(db, {
      title: "Both",
      createdById: user.id,
      status: "done",
      spaceType: "team",
      projectId: project.id,
      createdAt: shanghai("2026-10-10"),
      updatedAt: shanghai("2026-10-20"),
    });
    await tagTask(db, both.id, tagA.id);
    await tagTask(db, both.id, tagB.id);

    // 窗口外完成 → 不进 doneCount；已完成，openCount 也不含。
    const outside = await createTask(db, {
      title: "Outside",
      createdById: user.id,
      status: "done",
      spaceType: "team",
      projectId: project.id,
      createdAt: shanghai("2026-09-01"),
      updatedAt: shanghai("2026-09-05"),
    });
    await tagTask(db, outside.id, tagA.id);

    // 未完成 → openCount。
    const open = await createTask(db, {
      title: "Open",
      createdById: user.id,
      status: "in_progress",
      spaceType: "team",
      projectId: project.id,
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    await tagTask(db, open.id, tagA.id);

    const result = await getTeamSpaceAnalysis(
      { teamId: team.id, teamSlug: team.slug, range: 30, today: TODAY },
      db,
    );

    const drill = result.projectOverview.find(
      (row) => row.projectId === project.id,
    )?.drillDown;
    const statsA = drill?.tagStats.find((row) => row.tagName === "A");
    const statsB = drill?.tagStats.find((row) => row.tagName === "B");
    expect(statsA).toMatchObject({ doneCount: 1, openCount: 1, color: "purple" });
    expect(statsB).toMatchObject({ doneCount: 1, openCount: 0, color: "coral" });
  });

  it("个人空间：个人池 × 个人任务；被指派的团队任务不入个人 tagStats", async () => {
    seq += 1;
    const me = await createUser(db, `me-${seq}`);
    const mate = await createUser(db, `mate-${seq}`);
    const team = await createTeam(db, { ownerId: mate.id, name: "OtherTeam", slug: `other-${seq}` });
    const teamProject = await createTeamProject(db, { teamId: team.id, name: "TP", slug: "tp" });
    const personalTag = await createTagRow(db, { ownerId: me.id, name: "Mine", color: "mint" });
    const teamTag = await createTagRow(db, { teamId: team.id, name: "TeamTag" });

    const personalTask = await createTask(db, {
      title: "Personal",
      createdById: me.id,
      status: "todo",
      spaceType: "personal",
      createdAt: shanghai("2026-10-02"),
      updatedAt: shanghai("2026-10-02"),
    });
    await tagTask(db, personalTask.id, personalTag.id);

    // 被指派给我的团队任务（带团队池标签）——不进个人 tagStats
    const assigned = await createTask(db, {
      title: "Assigned",
      createdById: mate.id,
      assigneeId: me.id,
      status: "todo",
      spaceType: "team",
      projectId: teamProject.id,
      createdAt: shanghai("2026-10-02"),
      updatedAt: shanghai("2026-10-02"),
    });
    await tagTask(db, assigned.id, teamTag.id);

    const result = await getPersonalSpaceAnalysis(me.id, 30, TODAY, db);

    expect(result.tagStats).toHaveLength(1);
    expect(result.tagStats[0]).toMatchObject({ tagName: "Mine", openCount: 1 });
  });

  it("无标签的空间返回空数组", async () => {
    seq += 1;
    const user = await createUser(db, `empty-${seq}`);
    const result = await getPersonalSpaceAnalysis(user.id, 30, TODAY, db);
    expect(result.tagStats).toEqual([]);
  });

  it("团队下钻：按项目分组的标签统计与状态计数内嵌在项目概览行", async () => {
    seq += 1;
    const user = await createUser(db, `drill-${seq}`);
    const team = await createTeam(db, { ownerId: user.id, name: "Drill", slug: `drill-${seq}` });
    const projectA = await createTeamProject(db, { teamId: team.id, name: "PA", slug: "pa" });
    const tag = await createTagRow(db, { teamId: team.id, name: "DrillTag" });

    const done = await createTask(db, {
      title: "Done",
      createdById: user.id,
      status: "done",
      spaceType: "team",
      projectId: projectA.id,
      createdAt: shanghai("2026-10-03"),
      updatedAt: shanghai("2026-10-04"),
    });
    await tagTask(db, done.id, tag.id);
    const todo = await createTask(db, {
      title: "Todo",
      createdById: user.id,
      status: "todo",
      spaceType: "team",
      projectId: projectA.id,
      createdAt: shanghai("2026-10-03"),
      updatedAt: shanghai("2026-10-03"),
    });
    await tagTask(db, todo.id, tag.id);

    const result = await getTeamSpaceAnalysis(
      { teamId: team.id, teamSlug: team.slug, range: 30, today: TODAY },
      db,
    );

    const row = result.projectOverview.find((item) => item.projectId === projectA.id);
    expect(row?.drillDown).toMatchObject({
      projectId: projectA.id,
      statusCounts: { todo: 1, inProgress: 0, done: 1 },
    });
    expect(row?.drillDown.tagStats[0]).toMatchObject({ tagName: "DrillTag", doneCount: 1, openCount: 1 });
  });

  it("tagTotals：团队项目行按标签聚合全时段任务数，未完成任务计入、range 切换不改变结果", async () => {
    seq += 1;
    const user = await createUser(db, `total-${seq}`);
    const team = await createTeam(db, { ownerId: user.id, name: "TotalTeam", slug: `total-team-${seq}` });
    const project = await createTeamProject(db, { teamId: team.id, name: "TP", slug: "tp" });
    const tagA = await createTagRow(db, { teamId: team.id, name: "A" });
    const tagB = await createTagRow(db, { teamId: team.id, name: "B", color: "coral" });
    await createTagRow(db, { teamId: team.id, name: "Unused", color: "mint" });

    // A：窗口内 done + 窗口外 done + todo → 全时段 3（未完成、窗口外都计入）。
    const aInRange = await createTask(db, {
      title: "A 窗口内完成",
      createdById: user.id,
      status: "done",
      spaceType: "team",
      projectId: project.id,
      createdAt: shanghai("2026-10-10"),
      updatedAt: shanghai("2026-10-20"),
    });
    await tagTask(db, aInRange.id, tagA.id);
    const aOutside = await createTask(db, {
      title: "A 窗口外完成",
      createdById: user.id,
      status: "done",
      spaceType: "team",
      projectId: project.id,
      createdAt: shanghai("2026-09-01"),
      updatedAt: shanghai("2026-09-05"),
    });
    await tagTask(db, aOutside.id, tagA.id);
    const aOpen = await createTask(db, {
      title: "A 未完成",
      createdById: user.id,
      status: "in_progress",
      spaceType: "team",
      projectId: project.id,
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    await tagTask(db, aOpen.id, tagA.id);

    // B：仅 1 条未完成 → 全时段 1。
    const bOpen = await createTask(db, {
      title: "B 未完成",
      createdById: user.id,
      status: "todo",
      spaceType: "team",
      projectId: project.id,
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    await tagTask(db, bOpen.id, tagB.id);

    const narrow = await getTeamSpaceAnalysis(
      { teamId: team.id, teamSlug: team.slug, range: 7, today: TODAY },
      db,
    );
    const wide = await getTeamSpaceAnalysis(
      { teamId: team.id, teamSlug: team.slug, range: 30, today: TODAY },
      db,
    );

    const narrowRow = narrow.projectOverview.find((row) => row.projectId === project.id);
    const wideRow = wide.projectOverview.find((row) => row.projectId === project.id);
    // 按总数降序；无任务的标签不产生条目。
    expect(narrowRow?.tagTotals).toEqual([
      { tagId: tagA.id, tagName: "A", color: "purple", totalCount: 3 },
      { tagId: tagB.id, tagName: "B", color: "coral", totalCount: 1 },
    ]);
    expect(wideRow?.tagTotals).toEqual(narrowRow?.tagTotals);
  });

  it("tagTotals：个人行与无项目行——我的散任务按标签聚合进 projectId=null 行", async () => {
    seq += 1;
    const me = await createUser(db, `ptotal-${seq}`);
    const mate = await createUser(db, `pmate-${seq}`);
    const team = await createTeam(db, { ownerId: mate.id, name: "PTeam", slug: `p-team-${seq}` });
    const personalProject = await createPersonalProject(db, {
      ownerId: me.id,
      name: "MineProj",
      slug: "mp",
    });
    const tagOne = await createTagRow(db, { ownerId: me.id, name: "T1" });
    const tagTwo = await createTagRow(db, { ownerId: me.id, name: "T2", color: "coral" });
    const teamTag = await createTagRow(db, { teamId: team.id, name: "TeamTag", color: "mint" });
    const projectTag = await createTagRow(db, { ownerId: me.id, name: "ProjTag" });

    // 我的个人散任务挂 2 标签（一条 todo + 一条窗口外 done）→ 无项目行。
    const looseTodo = await createTask(db, {
      title: "散待办",
      createdById: me.id,
      status: "todo",
      createdAt: shanghai("2026-10-02"),
      updatedAt: shanghai("2026-10-02"),
    });
    await tagTask(db, looseTodo.id, tagOne.id);
    const looseDone = await createTask(db, {
      title: "散完成",
      createdById: me.id,
      status: "done",
      createdAt: shanghai("2026-09-01"),
      updatedAt: shanghai("2026-09-05"),
    });
    await tagTask(db, looseDone.id, tagTwo.id);

    // 被指派给我的团队散任务挂团队池标签 → 同进无项目行（不按 spaceType 分行）。
    const assigned = await createTask(db, {
      title: "指派散任务",
      createdById: mate.id,
      assigneeId: me.id,
      status: "todo",
      spaceType: "team",
      createdAt: shanghai("2026-10-02"),
      updatedAt: shanghai("2026-10-02"),
    });
    await tagTask(db, assigned.id, teamTag.id);

    // 项目内任务挂项目标签 → 进个人项目行，不混入无项目行。
    const projectTask = await createTask(db, {
      title: "项目内待办",
      createdById: me.id,
      projectId: personalProject.id,
      status: "todo",
      createdAt: shanghai("2026-10-02"),
      updatedAt: shanghai("2026-10-02"),
    });
    await tagTask(db, projectTask.id, projectTag.id);

    // 他人散任务即使挂我的标签，也不计入（assigneeId 谓词）。
    const mateLoose = await createTask(db, {
      title: "他人散待办",
      createdById: mate.id,
      assigneeId: mate.id,
      status: "todo",
      createdAt: shanghai("2026-10-02"),
      updatedAt: shanghai("2026-10-02"),
    });
    await tagTask(db, mateLoose.id, tagOne.id);

    const result = await getPersonalSpaceAnalysis(me.id, 7, TODAY, db);

    const nullRow = result.projectOverview.find((row) => row.projectId === null);
    expect(nullRow?.tagTotals).toEqual([
      { tagId: tagOne.id, tagName: "T1", color: "purple", totalCount: 1 },
      { tagId: tagTwo.id, tagName: "T2", color: "coral", totalCount: 1 },
      { tagId: teamTag.id, tagName: "TeamTag", color: "mint", totalCount: 1 },
    ]);
    const personalRow = result.projectOverview.find(
      (row) => row.projectId === personalProject.id,
    );
    expect(personalRow?.tagTotals).toEqual([
      { tagId: projectTag.id, tagName: "ProjTag", color: "purple", totalCount: 1 },
    ]);
  });

  it("tagTotals：未挂标签的任务不产生条目；空标签项目返回空数组", async () => {
    seq += 1;
    const user = await createUser(db, `notag-${seq}`);
    const team = await createTeam(db, { ownerId: user.id, name: "NoTagTeam", slug: `notag-team-${seq}` });
    const untagged = await createTeamProject(db, { teamId: team.id, name: "Untagged", slug: "untagged" });
    const tagged = await createTeamProject(db, { teamId: team.id, name: "Tagged", slug: "tagged" });
    const tag = await createTagRow(db, { teamId: team.id, name: "Only" });

    // Untagged：两条任务全无标签。
    await createTask(db, {
      title: "无标签一",
      createdById: user.id,
      status: "todo",
      spaceType: "team",
      projectId: untagged.id,
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    await createTask(db, {
      title: "无标签二",
      createdById: user.id,
      status: "done",
      spaceType: "team",
      projectId: untagged.id,
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-02"),
    });
    // Tagged：一条无标签 + 一条挂标签，只有挂标签的进 tagTotals。
    await createTask(db, {
      title: "无标签三",
      createdById: user.id,
      status: "todo",
      spaceType: "team",
      projectId: tagged.id,
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    const taggedTask = await createTask(db, {
      title: "挂标签",
      createdById: user.id,
      status: "todo",
      spaceType: "team",
      projectId: tagged.id,
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    await tagTask(db, taggedTask.id, tag.id);

    const result = await getTeamSpaceAnalysis(
      { teamId: team.id, teamSlug: team.slug, range: 30, today: TODAY },
      db,
    );

    const untaggedRow = result.projectOverview.find((row) => row.projectId === untagged.id);
    expect(untaggedRow?.tagTotals).toEqual([]);
    const taggedRow = result.projectOverview.find((row) => row.projectId === tagged.id);
    expect(taggedRow?.tagTotals).toEqual([
      { tagId: tag.id, tagName: "Only", color: "purple", totalCount: 1 },
    ]);
  });
});

describe.skipIf(!hasTestDatabase)("getWorkSummary 工作汇总", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
    testDbRef.current = db;
  });

  afterAll(async () => {
    await closeTestDb();
  });

  const FROM = "2026-10-20";
  const TO = "2026-10-30";

  it("完成按 completed_at 上海日落窗：完成于 to+1 的任务不计入", async () => {
    const me = await createUser(db, "ws-done-me");

    const edgeFrom = await createTask(db, {
      title: "completed on from",
      createdById: me.id,
      status: "done",
      createdAt: shanghai("2026-10-15"),
      // WHY: 上海日 10-20 00:30 的 UTC 日仍是 10-19——同时卡住 from 端点与 UTC 归日两种错法
      updatedAt: shanghai("2026-10-20", "00:30"),
      completedAt: shanghai("2026-10-20", "00:30"),
    });
    const midWindow = await createTask(db, {
      title: "completed mid window",
      createdById: me.id,
      status: "done",
      createdAt: shanghai("2026-10-15"),
      updatedAt: shanghai("2026-10-28", "10:00"),
      completedAt: shanghai("2026-10-28", "10:00"),
    });
    const toPlusOne = await createTask(db, {
      title: "completed on to plus one",
      createdById: me.id,
      status: "done",
      createdAt: shanghai("2026-10-15"),
      // WHY: 上海日 10-31 00:30 的 UTC 日仍是 10-30——UTC 归日会把它错计进窗口
      updatedAt: shanghai("2026-10-31", "00:30"),
      completedAt: shanghai("2026-10-31", "00:30"),
    });
    const beforeFrom = await createTask(db, {
      title: "completed before from",
      createdById: me.id,
      status: "done",
      createdAt: shanghai("2026-10-10"),
      updatedAt: shanghai("2026-10-19", "23:30"),
      completedAt: shanghai("2026-10-19", "23:30"),
    });

    const summary = await getWorkSummary(me.id, FROM, TO, undefined, db);

    expect(summary.completed.map((item) => item.id).sort()).toEqual(
      [edgeFrom.id, midWindow.id].sort(),
    );
    expect(summary.completed.find((item) => item.id === edgeFrom.id)?.date).toBe("2026-10-20");
    expect(summary.completed.find((item) => item.id === midWindow.id)?.date).toBe("2026-10-28");
    expect(summary.completed.map((item) => item.id)).not.toContain(toPlusOne.id);
    expect(summary.completed.map((item) => item.id)).not.toContain(beforeFrom.id);
    expect(summary.counts.completed).toBe(summary.completed.length);
  });

  it("逾期按 to 时点：due<to 且 completed_at>to 计入；completed_at<to 不计", async () => {
    const me = await createUser(db, "ws-overdue-me");

    const completedAfterTo = await createTask(db, {
      title: "late completion",
      createdById: me.id,
      status: "done",
      dueDate: "2026-10-25",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-31"),
      completedAt: shanghai("2026-10-31", "10:00"),
    });
    const completedBeforeTo = await createTask(db, {
      title: "on time completion",
      createdById: me.id,
      status: "done",
      dueDate: "2026-10-25",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-20"),
      completedAt: shanghai("2026-10-20", "10:00"),
    });
    const stillOpen = await createTask(db, {
      title: "still open overdue",
      createdById: me.id,
      status: "todo",
      dueDate: "2026-10-25",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    const dueOnTo = await createTask(db, {
      title: "due exactly on to",
      createdById: me.id,
      status: "todo",
      dueDate: TO,
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-01"),
    });
    const createdAfterTo = await createTask(db, {
      title: "created after to",
      createdById: me.id,
      status: "todo",
      dueDate: "2026-10-25",
      createdAt: shanghai("2026-10-31"),
      updatedAt: shanghai("2026-10-31"),
    });

    const summary = await getWorkSummary(me.id, FROM, TO, undefined, db);

    expect(summary.overdue.map((item) => item.id).sort()).toEqual(
      [completedAfterTo.id, stillOpen.id].sort(),
    );
    const late = summary.overdue.find((item) => item.id === completedAfterTo.id);
    expect(late?.date).toBe("2026-10-25");
    expect(summary.overdue.map((item) => item.id)).not.toContain(completedBeforeTo.id);
    expect(summary.overdue.map((item) => item.id)).not.toContain(dueOnTo.id);
    expect(summary.overdue.map((item) => item.id)).not.toContain(createdAfterTo.id);
    expect(summary.completed.map((item) => item.id)).not.toContain(completedAfterTo.id);
    expect(summary.counts.overdue).toBe(summary.overdue.length);
  });

  it("只统计 assignee=我的任务（他人的 done 任务不进 completed）", async () => {
    const me = await createUser(db, "ws-assignee-me");
    const stranger = await createUser(db, "ws-assignee-stranger");
    const mate = await createUser(db, "ws-assignee-mate");

    const mine = await createTask(db, {
      title: "my personal done",
      createdById: me.id,
      status: "done",
      createdAt: shanghai("2026-10-18"),
      updatedAt: shanghai("2026-10-25"),
      completedAt: shanghai("2026-10-25"),
    });
    const theirs = await createTask(db, {
      title: "stranger personal done",
      createdById: stranger.id,
      status: "done",
      createdAt: shanghai("2026-10-18"),
      updatedAt: shanghai("2026-10-25"),
      completedAt: shanghai("2026-10-25"),
    });

    const team = await createTeam(db, { ownerId: me.id, name: "WS Squad", slug: "ws-squad" });
    await addTeamMember(db, {
      teamId: team.id,
      userId: me.id,
      role: "owner",
      joinedAt: shanghai("2026-10-01"),
    });
    await addTeamMember(db, {
      teamId: team.id,
      userId: mate.id,
      role: "member",
      joinedAt: shanghai("2026-10-01"),
    });
    const project = await createTeamProject(db, {
      teamId: team.id,
      name: "WS Proj",
      slug: "ws-proj",
    });

    const teamMine = await createTask(db, {
      title: "team task assigned to me",
      createdById: me.id,
      spaceType: "team",
      projectId: project.id,
      status: "done",
      createdAt: shanghai("2026-10-18"),
      updatedAt: shanghai("2026-10-26"),
      completedAt: shanghai("2026-10-26"),
    });
    const teamTheirs = await createTask(db, {
      title: "team task assigned to mate",
      createdById: mate.id,
      assigneeId: mate.id,
      spaceType: "team",
      projectId: project.id,
      status: "done",
      createdAt: shanghai("2026-10-18"),
      updatedAt: shanghai("2026-10-26"),
      completedAt: shanghai("2026-10-26"),
    });

    const foreign = await createTeam(db, {
      ownerId: stranger.id,
      name: "WS Foreign",
      slug: "ws-foreign",
    });
    const foreignProject = await createTeamProject(db, {
      teamId: foreign.id,
      name: "WS Foreign Proj",
      slug: "ws-foreign-proj",
    });
    const assignedButNotMember = await createTask(db, {
      title: "assigned in foreign team",
      createdById: stranger.id,
      assigneeId: me.id,
      spaceType: "team",
      projectId: foreignProject.id,
      status: "done",
      createdAt: shanghai("2026-10-18"),
      updatedAt: shanghai("2026-10-26"),
      completedAt: shanghai("2026-10-26"),
    });

    const summary = await getWorkSummary(me.id, FROM, TO, undefined, db);

    expect(summary.completed.map((item) => item.id).sort()).toEqual(
      [mine.id, teamMine.id].sort(),
    );
    expect(summary.completed.map((item) => item.id)).not.toContain(theirs.id);
    expect(summary.completed.map((item) => item.id)).not.toContain(teamTheirs.id);
    expect(summary.completed.map((item) => item.id)).not.toContain(assignedButNotMember.id);

    const personalItem = summary.completed.find((item) => item.id === mine.id);
    expect(personalItem).toMatchObject({ spaceKind: "personal", spaceRef: "personal" });
    const teamItem = summary.completed.find((item) => item.id === teamMine.id);
    expect(teamItem).toMatchObject({ spaceKind: "team", spaceRef: "ws-squad" });
    expect(summary.counts.completed).toBe(summary.completed.length);
  });

  it("inProgress 为 as-of-now 快照不看窗口；updated 按 updated_at 上海日落窗；counts 恒等于数组长度", async () => {
    const me = await createUser(db, "ws-snapshot-me");

    const wipOutsideWindow = await createTask(db, {
      title: "wip last touched before window",
      createdById: me.id,
      status: "in_progress",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-05"),
    });
    const touchedInWindow = await createTask(db, {
      title: "touched inside window",
      createdById: me.id,
      status: "todo",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-25", "09:00"),
    });
    const untouchedOutside = await createTask(db, {
      title: "untouched outside window",
      createdById: me.id,
      status: "todo",
      createdAt: shanghai("2026-10-01"),
      updatedAt: shanghai("2026-10-15"),
    });

    const summary = await getWorkSummary(me.id, FROM, TO, undefined, db);

    expect(summary.from).toBe(FROM);
    expect(summary.to).toBe(TO);
    expect(summary.inProgress.map((item) => item.id)).toEqual([wipOutsideWindow.id]);
    expect(summary.inProgress[0]?.date).toBe("2026-10-05");
    expect(summary.updated.map((item) => item.id)).toEqual([touchedInWindow.id]);
    expect(summary.updated[0]?.date).toBe("2026-10-25");
    expect(summary.updated.map((item) => item.id)).not.toContain(untouchedOutside.id);
    expect(summary.counts).toEqual({
      completed: summary.completed.length,
      overdue: summary.overdue.length,
      inProgress: summary.inProgress.length,
      updated: summary.updated.length,
    });
    expect(summary.counts).toEqual({ completed: 0, overdue: 0, inProgress: 1, updated: 1 });
  });

  it("scope 进 SQL：teamId 排除他团队行，projectIds 排除白名单外进度", async () => {
    const me = await createUser(db, "ws-scope-me");
    const mate = await createUser(db, "ws-scope-mate");

    const team = await createTeam(db, { ownerId: mate.id, name: "WS Scope A", slug: "ws-scope-a" });
    await addTeamMember(db, {
      teamId: team.id,
      userId: me.id,
      role: "member",
      joinedAt: shanghai("2026-10-01"),
    });
    const p1 = await createTeamProject(db, { teamId: team.id, name: "WS P1", slug: "ws-scope-p1" });
    const p2 = await createTeamProject(db, { teamId: team.id, name: "WS P2", slug: "ws-scope-p2" });

    const otherTeam = await createTeam(db, {
      ownerId: mate.id,
      name: "WS Scope B",
      slug: "ws-scope-b",
    });
    await addTeamMember(db, {
      teamId: otherTeam.id,
      userId: me.id,
      role: "member",
      joinedAt: shanghai("2026-10-01"),
    });
    const otherProject = await createTeamProject(db, {
      teamId: otherTeam.id,
      name: "WS Other",
      slug: "ws-scope-other",
    });

    const doneWindow = {
      status: "done" as const,
      createdAt: shanghai("2026-10-15"),
      updatedAt: shanghai("2026-10-25"),
      completedAt: shanghai("2026-10-25"),
    };
    const personal = await createTask(db, {
      title: "ws scope personal",
      createdById: me.id,
      ...doneWindow,
    });
    const inP1 = await createTask(db, {
      title: "ws scope p1",
      createdById: me.id,
      spaceType: "team",
      projectId: p1.id,
      ...doneWindow,
    });
    const inP2 = await createTask(db, {
      title: "ws scope p2",
      createdById: me.id,
      spaceType: "team",
      projectId: p2.id,
      ...doneWindow,
    });
    const inOther = await createTask(db, {
      title: "ws scope other",
      createdById: me.id,
      spaceType: "team",
      projectId: otherProject.id,
      ...doneWindow,
    });

    const unscoped = await getWorkSummary(me.id, FROM, TO, undefined, db);
    expect(unscoped.completed.map((item) => item.id).sort()).toEqual(
      [personal.id, inP1.id, inP2.id, inOther.id].sort(),
    );

    const teamScoped = await getWorkSummary(me.id, FROM, TO, { teamId: team.id }, db);
    expect(teamScoped.completed.map((item) => item.id).sort()).toEqual(
      [inP1.id, inP2.id].sort(),
    );

    const projectScoped = await getWorkSummary(
      me.id,
      FROM,
      TO,
      { teamId: team.id, projectIds: [p1.id] },
      db,
    );
    expect(projectScoped.completed.map((item) => item.id)).toEqual([inP1.id]);
  });
});
