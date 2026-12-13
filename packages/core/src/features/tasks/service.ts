import type {
  Comment,
  SpaceType,
  Subtask,
  Task,
  TaskDetailModel,
  TaskPriority,
  TaskStatus,
} from "@open-doing/types";
import { addDays, getTaskProgress } from "@open-doing/types";
import {
  and,
  asc,
  eq,
  gte,
  inArray,
  isNotNull,
  lt,
  lte,
  ne,
  notInArray,
  or,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import {
  createNotification,
  type CreateNotificationInput,
} from "../notifications/service";
import { getMembership, type TeamRole } from "../teams/permissions";
import { assertTagsAreTaskTags, assertTagsBelongToSpace, getTagsByIds, tagsByTaskId } from "../tags/service";
import { DomainError } from "../../lib/domain-error";
import {
  assertStartNotAfterTaskDue,
  isUuid,
  validateCommentContent,
  validateTaskDescription,
  validateTaskDueDate,
  validateTaskPriority,
  validateTaskStartDate,
  validateTaskStatus,
  validateTaskTitle,
} from "../../lib/task-fields";
import { todayInShanghai } from "../../lib/today";
import { db, type DbClient } from "../../server/db/client";
import { isUniqueViolation } from "../../server/db/errors";
import {
  comments,
  projectMilestones,
  projects,
  subtasks,
  taskTags,
  tasks,
  teamMemberships,
  teams,
  users,
} from "../../server/db/schema";

import {
  assertCanAssignTask,
  assertCanDeleteTask,
  assertCanEditTask,
  canComment,
} from "./permissions";

/**
 * 团队任务 service（J-2）。
 *
 * 所有鉴权都在本层完成：调用方只传 `actorId`，不信任任何前端角色位。
 * - 团队可见性：任务必须 `space_type='team'` 且通过 `projects.team_id`
 *   归属到目标团队；个人任务、跨团队任务一律按「不存在」处理。
 * - 任务级权限：见 `./permissions`（owner/admin 任意，member 仅本人任务）。
 */

type TaskRow = typeof tasks.$inferSelect;
type SubtaskRow = typeof subtasks.$inferSelect;
type CommentRow = typeof comments.$inferSelect;

/** 列表行：任务 + 子任务 + 责任人用户名（责任人已退出时为 null）。 */
export interface TeamTaskRow extends Task {
  subtasks: Subtask[];
  assigneeName: string | null;
}

/** 数据库行 -> 可跨边界传递的领域 Task。 */
function toTask(row: TaskRow): Task {
  return {
    id: row.id,
    projectId: row.projectId,
    spaceType: row.spaceType,
    title: row.title,
    milestoneId: row.milestoneId ?? undefined,
    description: row.description ?? undefined,
    status: row.status,
    priority: row.priority,
    assigneeId: row.assigneeId,
    dueDate: row.dueDate ?? undefined,
    startDate: row.startDate ?? undefined,
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
  };
}

/** 数据库行 -> 可序列化 Subtask。 */
function toSubtask(row: SubtaskRow): Subtask {
  return {
    id: row.id,
    taskId: row.taskId,
    title: row.title,
    completed: row.completed,
    createdAt: row.createdAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? undefined,
  };
}

/** 数据库行 -> 可序列化 Comment。 */
function toComment(row: CommentRow): Comment {
  return {
    id: row.id,
    taskId: row.taskId,
    authorId: row.authorId,
    content: row.content,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * 断言调用者是团队成员并返回角色。
 *
 * 非成员（含团队不存在）统一抛同一条文案，不泄露团队存在性。
 */
async function requireMember(
  teamId: string,
  actorId: string,
  client: DbClient,
): Promise<TeamRole> {
  if (!isUuid(teamId) || !isUuid(actorId)) {
    throw new DomainError("团队不存在或无权访问", undefined, { key: "teamNotFound" });
  }

  const membership = await getMembership(teamId, actorId, client);
  if (!membership) {
    throw new DomainError("团队不存在或无权访问", undefined, { key: "teamNotFound" });
  }

  return membership.role;
}

/** 读取任务行并断言它属于该团队（个人任务 / 跨团队返回 undefined）。 */
async function findTeamTaskRow(
  teamId: string,
  taskId: string,
  client: DbClient,
): Promise<{ task: TaskRow; projectId: string } | undefined> {
  if (!isUuid(teamId) || !isUuid(taskId)) return undefined;

  const [row] = await client
    .select({ task: tasks, projectId: projects.id })
    .from(tasks)
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .where(
      and(
        eq(tasks.id, taskId),
        eq(tasks.spaceType, "team"),
        eq(projects.teamId, teamId),
      ),
    )
    .limit(1);

  return row;
}

/** 写操作入口：先断言成员身份，再断言任务归属。 */
async function requireTeamTask(
  teamId: string,
  taskId: string,
  actorId: string,
  client: DbClient,
): Promise<{ task: TaskRow; projectId: string; role: TeamRole }> {
  const role = await requireMember(teamId, actorId, client);
  const found = await findTeamTaskRow(teamId, taskId, client);

  if (!found) {
    throw new DomainError("任务不存在或无权访问", undefined, { key: "taskNotFound" });
  }

  return { task: found.task, projectId: found.projectId, role };
}

/** 指派目标必须是该团队成员；非法 UUID 同样按「非成员」拒绝。 */
async function requireAssignableMember(
  teamId: string,
  userId: string,
  client: DbClient,
): Promise<void> {
  if (!isUuid(userId)) {
    throw new DomainError("只能指派给团队内成员", "assigneeId", { key: "assigneeNotMember" });
  }

  const membership = await getMembership(teamId, userId, client);
  if (!membership) {
    throw new DomainError("只能指派给团队内成员", "assigneeId", { key: "assigneeNotMember" });
  }
}

/**
 * 发通知并吞掉唯一索引撞车（23505）。
 *
 * 通知表 `(user_id, task_id, type)` 部分唯一索引保证同一任务同类通知只留
 * 一条；重复触发（例如多人先后评论）不应让业务写入失败。嵌套事务即
 * savepoint：撞车只回滚这条 INSERT。N-1 接管去重后此包装可移除。
 */
async function notifySafely(
  client: DbClient,
  input: CreateNotificationInput,
): Promise<void> {
  try {
    await client.transaction(async (tx) => createNotification(input, tx));
  } catch (error) {
    if (!isUniqueViolation(error)) throw error;
  }
}

/** 项目必须属于该团队；非法 UUID 与不存在的项目同样拒绝。 */
async function requireTeamProject(
  teamId: string,
  projectId: string,
  client: DbClient,
): Promise<void> {
  if (!isUuid(projectId)) {
    throw new DomainError("项目不存在或无权访问", "projectId", { key: "projectNotFound" });
  }

  const [row] = await client
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.teamId, teamId)))
    .limit(1);

  if (!row) {
    throw new DomainError("项目不存在或无权访问", "projectId", { key: "projectNotFound" });
  }
}

/**
 * 创建团队任务。
 *
 * - 任何成员可建；`assigneeId` 缺省为本人，显式指派必须是团队成员；
 * - 指派给他人时给责任人发 `task_assigned`（自己指派自己不通知）。
 */
/** 归属校验：里程碑必须属于任务所在项目；返回归一值（null 清空）。 */
async function resolveTaskMilestone(
  projectId: string,
  milestoneId: string | null | undefined,
  client: DbClient,
): Promise<string | null> {
  if (milestoneId == null) return null;
  const [row] = await client
    .select({ id: projectMilestones.id })
    .from(projectMilestones)
    .where(and(eq(projectMilestones.id, milestoneId), eq(projectMilestones.projectId, projectId)))
    .limit(1);
  if (!row) {
    throw new DomainError("里程碑不属于该项目", "milestoneId", { key: "milestoneInvalid" });
  }
  return milestoneId;
}

export async function createTeamTask(
  input: {
    teamId: string;
    projectId: string;
    actorId: string;
    title: string;
    description?: string;
    /** 优先级三档；缺省由列默认值落为 medium。 */
    priority?: TaskPriority;
    dueDate?: string | null;
    startDate?: string | null;
    assigneeId?: string | null;
    /** 所属里程碑（须属于项目）。 */
    milestoneId?: string | null;
    /** 初始标签（全量覆写语义）；仅写 task_tags，不影响 updated_at。 */
    tagIds?: string[];
  },
  client: DbClient = db,
): Promise<Task> {
  const { teamId, projectId, actorId } = input;
  const title = validateTaskTitle(input?.title);
  const description = validateTaskDescription(input?.description);
  const priority = validateTaskPriority(input?.priority ?? "medium");
  const dueDate = validateTaskDueDate(input?.dueDate);
  const startDate = validateTaskStartDate(input?.startDate);
  assertStartNotAfterTaskDue(startDate, dueDate);
  const assigneeId = input.assigneeId ?? actorId;
  const milestoneId = await resolveTaskMilestone(projectId, input.milestoneId, client);

  return client.transaction(async (tx) => {
    await requireMember(teamId, actorId, tx);
    await requireTeamProject(teamId, projectId, tx);
    await requireAssignableMember(teamId, assigneeId, tx);

    const [row] = await tx
      .insert(tasks)
      .values({
        projectId,
        spaceType: "team",
        title,
        description,
        status: "todo",
        priority,
        assigneeId,
        milestoneId,
        dueDate,
        startDate,
        createdById: actorId,
      })
      .returning();

    if (!row) {
      throw new DomainError("任务创建失败，请稍后重试", undefined, { key: "taskCreateFailed" });
    }

    if (assigneeId !== actorId) {
      await notifySafely(tx, {
        userId: assigneeId,
        type: "task_assigned",
        teamId,
        projectId,
        taskId: row.id,
        actorId,
      });
    }

    if (input.tagIds?.length) {
      await applyTaskTags(tx, row.id, Array.from(new Set(input.tagIds)), { teamId });
    }

    return toTask(row);
  });
}

/** 更新任务入参：未传字段保持不变，`dueDate: null` 清空截止日期。 */
export interface UpdateTeamTaskInput {
  teamId: string;
  taskId: string;
  actorId: string;
  title?: string;
  description?: string;
  /** 所属项目（同团队内换项目；换项目清空里程碑）。 */
  projectId?: string;
  /** 所属里程碑（须属于任务所在项目）；`null` 清空。 */
  milestoneId?: string | null;
  /** 优先级三档；作为内容字段纳入 `task:edit` 权限判定。 */
  priority?: TaskPriority;
  dueDate?: string | null;
  /** 开始日期；`null` 清空。作为内容字段纳入 `task:edit` 权限判定。 */
  startDate?: string | null;
  status?: TaskStatus;
  assigneeId?: string;
  /** 标签全量覆写；仅标签变更不推进 updatedAt（updatedAt = 内容编辑语义）。 */
  tagIds?: string[];
}

/**
 * 更新团队任务。
 *
 * 内容字段要求 `task:edit`，改派要求 `task:assign`（见 `./permissions`）。
 * 通知：改派 → 新责任人 `task_assigned`；owner/admin 改动他人任务 →
 * 原责任人 `task_changed_by_admin`。
 */
export async function updateTeamTask(
  input: UpdateTeamTaskInput,
  client: DbClient = db,
): Promise<Task> {
  const { teamId, taskId, actorId } = input;
  const existing = await requireTeamTask(teamId, taskId, actorId, client);
  const currentAssigneeId = existing.task.assigneeId;

  const changes: Partial<
    Pick<
      TaskRow,
      | "title"
      | "description"
      | "projectId"
      | "milestoneId"
      | "priority"
      | "dueDate"
      | "startDate"
      | "status"
      | "completedAt"
      | "assigneeId"
      | "updatedAt"
    >
  > = {};
  // 出现内容字段即要求 `task:edit`（防止用原值探测权限）；
  // 只有值真的变了才写库、推进 `updatedAt` 或通知原责任人。
  let hasContentChange = false;
  let hasValueChange = false;

  if (input.title !== undefined) {
    hasContentChange = true;
    const title = validateTaskTitle(input.title);
    if (title !== existing.task.title) {
      changes.title = title;
      hasValueChange = true;
    }
  }
  if (input.description !== undefined) {
    hasContentChange = true;
    const description = validateTaskDescription(input.description);
    if ((description ?? null) !== (existing.task.description ?? null)) {
      changes.description = description;
      hasValueChange = true;
    }
  }
  if (input.projectId !== undefined) {
    hasContentChange = true;
    if (input.projectId !== existing.task.projectId) {
      await requireTeamProject(teamId, input.projectId, client);
      changes.projectId = input.projectId;
      changes.milestoneId = null;
      hasValueChange = true;
    }
  }
  const finalProjectId = changes.projectId ?? existing.task.projectId ?? "";

  if (input.milestoneId !== undefined) {
    hasContentChange = true;
    const milestoneId = await resolveTaskMilestone(
      finalProjectId,
      input.milestoneId,
      client,
    );
    if (milestoneId !== (existing.task.milestoneId ?? null)) {
      changes.milestoneId = milestoneId;
      hasValueChange = true;
    }
  }
  if (input.dueDate !== undefined) {
    hasContentChange = true;
    const dueDate = validateTaskDueDate(input.dueDate);
    if ((dueDate ?? null) !== (existing.task.dueDate ?? null)) {
      changes.dueDate = dueDate;
      hasValueChange = true;
    }
  }
  if (input.startDate !== undefined) {
    hasContentChange = true;
    const startDate = validateTaskStartDate(input.startDate);
    if ((startDate ?? null) !== (existing.task.startDate ?? null)) {
      changes.startDate = startDate;
      hasValueChange = true;
    }
  }
  if (input.status !== undefined) {
    hasContentChange = true;
    const status = validateTaskStatus(input.status);
    if (status !== existing.task.status) {
      changes.status = status;
      // WHY: spec §8 不变量 status='done' ⟺ completed_at 非空；只在真实状态
      // 翻转时维护——done→done 重断言不触碰该键，保留原完成时刻。
      if (status === "done") {
        changes.completedAt = new Date();
      } else if (existing.task.status === "done") {
        changes.completedAt = null;
      }
      hasValueChange = true;
    }
  }
  if (input.priority !== undefined) {
    hasContentChange = true;
    const priority = validateTaskPriority(input.priority);
    if (priority !== existing.task.priority) {
      changes.priority = priority;
      hasValueChange = true;
    }
  }

  // 与新值组合出最终日期对，校验开始不晚于截止。
  assertStartNotAfterTaskDue(
    (changes.startDate ?? existing.task.startDate ?? null) as string | null,
    (changes.dueDate ?? existing.task.dueDate ?? null) as string | null,
  );

  if (hasContentChange) {
    assertCanEditTask({
      role: existing.role,
      actorId,
      assigneeId: currentAssigneeId,
    });
  }

  let nextAssigneeId: string | undefined;
  if (input.assigneeId !== undefined && input.assigneeId !== currentAssigneeId) {
    assertCanAssignTask({
      role: existing.role,
      actorId,
      assigneeId: currentAssigneeId,
    });
    await requireAssignableMember(teamId, input.assigneeId, client);
    nextAssigneeId = input.assigneeId;
  }

  if (Object.keys(changes).length === 0 && nextAssigneeId === undefined) {
    // 仅打标（无其他字段变更）：只写 task_tags，不触碰 tasks 行——updated_at
    // 是内容编辑语义（打标不推进），完成日只看 completed_at。
    if (input.tagIds !== undefined) {
      // 打标是内容编辑：Server Action 是公开入口，此处必须独立校验 task:edit
      // （requireTeamTask 只校验了成员资格，member 不能借该路径改他人任务）。
      assertCanEditTask({ role: existing.role, actorId, assigneeId: existing.task.assigneeId });
      await applyTaskTags(client, taskId, Array.from(new Set(input.tagIds)), { teamId });
      const refreshed = await findTeamTaskRow(teamId, taskId, client);
      if (!refreshed) {
        throw new DomainError("任务不存在或无权访问", undefined, { key: "taskNotFound" });
      }
      return toTask(refreshed.task);
    }
    return toTask(existing.task);
  }

  changes.updatedAt = new Date();
  if (nextAssigneeId !== undefined) {
    changes.assigneeId = nextAssigneeId;
  }

  return client.transaction(async (tx) => {
    const [row] = await tx
      .update(tasks)
      .set(changes)
      .where(and(eq(tasks.id, taskId), eq(tasks.spaceType, "team")))
      .returning();

    if (!row) {
      throw new DomainError("任务不存在或无权访问", undefined, { key: "taskNotFound" });
    }

    if (nextAssigneeId !== undefined && nextAssigneeId !== actorId) {
      await notifySafely(tx, {
        userId: nextAssigneeId,
        type: "task_assigned",
        teamId,
        projectId: changes.projectId ?? existing.projectId,
        taskId,
        actorId,
      });
    }

    const isAdminEdit = existing.role === "owner" || existing.role === "admin";
    if (
      hasValueChange &&
      isAdminEdit &&
      currentAssigneeId !== null &&
      currentAssigneeId !== actorId
    ) {
      await notifySafely(tx, {
        userId: currentAssigneeId,
        type: "task_changed_by_admin",
        teamId,
        projectId: changes.projectId ?? existing.projectId,
        taskId,
        actorId,
      });
    }

    // 混合更新（其他字段 + 标签）：标签部分同样只写 task_tags。
    if (input.tagIds !== undefined) {
      await applyTaskTags(tx, taskId, Array.from(new Set(input.tagIds)), { teamId });
    }

    return toTask(row);
  });
}

/** 删除任务（子任务 / 评论由数据库级联删除）。 */
export async function deleteTeamTask(
  input: { teamId: string; taskId: string; actorId: string },
  client: DbClient = db,
): Promise<void> {
  const { teamId, taskId, actorId } = input;
  const existing = await requireTeamTask(teamId, taskId, actorId, client);

  assertCanDeleteTask({
    role: existing.role,
    actorId,
    assigneeId: existing.task.assigneeId,
  });

  const [row] = await client
    .delete(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.spaceType, "team")))
    .returning({ id: tasks.id });

  if (!row) {
    throw new DomainError("任务不存在或无权访问", undefined, { key: "taskNotFound" });
  }
}

/**
 * 批量更新团队任务的状态/优先级（数据表批量操作）。
 *
 * 事务内逐行 `canEditTask` 断言（member 仅本人），任一失败整体回滚；
 * 状态翻转沿用单条路径的 completed_at 语义（done→done 保留原完成时刻）。
 */
export async function updateTeamTasks(
  input: {
    teamId: string;
    actorId: string;
    ids: string[];
    patch: { status?: TaskStatus; priority?: TaskPriority };
  },
  client: DbClient = db,
): Promise<number> {
  const { teamId, actorId, ids, patch } = input;
  if (ids.length === 0) return 0;

  return await client.transaction(async (tx) => {
    const role = await requireMember(teamId, actorId, tx);

    const rows = await tx
      .select({
        id: tasks.id,
        status: tasks.status,
        priority: tasks.priority,
        assigneeId: tasks.assigneeId,
      })
      .from(tasks)
      .innerJoin(projects, eq(tasks.projectId, projects.id))
      .where(
        and(
          inArray(tasks.id, ids),
          eq(tasks.spaceType, "team"),
          eq(projects.teamId, teamId),
        ),
      );

    if (rows.length !== ids.length) {
      throw new DomainError("任务不存在或无权访问", undefined, { key: "taskNotFound" });
    }

    for (const row of rows) {
      assertCanEditTask({ role, actorId, assigneeId: row.assigneeId });
    }

    for (const row of rows) {
      const changes: {
        status?: TaskStatus;
        priority?: TaskPriority;
        completedAt?: Date | null;
        updatedAt: Date;
      } = { updatedAt: new Date() };
      if (patch.status !== undefined && row.status !== patch.status) {
        const status = validateTaskStatus(patch.status);
        changes.status = status;
        if (status === "done") {
          changes.completedAt = new Date();
        } else if (row.status === "done") {
          changes.completedAt = null;
        }
      }
      if (patch.priority !== undefined) {
        changes.priority = validateTaskPriority(patch.priority);
      }
      await tx.update(tasks).set(changes).where(eq(tasks.id, row.id));
    }

    return rows.length;
  });
}

/** 批量删除团队任务（同逐行 `canDeleteTask` 断言，all-or-nothing）。 */
export async function deleteTeamTasks(
  input: { teamId: string; actorId: string; ids: string[] },
  client: DbClient = db,
): Promise<number> {
  const { teamId, actorId, ids } = input;
  if (ids.length === 0) return 0;

  return await client.transaction(async (tx) => {
    const role = await requireMember(teamId, actorId, tx);

    const rows = await tx
      .select({ id: tasks.id, assigneeId: tasks.assigneeId })
      .from(tasks)
      .innerJoin(projects, eq(tasks.projectId, projects.id))
      .where(
        and(
          inArray(tasks.id, ids),
          eq(tasks.spaceType, "team"),
          eq(projects.teamId, teamId),
        ),
      );

    if (rows.length !== ids.length) {
      throw new DomainError("任务不存在或无权访问", undefined, { key: "taskNotFound" });
    }

    for (const row of rows) {
      assertCanDeleteTask({ role, actorId, assigneeId: row.assigneeId });
    }

    // DELETE 语句无法跨表引用（无 USING），改用团队项目 id 集收窄。
    const teamProjectIds = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.teamId, teamId));

    await tx
      .delete(tasks)
      .where(
        and(
          inArray(tasks.id, ids),
          eq(tasks.spaceType, "team"),
          inArray(
            tasks.projectId,
            teamProjectIds.map((project) => project.id),
          ),
        ),
      );

    return rows.length;
  });
}

/** 新增子任务（需 `task:edit`）。 */
export async function addTeamSubtask(
  input: { teamId: string; taskId: string; actorId: string; title: string },
  client: DbClient = db,
): Promise<Subtask> {
  const { teamId, taskId, actorId } = input;
  const existing = await requireTeamTask(teamId, taskId, actorId, client);

  assertCanEditTask({
    role: existing.role,
    actorId,
    assigneeId: existing.task.assigneeId,
  });

  const title = validateTaskTitle(input?.title, "子任务");

  const [row] = await client
    .insert(subtasks)
    .values({ taskId, title })
    .returning();

  if (!row) {
    throw new DomainError("子任务创建失败，请稍后重试", undefined, { key: "subtaskCreateFailed" });
  }

  return toSubtask(row);
}

/** 删除子任务（需 `task:edit`）。 */
export async function removeTeamSubtask(
  input: {
    teamId: string;
    taskId: string;
    actorId: string;
    subtaskId: string;
  },
  client: DbClient = db,
): Promise<void> {
  const { teamId, taskId, actorId, subtaskId } = input;
  const existing = await requireTeamTask(teamId, taskId, actorId, client);

  assertCanEditTask({
    role: existing.role,
    actorId,
    assigneeId: existing.task.assigneeId,
  });

  if (!isUuid(subtaskId)) {
    throw new DomainError("子任务不存在或无权访问", undefined, { key: "subtaskNotFound" });
  }

  const [row] = await client
    .delete(subtasks)
    .where(and(eq(subtasks.id, subtaskId), eq(subtasks.taskId, taskId)))
    .returning({ id: subtasks.id });

  if (!row) {
    throw new DomainError("子任务不存在或无权访问", undefined, { key: "subtaskNotFound" });
  }
}

/**
 * 勾选 / 取消勾选子任务（需 `task:edit`）。
 *
 * 只改 `completed` 与 `completedAt`，不改主任务状态与 `updatedAt`。
 */
export async function toggleTeamSubtask(
  input: {
    teamId: string;
    taskId: string;
    actorId: string;
    subtaskId: string;
    completed: boolean;
  },
  client: DbClient = db,
): Promise<Subtask> {
  const { teamId, taskId, actorId, subtaskId, completed } = input;
  const existing = await requireTeamTask(teamId, taskId, actorId, client);

  assertCanEditTask({
    role: existing.role,
    actorId,
    assigneeId: existing.task.assigneeId,
  });

  if (!isUuid(subtaskId)) {
    throw new DomainError("子任务不存在或无权访问", undefined, { key: "subtaskNotFound" });
  }

  const [row] = await client
    .update(subtasks)
    .set({
      completed,
      completedAt: completed ? new Date() : null,
    })
    .where(and(eq(subtasks.id, subtaskId), eq(subtasks.taskId, taskId)))
    .returning();

  if (!row) {
    throw new DomainError("子任务不存在或无权访问", undefined, { key: "subtaskNotFound" });
  }

  return toSubtask(row);
}

/** 新增评论：任何成员可发；通知当前责任人（评论自己不发）。 */
export async function addTeamComment(
  input: { teamId: string; taskId: string; actorId: string; content: string },
  client: DbClient = db,
): Promise<Comment> {
  const { teamId, taskId, actorId } = input;
  const existing = await requireTeamTask(teamId, taskId, actorId, client);

  if (!canComment(existing.role)) {
    throw new DomainError("团队不存在或无权访问", undefined, { key: "teamNotFound" });
  }

  const content = validateCommentContent(input?.content);
  const assigneeId = existing.task.assigneeId;

  return client.transaction(async (tx) => {
    const [row] = await tx
      .insert(comments)
      .values({ taskId, authorId: actorId, content })
      .returning();

    if (!row) {
      throw new DomainError("评论创建失败，请稍后重试", undefined, { key: "commentCreateFailed" });
    }

    if (assigneeId !== null && assigneeId !== actorId) {
      await notifySafely(tx, {
        userId: assigneeId,
        type: "task_commented",
        teamId,
        projectId: existing.projectId,
        taskId,
        actorId,
      });
    }

    return toComment(row);
  });
}

/** 删除评论：仅作者本人（owner/admin 也不行）。 */
export async function deleteTeamComment(
  input: {
    teamId: string;
    taskId: string;
    actorId: string;
    commentId: string;
  },
  client: DbClient = db,
): Promise<void> {
  const { teamId, taskId, actorId, commentId } = input;
  await requireTeamTask(teamId, taskId, actorId, client);

  if (!isUuid(commentId)) {
    throw new DomainError("评论不存在或无权删除", undefined, { key: "commentNotFound" });
  }

  const [row] = await client
    .delete(comments)
    .where(
      and(
        eq(comments.id, commentId),
        eq(comments.taskId, taskId),
        eq(comments.authorId, actorId),
      ),
    )
    .returning({ id: comments.id });

  if (!row) {
    throw new DomainError("评论不存在或无权删除", undefined, { key: "commentNotFound" });
  }
}

/**
 * 列出团队项目下的任务（按创建时间升序，附子任务与责任人名）。
 *
 * 非成员 / 项目不属于该团队一律返回空数组，不泄露存在性。
 */
export async function listTeamProjectTasks(
  input: { teamId: string; projectId: string; actorId: string },
  client: DbClient = db,
): Promise<TeamTaskRow[]> {
  const { teamId, projectId, actorId } = input;
  if (!isUuid(teamId) || !isUuid(projectId) || !isUuid(actorId)) return [];

  const membership = await getMembership(teamId, actorId, client);
  if (!membership) return [];

  const [project] = await client
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.teamId, teamId)))
    .limit(1);
  if (!project) return [];

  const rows = await client
    .select({
      task: tasks,
      assigneeUsername: users.username,
      assigneeNickname: users.name,
    })
    .from(tasks)
    .leftJoin(users, eq(tasks.assigneeId, users.id))
    .where(and(eq(tasks.projectId, projectId), eq(tasks.spaceType, "team")))
    .orderBy(asc(tasks.createdAt));

  const taskIds = rows.map((row) => row.task.id);
  const subtaskRows =
    taskIds.length > 0
      ? await client
          .select()
          .from(subtasks)
          .where(inArray(subtasks.taskId, taskIds))
          .orderBy(asc(subtasks.createdAt))
      : [];

  const subtasksByTaskId = new Map<string, Subtask[]>();
  for (const row of subtaskRows) {
    const list = subtasksByTaskId.get(row.taskId) ?? [];
    list.push(toSubtask(row));
    subtasksByTaskId.set(row.taskId, list);
  }

  const tagsMap = await tagsByTaskId(taskIds, client);

  return rows.map(({ task, assigneeUsername, assigneeNickname }) => ({
    ...toTask(task),
    // 展示名：昵称优先，未填写（或被移除成员）回退到用户名。
    assigneeName: assigneeNickname ?? assigneeUsername ?? null,
    subtasks: subtasksByTaskId.get(task.id) ?? [],
    tags: tagsMap.get(task.id) ?? [],
  }));
}

/**
 * 读取团队任务详情（含创建人 / 项目名 / 进度 / 评论作者名）。
 *
 * 非成员 / 个人任务 / 跨团队任务一律返回 null。
 */
export async function getTeamTaskDetail(
  input: { teamId: string; taskId: string; actorId: string },
  client: DbClient = db,
): Promise<TaskDetailModel | null> {
  const { teamId, taskId, actorId } = input;
  if (!isUuid(teamId) || !isUuid(taskId) || !isUuid(actorId)) return null;

  const membership = await getMembership(teamId, actorId, client);
  if (!membership) return null;

  const creators = alias(users, "creators");
  const [row] = await client
    .select({
      task: tasks,
      projectName: projects.name,
      assigneeUsername: users.username,
      assigneeNickname: users.name,
      assigneeEmail: users.email,
      creatorUsername: creators.username,
      creatorNickname: creators.name,
    })
    .from(tasks)
    .innerJoin(projects, eq(tasks.projectId, projects.id))
    .leftJoin(users, eq(tasks.assigneeId, users.id))
    .leftJoin(creators, eq(tasks.createdById, creators.id))
    .where(
      and(
        eq(tasks.id, taskId),
        eq(tasks.spaceType, "team"),
        eq(projects.teamId, teamId),
      ),
    )
    .limit(1);

  if (!row) return null;

  const subtaskRows = await client
    .select()
    .from(subtasks)
    .where(eq(subtasks.taskId, taskId))
    .orderBy(asc(subtasks.createdAt));

  const commentRows = await client
    .select({
      comment: comments,
      authorUsername: users.username,
      authorNickname: users.name,
    })
    .from(comments)
    .innerJoin(users, eq(comments.authorId, users.id))
    .where(eq(comments.taskId, taskId))
    .orderBy(asc(comments.createdAt));

  const mappedSubtasks = subtaskRows.map(toSubtask);
  const task = row.task;
  const tagsMap = await tagsByTaskId([task.id], client);

  return {
    id: task.id,
    projectId: task.projectId,
    spaceType: "team",
    title: task.title,
    description: task.description ?? undefined,
    status: task.status,
    milestoneId: task.milestoneId ?? undefined,
    priority: task.priority,
    assigneeId: task.assigneeId,
    // 展示名：昵称优先；未填写（或被移除成员）回退到用户名。
    assigneeName: row.assigneeNickname ?? row.assigneeUsername ?? null,
    // 负责人信息处展示邮箱（选填资料，未填为 null 时不渲染）。
    assigneeEmail: row.assigneeEmail ?? null,
    dueDate: task.dueDate ?? undefined,
    startDate: task.startDate ?? undefined,
    createdAt: task.createdAt.toISOString(),
    updatedAt: task.updatedAt.toISOString(),
    tags: tagsMap.get(task.id) ?? [],
    projectName: row.projectName ?? null,
    creatorName: row.creatorNickname ?? row.creatorUsername ?? undefined,
    progress: getTaskProgress({
      status: task.status,
      subtasks: mappedSubtasks,
    }),
    subtasks: mappedSubtasks,
    comments: commentRows.map(
      ({ comment, authorUsername, authorNickname }) => ({
        id: comment.id,
        taskId: comment.taskId,
        authorId: comment.authorId,
        authorName: authorNickname ?? authorUsername,
        content: comment.content,
        createdAt: comment.createdAt.toISOString(),
      }),
    ),
  };
}

/**
 * 团队任务打标：`tagIds` 全量覆写为任务最终标签集。
 *
 * 权限 = `task:edit`（owner/admin 任意；member 仅被指派给自己的任务）。
 * **只写 task_tags，绝不触碰 tasks 行**——`updated_at` 是内容编辑语义
 * （打标不推进），完成日只看 `completed_at`（分析 / 看板同源），补标签
 * 不会移动完成日。tagIds 必须全部属于该团队标签池，越界抛 DomainError（tags ns）。
 */
export async function setTeamTaskTags(
  input: {
    teamId: string;
    taskId: string;
    actorId: string;
    tagIds: string[];
  },
  client: DbClient = db,
): Promise<Task> {
  const { task, role } = await requireTeamTask(
    input.teamId,
    input.taskId,
    input.actorId,
    client,
  );
  assertCanEditTask({ role, actorId: input.actorId, assigneeId: task.assigneeId });

  await applyTaskTags(
    client,
    input.taskId,
    Array.from(new Set(input.tagIds)),
    { teamId: input.teamId },
  );

  const refreshed = await findTeamTaskRow(input.teamId, input.taskId, client);
  if (!refreshed) {
    throw new DomainError("任务不存在或无权访问", undefined, { key: "taskNotFound" });
  }
  return toTask(refreshed.task);
}

/** 打标落库（diff 覆写）：删除不在集合内的关联，插入缺失对。 */
async function applyTaskTags(
  client: DbClient,
  taskId: string,
  tagIds: string[],
  space: { teamId?: string; ownerId?: string },
): Promise<void> {
  const pool = await getTagsByIds(tagIds, client);
  // 不存在的 tagId（他端已删 / 客户端缓存过期）与越界同样按领域错误拒绝，
  // 否则会落到 task_tags 外键裸错误上。
  if (pool.length !== tagIds.length) {
    throw new DomainError("标签不存在或无权访问", "tags", { key: "tagInvalidForSpace" });
  }
  assertTagsBelongToSpace(pool, space);
  assertTagsAreTaskTags(pool);

  await client.transaction(async (tx) => {
    await tx.delete(taskTags).where(
      tagIds.length === 0
        ? eq(taskTags.taskId, taskId)
        : and(eq(taskTags.taskId, taskId), notInArray(taskTags.tagId, tagIds)),
    );
    if (tagIds.length > 0) {
      await tx
        .insert(taskTags)
        .values(tagIds.map((tagId) => ({ taskId, tagId })))
        .onConflictDoNothing();
    }
  });
}

/** 任务 id 的可见空间上下文：personal 无附加字段，team 携带 teamId/teamSlug 供详情路由。 */
export type TaskSpaceContext =
  | { kind: "personal" }
  | { kind: "team"; teamId: string; teamSlug: string };

/**
 * 按 id 定位任务并判定可见性。
 *
 * WHY: 不存在、无权限、非法 id 一律返回同一个 null —— 响应不可区分，
 * 否则可用差异探测他人任务是否存在（与 resolveVisibleProject 同口径）。
 * personal 看 assignee（即 owner，个人任务不可转派）；team 看成员关系，
 * 与 getTeamTaskDetail 一致：成员可读任意团队任务，不看 assignee。
 */
export async function resolveVisibleTask(
  actorId: string,
  taskId: string,
  client: DbClient = db,
): Promise<TaskSpaceContext | null> {
  if (!isUuid(taskId)) return null;

  const [row] = await client
    .select({
      spaceType: tasks.spaceType,
      assigneeId: tasks.assigneeId,
      teamId: projects.teamId,
      teamSlug: teams.slug,
    })
    .from(tasks)
    .leftJoin(projects, eq(tasks.projectId, projects.id))
    .leftJoin(teams, eq(projects.teamId, teams.id))
    .where(eq(tasks.id, taskId))
    .limit(1);

  if (!row) return null;
  if (row.spaceType === "personal") {
    return row.assigneeId === actorId ? { kind: "personal" } : null;
  }
  if (row.teamId === null || row.teamSlug === null) return null;

  const membership = await getMembership(row.teamId, actorId, client);
  if (!membership) return null;
  return { kind: "team", teamId: row.teamId, teamSlug: row.teamSlug };
}

/** 我的任务筛选项；from/to 为 due_date 闭区间，overdue/dueSoon 服务端按上海今日判定。 */
export interface MyTaskFilter {
  status?: TaskStatus;
  overdue?: boolean;
  dueSoon?: boolean;
  from?: string;
  to?: string;
  projectId?: string;
  /** 数据范围（MCP token 团队绑定）：只保留该团队的任务，个人任务与他团队任务一并排除。 */
  teamId?: string;
  /** 数据范围（MCP token 项目白名单）：只保留所属项目在名单内的任务；空数组恒空。 */
  projectIds?: string[];
}

/** 我的任务列表行：personal 与团队任务统一形状，spaceRef = "personal" | 团队 slug。 */
export interface MyTaskItem {
  id: string;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string | null;
  startDate: string | null;
  spaceKind: SpaceType;
  spaceRef: string;
  projectSlug: string | null;
  assigneeId: string | null;
  updatedAt: string;
  completedAt: string | null;
}

/**
 * 指派给我的任务可见域（`listMyTasks` 与 analysis `getWorkSummary` 共用）：
 * `assigneeId = actor ∧ (personal ∨ (team ∧ project.teamId ∈ 我的团队))`。
 *
 * WHY: 团队分支依赖调用方按 `membershipJoin` 左连接 `teamMemberships`——
 * 连接键含 userId，个人任务 `projects.teamId` 为 null 恒不命中，不产生行增殖；
 * 抽成单源防止两个消费方各自漂移可见口径。
 */
export function myTasksScope(actorId: string): {
  where: SQL;
  membershipJoin: SQL;
} {
  return {
    where: and(
      eq(tasks.assigneeId, actorId),
      or(
        eq(tasks.spaceType, "personal"),
        and(eq(tasks.spaceType, "team"), isNotNull(teamMemberships.userId)),
      ),
    )!,
    membershipJoin: and(
      eq(teamMemberships.teamId, projects.teamId),
      eq(teamMemberships.userId, actorId),
    )!,
  };
}

/**
 * 指派给我的任务（个人 owner 任务 ∪ 各团队 assignee=我的任务），单查询合并。
 *
 * WHY: 可见基况 = `myTasksScope`（assigneeId = actor ∧ (personal ∨ (team ∧
 * project.teamId ∈ 我的团队))）——团队分支用 team_memberships 左连接判定成员
 * 关系；overdue/dueSoon 以服务端 todayInShanghai() 判定且 done 不计，与
 * isOverdue / isDueSoon / getMyTaskStats 同口径。
 */
export async function listMyTasks(
  actorId: string,
  filter: MyTaskFilter,
  client: DbClient = db,
): Promise<MyTaskItem[]> {
  const today = todayInShanghai();
  const scope = myTasksScope(actorId);
  const conditions: (SQL | undefined)[] = [scope.where];

  if (filter.status) conditions.push(eq(tasks.status, filter.status));
  if (filter.projectId) conditions.push(eq(tasks.projectId, filter.projectId));
  if (filter.teamId) {
    conditions.push(eq(tasks.spaceType, "team"), eq(projects.teamId, filter.teamId));
  }
  if (filter.projectIds) conditions.push(inArray(tasks.projectId, filter.projectIds));
  if (filter.from) conditions.push(gte(tasks.dueDate, filter.from));
  if (filter.to) conditions.push(lte(tasks.dueDate, filter.to));
  if (filter.overdue) {
    conditions.push(and(lt(tasks.dueDate, today), ne(tasks.status, "done")));
  }
  if (filter.dueSoon) {
    conditions.push(
      and(
        gte(tasks.dueDate, today),
        lte(tasks.dueDate, addDays(today, 1)),
        ne(tasks.status, "done"),
      ),
    );
  }

  const rows = await client
    .select({
      id: tasks.id,
      title: tasks.title,
      description: tasks.description,
      status: tasks.status,
      priority: tasks.priority,
      dueDate: tasks.dueDate,
      startDate: tasks.startDate,
      spaceType: tasks.spaceType,
      assigneeId: tasks.assigneeId,
      updatedAt: tasks.updatedAt,
      completedAt: tasks.completedAt,
      projectSlug: projects.slug,
      teamSlug: teams.slug,
    })
    .from(tasks)
    .leftJoin(projects, eq(tasks.projectId, projects.id))
    .leftJoin(teams, eq(projects.teamId, teams.id))
    .leftJoin(teamMemberships, scope.membershipJoin)
    .where(and(...conditions))
    .orderBy(asc(tasks.dueDate), asc(tasks.createdAt));

  return rows.map((row) => ({
    id: row.id,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    dueDate: row.dueDate,
    startDate: row.startDate,
    spaceKind: row.spaceType,
    // WHY: 可见性条件已保证团队行的 project.teamId 命中成员关系，teams 行必然存在
    // （FK）；个人行恒走 "personal" 分支，此断言不可达失败。
    spaceRef: row.spaceType === "personal" ? "personal" : row.teamSlug!,
    projectSlug: row.projectSlug,
    assigneeId: row.assigneeId,
    updatedAt: row.updatedAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
  }));
}
