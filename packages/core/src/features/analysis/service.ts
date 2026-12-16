import {
  addDays,
  isDueSoon,
  isOverdue,
  type SpaceType,
  type TagColor,
  type TaskStatus,
} from "@open-doing/types";
import { and, asc, desc, eq, gte, inArray, lte, ne, sql, type SQL } from "drizzle-orm";

import { getTeamOverview } from "../dashboard/team-overview/service";
import { teamScope } from "../kanban/service";
import { myTasksScope } from "../tasks/service";
import { daysBetween, getWeekStart } from "../../lib/today";
import { db, type DbClient } from "../../server/db/client";
import {
  projects,
  tags,
  taskTags,
  tasks,
  teamMemberships,
  teams,
  users,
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

/** 统一统计卡（当前快照，不随 `range` 变化；个人 / 团队同口径）。 */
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
  /** 所属项目；个人视角「无项目」聚合行的下钻为 null。 */
  projectId: string | null;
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
 * 项目概览行（个人 / 团队同构）：
 * - 团队视角 = 全团队口径（`getTeamOverview` 快照 + 完成分桶），行集合为
 *   团队全部项目（含空项目），`projectId` 恒非空；
 * - 个人视角 =「我的视角」快照（有我任意状态任务的项目），进度 / 健康 /
 *   周桶 / 下钻只算我的任务；没挂项目的散任务合并为一行
 *   `projectId: null`、`projectName: ""`（个人视角一个「无项目」）。
 */
export interface ProjectOverviewRow {
  projectId: string | null;
  /** 无项目聚合行为空字符串。 */
  projectName: string;
  /** 行所属空间：团队视角恒 "team"；个人视角标记来源（无项目行为 personal）。 */
  spaceType: SpaceType;
  /** 团队 = 全项目进度；个人 = 我的 done / 我的全部（0 任务为 0）。 */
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
  /** 标签下钻（双端必填，内嵌在行上）。 */
  drillDown: ProjectTagDrillDown;
  /** 按标签的全时段任务数（图例「总数」），空项目 / 空标签为空数组。 */
  tagTotals: ProjectTagTotal[];
}

/** 僵尸任务行：长时间停留在 `in_progress` 的任务（团队 = 全团队；个人 = 指派给我的）。 */
export interface ZombieTaskItem {
  id: string;
  title: string;
  /** 个人范围含无项目任务，未挂项目的行为 null。 */
  projectName: string | null;
  /** 责任人用户名；未指派时为 null。 */
  assigneeName: string | null;
  /** 距最后更新（上海日）的天数，僵尸至少 15 天。 */
  stalledDays: number;
}

/** 团队成员负载行（从团队概览快照裁剪，丢弃任务列表）。 */
export interface TeamMemberLoadRow {
  userId: string;
  username: string;
  /** 展示名候选：UI 侧用 `displayName(member)` 解析（username 仅用于登录）。 */
  nickname: string | null;
  inProgress: number;
  dueSoon: number;
  overdue: number;
}

/** 个人空间 Analysis 一次取数的全部数据（DTO 可序列化）。 */
export interface PersonalSpaceAnalysis {
  variant: "personal";
  stats: SpaceAnalysisStats;
  /** 完成趋势：三档一律逐日（热力图口径）。 */
  completionTrend: AnalysisTrendPoint[];
  /** 沿用周桶（90 天按周聚合），供「新增 vs 完成」折线图。 */
  createdVsCompleted: CreatedCompletedPoint[];
  /** 未来 14 天到期分布。 */
  futureDue: AnalysisTrendPoint[];
  /** 项目概览（我的视角，见 `ProjectOverviewRow`）。 */
  projectOverview: ProjectOverviewRow[];
  /** 僵尸任务：指派给我的任务（个人 + 被指派的团队任务），口径同团队。 */
  zombieTasks: ZombieTaskItem[];
  /**
   * 按标签统计（个人口径）：本人个人标签池 × 个人空间任务
   * （`spaceType='personal' AND assigneeId=userId`），不含被指派的团队
   * 任务——其标签属各团队池，混入会跨池串味（spec §6.4）。
   */
  tagStats: TagStatsRow[];
}

/** 团队空间 Analysis 一次取数的全部数据（DTO 可序列化）。 */
export interface TeamSpaceAnalysis {
  variant: "team";
  stats: SpaceAnalysisStats;
  /** 完成趋势：三档一律逐日（热力图口径）。 */
  completionTrend: AnalysisTrendPoint[];
  createdVsCompleted: CreatedCompletedPoint[];
  futureDue: AnalysisTrendPoint[];
  /** 项目概览（全团队口径，见 `ProjectOverviewRow`）。 */
  projectOverview: ProjectOverviewRow[];
  zombieTasks: ZombieTaskItem[];
  /** 成员负载 + 未指派计数（团队差异槽位）。 */
  memberLoad: { rows: TeamMemberLoadRow[]; unassignedCount: number };
}

/**
 * 工作汇总条目：`date` 语义随桶而定——overdue 为 dueDate，completed / updated
 * 为对应窗口事件的上海日，inProgress 为最后更新上海日（快照无窗口事件）。
 */
export interface WorkSummaryItem {
  id: string;
  title: string;
  date: string;
  spaceKind: SpaceType;
  spaceRef: string;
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
 *
 * 完成日 = `completed_at` 的上海日历日（真实完成时刻，与看板 / 报表同源）；
 * 显式 `AT TIME ZONE 'Asia/Shanghai'`，不跟随数据库会话时区。SQL 侧先物化成
 * 日期字符串再进 TS 分桶，避免 JS `Date` 的时区漂移。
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

/** 统计卡共用 FILTER 聚合的原始行（`doneThisWeek` 由个人查询附加）。 */
interface SnapshotCountRow {
  inProgress: number;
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

/** 统计卡共用 `count(*) FILTER` 片段（按时率固定近 30 天，双端同一条 SQL 形状）。 */
function snapshotCountFilters(today: string, onTimeStart: string) {
  return {
    inProgress: sql<number>`(count(*) filter (where ${tasks.status} = 'in_progress'))::int`,
    overdue: sql<number>`(count(*) filter (where ${tasks.status} <> 'done' and ${tasks.dueDate} < ${today}::date))::int`,
    onTimeDenominator: sql<number>`(count(*) filter (where ${tasks.status} = 'done' and ${tasks.dueDate} is not null and ${completedDay} >= ${onTimeStart} and ${completedDay} <= ${today}))::int`,
    onTimeCount: sql<number>`(count(*) filter (where ${tasks.status} = 'done' and ${tasks.dueDate} is not null and ${completedDay} >= ${onTimeStart} and ${completedDay} <= ${today} and ${completedDay} <= ${tasks.dueDate}::text))::int`,
  };
}

/** 项目概览快照明细行（个人视角：我的任务逐条带项目 / 截止 / 完成日）。 */
interface PersonalSnapshotRow {
  projectId: string | null;
  projectName: string | null;
  spaceType: SpaceType;
  status: TaskStatus;
  dueDate: string | null;
  completedDay: string | null;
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

/**
 * 个人空间 Analysis 聚合。
 *
 * 范围谓词恒为 `assigneeId = userId`（个人任务 + 指派给我的团队任务，与
 * `getMyTaskStats` / Dashboard 同口径；**不是** kanban `personalScope`）。
 * `userId` 由调用方从会话取得，本函数不做权限判断。
 *
 * 口径固定如下：
 * - `stats` 为当前快照，不随 `range` 变化；`doneThisWeek` 以 `completed_at`
 *   的上海日归入本周（周一为起点）；按时率用**固定近 30 天**窗口
 *   `[today - 29, today]`，分母只含有截止日期的 done 任务。
 * - `completionTrend` / `createdVsCompleted` / `doneInRange` 只看
 *   `rangeWindow(range)` 窗口且一律逐日；`futureDue` 固定 14 天；
 *   `weeklyDone` 恒为近 6 个自然周（与 `range` 无关）。
 * - 完成日 / 创建日均为上海日历日（`completed_at` / `created_at`）。
 * - `projectOverview` 行集合 = 有我任意状态任务的项目（快照口径）+ 无项目
 *   聚合行；进度 / 健康 / 下钻只算我的任务。
 *
 * 查询并行执行；趋势桶由 TS 侧按 `bucketIndexForDay` 落桶，桶序天然固定。
 */
export async function getPersonalSpaceAnalysis(
  userId: string,
  range: AnalysisRange,
  today: string,
  client: DbClient = db,
): Promise<PersonalSpaceAnalysis> {
  const window = rangeWindow(today, range);
  const onTimeStart = addDays(today, -29);
  const weekStart = getWeekStart(today);
  const futureEnd = addDays(today, 13);
  const zombieCutoff = addDays(today, -14);
  const weekBuckets = recentWeekBuckets(today, 6);
  const rangeBuckets = dailyBuckets(window.start, window.end);

  const [statsRow, createdRows, completedRows, futureRows, snapshotRows, zombieRows, tagStats, drillTagRows, tagTotalRows] =
    await Promise.all([
      selectStats(client, userId, today, weekStart, onTimeStart),
      client
        .select({ createdDay })
        .from(tasks)
        .where(
          and(
            eq(tasks.assigneeId, userId),
            sql`${createdDay} >= ${window.start}`,
            sql`${createdDay} <= ${window.end}`,
          ),
        ),
      client
        .select({ completedDay })
        .from(tasks)
        .where(
          and(
            eq(tasks.assigneeId, userId),
            eq(tasks.status, "done"),
            sql`${completedDay} >= ${window.start}`,
            sql`${completedDay} <= ${window.end}`,
          ),
        ),
      client
        .select({ dueDate: tasks.dueDate })
        .from(tasks)
        .where(
          and(
            eq(tasks.assigneeId, userId),
            ne(tasks.status, "done"),
            gte(tasks.dueDate, today),
            lte(tasks.dueDate, futureEnd),
          ),
        ),
      // 项目概览快照明细：我的全部任务（任意状态）带项目与截止信息，TS 侧聚合。
      client
        .select({
          projectId: tasks.projectId,
          projectName: projects.name,
          spaceType: tasks.spaceType,
          status: tasks.status,
          dueDate: tasks.dueDate,
          completedDay,
        })
        .from(tasks)
        .leftJoin(projects, eq(tasks.projectId, projects.id))
        .where(eq(tasks.assigneeId, userId)),
      // 僵尸：同团队查询换个人范围；leftJoin 保留无项目任务。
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
            eq(tasks.assigneeId, userId),
            eq(tasks.status, "in_progress"),
            sql`${tasks.updatedAt} < (${zombieCutoff}::timestamp AT TIME ZONE 'Asia/Shanghai')`,
          ),
        )
        .orderBy(asc(tasks.updatedAt))
        .limit(10),
      selectTagStats(
        client,
        and(eq(tasks.spaceType, "personal"), eq(tasks.assigneeId, userId))!,
        eq(tags.ownerId, userId),
        window,
      ),
      // 下钻：按 (project, tag) 聚合「我的任务」上的标签，不限标签池——
      // 团队项目行走该团队标签池，个人项目行走个人池（顶层 tagStats 才有池规则）。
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
        .where(eq(tasks.assigneeId, userId))
        .groupBy(tasks.projectId, tags.id, tags.name, tags.color),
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
        .where(eq(tasks.assigneeId, userId))
        .groupBy(tasks.projectId, tags.id, tags.name, tags.color)
        .orderBy(desc(sql`count(*)`), asc(tags.name)),
    ]);

  return {
    variant: "personal",
    stats: toStats(statsRow),
    completionTrend: toCompletionTrend(today, range, completedRows),
    createdVsCompleted: toCreatedVsCompleted(
      today,
      range,
      createdRows,
      completedRows,
    ),
    futureDue: toFutureDue(today, futureRows),
    projectOverview: toPersonalProjectOverview(
      snapshotRows,
      drillTagRows,
      tagTotalRows,
      weekBuckets,
      rangeBuckets,
      today,
    ),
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
  };
}

/**
 * 团队空间 Analysis 聚合（M5）。
 *
 * **权限前置条件**：调用方（团队 Analysis 页面）必须先校验团队存在且当前
 * 用户是成员（非成员 / 不存在一律 404）；本函数只按 `teamId` 聚合，不做
 * 成员判断，因此不能直接暴露为公开 API。
 *
 * 口径如下：
 * - 范围恒为 `teamScope(teamId)`（`space_type = 'team'` + 任务所属项目属于该
 *   团队），未指派任务天然纳入；与 Kanban / Calendar 团队口径一致。
 * - `stats` / `memberLoad` / `projectOverview` 的基础字段来自
 *   `getTeamOverview` 的当前快照（不随 `range` 变化）；按时率与个人同一条
 *   固定近 30 天口径；`doneThisWeek` 以 `completed_at` 的上海日归入本周。
 * - `completionTrend` / `createdVsCompleted` 只统计 `rangeWindow(range)` 内
 *   的上海完成 / 创建日，三档一律逐日；`futureDue` 固定 14 天。
 * - `projectOverview.weeklyDone` 固定近 6 个自然周，末桶为本周；
 *   `doneTotal` 为项目全部已完成数（不限窗口）；不足 6 项补 0。
 * - `unassignedCount` 直接取 `getTeamOverview.unassigned.length`（未指派且
 *   未完成），不新增查询。
 * - `zombieTasks`：`in_progress` 且 `updated_at` 早于 **today-14 上海零点**
 *   （恰为 today-14 当天任意时刻不算僵尸），按最后更新升序取前 10；
 *   `stalledDays` 按上海日计算，僵尸因此恒 ≥ 15——进行中任务没有完成时刻，
 *   此处 `updated_at` 是「最后编辑」语义而非完成日。
 *
 * 已知边界（§M5 数据口径）：删除任务后无法重建其历史完成记录，趋势会随之
 * 失真——本函数不回填已删除任务。
 *
 * 查询并行执行：快照 + 统计卡 + 本周完成计数 + 完成明细 + 新建明细 +
 * 未来到期明细 + 僵尸任务 + 下钻聚合 + 标签全量计数。
 */
export async function getTeamSpaceAnalysis(
  input: {
    teamId: string;
    teamSlug: string;
    range: AnalysisRange;
    today: string;
  },
  client: DbClient = db,
): Promise<TeamSpaceAnalysis> {
  const { teamId, teamSlug, range, today } = input;
  const window = rangeWindow(today, range);
  const onTimeStart = addDays(today, -29);
  const weekStart = getWeekStart(today);
  const weekBuckets = recentWeekBuckets(today, 6);
  const rangeBuckets = dailyBuckets(window.start, window.end);
  const futureEnd = addDays(today, 13);
  const zombieCutoff = addDays(today, -14);
  const scope = teamScope(teamId);

  const [
    overview,
    statsRows,
    doneThisWeekRows,
    completionTrendRows,
    createdRows,
    futureRows,
    projectDoneRows,
    zombieRows,
    drillTagRows,
    drillStatusRows,
    tagTotalRows,
  ] = await Promise.all([
    getTeamOverview({ teamId, teamSlug, today }, client),
    // 统计卡：teamScope 谓词引用 projects.team_id，必须 join。
    client
      .select(snapshotCountFilters(today, onTimeStart))
      .from(tasks)
      .innerJoin(projects, eq(tasks.projectId, projects.id))
      .where(scope),
    client
      .select({ count: sql<number>`count(*)::int` })
      .from(tasks)
      .innerJoin(projects, eq(tasks.projectId, projects.id))
      .where(
        and(
          scope,
          eq(tasks.status, "done"),
          // 完成日按上海日历日归入本周；`completedDay` 显式 AT TIME ZONE，
          // 不跟随数据库会话时区（沿 `getMyTaskStats` 的注释口径）。
          sql`${completedDay} >= ${weekStart}`,
        ),
      ),
    client
      .select({ completedDay })
      .from(tasks)
      .innerJoin(projects, eq(tasks.projectId, projects.id))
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
      .innerJoin(projects, eq(tasks.projectId, projects.id))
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
      .innerJoin(projects, eq(tasks.projectId, projects.id))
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
      .innerJoin(projects, eq(tasks.projectId, projects.id))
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
      .innerJoin(projects, eq(tasks.projectId, projects.id))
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
      .leftJoin(projects, eq(tasks.projectId, projects.id))
      .where(and(scope, eq(tags.teamId, teamId)))
      .groupBy(tasks.projectId, tags.id, tags.name, tags.color),
    // 下钻状态计数：按项目聚合全部状态（快照口径）。
    client
      .select({
        projectId: tasks.projectId,
        todo:
          sql<number>`(count(*) filter (where ${tasks.status} = 'todo'))::int`,
        inProgress:
          sql<number>`(count(*) filter (where ${tasks.status} = 'in_progress'))::int`,
        done:
          sql<number>`(count(*) filter (where ${tasks.status} = 'done'))::int`,
      })
      .from(tasks)
      .leftJoin(projects, eq(tasks.projectId, projects.id))
      .where(and(scope))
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
      .leftJoin(projects, eq(tasks.projectId, projects.id))
      .where(and(scope, eq(tags.teamId, teamId)))
      .groupBy(tasks.projectId, tags.id, tags.name, tags.color)
      .orderBy(desc(sql`count(*)`), asc(tags.name)),
  ]);

  const statsRow = statsRows[0];
  const projectAggregates = aggregateProjectDone(
    projectDoneRows,
    weekBuckets,
    rangeBuckets,
  );

  // 下钻按项目概览已知项目组装（未挂项目的散任务不进任何项目行）。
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
    variant: "team",
    stats: {
      inProgress: statsRow?.inProgress ?? 0,
      doneThisWeek: doneThisWeekRows[0]?.count ?? 0,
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
        spaceType: "team",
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
      projectName: row.projectName,
      // 展示名：昵称优先，未填写回退到用户名。
      assigneeName: row.assigneeNickname ?? row.assigneeUsername ?? null,
      // 按上海日历日计算停留天数：跨 UTC 日边界的更新不会多算一天。
      stalledDays: daysBetween(shanghaiDay(row.updatedAt), today),
    })),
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
 *
 * `doneTotal` 计全部已完成；`doneInRange` 只计 range 窗口、`weeklyDone`
 * 只计 6 周窗口，窗口外明细在 `bucketIndexForDay` 返回 -1 时被丢弃。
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

/**
 * 个人项目概览：我的任务按项目聚合的「我的视角」快照行。
 *
 * 行集合 = 有我任意状态任务的项目（含无项目聚合行）；进度只算我的
 * done / 我的全部，健康徽标走 `isOverdue` / `isDueSoon`；无项目行把个人
 * 散任务与被指派的团队散任务合并为一行（个人视角只有一个「无项目」）。
 * 下钻标签不限池：团队项目行展示该团队池中我任务上的标签。
 */
function toPersonalProjectOverview(
  snapshotRows: PersonalSnapshotRow[],
  drillTagRows: DrillTagRow[],
  tagTotalRows: TagTotalRow[],
  weekBuckets: TrendBucket[],
  rangeBuckets: TrendBucket[],
  today: string,
): ProjectOverviewRow[] {
  interface OverviewAccumulator {
    projectName: string;
    spaceType: SpaceType;
    taskCount: number;
    doneTotal: number;
    statusCounts: { todo: number; inProgress: number; done: number };
    hasOverdue: boolean;
    hasDueSoon: boolean;
    doneInRange: number;
    weeklyDone: number[];
  }

  const groups = new Map<string | null, OverviewAccumulator>();
  for (const row of snapshotRows) {
    let group = groups.get(row.projectId);
    if (!group) {
      group = {
        // 无项目聚合行不按 spaceType 分行：个人视角一个「无项目」。
        projectName: row.projectId === null ? "" : row.projectName ?? "",
        spaceType: row.projectId === null ? "personal" : row.spaceType,
        taskCount: 0,
        doneTotal: 0,
        statusCounts: { todo: 0, inProgress: 0, done: 0 },
        hasOverdue: false,
        hasDueSoon: false,
        doneInRange: 0,
        weeklyDone: new Array<number>(weekBuckets.length).fill(0),
      };
      groups.set(row.projectId, group);
    }

    group.taskCount += 1;
    if (row.status === "todo") {
      group.statusCounts.todo += 1;
    } else if (row.status === "in_progress") {
      group.statusCounts.inProgress += 1;
    } else {
      group.statusCounts.done += 1;
      group.doneTotal += 1;
      if (row.completedDay) {
        const weekIndex = bucketIndexForDay(weekBuckets, row.completedDay);
        if (weekIndex >= 0) {
          group.weeklyDone[weekIndex]! += 1;
        }
        const rangeIndex = bucketIndexForDay(rangeBuckets, row.completedDay);
        if (rangeIndex >= 0) {
          group.doneInRange += 1;
        }
      }
    }
    if (row.dueDate && isOverdue(row.dueDate, row.status, today)) {
      group.hasOverdue = true;
    }
    if (row.dueDate && isDueSoon(row.dueDate, row.status, today)) {
      group.hasDueSoon = true;
    }
  }

  const drillByProject = new Map<string | null, TagStatsRow[]>();
  for (const row of drillTagRows) {
    let tagStats = drillByProject.get(row.projectId);
    if (!tagStats) {
      tagStats = [];
      drillByProject.set(row.projectId, tagStats);
    }
    tagStats.push({
      tagId: row.tagId,
      tagName: row.tagName,
      color: row.color,
      doneCount: row.doneCount,
      openCount: row.openCount,
    });
  }

  const tagTotalsByProject = new Map<string | null, ProjectTagTotal[]>();
  for (const row of tagTotalRows) {
    let totals = tagTotalsByProject.get(row.projectId);
    if (!totals) {
      totals = [];
      tagTotalsByProject.set(row.projectId, totals);
    }
    totals.push({
      tagId: row.tagId,
      tagName: row.tagName,
      color: row.color,
      totalCount: row.totalCount,
    });
  }

  const rows: ProjectOverviewRow[] = [];
  for (const [projectId, group] of groups) {
    rows.push({
      projectId,
      projectName: group.projectName,
      spaceType: group.spaceType,
      progressPercent:
        group.taskCount === 0
          ? 0
          : Math.round((group.doneTotal / group.taskCount) * 100),
      hasOverdue: group.hasOverdue,
      hasDueSoon: group.hasDueSoon,
      doneInRange: group.doneInRange,
      weeklyDone: group.weeklyDone,
      doneTotal: group.doneTotal,
      taskCount: group.taskCount,
      drillDown: {
        projectId,
        tagStats: drillByProject.get(projectId) ?? [],
        statusCounts: group.statusCounts,
      },
      tagTotals: tagTotalsByProject.get(projectId) ?? [],
    });
  }

  // 项目名升序（无项目行空串在最前），同名列按 projectId 稳定排序。
  rows.sort(
    (a, b) =>
      a.projectName.localeCompare(b.projectName) ||
      (a.projectId ?? "").localeCompare(b.projectId ?? ""),
  );

  return rows;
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

/**
 * 统计卡：一条 `count(*) FILTER (WHERE ...)` 聚合（沿 `getMyTaskStats` 写法）。
 *
 * - `doneThisWeek`：done 且上海完成日 ≥ 本周一；
 * - 按时率分母：done + 有截止日期 + 完成日 ∈ `[today - 29, today]`；
 *   分子额外要求完成日 ≤ 截止日。
 */
async function selectStats(
  client: DbClient,
  userId: string,
  today: string,
  weekStart: string,
  onTimeStart: string,
): Promise<(SnapshotCountRow & { doneThisWeek: number }) | undefined> {
  const [row] = await client
    .select({
      ...snapshotCountFilters(today, onTimeStart),
      doneThisWeek: sql<number>`(count(*) filter (where ${tasks.status} = 'done' and ${completedDay} >= ${weekStart}))::int`,
    })
    .from(tasks)
    .where(eq(tasks.assigneeId, userId));

  return row;
}

/** 聚合原始行 → 统计卡 DTO；分母 0 时 `ratePercent` 为 null（渲染「—」）。 */
function toStats(
  row: (SnapshotCountRow & { doneThisWeek: number }) | undefined,
): SpaceAnalysisStats {
  return {
    inProgress: row?.inProgress ?? 0,
    doneThisWeek: row?.doneThisWeek ?? 0,
    overdue: row?.overdue ?? 0,
    onTime: toOnTime(row),
  };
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
 * `scope` 是可选数据范围（MCP token 团队绑定 + 项目白名单），与 `myTasksScope`
 * 一同进 WHERE——汇总行不带项目身份，白名单无法在 TS 侧事后过滤；不传则行为不变。
 */
export async function getWorkSummary(
  userId: string,
  from: string,
  to: string,
  scope?: { teamId: string; projectIds?: string[] | null },
  client: DbClient = db,
): Promise<WorkSummary> {
  const visible = myTasksScope(userId);
  const conditions: (SQL | undefined)[] = [visible.where];
  if (scope) {
    conditions.push(eq(tasks.spaceType, "team"), eq(projects.teamId, scope.teamId));
    if (scope.projectIds) conditions.push(inArray(tasks.projectId, scope.projectIds));
  }
  const rows = await client
    .select({
      id: tasks.id,
      title: tasks.title,
      status: tasks.status,
      dueDate: tasks.dueDate,
      spaceType: tasks.spaceType,
      teamSlug: teams.slug,
      createdAt: tasks.createdAt,
      updatedAt: tasks.updatedAt,
      completedAt: tasks.completedAt,
    })
    .from(tasks)
    .leftJoin(projects, eq(tasks.projectId, projects.id))
    .leftJoin(teams, eq(projects.teamId, teams.id))
    .leftJoin(teamMemberships, visible.membershipJoin)
    .where(and(...conditions))
    .orderBy(asc(tasks.createdAt));

  const completed: WorkSummaryItem[] = [];
  const overdue: WorkSummaryItem[] = [];
  const inProgress: WorkSummaryItem[] = [];
  const updated: WorkSummaryItem[] = [];

  for (const row of rows) {
    const base = {
      id: row.id,
      title: row.title,
      spaceKind: row.spaceType,
      // WHY: 可见性条件已保证团队行的 project.teamId 命中成员关系，teams 行必然存在（FK）
      spaceRef: row.spaceType === "personal" ? "personal" : row.teamSlug!,
    };
    const completedDay = row.completedAt ? shanghaiDay(row.completedAt) : null;
    const createdDay = shanghaiDay(row.createdAt);
    const updatedDay = shanghaiDay(row.updatedAt);

    if (completedDay !== null && completedDay >= from && completedDay <= to) {
      completed.push({ ...base, date: completedDay });
    }
    if (
      row.dueDate !== null &&
      row.dueDate < to &&
      createdDay <= to &&
      (completedDay === null || completedDay > to)
    ) {
      overdue.push({ ...base, date: row.dueDate });
    }
    if (row.status === "in_progress") {
      inProgress.push({ ...base, date: updatedDay });
    }
    if (updatedDay >= from && updatedDay <= to) {
      updated.push({ ...base, date: updatedDay });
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
