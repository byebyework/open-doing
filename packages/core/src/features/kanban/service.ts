import type { Tag, TaskPriority, TaskStatus } from "@open-doing/types";
import {
  addDays,
  aggregateProjectProgress,
  formatTaskIdentifier,
  getTaskProgress,
} from "@open-doing/types";
import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNull,
  lt,
  lte,
  ne,
  sql,
  type SQL,
} from "drizzle-orm";

import { db, type DbClient } from "../../server/db/client";
import { projectMilestones, projects, subtasks, tasks, users, workspaces } from "../../server/db/schema";
import { tagsByTaskId } from "../tags/service";
import { getGuestProjectIds, getMembership } from "../workspaces/permissions";

/** 工作空间看板筛选：项目 + 仅未指派 + 统计带筛选（未指定字段即不过滤）。 */
export interface WorkspaceBoardFilter {
  projectId?: string;
  unassignedOnly?: boolean;
  status?: TaskStatus;
  overdueOnly?: boolean;
  dueSoonOnly?: boolean;
}

/** 看板卡片（三列共用；done 卡额外带 `completedAt`，团队/个人统一带指派人）。 */
export interface KanbanCardItem {
  id: string;
  /** 展示编号 `PREFIX-NUMBER`（由 workspace.prefix 与 task.number 现算）。 */
  identifier: string;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string | null;
  startDate: string | null;
  projectId: string;
  projectName: string;
  /** 子任务总数（SQL 聚合，参照 my-tasks service 的派生表模式）。 */
  subtaskTotal: number;
  subtaskDone: number;
  /** 仅 done 卡有值：任务真实 `completed_at`（ISO 字符串）。 */
  completedAt: string | null;
  /** 任务标签（可选扩展；一次 JOIN 组装，看板卡片渲染 pill）。 */
  tags?: Tag[];
  /** 关联里程碑（LEFT JOIN 组装；未关联为 null）。 */
  milestoneId?: string | null;
  milestoneName?: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
}

/** 工作空间看板：todo / in_progress 全量，done 收敛到近 7 天。 */
export interface WorkspaceBoard {
  todo: KanbanCardItem[];
  inProgress: KanbanCardItem[];
  /** completedAt ∈ 近 7 天（含今天）。 */
  doneRecent: KanbanCardItem[];
  /** 更早已完成数（供「查看更早」展开链接）。 */
  doneOlderCount: number;
  doneTotal: number;
}

/** done 卡对外字段（SQL 行）。 */
interface KanbanCardRow {
  id: string;
  number: number;
  title: string;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string | null;
  startDate: string | null;
  projectId: string | null;
  projectName: string | null;
  subtaskTotal: number;
  subtaskDone: number;
  completedAt: Date | null;
  milestoneId: string | null;
  milestoneName: string | null;
  assigneeId: string | null;
  assigneeUsername: string | null;
  assigneeNickname: string | null;
}

interface BoardAccess {
  /** null = 非 guest（可见全部项目）；数组 = guest 白名单项目 id。 */
  guestProjectIds: string[] | null;
}

/** 卡片批量组装标签（一次 JOIN 按 taskId 分组，防逐卡 N+1）。 */
async function withTags<T extends KanbanCardItem>(
  items: T[],
  client: DbClient,
): Promise<T[]> {
  if (items.length === 0) return items;
  const tagsMap = await tagsByTaskId(
    items.map((item) => item.id),
    client,
  );
  return items.map((item) => ({ ...item, tags: tagsMap.get(item.id) ?? [] }));
}

async function resolveBoardAccess(
  workspaceId: string,
  viewerId: string,
  client: DbClient,
): Promise<BoardAccess | null> {
  const membership = await getMembership(workspaceId, viewerId, client);
  if (!membership) return null;
  if (membership.role !== "guest") return { guestProjectIds: null };
  return {
    guestProjectIds: await getGuestProjectIds(workspaceId, viewerId, client),
  };
}

function emptyBoard(): WorkspaceBoard {
  return { todo: [], inProgress: [], doneRecent: [], doneOlderCount: 0, doneTotal: 0 };
}

/**
 * 工作空间看板：聚合工作空间内全部任务（项目任务 + 零散任务，含未指派）。
 *
 * - 非成员返回空看板；guest 仅白名单项目内任务（零散任务与白名单外项目不可见）；
 * - todo / in_progress 按截止日期升序（逾期天然置顶，无截止 `nulls last`）；
 * - done 只取 `completedAt >= today - 6`（含今天，上海日历日零点起算），
 *   按 completedAt 降序；`doneOlderCount` 为窗口外数量，`doneTotal` 为两侧之和；
 * - 子任务计数用派生表一次聚合，避免逐卡查询；卡片带指派人信息。
 *
 * 零散任务（`project_id` 为空）对非 guest 同样纳入看板；其项目字段映射为空
 * 字符串（冻结类型要求 projectId / projectName 为非空 string）。
 *
 * 第三个位置兼容两种入参：历史调用传 `DbClient`（测试注入），页面传筛选条件；
 * 也可同时传 `client` + `filter`。筛选同时作用于三列与 done 计数查询。
 */
export async function getWorkspaceBoard(
  workspaceId: string,
  viewerId: string,
  today: string,
  clientOrFilter: DbClient | WorkspaceBoardFilter = db,
  filter?: WorkspaceBoardFilter,
): Promise<WorkspaceBoard> {
  const { client, filter: resolvedFilter } = resolveClientAndFilter(
    clientOrFilter,
    filter,
  );
  const access = await resolveBoardAccess(workspaceId, viewerId, client);
  if (
    !access ||
    (access.guestProjectIds !== null && access.guestProjectIds.length === 0)
  ) {
    return emptyBoard();
  }

  const baseScope = withStatFilterPredicates(
    scopedWorkspaceFilter(workspaceId, access, resolvedFilter),
    today,
    resolvedFilter,
  );
  const recentStart = doneWindowStart(today);

  const [todoRows, inProgressRows, doneRows, olderCountRows] = await Promise.all([
    selectCards(client, and(baseScope, eq(tasks.status, "todo"))!, activeOrder),
    selectCards(
      client,
      and(baseScope, eq(tasks.status, "in_progress"))!,
      activeOrder,
    ),
    selectCards(
      client,
      and(
        baseScope,
        eq(tasks.status, "done"),
        gte(tasks.completedAt, recentStart),
      )!,
      doneOrder,
    ),
    client
      .select({ count: sql<number>`count(*)::int` })
      .from(tasks)
      .where(
        and(
          baseScope,
          eq(tasks.status, "done"),
          lt(tasks.completedAt, recentStart),
        ),
      ),
  ]);

  const doneOlderCount = olderCountRows[0]?.count ?? 0;

  const prefix = await workspacePrefix(workspaceId, client);
  const [todo, inProgress, doneRecent] = await Promise.all([
    withTags(todoRows.map((row) => toCard(row, prefix)), client),
    withTags(inProgressRows.map((row) => toCard(row, prefix)), client),
    withTags(doneRows.map((row) => toCard(row, prefix)), client),
  ]);

  return {
    todo,
    inProgress,
    doneRecent,
    doneOlderCount,
    doneTotal: doneRows.length + doneOlderCount,
  };
}

/**
 * 工作空间中完成时间早于近 7 天窗口的全部任务（供「查看更早」展开）。
 *
 * 条件是 `completedAt < today - 6`，排序与 done 列一致（completedAt 降序）。
 * 入参形态与 `getWorkspaceBoard` 一致（client / filter 兼容）。
 */
export async function getOlderDoneWorkspaceTasks(
  workspaceId: string,
  viewerId: string,
  today: string,
  clientOrFilter: DbClient | WorkspaceBoardFilter = db,
  filter?: WorkspaceBoardFilter,
): Promise<KanbanCardItem[]> {
  const { client, filter: resolvedFilter } = resolveClientAndFilter(
    clientOrFilter,
    filter,
  );
  const access = await resolveBoardAccess(workspaceId, viewerId, client);
  if (
    !access ||
    (access.guestProjectIds !== null && access.guestProjectIds.length === 0)
  ) {
    return [];
  }

  const scope = withStatFilterPredicates(
    scopedWorkspaceFilter(workspaceId, access, resolvedFilter),
    today,
    resolvedFilter,
  );

  const rows = await selectCards(
    client,
    and(
      scope,
      eq(tasks.status, "done"),
      lt(tasks.completedAt, doneWindowStart(today)),
    )!,
    doneOrder,
  );

  const prefix = await workspacePrefix(workspaceId, client);
  return withTags(rows.map((row) => toCard(row, prefix)), client);
}

/**
 * 工作空间任务范围：`tasks.workspace_id = workspaceId` 加可选项目 / 未指派筛选。
 *
 * 筛选条件与范围条件走同一组谓词，列查询与计数查询不会分叉。调用方负责
 * 叠加 guest 白名单（`inArray(tasks.projectId, guestProjectIds)`）。
 */
export function workspaceScope(
  workspaceId: string,
  filter?: WorkspaceBoardFilter,
): SQL<unknown> {
  const conditions: (SQL | undefined)[] = [eq(tasks.workspaceId, workspaceId)];

  if (filter?.projectId) {
    conditions.push(eq(tasks.projectId, filter.projectId));
  }
  if (filter?.unassignedOnly) {
    conditions.push(isNull(tasks.assigneeId));
  }

  return andDefined(...conditions);
}

function scopedWorkspaceFilter(
  workspaceId: string,
  access: BoardAccess,
  filter?: WorkspaceBoardFilter,
): SQL<unknown> {
  const base = workspaceScope(workspaceId, filter);
  if (access.guestProjectIds === null) return base;
  return andDefined(base, inArray(tasks.projectId, access.guestProjectIds));
}

/**
 * 统计带筛选谓词（status / overdueOnly / dueSoonOnly），卡片查询与统计共用，
 * 不分叉。日期比较用 `YYYY-MM-DD` 字符串的字典序（date 列 ISO 口径安全），
 * 不经 `new Date()` 本地时区换算。
 */
function statFilterPredicates(
  today: string,
  filter?: Pick<WorkspaceBoardFilter, "status" | "overdueOnly" | "dueSoonOnly">,
): (SQL | undefined)[] {
  const conditions: (SQL | undefined)[] = [];

  if (filter?.status) {
    conditions.push(eq(tasks.status, filter.status));
  }
  if (filter?.overdueOnly) {
    conditions.push(lt(tasks.dueDate, today));
    conditions.push(ne(tasks.status, "done"));
  }
  if (filter?.dueSoonOnly) {
    conditions.push(gte(tasks.dueDate, today));
    conditions.push(lte(tasks.dueDate, addDays(today, 3)));
    conditions.push(ne(tasks.status, "done"));
  }

  return conditions;
}

/** 把统计带筛选谓词并入既有范围谓词（空筛选时原样返回 scope）。 */
function withStatFilterPredicates(
  scope: SQL<unknown>,
  today: string,
  filter?: Pick<WorkspaceBoardFilter, "status" | "overdueOnly" | "dueSoonOnly">,
): SQL<unknown> {
  return andDefined(scope, ...statFilterPredicates(today, filter));
}

/**
 * 解析第三 / 第四入参：`(workspaceId, viewerId, today, client)`、
 * `(workspaceId, viewerId, today, filter)` 与
 * `(workspaceId, viewerId, today, client, filter)` 均可用。
 */
function resolveClientAndFilter<TFilter>(
  clientOrFilter: DbClient | TFilter,
  filter?: TFilter,
): { client: DbClient; filter: TFilter | undefined } {
  if (isDbClient(clientOrFilter)) {
    return { client: clientOrFilter, filter };
  }

  return { client: db, filter: clientOrFilter };
}

function isDbClient(value: unknown): value is DbClient {
  return (
    typeof value === "object" &&
    value !== null &&
    typeof (value as { select?: unknown }).select === "function"
  );
}

/**
 * `and()` 的收窄包装：入参均为已定义的 SQL 时结果必非空，断言收在一处。
 */
function andDefined(...conditions: (SQL | undefined)[]): SQL<unknown> {
  return and(...conditions)!;
}

/**
 * 近 7 天窗口起点：`today - 6` 的上海日历日零点，返回 timestamptz。
 */
function doneWindowStart(today: string) {
  return sql`((${today}::date - 6)::timestamp AT TIME ZONE 'Asia/Shanghai')`;
}

/** todo / in_progress 列：截止升序，逾期天然在前，无截止垫底；同日按创建时间降序。 */
function activeOrder(): SQL[] {
  return [sql`${tasks.dueDate} asc nulls last`, desc(tasks.createdAt)];
}

/** done 列：最近完成在前。 */
function doneOrder(): SQL[] {
  return [desc(tasks.completedAt)];
}

/**
 * 一次查询取卡片公共字段 + 项目归属 + 指派人 + 子任务计数。
 *
 * 子任务派生表按 task 聚合 `count(*)` / `count(*) filter (completed)`，
 * 再 left join；无子任务的卡片计数为 0。
 */
async function selectCards(
  client: DbClient,
  condition: SQL<unknown>,
  orderBy: () => SQL[],
): Promise<KanbanCardRow[]> {
  const subtaskStats = client
    .select({
      taskId: subtasks.taskId,
      subtaskTotal: sql<number>`count(*)::int`.as("subtask_total"),
      subtaskDone: sql<number>`(count(*) filter (where ${subtasks.completed}))::int`.as(
        "subtask_done",
      ),
    })
    .from(subtasks)
    .groupBy(subtasks.taskId)
    .as("subtask_stats");

  const rows = await client
    .select({
      id: tasks.id,
      number: tasks.number,
      title: tasks.title,
      status: tasks.status,
      priority: tasks.priority,
      dueDate: tasks.dueDate,
      startDate: tasks.startDate,
      projectId: projects.id,
      projectName: projects.name,
      subtaskTotal: sql<number>`coalesce(${subtaskStats.subtaskTotal}, 0)::int`,
      subtaskDone: sql<number>`coalesce(${subtaskStats.subtaskDone}, 0)::int`,
      completedAt: tasks.completedAt,
      milestoneId: projectMilestones.id,
      milestoneName: projectMilestones.name,
      assigneeId: tasks.assigneeId,
      assigneeUsername: users.username,
      assigneeNickname: users.name,
    })
    .from(tasks)
    .leftJoin(projects, eq(tasks.projectId, projects.id))
    .leftJoin(projectMilestones, eq(tasks.milestoneId, projectMilestones.id))
    .leftJoin(users, eq(tasks.assigneeId, users.id))
    .leftJoin(subtaskStats, eq(subtaskStats.taskId, tasks.id))
    .where(condition)
    .orderBy(...orderBy());

  return rows;
}

/** 工作空间当前前缀（任务编号展示用）；工作空间缺失时返回空串（调用方已按 access 过滤）。 */
async function workspacePrefix(workspaceId: string, client: DbClient): Promise<string> {
  const [row] = await client
    .select({ prefix: workspaces.prefix })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);
  return row?.prefix ?? "";
}

/** SQL 行 → 看板卡片；done 卡的 completedAt 取真实 completed_at（ISO 字符串）。 */
function toCard(row: KanbanCardRow, prefix: string): KanbanCardItem {
  return {
    id: row.id,
    identifier: formatTaskIdentifier(prefix, row.number),
    title: row.title,
    status: row.status,
    priority: row.priority,
    dueDate: row.dueDate ?? null,
    startDate: row.startDate ?? null,
    projectId: row.projectId ?? "",
    projectName: row.projectName ?? "",
    subtaskTotal: row.subtaskTotal,
    subtaskDone: row.subtaskDone,
    completedAt: row.completedAt ? row.completedAt.toISOString() : null,
    milestoneId: row.milestoneId ?? null,
    milestoneName: row.milestoneName ?? null,
    assigneeId: row.assigneeId ?? null,
    // 展示名：昵称优先，未填写回退到用户名。
    assigneeName: row.assigneeNickname ?? row.assigneeUsername ?? null,
  };
}

/** 看板统计带计数（Phase 0 口径，与统计带 chips 一一对应）。 */
export interface KanbanStats {
  /** 未开始（排除已完成）。 */
  todo: number;
  /** 进行中（排除已完成）。 */
  inProgress: number;
  /** 近 7 天完成（与 done 列同口径 doneWindowStart）。 */
  doneRecent: number;
  /** 逾期：dueDate < today 且未完成。 */
  overdue: number;
  /** 临期：today <= dueDate <= today+3 且未完成。 */
  dueSoon: number;
}

function emptyStats(): KanbanStats {
  return { todo: 0, inProgress: 0, doneRecent: 0, overdue: 0, dueSoon: 0 };
}

/**
 * 工作空间看板统计（统计即筛选的数字来源）。
 *
 * 单条聚合查询：五个计数各用 `count(*) filter (where …)`，范围谓词与卡片
 * 查询同源（workspaceScope + guest 白名单 + 统计带筛选谓词），不会分叉。
 * 非成员 / guest 空白名单返回全 0。
 */
export async function getWorkspaceKanbanStats(
  workspaceId: string,
  viewerId: string,
  today: string,
  clientOrFilter: DbClient | WorkspaceBoardFilter = db,
  filter?: WorkspaceBoardFilter,
): Promise<KanbanStats> {
  const { client, filter: resolvedFilter } = resolveClientAndFilter(
    clientOrFilter,
    filter,
  );
  const access = await resolveBoardAccess(workspaceId, viewerId, client);
  if (
    !access ||
    (access.guestProjectIds !== null && access.guestProjectIds.length === 0)
  ) {
    return emptyStats();
  }

  const scope = withStatFilterPredicates(
    scopedWorkspaceFilter(workspaceId, access, resolvedFilter),
    today,
    resolvedFilter,
  );

  const [row] = await client
    .select(kanbanStatsSelect(today))
    .from(tasks)
    .where(scope);

  return row!;
}

/** 五个统计计数的一次性 select 片段（`count(*) filter` 各自独立）。 */
function kanbanStatsSelect(today: string) {
  const dueSoonEnd = addDays(today, 3);
  const recentStart = doneWindowStart(today);

  return {
    todo: sql<number>`(count(*) filter (where ${tasks.status} = 'todo'))::int`,
    inProgress: sql<number>`(count(*) filter (where ${tasks.status} = 'in_progress'))::int`,
    doneRecent: sql<number>`(count(*) filter (where ${tasks.status} = 'done' and ${tasks.completedAt} >= ${recentStart}))::int`,
    overdue: sql<number>`(count(*) filter (where ${tasks.dueDate} < ${today} and ${tasks.status} <> 'done'))::int`,
    dueSoon: sql<number>`(count(*) filter (where ${tasks.dueDate} >= ${today} and ${tasks.dueDate} <= ${dueSoonEnd} and ${tasks.status} <> 'done'))::int`,
  };
}

/** 看板项目进度条目（供项目筛选下拉追加 `· NN%`）。 */
export interface ProjectProgressEntry {
  projectId: string;
  /** 0 ~ 1；与 Dashboard 健康度卡同源（taskProgress + aggregateProjectProgress）。 */
  progress: number;
}

/**
 * 工作空间各项目的聚合进度：每任务进度取 getTaskProgress（子任务完成比，
 * 无子任务按状态映射），项目进度为各任务进度的简单平均（aggregateProjectProgress）。
 *
 * 非成员 / guest 空白名单返回空数组；guest 仅返回白名单项目。无任务的
 * 项目 progress 为 0，仍出现在结果里（下拉需要完整项目列表）。
 * `today` 参数为计划冻结签名保留（进度公式与日期无关）。
 */
export async function getWorkspaceKanbanProjectProgress(
  workspaceId: string,
  viewerId: string,
  today: string,
  client: DbClient = db,
): Promise<ProjectProgressEntry[]> {
  void today;

  const access = await resolveBoardAccess(workspaceId, viewerId, client);
  if (
    !access ||
    (access.guestProjectIds !== null && access.guestProjectIds.length === 0)
  ) {
    return [];
  }

  const subtaskStats = client
    .select({
      taskId: subtasks.taskId,
      subtaskTotal: sql<number>`count(*)::int`.as("subtask_total"),
      subtaskDone: sql<number>`(count(*) filter (where ${subtasks.completed}))::int`.as(
        "subtask_done",
      ),
    })
    .from(subtasks)
    .groupBy(subtasks.taskId)
    .as("subtask_stats");

  const projectVisibility =
    access.guestProjectIds === null
      ? undefined
      : inArray(projects.id, access.guestProjectIds);

  const rows = await client
    .select({
      projectId: projects.id,
      status: tasks.status,
      subtaskTotal: sql<number>`coalesce(${subtaskStats.subtaskTotal}, 0)::int`,
      subtaskDone: sql<number>`coalesce(${subtaskStats.subtaskDone}, 0)::int`,
    })
    .from(projects)
    .leftJoin(
      tasks,
      and(eq(tasks.projectId, projects.id), eq(tasks.workspaceId, workspaceId)),
    )
    .leftJoin(subtaskStats, eq(subtaskStats.taskId, tasks.id))
    .where(and(eq(projects.workspaceId, workspaceId), projectVisibility))
    .orderBy(asc(projects.createdAt));

  const progressAccumulators = new Map<string, number[]>();
  for (const row of rows) {
    const progresses = progressAccumulators.get(row.projectId) ?? [];
    if (row.status !== null) {
      // 用「子任务计数」还原 getTaskProgress 入参，保持进度口径唯一
      // （与 Dashboard 健康度卡的 taskProgress 完全一致）。
      progresses.push(
        getTaskProgress({
          status: row.status,
          subtasks: Array.from({ length: row.subtaskTotal }, (_, index) => ({
            completed: index < row.subtaskDone,
          })),
        }),
      );
    }
    progressAccumulators.set(row.projectId, progresses);
  }

  return [...progressAccumulators.entries()].map(([projectId, progresses]) => ({
    projectId,
    progress: aggregateProjectProgress(progresses, progresses.length),
  }));
}
