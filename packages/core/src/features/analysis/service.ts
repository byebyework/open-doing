import { addDays, type TagColor } from "@open-doing/types";
import { and, asc, desc, eq, gte, inArray, lte, ne, sql, type SQL } from "drizzle-orm";

import { getWorkspaceOverview } from "../dashboard/team-overview/service";
import { myTasksScope } from "../tasks/service";
import { getGuestProjectIds, getMembership } from "../workspaces/permissions";
import { daysBetween, getWeekStart } from "../../lib/today";
import { db, type DbClient } from "../../server/db/client";
import {
  projects,
  tags,
  taskTags,
  tasks,
  users,
  workspaceMemberships,
  workspaces,
} from "../../server/db/schema";

import {
  bucketIndexForDay,
  dailyBuckets,
  futureDueBuckets,
  rangeWindow,
  recentWeekBuckets,
  shanghaiDay,
  trendBuckets,
  type AnalysisRange,
  type TrendBucket,
} from "./buckets";

/** 按时率（固定近 30 天窗口，不随 `range` 变化）。 */
export interface OnTimeStats {
  /** 分母：有截止日期且完成日在固定窗口内的 done 任务数。 */
  denominator: number;
  /** 其中完成日 ≤ 截止日的任务数。 */
  onTime: number;
  /** `Math.round(onTime / denominator * 100)`；分母为 0 时为 null。 */
  ratePercent: number | null;
}

/** 统一统计卡（当前快照，不随 `range` 变化；工作空间统一口径）。 */
export interface SpaceAnalysisStats {
  inProgress: number;
  /** done 且上海完成日 ≥ 本周一（`getWeekStart(today)`）。 */
  doneThisWeek: number;
  /** 未完成且截止日早于今天（当天不算逾期）。 */
  overdue: number;
  /** 固定近 30 天 `[today - 29, today]`，分母只含有截止日期的 done 任务。 */
  onTime: OnTimeStats;
}

/** 单系列趋势点（每个分桶一个点，计数可以为 0）。 */
export interface AnalysisTrendPoint {
  label: string;
  count: number;
}

/** 新增 vs 完成双系列趋势点。 */
export interface CreatedCompletedPoint {
  label: string;
  created: number;
  completed: number;
}

/** 标签统计行：doneCount 为 range 窗口内完成且挂该标签的任务数，openCount 为当前未完成快照。 */
export interface TagStatsRow {
  tagId: string;
  tagName: string;
  color: TagColor;
  doneCount: number;
  openCount: number;
}

/** 单项目标签下钻：项目自身的标签统计 + 任务状态计数（全部不计窗口）。 */
export interface ProjectTagDrillDown {
  projectId: string;
  tagStats: TagStatsRow[];
  statusCounts: { todo: number; inProgress: number; done: number };
}

/** 卡片图例「总数」数据源：该标签在项目内全时段任务数（含未完成、不受 range 影响）。 */
export interface ProjectTagTotal {
  tagId: string;
  tagName: string;
  color: TagColor;
  totalCount: number;
}

/**
 * 项目概览行（工作空间口径）：
 * - 行集合为工作空间内当前查看者可见的全部项目（含空项目）；
 * - 进度 / 健康 / 周桶 / 下钻只算该工作空间内对应项目的任务。
 */
export interface ProjectOverviewRow {
  projectId: string;
  projectName: string;
  /** 项目进度 0~100：done / 全部（0 任务为 0）。 */
  progressPercent: number;
  hasOverdue: boolean;
  /** 未完成且 `dueDate ∈ {today, today+1}`（`isDueSoon` 同口径）。 */
  hasDueSoon: boolean;
  /** range 窗口内完成数（逐日落桶）。 */
  doneInRange: number;
  /** 恒长 6，对应 `recentWeekBuckets(today, 6)`，末桶为本自然周。 */
  weeklyDone: number[];
  /** 全部已完成任务数（不限窗口）。 */
  doneTotal: number;
  taskCount: number;
  /** 标签下钻（内嵌在行上）。 */
  drillDown: ProjectTagDrillDown;
  /** 按标签的全时段任务数（图例「总数」），空项目 / 空标签为空数组。 */
  tagTotals: ProjectTagTotal[];
}

/** 僵尸任务行：长时间停留在 `in_progress` 的任务（工作空间范围 / guest 白名单）。 */
export interface ZombieTaskItem {
  id: string;
  title: string;
  /** 零散任务（无项目）为 null。 */
  projectName: string | null;
  /** 责任人用户名；未指派时为 null。 */
  assigneeName: string | null;
  /** 距最后更新（上海日）的天数，僵尸至少 15 天。 */
  stalledDays: number;
}

/** 工作空间成员负载行（从工作空间概览快照裁剪，丢弃任务列表）。 */
export interface MemberLoadRow {
  userId: string;
  username: string;
  /** 展示名候选：UI 侧用 `displayName(member)` 解析（username 仅用于登录）。 */
  nickname: string | null;
  inProgress: number;
  dueSoon: number;
  overdue: number;
}

/** 工作空间 Analysis 一次取数的全部数据（DTO 可序列化）。 */
export interface WorkspaceAnalysis {
  stats: SpaceAnalysisStats;
  /** 完成趋势：三档一律逐日（热力图口径）。 */
  completionTrend: AnalysisTrendPoint[];
  /** 沿用周桶（90 天按周聚合），供「新增 vs 完成」折线图。 */
  createdVsCompleted: CreatedCompletedPoint[];
  /** 未来 14 天到期分布。 */
  futureDue: AnalysisTrendPoint[];
  projectOverview: ProjectOverviewRow[];
  zombieTasks: ZombieTaskItem[];
  /** 按标签统计：工作空间标签池 × 当前可见任务范围。 */
  tagStats: TagStatsRow[];
  /** 成员负载 + 未指派计数（guest 不加载成员负载）。 */
  memberLoad: { rows: MemberLoadRow[]; unassignedCount: number };
}

/**
 * 工作汇总条目：`date` 语义随桶而定——overdue 为 dueDate，completed / updated
 * 为对应窗口事件的上海日，inProgress 为最后更新上海日（快照无窗口事件）。
 */
export interface WorkSummaryItem {
  id: string;
  number: number;
  title: string;
  date: string;
  workspaceSlug: string;
}

/**
 * 工作汇总（MCP `get_progress_summary`，spec §7.3 / §8.5）：
 * `counts` 恒等于对应数组长度。四窗口口径：
 * - completed：`completed_at` 上海日 ∈ [from, to]（精确）；
 * - overdue：按 `to` 时点精确——`due_date < to` ∧ `created_at` 上海日 ≤ to ∧
 *   (`completed_at` IS NULL ∨ `completed_at` 上海日 > to)；
 * - inProgress：当前 `status = 'in_progress'`（唯一近似，无状态历史表）；
 * - updated：`updated_at` 上海日 ∈ [from, to]。
 */
export interface WorkSummary {
  from: string;
  to: string;
  counts: { completed: number; overdue: number; inProgress: number; updated: number };
  completed: WorkSummaryItem[];
  overdue: WorkSummaryItem[];
  inProgress: WorkSummaryItem[];
  updated: WorkSummaryItem[];
}

/**
 * 上海日历日文本：`timestamptz → 上海本地日期 → YYYY-MM-DD`。
 */
const completedDay = sql<string>`(${tasks.completedAt} AT TIME ZONE 'Asia/Shanghai')::date::text`;

/** 创建日的上海日历日文本，口径同 `completedDay`。 */
const createdDay = sql<string>`(${tasks.createdAt} AT TIME ZONE 'Asia/Shanghai')::date::text`;

/**
 * 标签统计聚合（口径见 `TagStatsRow`）：
 * 多标签任务在每个标签下各计一次；`doneCount` 看 range 窗口、`openCount` 看当前快照。
 * `scope` 必须限定任务范围，`pool` 限定标签池归属。
 */
async function selectTagStats(
  client: DbClient,
  scope: SQL,
  pool: SQL,
  window: { start: string; end: string },
): Promise<TagStatsRow[]> {
  const rows = await client
    .select({
      tagId: tags.id,
      tagName: tags.name,
      color: tags.color,
      doneCount:
        sql<number>`(count(*) filter (where ${tasks.status} = 'done' and ${completedDay} >= ${window.start} and ${completedDay} <= ${window.end}))::int`,
      openCount: sql<number>`(count(*) filter (where ${tasks.status} <> 'done'))::int`,
    })
    .from(taskTags)
    .innerJoin(tags, eq(taskTags.tagId, tags.id))
    .innerJoin(tasks, eq(taskTags.taskId, tasks.id))
    .where(and(scope, pool))
    .groupBy(tags.id, tags.name, tags.color)
    .orderBy(
      desc(sql`count(*) filter (where ${tasks.status} = 'done')`),
      asc(tags.name),
    );

  return rows;
}

/** 统计卡共用 FILTER 聚合的原始行。 */
interface SnapshotCountRow {
  inProgress: number;
  doneThisWeek: number;
  overdue: number;
  onTimeDenominator: number;
  onTimeCount: number;
}

/** 聚合原始行 → 按时率 DTO；分母 0 时 `ratePercent` 为 null（渲染「—」）。 */
function toOnTime(row: SnapshotCountRow | undefined): OnTimeStats {
  const denominator = row?.onTimeDenominator ?? 0;
  const onTime = row?.onTimeCount ?? 0;

  return {
    denominator,
    onTime,
    ratePercent:
      denominator === 0 ? null : Math.round((onTime / denominator) * 100),
  };
}

/** 统计卡共用 `count(*) FILTER` 片段（按时率固定近 30 天）。 */
function snapshotCountFilters(today: string, onTimeStart: string, weekStart: string) {
  return {
    inProgress: sql<number>`(count(*) filter (where ${tasks.status} = 'in_progress'))::int`,
    doneThisWeek: sql<number>`(count(*) filter (where ${tasks.status} = 'done' and ${completedDay} >= ${weekStart}))::int`,
    overdue: sql<number>`(count(*) filter (where ${tasks.status} <> 'done' and ${tasks.dueDate} < ${today}::date))::int`,
    onTimeDenominator: sql<number>`(count(*) filter (where ${tasks.status} = 'done' and ${tasks.dueDate} is not null and ${completedDay} >= ${onTimeStart} and ${completedDay} <= ${today}))::int`,
    onTimeCount: sql<number>`(count(*) filter (where ${tasks.status} = 'done' and ${tasks.dueDate} is not null and ${completedDay} >= ${onTimeStart} and ${completedDay} <= ${today} and ${completedDay} <= ${tasks.dueDate}::text))::int`,
  };
}

/** 项目概览下钻聚合行（按 project × tag）。 */
interface DrillTagRow {
  projectId: string | null;
  tagId: string;
  tagName: string;
  color: TagColor;
  doneCount: number;
  openCount: number;
}

/** 项目标签全量计数聚合行（按 project × tag，无 status / 窗口过滤）。 */
interface TagTotalRow {
  projectId: string | null;
  tagId: string;
  tagName: string;
  color: TagColor;
  totalCount: number;
}

/** 可见任务范围谓词：非成员为空集，guest 仅白名单项目，其余全工作空间。 */
async function resolveAnalysisScope(
  workspaceId: string,
  viewerId: string,
  client: DbClient,
): Promise<SQL> {
  const membership = await getMembership(workspaceId, viewerId, client);
  if (!membership) return sql`false`;

  if (membership.role !== "guest") {
    return eq(tasks.workspaceId, workspaceId);
  }

  const guestProjectIds = await getGuestProjectIds(workspaceId, viewerId, client);
  if (guestProjectIds.length === 0) return sql`false`;
  return and(
    eq(tasks.workspaceId, workspaceId),
    inArray(tasks.projectId, guestProjectIds),
  )!;
}

/**
 * 工作空间 Analysis 聚合。
 *
 * **权限**：内部校验 `viewerId` 的 membership；非成员返回空口径，guest 仅
 * 统计白名单项目（`getWorkspaceOverview` 同步过滤项目行与成员负载）。
 *
 * 口径如下：
 * - 范围恒为可见任务：非 guest 为工作空间全部任务（含零散任务），guest 仅
 *   白名单项目内任务；`stats` / `memberLoad` / `projectOverview` 的基础字段来自
 *   `getWorkspaceOverview` 的当前快照（不随 `range` 变化）；
 * - `stats` / `completionTrend` / `createdVsCompleted` / `futureDue` / `tagStats` /
 *   `zombieTasks` 全部落在同一可见任务范围上；
 * - 完成日 / 创建日均为上海日历日（`completed_at` / `created_at`）；
 * - `projectOverview` 行集合 = 可见项目（含空项目）；进度 / 健康 / 下钻只算
 *   该项目任务；零散任务不进任何项目行；
 * - `tagStats` 为工作空间标签池 × 可见任务范围；
 * - `zombieTasks`：`in_progress` 且 `updated_at` 早于 today-14 上海零点，
 *   按最后更新升序取前 10，含零散任务（`projectName` 为 null）。
 *
 * 查询并行执行；趋势桶由 TS 侧按 `bucketIndexForDay` 落桶，桶序天然固定。
 */
export async function getWorkspaceAnalysis(
  input: {
    workspaceId: string;
    workspaceSlug: string;
    viewerId: string;
    range: AnalysisRange;
    today: string;
  },
  client: DbClient = db,
): Promise<WorkspaceAnalysis> {
  const { workspaceId, workspaceSlug, viewerId, range, today } = input;
  const window = rangeWindow(today, range);
  const onTimeStart = addDays(today, -29);
  const weekStart = getWeekStart(today);
  const weekBuckets = recentWeekBuckets(today, 6);
  const rangeBuckets = dailyBuckets(window.start, window.end);
  const futureEnd = addDays(today, 13);
  const zombieCutoff = addDays(today, -14);
  const scope = await resolveAnalysisScope(workspaceId, viewerId, client);

  const [
    overview,
    statsRows,
    completionTrendRows,
    createdRows,
    futureRows,
    projectDoneRows,
    zombieRows,
    drillTagRows,
    drillStatusRows,
    tagTotalRows,
    tagStats,
  ] = await Promise.all([
    getWorkspaceOverview({ workspaceId, workspaceSlug, viewerId, today }, client),
    client
      .select(snapshotCountFilters(today, onTimeStart, weekStart))
      .from(tasks)
      .where(scope),
    client
      .select({ completedDay })
      .from(tasks)
      .where(
        and(
          scope,
          eq(tasks.status, "done"),
          sql`${completedDay} >= ${window.start}`,
          sql`${completedDay} <= ${window.end}`,
        ),
      ),
    client
      .select({ createdDay })
      .from(tasks)
      .where(
        and(
          scope,
          sql`${createdDay} >= ${window.start}`,
          sql`${createdDay} <= ${window.end}`,
        ),
      ),
    client
      .select({ dueDate: tasks.dueDate })
      .from(tasks)
      .where(
        and(
          scope,
          ne(tasks.status, "done"),
          gte(tasks.dueDate, today),
          lte(tasks.dueDate, futureEnd),
        ),
      ),
    client
      .select({ projectId: tasks.projectId, completedDay })
      .from(tasks)
      .where(and(scope, eq(tasks.status, "done"))),
    client
      .select({
        id: tasks.id,
        title: tasks.title,
        projectName: projects.name,
        assigneeUsername: users.username,
        assigneeNickname: users.name,
        updatedAt: tasks.updatedAt,
      })
      .from(tasks)
      .leftJoin(projects, eq(tasks.projectId, projects.id))
      .leftJoin(users, eq(tasks.assigneeId, users.id))
      .where(
        and(
          scope,
          eq(tasks.status, "in_progress"),
          sql`${tasks.updatedAt} < (${zombieCutoff}::timestamp AT TIME ZONE 'Asia/Shanghai')`,
        ),
      )
      .orderBy(asc(tasks.updatedAt))
      .limit(10),
    // 下钻：按 (project, tag) 聚合，一次查询防 N+1。
    client
      .select({
        projectId: tasks.projectId,
        tagId: tags.id,
        tagName: tags.name,
        color: tags.color,
        doneCount:
          sql<number>`(count(*) filter (where ${tasks.status} = 'done' and ${completedDay} >= ${window.start} and ${completedDay} <= ${window.end}))::int`,
        openCount: sql<number>`(count(*) filter (where ${tasks.status} <> 'done'))::int`,
      })
      .from(taskTags)
      .innerJoin(tags, eq(taskTags.tagId, tags.id))
      .innerJoin(tasks, eq(taskTags.taskId, tasks.id))
      .where(and(scope, eq(tags.workspaceId, workspaceId)))
      .groupBy(tasks.projectId, tags.id, tags.name, tags.color),
    // 下钻状态计数：按项目聚合全部状态（快照口径）。
    client
      .select({
        projectId: tasks.projectId,
        todo: sql<number>`(count(*) filter (where ${tasks.status} = 'todo'))::int`,
        inProgress: sql<number>`(count(*) filter (where ${tasks.status} = 'in_progress'))::int`,
        done: sql<number>`(count(*) filter (where ${tasks.status} = 'done'))::int`,
      })
      .from(tasks)
      .where(scope)
      .groupBy(tasks.projectId),
    // 全时段标签计数：与下钻同范围谓词，但不带 status / 窗口过滤（图例「总数」）。
    client
      .select({
        projectId: tasks.projectId,
        tagId: tags.id,
        tagName: tags.name,
        color: tags.color,
        totalCount: sql<number>`count(*)::int`,
      })
      .from(taskTags)
      .innerJoin(tags, eq(taskTags.tagId, tags.id))
      .innerJoin(tasks, eq(taskTags.taskId, tasks.id))
      .where(and(scope, eq(tags.workspaceId, workspaceId)))
      .groupBy(tasks.projectId, tags.id, tags.name, tags.color)
      .orderBy(desc(sql`count(*)`), asc(tags.name)),
    selectTagStats(client, scope, eq(tags.workspaceId, workspaceId), window),
  ]);

  const statsRow = statsRows[0];
  const projectAggregates = aggregateProjectDone(
    projectDoneRows,
    weekBuckets,
    rangeBuckets,
  );

  const drillByProject = new Map<string, ProjectTagDrillDown>();
  const tagTotalsByProject = new Map<string, ProjectTagTotal[]>();
  for (const project of overview.projects) {
    drillByProject.set(project.projectId, {
      projectId: project.projectId,
      tagStats: [],
      statusCounts: { todo: 0, inProgress: 0, done: 0 },
    });
    tagTotalsByProject.set(project.projectId, []);
  }
  for (const row of drillTagRows) {
    const drill = row.projectId ? drillByProject.get(row.projectId) : undefined;
    if (!drill) continue;
    drill.tagStats.push({
      tagId: row.tagId,
      tagName: row.tagName,
      color: row.color,
      doneCount: row.doneCount,
      openCount: row.openCount,
    });
  }
  for (const row of drillStatusRows) {
    const drill = row.projectId ? drillByProject.get(row.projectId) : undefined;
    if (!drill) continue;
    drill.statusCounts = { todo: row.todo, inProgress: row.inProgress, done: row.done };
  }
  for (const row of tagTotalRows) {
    const target = row.projectId ? tagTotalsByProject.get(row.projectId) : undefined;
    if (!target) continue;
    target.push({
      tagId: row.tagId,
      tagName: row.tagName,
      color: row.color,
      totalCount: row.totalCount,
    });
  }

  return {
    stats: {
      inProgress: statsRow?.inProgress ?? 0,
      doneThisWeek: statsRow?.doneThisWeek ?? 0,
      overdue: statsRow?.overdue ?? 0,
      onTime: toOnTime(statsRow),
    },
    completionTrend: toCompletionTrend(today, range, completionTrendRows),
    createdVsCompleted: toCreatedVsCompleted(
      today,
      range,
      createdRows,
      completionTrendRows,
    ),
    futureDue: toFutureDue(today, futureRows),
    projectOverview: overview.projects.map((project) => {
      const aggregate = projectAggregates.get(project.projectId);
      const drill = drillByProject.get(project.projectId)!;

      return {
        projectId: project.projectId,
        projectName: project.projectName,
        progressPercent: Math.round(project.progress * 100),
        hasOverdue: project.hasOverdue,
        hasDueSoon: project.hasDueSoon,
        doneInRange: aggregate?.doneInRange ?? 0,
        weeklyDone: aggregate
          ? [...aggregate.weeklyDone]
          : new Array<number>(weekBuckets.length).fill(0),
        doneTotal: aggregate?.doneTotal ?? 0,
        taskCount: project.taskCount,
        drillDown: {
          projectId: project.projectId,
          tagStats: drill.tagStats,
          statusCounts: drill.statusCounts,
        },
        tagTotals: tagTotalsByProject.get(project.projectId) ?? [],
      };
    }),
    zombieTasks: zombieRows.map((row) => ({
      id: row.id,
      title: row.title,
      projectName: row.projectName ?? null,
      // 展示名：昵称优先，未填写回退到用户名。
      assigneeName: row.assigneeNickname ?? row.assigneeUsername ?? null,
      // 按上海日历日计算停留天数：跨 UTC 日边界的更新不会多算一天。
      stalledDays: daysBetween(shanghaiDay(row.updatedAt), today),
    })),
    tagStats,
    memberLoad: {
      rows: overview.members.map(
        ({ userId, username, nickname, inProgress, dueSoon, overdue }) => ({
          userId,
          username,
          nickname,
          inProgress,
          dueSoon,
          overdue,
        }),
      ),
      unassignedCount: overview.unassigned.length,
    },
  };
}

/**
 * 项目完成聚合：全部 done 明细 → 每项目全部完成数 + range 窗口完成数 +
 * 近 6 周分桶。
 */
function aggregateProjectDone(
  rows: { projectId: string | null; completedDay: string }[],
  weekBuckets: TrendBucket[],
  rangeBuckets: TrendBucket[],
): Map<string, { doneTotal: number; doneInRange: number; weeklyDone: number[] }> {
  const aggregates = new Map<
    string,
    { doneTotal: number; doneInRange: number; weeklyDone: number[] }
  >();

  for (const row of rows) {
    if (!row.projectId) {
      continue;
    }

    let aggregate = aggregates.get(row.projectId);
    if (!aggregate) {
      aggregate = {
        doneTotal: 0,
        doneInRange: 0,
        weeklyDone: new Array<number>(weekBuckets.length).fill(0),
      };
      aggregates.set(row.projectId, aggregate);
    }

    aggregate.doneTotal += 1;
    const weekIndex = bucketIndexForDay(weekBuckets, row.completedDay);
    if (weekIndex >= 0) {
      aggregate.weeklyDone[weekIndex]! += 1;
    }
    const rangeIndex = bucketIndexForDay(rangeBuckets, row.completedDay);
    if (rangeIndex >= 0) {
      aggregate.doneInRange += 1;
    }
  }

  return aggregates;
}

/** 按桶计数：`day` 落入的桶 +1，窗口外（-1）忽略。 */
function countIntoBuckets(
  buckets: TrendBucket[],
  days: Iterable<string>,
): number[] {
  const counts = new Array<number>(buckets.length).fill(0);

  for (const day of days) {
    const index = bucketIndexForDay(buckets, day);
    if (index >= 0) {
      counts[index]! += 1;
    }
  }

  return counts;
}

/** 完成趋势：三档一律逐日（热力图需要日粒度格子），周聚合只在视图层按需进行。 */
function toCompletionTrend(
  today: string,
  range: AnalysisRange,
  rows: { completedDay: string }[],
): AnalysisTrendPoint[] {
  const { start } = rangeWindow(today, range);
  const buckets = dailyBuckets(start, today);
  const counts = countIntoBuckets(
    buckets,
    rows.map((row) => row.completedDay),
  );

  return buckets.map((bucket, index) => ({
    label: bucket.label,
    count: counts[index]!,
  }));
}

/** 新增 vs 完成：同窗口内按 createdDay / completedDay 各自落桶。 */
function toCreatedVsCompleted(
  today: string,
  range: AnalysisRange,
  createdRows: { createdDay: string }[],
  completedRows: { completedDay: string }[],
): CreatedCompletedPoint[] {
  const buckets = trendBuckets(today, range);
  const createdCounts = countIntoBuckets(
    buckets,
    createdRows.map((row) => row.createdDay),
  );
  const completedCounts = countIntoBuckets(
    buckets,
    completedRows.map((row) => row.completedDay),
  );

  return buckets.map((bucket, index) => ({
    label: bucket.label,
    created: createdCounts[index]!,
    completed: completedCounts[index]!,
  }));
}

/** 未来 14 天到期分布：未完成且 `dueDate ∈ [today, today + 13]`。 */
function toFutureDue(
  today: string,
  rows: { dueDate: string | null }[],
): AnalysisTrendPoint[] {
  const buckets = futureDueBuckets(today);
  const counts = countIntoBuckets(
    buckets,
    rows.flatMap((row) => (row.dueDate ? [row.dueDate] : [])),
  );

  return buckets.map((bucket, index) => ({
    label: bucket.label,
    count: counts[index]!,
  }));
}

/**
 * 工作汇总（MCP `get_progress_summary`，spec §7.3/§8.5）：按 [from, to] 窗口
 * 聚合指派给我的任务，可见域与 `listMyTasks` 同源（`myTasksScope`）。
 *
 * 四桶口径：
 * - completed：`completed_at` 上海日 ∈ [from, to]（精确）；
 * - overdue：按 `to` 时点精确——`due_date < to` ∧ `created_at` 上海日 ≤ to ∧
 *   (`completed_at` IS NULL ∨ `completed_at` 上海日 > to)；
 * - inProgress：当前 `status = 'in_progress'`（唯一近似，无状态历史表）；
 * - updated：`updated_at` 上海日 ∈ [from, to]。
 *
 * 单查询取可见行，TS 侧按 `shanghaiDay`（与 SQL `AT TIME ZONE 'Asia/Shanghai'`
 * 同口径）分桶；`counts` 恒等于对应数组长度。
 *
 * `scope` 是可选数据范围（MCP token 工作空间绑定 + 项目白名单），与
 * `myTasksScope` 一同进 WHERE——汇总行不带项目身份，白名单无法在 TS 侧事后
 * 过滤；不传则行为不变。
 */
export async function getWorkSummary(
  userId: string,
  from: string,
  to: string,
  scope?: { workspaceId: string; projectIds?: string[] | null },
  client: DbClient = db,
): Promise<WorkSummary> {
  const empty: WorkSummary = {
    from,
    to,
    counts: { completed: 0, overdue: 0, inProgress: 0, updated: 0 },
    completed: [],
    overdue: [],
    inProgress: [],
    updated: [],
  };

  if (scope?.projectIds && scope.projectIds.length === 0) {
    return empty;
  }

  const visible = myTasksScope(userId);
  const conditions: (SQL | undefined)[] = [visible.where];
  if (scope) {
    conditions.push(eq(tasks.workspaceId, scope.workspaceId));
    if (scope.projectIds) conditions.push(inArray(tasks.projectId, scope.projectIds));
  }
  const rows = await client
    .select({
      id: tasks.id,
      number: tasks.number,
      title: tasks.title,
      status: tasks.status,
      dueDate: tasks.dueDate,
      workspaceSlug: workspaces.slug,
      createdAt: tasks.createdAt,
      updatedAt: tasks.updatedAt,
      completedAt: tasks.completedAt,
    })
    .from(tasks)
    .innerJoin(workspaces, eq(tasks.workspaceId, workspaces.id))
    .leftJoin(workspaceMemberships, visible.membershipJoin)
    .where(and(...conditions))
    .orderBy(asc(tasks.createdAt));

  const completed: WorkSummaryItem[] = [];
  const overdue: WorkSummaryItem[] = [];
  const inProgress: WorkSummaryItem[] = [];
  const updated: WorkSummaryItem[] = [];

  for (const row of rows) {
    const base = {
      id: row.id,
      number: row.number,
      title: row.title,
      workspaceSlug: row.workspaceSlug,
    };
    const completedDayValue = row.completedAt ? shanghaiDay(row.completedAt) : null;
    const createdDayValue = shanghaiDay(row.createdAt);
    const updatedDayValue = shanghaiDay(row.updatedAt);

    if (
      completedDayValue !== null &&
      completedDayValue >= from &&
      completedDayValue <= to
    ) {
      completed.push({ ...base, date: completedDayValue });
    }
    if (
      row.dueDate !== null &&
      row.dueDate < to &&
      createdDayValue <= to &&
      (completedDayValue === null || completedDayValue > to)
    ) {
      overdue.push({ ...base, date: row.dueDate });
    }
    if (row.status === "in_progress") {
      inProgress.push({ ...base, date: updatedDayValue });
    }
    if (updatedDayValue >= from && updatedDayValue <= to) {
      updated.push({ ...base, date: updatedDayValue });
    }
  }

  const byDate = (a: WorkSummaryItem, b: WorkSummaryItem) =>
    a.date.localeCompare(b.date);
  completed.sort(byDate);
  overdue.sort(byDate);
  inProgress.sort(byDate);
  updated.sort(byDate);

  return {
    from,
    to,
    counts: {
      completed: completed.length,
      overdue: overdue.length,
      inProgress: inProgress.length,
      updated: updated.length,
    },
    completed,
    overdue,
    inProgress,
    updated,
  };
}
