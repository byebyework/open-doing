import type { TaskStatus } from "@open-doing/types";
import { addDays, formatTaskIdentifier } from "@open-doing/types";
import {
  and,
  asc,
  desc,
  eq,
  gt,
  gte,
  inArray,
  isNull,
  lte,
  ne,
  sql,
  type SQL,
} from "drizzle-orm";

import {
  getGuestProjectIds,
  getMembership,
} from "@open-doing/core/features/workspaces/permissions";
import { getMonthEnd, getMonthGrid, getWeekStart } from "@open-doing/core/lib/today";
import { db, type DbClient } from "@open-doing/core/server/db/client";
import { projects, tasks, users, workspaces } from "@open-doing/core/server/db/schema";

/** 日历格 / 侧栏共用的一条任务（进本结构的一定有截止日期）。 */
export interface CalendarTaskItem {
  id: string;
  /** 展示编号 `PREFIX-NUMBER`（任务详情链接用）。 */
  identifier: string;
  title: string;
  /** 截止日期；进本结构的一定有值。 */
  dueDate: string;
  /** status === "done" */
  done: boolean;
  projectId: string | null;
  /** 无项目时为 ""（沿用非空 string 约定） */
  projectName: string;
  /** 责任人；未指派为 null */
  assigneeId: string | null;
  /** 未指派为 null（成员被移除后不崩） */
  assigneeName: string | null;
}

/** 工作空间日历一次取数的全部数据。 */
export interface SpaceCalendarData {
  /** 所显示月份 42 天网格窗口内的任务，dueDate 升序、createdAt 降序平局 */
  items: CalendarTaskItem[];
  /** 可见范围内无截止日期的任务数（含任意状态） */
  noDueCount: number;
  /** 今天所在自然周（周一起）7 天内截止的任务，dueDate 升序；含 done */
  weekItems: CalendarTaskItem[];
  /** (weekEnd, 今天所在月月末] 截止且未 done 的任务，dueDate 升序 */
  monthUpcoming: CalendarTaskItem[];
}

interface CalendarRow {
  id: string;
  number: number;
  title: string;
  status: TaskStatus;
  dueDate: string | null;
  projectId: string | null;
  projectName: string | null;
  assigneeId: string | null;
  assigneeUsername: string | null;
  assigneeNickname: string | null;
}

function emptyCalendar(): SpaceCalendarData {
  return { items: [], noDueCount: 0, weekItems: [], monthUpcoming: [] };
}

/**
 * 工作空间日历：工作空间内当前用户可见任务按截止日期落格。
 *
 * 可见范围：非成员返回空；guest 仅白名单项目（零散任务不可见）；成员
 * 可见全部任务（含零散任务）。三个窗口互相独立：
 * - `items`：所显示月份的 42 天网格 `[grid.start, grid.end]`，含任意状态；
 * - `weekItems`：今天所在自然周 `[weekStart, weekStart + 6]`，含 done；
 * - `monthUpcoming`：`(weekEnd, 今天所在月月末]` 且未 done；
 * - `noDueCount`：可见范围内 `due_date IS NULL` 的条数（含任意状态）。
 *
 * 排序统一 `dueDate asc, createdAt desc`；四组查询并行执行。
 * 调用方负责保证 `month` 为已校验的 `YYYY-MM`。
 */
export async function getWorkspaceSpaceCalendar(
  input: {
    workspaceId: string;
    viewerId: string;
    month: string;
    today: string;
    client?: DbClient;
  },
): Promise<SpaceCalendarData> {
  const { workspaceId, viewerId, month, today } = input;
  const client = input.client ?? db;

  const membership = await getMembership(workspaceId, viewerId, client);
  if (!membership) return emptyCalendar();

  const guestProjectIds =
    membership.role === "guest"
      ? await getGuestProjectIds(workspaceId, viewerId, client)
      : null;
  if (guestProjectIds !== null && guestProjectIds.length === 0) {
    return emptyCalendar();
  }

  const scope: SQL<unknown> =
    guestProjectIds === null
      ? eq(tasks.workspaceId, workspaceId)
      : and(
          eq(tasks.workspaceId, workspaceId),
          inArray(tasks.projectId, guestProjectIds),
        )!;
  const { grid, weekStart, weekEnd, monthEnd } = calendarWindows(month, today);

  const [itemRows, noDueCount, weekRows, upcomingRows, prefixRows] = await Promise.all([
    selectCalendarRows(client, dueWithin(scope, grid.start, grid.end)),
    countNoDue(client, scope),
    selectCalendarRows(client, dueWithin(scope, weekStart, weekEnd)),
    selectCalendarRows(client, andUpcoming(scope, weekEnd, monthEnd)),
    client
      .select({ prefix: workspaces.prefix })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .limit(1),
  ]);
  const prefix = prefixRows[0]?.prefix ?? "";

  return {
    items: itemRows.map((row) => toCalendarItem(row, prefix)),
    noDueCount,
    weekItems: weekRows.map((row) => toCalendarItem(row, prefix)),
    monthUpcoming: upcomingRows.map((row) => toCalendarItem(row, prefix)),
  };
}

interface CalendarWindows {
  grid: { start: string; end: string };
  weekStart: string;
  weekEnd: string;
  monthEnd: string;
}

function calendarWindows(month: string, today: string): CalendarWindows {
  const weekStart = getWeekStart(today);

  return {
    grid: getMonthGrid(month),
    weekStart,
    weekEnd: addDays(weekStart, 6),
    monthEnd: getMonthEnd(today.slice(0, 7)),
  };
}

/** 截止日期落在闭区间 `[from, to]`（含任意状态）。 */
function dueWithin(
  scope: SQL<unknown>,
  from: string,
  to: string,
): SQL<unknown> {
  return and(scope, gte(tasks.dueDate, from), lte(tasks.dueDate, to))!;
}

/** 「本月即将到期」：`(weekEnd, monthEnd]` 且未完成。 */
function andUpcoming(
  scope: SQL<unknown>,
  weekEnd: string,
  monthEnd: string,
): SQL<unknown> {
  return and(
    scope,
    gt(tasks.dueDate, weekEnd),
    lte(tasks.dueDate, monthEnd),
    ne(tasks.status, "done"),
  )!;
}

/** 日历统一排序：截止日期升序，同日按创建时间降序。 */
function calendarOrder(): SQL[] {
  return [asc(tasks.dueDate), desc(tasks.createdAt)];
}

async function selectCalendarRows(
  client: DbClient,
  condition: SQL<unknown>,
): Promise<CalendarRow[]> {
  return client
    .select({
      id: tasks.id,
      number: tasks.number,
      title: tasks.title,
      status: tasks.status,
      dueDate: tasks.dueDate,
      projectId: projects.id,
      projectName: projects.name,
      assigneeId: tasks.assigneeId,
      assigneeUsername: users.username,
      assigneeNickname: users.name,
    })
    .from(tasks)
    .leftJoin(projects, eq(tasks.projectId, projects.id))
    .leftJoin(users, eq(tasks.assigneeId, users.id))
    .where(condition)
    .orderBy(...calendarOrder());
}

async function countNoDue(
  client: DbClient,
  scope: SQL<unknown>,
): Promise<number> {
  const rows = await client
    .select({ count: sql<number>`count(*)::int` })
    .from(tasks)
    .where(and(scope, isNull(tasks.dueDate)));

  return rows[0]?.count ?? 0;
}

function toCalendarItem(row: CalendarRow, prefix: string): CalendarTaskItem {
  return {
    id: row.id,
    identifier: formatTaskIdentifier(prefix, row.number),
    title: row.title,
    // 窗口条件保证 due_date 非空。
    dueDate: row.dueDate!,
    done: row.status === "done",
    projectId: row.projectId ?? null,
    projectName: row.projectName ?? "",
    assigneeId: row.assigneeId ?? null,
    // 展示名：昵称优先；未填写（或被移除成员）回退到用户名。
    assigneeName: row.assigneeNickname ?? row.assigneeUsername ?? null,
  };
}
