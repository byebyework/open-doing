import {
  addDays,
  aggregateProjectProgress,
  formatTaskIdentifier,
  getTaskProgress,
  isDueSoon,
  isOverdue,
  type TaskStatus,
} from "@open-doing/types";
import { and, asc, eq, inArray, sql } from "drizzle-orm";

import { listMembers } from "../../workspaces/service";
import { getGuestProjectIds, getMembership } from "../../workspaces/permissions";
import { workspaceTaskHref } from "../../../lib/routes";
import { db, type DbClient } from "../../../server/db/client";
import { projects, subtasks, tasks, users, workspaces } from "../../../server/db/schema";

/** 单个项目的健康度（供概览页「项目健康度」区使用）。 */
export interface ProjectHealth {
  projectId: string;
  projectName: string;
  projectSlug: string;
  /** 项目进度 0~1：任务进度等权简单平均；空项目为 0。 */
  progress: number;
  hasOverdue: boolean;
  hasDueSoon: boolean;
  /** 项目全部任务数（含已完成），进度分母。 */
  taskCount: number;
}

/** 风险区任务：未完成且逾期 / 临期。 */
export interface RiskTaskItem {
  id: string;
  title: string;
  dueDate: string;
  kind: "overdue" | "dueSoon";
  /** 责任人用户名；未指派时为 null。 */
  assigneeName: string | null;
  projectName: string;
  href: string;
}

/**
 * 重要节点：未完成任务按截止日期升序的前 10 条（含逾期）。
 *
 * `kind` 三态：逾期（早于今天）/ 临期（今天或明天）/ 未来（更晚）。
 */
export interface MilestoneTaskItem {
  id: string;
  title: string;
  dueDate: string;
  kind: "overdue" | "dueSoon" | "upcoming";
  /** 责任人用户名；未指派时为 null。 */
  assigneeName: string | null;
  projectName: string;
  href: string;
}

/** 重要节点展示条数上限。 */
const MILESTONE_TASK_LIMIT = 10;

/** 成员负载：计数只统计未完成，任务列表用于行内下钻。 */
export interface MemberLoad {
  userId: string;
  username: string;
  /** 展示名候选：UI 侧用 `displayName(member)` 解析（username 仅用于登录）。 */
  nickname: string | null;
  /** 成员邮箱（规格 §1「成员卡片展示邮箱」）；未填写为 null，不渲染该行。 */
  email: string | null;
  inProgress: number;
  dueSoon: number;
  overdue: number;
  tasks: Array<{
    id: string;
    title: string;
    status: TaskStatus;
    dueDate: string | null;
    projectName: string;
    href: string;
  }>;
}

/** 未指派任务：等待管理员重新分配。 */
export interface UnassignedTaskItem {
  id: string;
  title: string;
  dueDate: string | null;
  projectName: string;
  href: string;
}

/** 工作空间概览聚合结果。 */
export interface WorkspaceOverview {
  projects: ProjectHealth[];
  riskTasks: RiskTaskItem[];
  milestoneTasks: MilestoneTaskItem[];
  members: MemberLoad[];
  unassigned: UnassignedTaskItem[];
  stats: {
    projectCount: number;
    /** 工作空间整体进度 0~1：全部任务进度等权平均；无任务为 0。 */
    avgProgress: number;
    dueSoonCount: number;
    overdueCount: number;
  };
}

/** 工作空间任务快照：一次查询取齐项目、责任人、子任务计数。 */
interface WorkspaceTaskSnapshot {
  id: string;
  number: number;
  title: string;
  status: TaskStatus;
  dueDate: string | null;
  assigneeId: string | null;
  assigneeName: string | null;
  /** 零散任务（无项目）为空字符串。 */
  projectId: string;
  projectName: string;
  projectSlug: string;
  subtaskCount: number;
  completedSubtaskCount: number;
}

function emptyOverview(): WorkspaceOverview {
  return {
    projects: [],
    riskTasks: [],
    milestoneTasks: [],
    members: [],
    unassigned: [],
    stats: { projectCount: 0, avgProgress: 0, dueSoonCount: 0, overdueCount: 0 },
  };
}

/**
 * 读取工作空间内可见任务（含项目名、责任人名、子任务计数）。
 *
 * `guestProjectIds` 非 null 时表示调用者为 guest，只返回白名单项目内任务。
 * 子任务计数用左联派生表一次 group by 完成，避免逐任务查询（N+1）；
 * 截止日期升序、无日期最后，保证成员下钻 / 未指派区的默认顺序稳定。
 */
async function listWorkspaceTaskSnapshots(
  workspaceId: string,
  guestProjectIds: readonly string[] | null,
  client: DbClient,
): Promise<WorkspaceTaskSnapshot[]> {
  const subtaskStats = client
    .select({
      taskId: subtasks.taskId,
      subtaskCount: sql<number>`count(*)::int`.as("subtask_count"),
      completedSubtaskCount: sql<number>`(count(*) filter (where ${subtasks.completed}))::int`.as(
        "completed_subtask_count",
      ),
    })
    .from(subtasks)
    .groupBy(subtasks.taskId)
    .as("subtask_stats");

  const visibility =
    guestProjectIds === null
      ? undefined
      : inArray(tasks.projectId, [...guestProjectIds]);

  const rows = await client
    .select({
      id: tasks.id,
      number: tasks.number,
      title: tasks.title,
      status: tasks.status,
      dueDate: tasks.dueDate,
      assigneeId: tasks.assigneeId,
      assigneeUsername: users.username,
      assigneeNickname: users.name,
      projectId: projects.id,
      projectName: projects.name,
      projectSlug: projects.slug,
      subtaskCount: sql<number>`coalesce(${subtaskStats.subtaskCount}, 0)::int`,
      completedSubtaskCount: sql<number>`coalesce(${subtaskStats.completedSubtaskCount}, 0)::int`,
    })
    .from(tasks)
    .leftJoin(projects, eq(tasks.projectId, projects.id))
    .leftJoin(users, eq(tasks.assigneeId, users.id))
    .leftJoin(subtaskStats, eq(subtaskStats.taskId, tasks.id))
    .where(and(eq(tasks.workspaceId, workspaceId), visibility))
    .orderBy(sql`${tasks.dueDate} asc nulls last`, asc(tasks.createdAt));

  return rows.map((row) => ({
    ...row,
    dueDate: row.dueDate ?? null,
    assigneeId: row.assigneeId ?? null,
    projectId: row.projectId ?? "",
    projectName: row.projectName ?? "",
    projectSlug: row.projectSlug ?? "",
    // 展示名：昵称优先，未填写回退到用户名。
    assigneeName: row.assigneeNickname ?? row.assigneeUsername ?? null,
  }));
}

/** 用「子任务计数」还原 `getTaskProgress` 入参，保持进度口径唯一。 */
function taskProgress(task: WorkspaceTaskSnapshot): number {
  return getTaskProgress({
    status: task.status,
    subtasks: Array.from({ length: task.subtaskCount }, (_, index) => ({
      completed: index < task.completedSubtaskCount,
    })),
  });
}

/** 拼工作空间任务详情链接（任务编号优先，旧 uuid 仍可解析）。 */
function buildTaskHref(input: {
  workspaceSlug: string;
  taskRef: string;
}): string {
  return workspaceTaskHref(input.workspaceSlug, input.taskRef);
}

/** 风险区排序权重：逾期在前、临期在后。 */
function riskKindRank(kind: RiskTaskItem["kind"]): number {
  return kind === "overdue" ? 0 : 1;
}

/**
 * 重要节点的三态判定：逾期为 dueDate < today；今天或明天为临期；
 * 其余（含更远的未来）为 upcoming。`YYYY-MM-DD` 字典序即日期序。
 */
function milestoneKind(
  dueDate: string,
  today: string,
  tomorrow: string,
): MilestoneTaskItem["kind"] {
  if (dueDate < today) return "overdue";
  if (dueDate === today || dueDate === tomorrow) return "dueSoon";
  return "upcoming";
}

/** `YYYY-MM-DD` 升序，无日期排最后。 */
function compareDueDate(a: string | null, b: string | null): number {
  if (a === b) return 0;
  if (a === null) return 1;
  if (b === null) return -1;
  return a.localeCompare(b);
}

/**
 * 聚合工作空间概览（D-2/D-3）。
 *
 * **权限**：内部校验 `viewerId` 的 membership（非成员返回空概览）；guest 仅
 * 统计白名单项目，且不加载成员负载（spec §2.7）。调用方仍应先做路由级
 * 404 校验以保持 anti-oracle。
 *
 * 项目健康度、风险区、重要节点、成员负载、未指派区都从**同一次任务查询**
 * 在 JS 侧分组得到：工作空间规模有界（单空间任务量远小于全库），换取
 * 一次查询 + 口径统一；若未来单空间任务量级增长，可再拆成独立聚合 SQL。
 */
export async function getWorkspaceOverview(
  input: { workspaceId: string; workspaceSlug: string; viewerId: string; today: string },
  client: DbClient = db,
): Promise<WorkspaceOverview> {
  const { workspaceId, workspaceSlug, viewerId, today } = input;
  const membership = await getMembership(workspaceId, viewerId, client);
  if (!membership) return emptyOverview();

  const guestProjectIds =
    membership.role === "guest"
      ? await getGuestProjectIds(workspaceId, viewerId, client)
      : null;
  if (guestProjectIds !== null && guestProjectIds.length === 0) {
    return emptyOverview();
  }

  const tomorrow = addDays(today, 1);
  const projectVisibility =
    guestProjectIds === null
      ? undefined
      : inArray(projects.id, [...guestProjectIds]);

  const [projectRows, taskRows, memberViews, prefixRows] = await Promise.all([
    client
      .select({ id: projects.id, name: projects.name, slug: projects.slug })
      .from(projects)
      .where(and(eq(projects.workspaceId, workspaceId), projectVisibility))
      .orderBy(asc(projects.createdAt)),
    listWorkspaceTaskSnapshots(workspaceId, guestProjectIds, client),
    guestProjectIds === null
      ? listMembers(workspaceId, client)
      : Promise.resolve([]),
    client
      .select({ prefix: workspaces.prefix })
      .from(workspaces)
      .where(eq(workspaces.id, workspaceId))
      .limit(1),
  ]);
  const workspacePrefix = prefixRows[0]?.prefix ?? "";

  // 项目聚合累加器：先铺满全部可见项目（含空项目），再按任务回填。
  const projectAccumulators = new Map(
    projectRows.map((project) => [
      project.id,
      {
        project,
        progresses: [] as number[],
        hasOverdue: false,
        hasDueSoon: false,
        taskCount: 0,
      },
    ]),
  );

  const memberLoads: MemberLoad[] = memberViews.map(({ user }) => ({
    userId: user.id,
    username: user.username,
    nickname: user.nickname,
    email: user.email,
    inProgress: 0,
    dueSoon: 0,
    overdue: 0,
    tasks: [],
  }));
  const memberLoadById = new Map(memberLoads.map((load) => [load.userId, load]));

  const riskTasks: RiskTaskItem[] = [];
  const milestoneTasks: MilestoneTaskItem[] = [];
  const unassigned: UnassignedTaskItem[] = [];
  const allProgresses: number[] = [];

  for (const task of taskRows) {
    const progress = taskProgress(task);
    allProgresses.push(progress);

    const projectAccumulator = projectAccumulators.get(task.projectId);
    if (projectAccumulator) {
      projectAccumulator.progresses.push(progress);
      projectAccumulator.taskCount += 1;
    }

    // 逾期 / 临期判定统一走 types 中的纯函数；已完成任务两者均为 false。
    const overdue = task.dueDate
      ? isOverdue(task.dueDate, task.status, today)
      : false;
    const dueSoon = task.dueDate
      ? isDueSoon(task.dueDate, task.status, today)
      : false;

    if (projectAccumulator) {
      if (overdue) projectAccumulator.hasOverdue = true;
      if (dueSoon) projectAccumulator.hasDueSoon = true;
    }

    const href = buildTaskHref({
      workspaceSlug,
      taskRef: formatTaskIdentifier(workspacePrefix, task.number),
    });

    if (task.dueDate && (overdue || dueSoon)) {
      riskTasks.push({
        id: task.id,
        title: task.title,
        dueDate: task.dueDate,
        kind: overdue ? "overdue" : "dueSoon",
        assigneeName: task.assigneeName,
        projectName: task.projectName,
        href,
      });
    }

    // 重要节点：未完成且有截止日期的任务（含逾期、临期与更远的未来）。
    if (task.dueDate && task.status !== "done") {
      milestoneTasks.push({
        id: task.id,
        title: task.title,
        dueDate: task.dueDate,
        kind: milestoneKind(task.dueDate, today, tomorrow),
        assigneeName: task.assigneeName,
        projectName: task.projectName,
        href,
      });
    }

    if (task.assigneeId) {
      const load = memberLoadById.get(task.assigneeId);
      if (load) {
        load.tasks.push({
          id: task.id,
          title: task.title,
          status: task.status,
          dueDate: task.dueDate,
          projectName: task.projectName,
          href,
        });
        if (overdue) load.overdue += 1;
        if (dueSoon) load.dueSoon += 1;
        if (task.status === "in_progress") load.inProgress += 1;
      }
    } else if (task.status !== "done") {
      // 已完成但未指派的任务不需要重新分配，只保留在项目进度统计中。
      unassigned.push({
        id: task.id,
        title: task.title,
        dueDate: task.dueDate,
        projectName: task.projectName,
        href,
      });
    }
  }

  // 风险区：逾期在前、临期在后，各按 dueDate 升序；同日按标题稳定排序。
  riskTasks.sort(
    (a, b) =>
      riskKindRank(a.kind) - riskKindRank(b.kind) ||
      a.dueDate.localeCompare(b.dueDate) ||
      a.title.localeCompare(b.title),
  );

  // 重要节点：按截止日期升序、同日按标题稳定排序，只保留最早 10 条。
  milestoneTasks.sort(
    (a, b) => a.dueDate.localeCompare(b.dueDate) || a.title.localeCompare(b.title),
  );
  milestoneTasks.splice(MILESTONE_TASK_LIMIT);

  // 未指派区：截止日期升序、无日期最后；同日按标题稳定排序。
  unassigned.sort(
    (a, b) => compareDueDate(a.dueDate, b.dueDate) || a.title.localeCompare(b.title),
  );

  const projectsHealth: ProjectHealth[] = projectRows.map((project) => {
    const accumulator = projectAccumulators.get(project.id)!;

    return {
      projectId: project.id,
      projectName: project.name,
      projectSlug: project.slug,
      progress: aggregateProjectProgress(
        accumulator.progresses,
        accumulator.taskCount,
      ),
      hasOverdue: accumulator.hasOverdue,
      hasDueSoon: accumulator.hasDueSoon,
      taskCount: accumulator.taskCount,
    };
  });

  return {
    projects: projectsHealth,
    riskTasks,
    milestoneTasks,
    members: memberLoads,
    unassigned,
    stats: {
      projectCount: projectRows.length,
      avgProgress: aggregateProjectProgress(allProgresses, allProgresses.length),
      dueSoonCount: riskTasks.filter((task) => task.kind === "dueSoon").length,
      overdueCount: riskTasks.filter((task) => task.kind === "overdue").length,
    },
  };
}
