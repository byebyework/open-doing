import type {
  Comment,
  Subtask,
  Task,
  TaskDetailModel,
  TaskPriority,
  TaskStatus,
  Workspace,
  WorkspaceMembership,
} from "@open-doing/types";
import {
  addDays,
  formatTaskIdentifier,
  getTaskProgress,
  parseTaskIdentifier,
} from "@open-doing/types";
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
  sql,
  type SQL,
} from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import {
  createNotification,
  type CreateNotificationInput,
} from "../notifications/service";
import {
  assertTagsAreTaskTags,
  assertTagsBelongToSpace,
  getTagsByIds,
  tagsByTaskId,
} from "../tags/service";
import { getGuestProjectIds, getMembership } from "../workspaces/permissions";
import { toWorkspace } from "../workspaces/service";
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
  users,
  workspaceMemberships,
  workspaces,
} from "../../server/db/schema";

import {
  assertCanAssignTask,
  assertCanDeleteTask,
  assertCanEditTask,
  canComment,
  canCreateTask,
} from "./permissions";

export {
  COMMENT_MAX_LENGTH,
  SUBTASK_TITLE_MAX_LENGTH,
  TASK_DESCRIPTION_MAX_LENGTH,
  TASK_TITLE_MAX_LENGTH,
} from "../../lib/task-fields";

type TaskRow = typeof tasks.$inferSelect;
type SubtaskRow = typeof subtasks.$inferSelect;
type CommentRow = typeof comments.$inferSelect;

export interface TaskListRow extends Task {
  subtasks: Subtask[];
  assigneeName: string | null;
}

export interface CreateTaskInput {
  workspaceId: string;
  projectId?: string | null;
  title: string;
  description?: string;
  status?: TaskStatus;
  priority?: TaskPriority;
  assigneeId?: string | null;
  dueDate?: string | null;
  startDate?: string | null;
  milestoneId?: string | null;
  tagIds?: string[];
}

export interface UpdateTaskInput {
  workspaceId: string;
  taskId: string;
  actorId: string;
  title?: string;
  description?: string;
  projectId?: string | null;
  milestoneId?: string | null;
  priority?: TaskPriority;
  dueDate?: string | null;
  startDate?: string | null;
  status?: TaskStatus;
  assigneeId?: string;
  tagIds?: string[];
}

export interface VisibleTaskContext {
  task: Task;
  workspace: Workspace;
  membership: WorkspaceMembership;
  guestProjectIds: string[];
}

function taskNotFoundError(): DomainError {
  return new DomainError("任务不存在或无权访问", undefined, { key: "taskNotFound" });
}

function toTask(row: TaskRow): Task {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    number: row.number,
    projectId: row.projectId,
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

function toComment(row: CommentRow): Comment {
  return {
    id: row.id,
    taskId: row.taskId,
    authorId: row.authorId,
    content: row.content,
    createdAt: row.createdAt.toISOString(),
  };
}

function normalizeProjectId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

/** 断言调用者是工作空间成员并返回成员关系；非成员与非法 id 同口径。 */
async function requireMember(
  workspaceId: string,
  actorId: string,
  client: DbClient,
): Promise<WorkspaceMembership> {
  if (!isUuid(workspaceId) || !isUuid(actorId)) {
    throw new DomainError("工作空间不存在或无权访问", undefined, { key: "teamNotFound" });
  }

  const membership = await getMembership(workspaceId, actorId, client);
  if (!membership) {
    throw new DomainError("工作空间不存在或无权访问", undefined, { key: "teamNotFound" });
  }

  return membership;
}

async function requireCreateRole(
  workspaceId: string,
  actorId: string,
  client: DbClient,
): Promise<WorkspaceMembership> {
  const membership = await requireMember(workspaceId, actorId, client);
  if (!canCreateTask(membership.role)) {
    throw new DomainError("工作空间不存在或无权访问", undefined, { key: "teamNotFound" });
  }
  return membership;
}

/** 指派目标必须是工作空间的非 guest 成员；非法 UUID 同样拒绝。 */
async function requireAssignableMember(
  workspaceId: string,
  userId: string,
  client: DbClient,
): Promise<void> {
  if (!isUuid(userId)) {
    throw new DomainError("只能指派给工作空间成员", "assigneeId", {
      key: "assigneeNotMember",
    });
  }

  const membership = await getMembership(workspaceId, userId, client);
  if (!membership || !canCreateTask(membership.role)) {
    throw new DomainError("只能指派给工作空间成员", "assigneeId", {
      key: "assigneeNotMember",
    });
  }
}

/** 项目必须属于该工作空间；非法 UUID 与不存在的项目同样拒绝。 */
async function requireProjectInWorkspace(
  workspaceId: string,
  projectId: string,
  client: DbClient,
): Promise<void> {
  if (!isUuid(projectId)) {
    throw new DomainError("项目不存在或无权访问", "projectId", { key: "projectNotFound" });
  }

  const [row] = await client
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.workspaceId, workspaceId)))
    .limit(1);

  if (!row) {
    throw new DomainError("项目不存在或无权访问", "projectId", { key: "projectNotFound" });
  }
}

/** 归属校验：里程碑必须属于任务所属项目；无项目时里程碑必须为空。 */
async function resolveTaskMilestone(
  projectId: string | null,
  milestoneId: string | null | undefined,
  client: DbClient,
): Promise<string | null> {
  if (milestoneId == null) return null;
  if (!projectId || !isUuid(milestoneId)) {
    throw new DomainError("里程碑不属于该项目", "milestoneId", { key: "milestoneInvalid" });
  }
  const [row] = await client
    .select({ id: projectMilestones.id })
    .from(projectMilestones)
    .where(
      and(
        eq(projectMilestones.id, milestoneId),
        eq(projectMilestones.projectId, projectId),
      ),
    )
    .limit(1);
  if (!row) {
    throw new DomainError("里程碑不属于该项目", "milestoneId", { key: "milestoneInvalid" });
  }
  return milestoneId;
}

async function findTaskRow(
  workspaceId: string,
  taskId: string,
  client: DbClient,
): Promise<TaskRow | undefined> {
  if (!isUuid(taskId)) return undefined;
  const [row] = await client
    .select()
    .from(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.workspaceId, workspaceId)))
    .limit(1);
  return row;
}

/**
 * 写操作入口：解析可见任务行。
 *
 * WHY: 非成员、跨工作空间、非法 id 与 guest 非白名单任务统一抛 taskNotFound，
 * 不泄露任务存在性（anti-oracle）。
 */
async function requireVisibleTaskRow(
  workspaceId: string,
  taskId: string,
  actorId: string,
  client: DbClient,
): Promise<{
  task: TaskRow;
  membership: WorkspaceMembership;
  guestProjectIds: string[];
}> {
  if (!isUuid(workspaceId) || !isUuid(taskId) || !isUuid(actorId)) {
    throw taskNotFoundError();
  }

  const membership = await getMembership(workspaceId, actorId, client);
  if (!membership) throw taskNotFoundError();

  const task = await findTaskRow(workspaceId, taskId, client);
  if (!task) throw taskNotFoundError();

  const guestProjectIds =
    membership.role === "guest"
      ? await getGuestProjectIds(workspaceId, actorId, client)
      : [];
  if (
    membership.role === "guest" &&
    (task.projectId === null || !guestProjectIds.includes(task.projectId))
  ) {
    throw taskNotFoundError();
  }

  return { task, membership, guestProjectIds };
}

/**
 * 发通知并吞掉唯一索引撞车（23505）。
 *
 * WHY: 通知表 `(user_id, task_id, type)` 部分唯一索引保证同一任务同类通知只留
 * 一条；重复触发（例如多人先后评论）不应让业务写入失败。嵌套事务即
 * savepoint：撞车只回滚这条 INSERT。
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

async function applyTaskTags(
  client: DbClient,
  taskId: string,
  tagIds: string[],
  workspaceId: string,
): Promise<void> {
  const pool = await getTagsByIds(tagIds, client);
  if (pool.length !== tagIds.length) {
    throw new DomainError("标签不存在或无权访问", "tags", { key: "tagInvalidForSpace" });
  }
  assertTagsBelongToSpace(pool, { workspaceId });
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

/**
 * 创建任务（owner / admin / member）。
 *
 * - `projectId` 非空时须属于同一工作空间；零散任务归属工作空间；
 * - `assigneeId` 缺省为本人，显式指派须为工作空间非 guest 成员；
 * - 指派给他人时给责任人发 `task_assigned`（自己指派自己不通知）。
 */
export async function createTask(
  input: CreateTaskInput & { actorId: string },
  client: DbClient = db,
): Promise<Task> {
  const { workspaceId, actorId } = input;
  const title = validateTaskTitle(input?.title);
  const description = validateTaskDescription(input?.description);
  const status = validateTaskStatus(input?.status ?? "todo");
  const priority = validateTaskPriority(input?.priority ?? "medium");
  const dueDate = validateTaskDueDate(input?.dueDate);
  const startDate = validateTaskStartDate(input?.startDate);
  assertStartNotAfterTaskDue(startDate, dueDate);
  const projectId = normalizeProjectId(input?.projectId);
  const assigneeId = input.assigneeId ?? actorId;

  return client.transaction(async (tx) => {
    await requireCreateRole(workspaceId, actorId, tx);
    if (projectId) await requireProjectInWorkspace(workspaceId, projectId, tx);
    await requireAssignableMember(workspaceId, assigneeId, tx);
    const milestoneId = await resolveTaskMilestone(projectId, input.milestoneId, tx);

    // WHY: 编号按 workspace 单调递增、删除不回收——先原子自增计数器再取号，
    // 并发创建不会撞号（(workspace_id, number) 唯一索引兜底）。
    const [counter] = await tx
      .update(workspaces)
      .set({ nextTaskNumber: sql`${workspaces.nextTaskNumber} + 1` })
      .where(eq(workspaces.id, workspaceId))
      .returning({ next: workspaces.nextTaskNumber });
    if (!counter) {
      throw taskNotFoundError();
    }
    const number = counter.next - 1;

    const [row] = await tx
      .insert(tasks)
      .values({
        workspaceId,
        number,
        projectId,
        title,
        description,
        status,
        priority,
        assigneeId,
        milestoneId,
        dueDate,
        startDate,
        createdById: actorId,
        completedAt: status === "done" ? new Date() : null,
      })
      .returning();

    if (!row) {
      throw new DomainError("任务创建失败，请稍后重试", undefined, { key: "taskCreateFailed" });
    }

    if (assigneeId !== actorId) {
      await notifySafely(tx, {
        userId: assigneeId,
        type: "task_assigned",
        workspaceId,
        projectId,
        taskId: row.id,
        actorId,
      });
    }

    if (input.tagIds?.length) {
      await applyTaskTags(tx, row.id, Array.from(new Set(input.tagIds)), workspaceId);
    }

    return toTask(row);
  });
}

/**
 * 更新任务。内容字段要求 `task:edit`，改派要求 `task:assign`。
 *
 * 通知：改派 → 新责任人 `task_assigned`；owner/admin 改动他人任务 →
 * 原责任人 `task_changed_by_admin`。
 */
export async function updateTask(
  input: UpdateTaskInput,
  client: DbClient = db,
): Promise<Task> {
  const { workspaceId, taskId, actorId } = input;
  const existing = await requireVisibleTaskRow(workspaceId, taskId, actorId, client);
  const currentAssigneeId = existing.task.assigneeId;

  if (existing.membership.role === "guest") {
    assertCanEditTask({
      role: existing.membership.role,
      actorId,
      assigneeId: currentAssigneeId,
    });
  }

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
    const projectId = normalizeProjectId(input.projectId);
    if (projectId !== existing.task.projectId) {
      if (projectId !== null) {
        await requireProjectInWorkspace(workspaceId, projectId, client);
      }
      changes.projectId = projectId;
      changes.milestoneId = null;
      hasValueChange = true;
    }
  }
  const finalProjectId =
    changes.projectId !== undefined ? changes.projectId : existing.task.projectId;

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

  assertStartNotAfterTaskDue(
    changes.startDate !== undefined ? changes.startDate : existing.task.startDate,
    changes.dueDate !== undefined ? changes.dueDate : existing.task.dueDate,
  );

  if (hasContentChange) {
    assertCanEditTask({
      role: existing.membership.role,
      actorId,
      assigneeId: currentAssigneeId,
    });
  }

  let nextAssigneeId: string | undefined;
  if (input.assigneeId !== undefined && input.assigneeId !== currentAssigneeId) {
    assertCanAssignTask({
      role: existing.membership.role,
      actorId,
      assigneeId: currentAssigneeId,
    });
    await requireAssignableMember(workspaceId, input.assigneeId, client);
    nextAssigneeId = input.assigneeId;
  }

  if (Object.keys(changes).length === 0 && nextAssigneeId === undefined) {
    // 仅打标（无其他字段变更）：只写 task_tags，不触碰 tasks 行——updated_at
    // 是内容编辑语义（打标不推进），完成日只看 completed_at。
    if (input.tagIds !== undefined) {
      assertCanEditTask({
        role: existing.membership.role,
        actorId,
        assigneeId: existing.task.assigneeId,
      });
      await applyTaskTags(client, taskId, Array.from(new Set(input.tagIds)), workspaceId);
      const refreshed = await findTaskRow(workspaceId, taskId, client);
      if (!refreshed) throw taskNotFoundError();
      return toTask(refreshed);
    }
    return toTask(existing.task);
  }

  changes.updatedAt = new Date();
  if (nextAssigneeId !== undefined) {
    changes.assigneeId = nextAssigneeId;
  }
  const notificationProjectId =
    changes.projectId !== undefined ? changes.projectId : existing.task.projectId;

  return client.transaction(async (tx) => {
    const [row] = await tx
      .update(tasks)
      .set(changes)
      .where(and(eq(tasks.id, taskId), eq(tasks.workspaceId, workspaceId)))
      .returning();

    if (!row) throw taskNotFoundError();

    if (nextAssigneeId !== undefined && nextAssigneeId !== actorId) {
      await notifySafely(tx, {
        userId: nextAssigneeId,
        type: "task_assigned",
        workspaceId,
        projectId: notificationProjectId,
        taskId,
        actorId,
      });
    }

    const isAdminEdit =
      existing.membership.role === "owner" || existing.membership.role === "admin";
    if (
      hasValueChange &&
      isAdminEdit &&
      currentAssigneeId !== null &&
      currentAssigneeId !== actorId
    ) {
      await notifySafely(tx, {
        userId: currentAssigneeId,
        type: "task_changed_by_admin",
        workspaceId,
        projectId: notificationProjectId,
        taskId,
        actorId,
      });
    }

    if (input.tagIds !== undefined) {
      await applyTaskTags(tx, taskId, Array.from(new Set(input.tagIds)), workspaceId);
    }

    return toTask(row);
  });
}

export async function deleteTask(
  input: { workspaceId: string; taskId: string; actorId: string },
  client: DbClient = db,
): Promise<void> {
  const { workspaceId, taskId, actorId } = input;
  const existing = await requireVisibleTaskRow(workspaceId, taskId, actorId, client);

  assertCanDeleteTask({
    role: existing.membership.role,
    actorId,
    assigneeId: existing.task.assigneeId,
  });

  const [row] = await client
    .delete(tasks)
    .where(and(eq(tasks.id, taskId), eq(tasks.workspaceId, workspaceId)))
    .returning({ id: tasks.id });

  if (!row) throw taskNotFoundError();
}

/**
 * 批量更新任务状态/优先级（all-or-nothing，逐行 `canEditTask`）。
 * 状态翻转沿用单条路径的 completed_at 语义（done→done 保留原完成时刻）。
 */
export async function updateTasks(
  input: {
    workspaceId: string;
    actorId: string;
    ids: string[];
    patch: { status?: TaskStatus; priority?: TaskPriority };
  },
  client: DbClient = db,
): Promise<number> {
  const { workspaceId, actorId, ids, patch } = input;
  if (ids.length === 0) return 0;
  if (ids.some((id) => !isUuid(id))) throw taskNotFoundError();

  return client.transaction(async (tx) => {
    const membership = await requireMember(workspaceId, actorId, tx);
    const conditions: SQL[] = [
      inArray(tasks.id, ids),
      eq(tasks.workspaceId, workspaceId),
    ];
    if (membership.role === "guest") {
      const guestProjectIds = await getGuestProjectIds(workspaceId, actorId, tx);
      if (guestProjectIds.length === 0) throw taskNotFoundError();
      conditions.push(inArray(tasks.projectId, guestProjectIds));
    }

    const rows = await tx
      .select({
        id: tasks.id,
        status: tasks.status,
        priority: tasks.priority,
        assigneeId: tasks.assigneeId,
      })
      .from(tasks)
      .where(and(...conditions));

    if (rows.length !== ids.length) throw taskNotFoundError();

    for (const row of rows) {
      assertCanEditTask({
        role: membership.role,
        actorId,
        assigneeId: row.assigneeId,
      });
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

export async function deleteTasks(
  input: { workspaceId: string; actorId: string; ids: string[] },
  client: DbClient = db,
): Promise<number> {
  const { workspaceId, actorId, ids } = input;
  if (ids.length === 0) return 0;
  if (ids.some((id) => !isUuid(id))) throw taskNotFoundError();

  return client.transaction(async (tx) => {
    const membership = await requireMember(workspaceId, actorId, tx);
    const conditions: SQL[] = [
      inArray(tasks.id, ids),
      eq(tasks.workspaceId, workspaceId),
    ];
    if (membership.role === "guest") {
      const guestProjectIds = await getGuestProjectIds(workspaceId, actorId, tx);
      if (guestProjectIds.length === 0) throw taskNotFoundError();
      conditions.push(inArray(tasks.projectId, guestProjectIds));
    }

    const rows = await tx
      .select({ id: tasks.id, assigneeId: tasks.assigneeId })
      .from(tasks)
      .where(and(...conditions));

    if (rows.length !== ids.length) throw taskNotFoundError();

    for (const row of rows) {
      assertCanDeleteTask({
        role: membership.role,
        actorId,
        assigneeId: row.assigneeId,
      });
    }

    await tx
      .delete(tasks)
      .where(and(inArray(tasks.id, ids), eq(tasks.workspaceId, workspaceId)));

    return rows.length;
  });
}

export async function addSubtask(
  input: { workspaceId: string; taskId: string; actorId: string; title: string },
  client: DbClient = db,
): Promise<Subtask> {
  const { workspaceId, taskId, actorId } = input;
  const existing = await requireVisibleTaskRow(workspaceId, taskId, actorId, client);

  assertCanEditTask({
    role: existing.membership.role,
    actorId,
    assigneeId: existing.task.assigneeId,
  });

  const title = validateTaskTitle(input?.title, "子任务");

  const [row] = await client
    .insert(subtasks)
    .values({ taskId, title })
    .returning();

  if (!row) {
    throw new DomainError("子任务创建失败，请稍后重试", undefined, {
      key: "subtaskCreateFailed",
    });
  }

  return toSubtask(row);
}

export async function removeSubtask(
  input: {
    workspaceId: string;
    taskId: string;
    actorId: string;
    subtaskId: string;
  },
  client: DbClient = db,
): Promise<void> {
  const { workspaceId, taskId, actorId, subtaskId } = input;
  const existing = await requireVisibleTaskRow(workspaceId, taskId, actorId, client);

  assertCanEditTask({
    role: existing.membership.role,
    actorId,
    assigneeId: existing.task.assigneeId,
  });

  if (!isUuid(subtaskId)) {
    throw new DomainError("子任务不存在或无权访问", undefined, {
      key: "subtaskNotFound",
    });
  }

  const [row] = await client
    .delete(subtasks)
    .where(and(eq(subtasks.id, subtaskId), eq(subtasks.taskId, taskId)))
    .returning({ id: subtasks.id });

  if (!row) {
    throw new DomainError("子任务不存在或无权访问", undefined, {
      key: "subtaskNotFound",
    });
  }
}

export async function toggleSubtask(
  input: {
    workspaceId: string;
    taskId: string;
    actorId: string;
    subtaskId: string;
    completed: boolean;
  },
  client: DbClient = db,
): Promise<Subtask> {
  const { workspaceId, taskId, actorId, subtaskId, completed } = input;
  const existing = await requireVisibleTaskRow(workspaceId, taskId, actorId, client);

  assertCanEditTask({
    role: existing.membership.role,
    actorId,
    assigneeId: existing.task.assigneeId,
  });

  if (!isUuid(subtaskId)) {
    throw new DomainError("子任务不存在或无权访问", undefined, {
      key: "subtaskNotFound",
    });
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
    throw new DomainError("子任务不存在或无权访问", undefined, {
      key: "subtaskNotFound",
    });
  }

  return toSubtask(row);
}

/** 新增评论：owner/admin/member 可发（guest 拒绝）；通知当前责任人（评论自己不发）。 */
export async function addComment(
  input: { workspaceId: string; taskId: string; actorId: string; content: string },
  client: DbClient = db,
): Promise<Comment> {
  const { workspaceId, taskId, actorId } = input;
  const existing = await requireVisibleTaskRow(workspaceId, taskId, actorId, client);

  if (!canComment(existing.membership.role)) {
    throw new DomainError("工作空间不存在或无权访问", undefined, { key: "teamNotFound" });
  }

  const content = validateCommentContent(input?.content);
  const assigneeId = existing.task.assigneeId;

  return client.transaction(async (tx) => {
    const [row] = await tx
      .insert(comments)
      .values({ taskId, authorId: actorId, content })
      .returning();

    if (!row) {
      throw new DomainError("评论创建失败，请稍后重试", undefined, {
        key: "commentCreateFailed",
      });
    }

    if (assigneeId !== null && assigneeId !== actorId) {
      await notifySafely(tx, {
        userId: assigneeId,
        type: "task_commented",
        workspaceId,
        projectId: existing.task.projectId,
        taskId,
        actorId,
      });
    }

    return toComment(row);
  });
}

/** 删除评论：仅作者本人（owner/admin 也不行）。 */
export async function deleteComment(
  input: {
    workspaceId: string;
    taskId: string;
    actorId: string;
    commentId: string;
  },
  client: DbClient = db,
): Promise<void> {
  const { workspaceId, taskId, actorId, commentId } = input;
  const existing = await requireVisibleTaskRow(workspaceId, taskId, actorId, client);

  if (!canComment(existing.membership.role)) {
    throw new DomainError("工作空间不存在或无权访问", undefined, { key: "teamNotFound" });
  }

  if (!isUuid(commentId)) {
    throw new DomainError("评论不存在或无权删除", undefined, {
      key: "commentNotFound",
    });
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
    throw new DomainError("评论不存在或无权删除", undefined, {
      key: "commentNotFound",
    });
  }
}

async function loadTaskListRows(where: SQL | undefined, client: DbClient): Promise<TaskListRow[]> {
  const rows = await client
    .select({
      task: tasks,
      assigneeUsername: users.username,
      assigneeNickname: users.name,
    })
    .from(tasks)
    .leftJoin(users, eq(tasks.assigneeId, users.id))
    .where(where)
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
    assigneeName: assigneeNickname ?? assigneeUsername ?? null,
    subtasks: subtasksByTaskId.get(task.id) ?? [],
    tags: tagsMap.get(task.id) ?? [],
  }));
}

/**
 * 列出工作空间项目下的任务（按创建时间升序，附子任务、责任人名与标签）。
 *
 * 非成员 / guest 非白名单项目 / 项目不属于该工作空间一律返回空数组。
 */
export async function listProjectTasks(
  input: { workspaceId: string; projectId: string; actorId: string },
  client: DbClient = db,
): Promise<TaskListRow[]> {
  const { workspaceId, projectId, actorId } = input;
  if (!isUuid(workspaceId) || !isUuid(projectId) || !isUuid(actorId)) return [];

  const membership = await getMembership(workspaceId, actorId, client);
  if (!membership) return [];

  if (membership.role === "guest") {
    const guestProjectIds = await getGuestProjectIds(workspaceId, actorId, client);
    if (!guestProjectIds.includes(projectId)) return [];
  }

  const [project] = await client
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.workspaceId, workspaceId)))
    .limit(1);
  if (!project) return [];

  return loadTaskListRows(
    and(eq(tasks.workspaceId, workspaceId), eq(tasks.projectId, projectId)),
    client,
  );
}

/**
 * 列出工作空间当前用户可见的全部任务（项目任务与零散任务，按创建时间升序）。
 *
 * guest 仅可见白名单项目任务（零散任务不可见）；非成员返回空数组。
 */
export async function listWorkspaceTasks(
  input: { workspaceId: string; actorId: string },
  client: DbClient = db,
): Promise<TaskListRow[]> {
  const { workspaceId, actorId } = input;
  if (!isUuid(workspaceId) || !isUuid(actorId)) return [];

  const membership = await getMembership(workspaceId, actorId, client);
  if (!membership) return [];

  if (membership.role === "guest") {
    const guestProjectIds = await getGuestProjectIds(workspaceId, actorId, client);
    if (guestProjectIds.length === 0) return [];
    return loadTaskListRows(
      and(eq(tasks.workspaceId, workspaceId), inArray(tasks.projectId, guestProjectIds)),
      client,
    );
  }

  return loadTaskListRows(eq(tasks.workspaceId, workspaceId), client);
}

/**
 * 读取任务详情（含创建人 / 项目名 / 进度 / 评论作者名 / 工作空间 slug）。
 *
 * 非成员、跨工作空间、guest 非白名单项目与非法 id 一律返回 null。
 */
export async function getTaskDetail(
  input: { workspaceId: string; taskId: string; actorId: string },
  client: DbClient = db,
): Promise<TaskDetailModel | null> {
  const { workspaceId, taskId, actorId } = input;
  if (!isUuid(workspaceId) || !isUuid(taskId) || !isUuid(actorId)) return null;

  const membership = await getMembership(workspaceId, actorId, client);
  if (!membership) return null;

  const creators = alias(users, "creators");
  const [row] = await client
    .select({
      task: tasks,
      workspaceSlug: workspaces.slug,
      workspacePrefix: workspaces.prefix,
      projectName: projects.name,
      assigneeUsername: users.username,
      assigneeNickname: users.name,
      assigneeEmail: users.email,
      creatorUsername: creators.username,
      creatorNickname: creators.name,
    })
    .from(tasks)
    .innerJoin(workspaces, eq(tasks.workspaceId, workspaces.id))
    .leftJoin(projects, eq(tasks.projectId, projects.id))
    .leftJoin(users, eq(tasks.assigneeId, users.id))
    .leftJoin(creators, eq(tasks.createdById, creators.id))
    .where(and(eq(tasks.id, taskId), eq(tasks.workspaceId, workspaceId)))
    .limit(1);

  if (!row) return null;

  if (membership.role === "guest") {
    const guestProjectIds = await getGuestProjectIds(workspaceId, actorId, client);
    if (row.task.projectId === null || !guestProjectIds.includes(row.task.projectId)) {
      return null;
    }
  }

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
    identifier: formatTaskIdentifier(row.workspacePrefix, task.number),
    projectId: task.projectId,
    workspaceId: task.workspaceId,
    workspaceSlug: row.workspaceSlug,
    title: task.title,
    description: task.description ?? undefined,
    status: task.status,
    milestoneId: task.milestoneId ?? undefined,
    priority: task.priority,
    assigneeId: task.assigneeId,
    assigneeName: row.assigneeNickname ?? row.assigneeUsername ?? null,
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
 * 任务打标：`tagIds` 全量覆写为任务最终标签集（权限 = `task:edit`）。
 *
 * 只写 task_tags，绝不触碰 tasks 行（打标不推进 updated_at）。
 */
export async function setTaskTags(
  input: {
    workspaceId: string;
    taskId: string;
    actorId: string;
    tagIds: string[];
  },
  client: DbClient = db,
): Promise<Task> {
  const { workspaceId, taskId, actorId } = input;
  const existing = await requireVisibleTaskRow(workspaceId, taskId, actorId, client);

  assertCanEditTask({
    role: existing.membership.role,
    actorId,
    assigneeId: existing.task.assigneeId,
  });

  await applyTaskTags(client, taskId, Array.from(new Set(input.tagIds)), workspaceId);

  const refreshed = await findTaskRow(workspaceId, taskId, client);
  if (!refreshed) throw taskNotFoundError();
  return toTask(refreshed);
}

/**
 * 把路由里的 `taskRef` 解析为任务 uuid。
 *
 * - 编号形态（`PREFIX-N`）：前缀必须等于该 workspace 当前 prefix，按 `(workspace_id, number)` 查；
 * - 其余按 uuid 查，且任务必须属于该 workspace；
 * - 未命中一律返回 null（调用方 404，不泄露存在性）。
 */
export async function resolveTaskRef(
  input: { workspaceId: string; workspacePrefix: string; taskRef: string },
  client: DbClient = db,
): Promise<string | null> {
  const parsed = parseTaskIdentifier(input.taskRef);
  if (parsed) {
    if (parsed.prefix !== input.workspacePrefix) return null;
    const [row] = await client
      .select({ id: tasks.id })
      .from(tasks)
      .where(and(eq(tasks.workspaceId, input.workspaceId), eq(tasks.number, parsed.number)))
      .limit(1);
    return row?.id ?? null;
  }

  if (!isUuid(input.taskRef)) return null;
  const [row] = await client
    .select({ id: tasks.id })
    .from(tasks)
    .where(and(eq(tasks.id, input.taskRef), eq(tasks.workspaceId, input.workspaceId)))
    .limit(1);
  return row?.id ?? null;
}

/**
 * 按 id 定位任务并判定可见性。
 *
 * WHY: 不存在、无权限、非法 id、guest 非白名单任务一律返回同一个 null ——
 * 响应不可区分，避免用差异探测任务存在性（与 resolveVisibleProject 同口径）。
 * 无项目任务对 guest 不可见。
 */
export async function resolveVisibleTask(
  taskId: string,
  actorId: string,
  client: DbClient = db,
): Promise<VisibleTaskContext | null> {
  if (!isUuid(taskId) || !isUuid(actorId)) return null;

  const [row] = await client
    .select()
    .from(tasks)
    .where(eq(tasks.id, taskId))
    .limit(1);
  if (!row) return null;

  const membership = await getMembership(row.workspaceId, actorId, client);
  if (!membership) return null;

  const guestProjectIds =
    membership.role === "guest"
      ? await getGuestProjectIds(row.workspaceId, actorId, client)
      : [];
  if (
    membership.role === "guest" &&
    (row.projectId === null || !guestProjectIds.includes(row.projectId))
  ) {
    return null;
  }

  const [workspaceRow] = await client
    .select()
    .from(workspaces)
    .where(eq(workspaces.id, row.workspaceId))
    .limit(1);
  if (!workspaceRow) return null;

  return {
    task: toTask(row),
    workspace: toWorkspace(workspaceRow),
    membership,
    guestProjectIds,
  };
}

/** 按 id 读取可见任务（不可见 / 不存在 / 非法 id 一律 null）。 */
export async function getTaskById(
  taskId: string,
  actorId: string,
  client: DbClient = db,
): Promise<Task | null> {
  const context = await resolveVisibleTask(taskId, actorId, client);
  return context?.task ?? null;
}

/** 我的任务筛选项；from/to 为 due_date 闭区间，overdue/dueSoon 服务端按上海今日判定。 */
export interface MyTaskFilter {
  status?: TaskStatus;
  overdue?: boolean;
  dueSoon?: boolean;
  from?: string;
  to?: string;
  projectId?: string;
  /** 数据范围（MCP token 工作空间绑定）：只保留该工作空间的任务。 */
  workspaceId?: string;
  /** 数据范围（MCP token 项目白名单）：只保留所属项目在名单内的任务；空数组恒空。 */
  projectIds?: string[];
}

/** 我的任务列表行：跨工作空间统一形状，workspaceSlug 供跳转构造。 */
export interface MyTaskItem {
  id: string;
  number: number;
  title: string;
  description: string | null;
  status: TaskStatus;
  priority: TaskPriority;
  dueDate: string | null;
  startDate: string | null;
  workspaceSlug: string;
  projectSlug: string | null;
  assigneeId: string | null;
  updatedAt: string;
  completedAt: string | null;
}

/**
 * 指派给我的任务可见域（`listMyTasks` 与 analysis `getWorkSummary` 共用）：
 * `assigneeId = actor ∧ 非 guest 的工作空间成员关系`。
 */
export function myTasksScope(actorId: string): {
  where: SQL;
  membershipJoin: SQL;
} {
  return {
    where: and(
      eq(tasks.assigneeId, actorId),
      isNotNull(workspaceMemberships.userId),
      ne(workspaceMemberships.role, "guest"),
    )!,
    membershipJoin: and(
      eq(workspaceMemberships.workspaceId, tasks.workspaceId),
      eq(workspaceMemberships.userId, actorId),
    )!,
  };
}

/** 指派给我的任务（跨工作空间聚合），单查询合并。 */
export async function listMyTasks(
  actorId: string,
  filter: MyTaskFilter,
  client: DbClient = db,
): Promise<MyTaskItem[]> {
  if (filter.workspaceId && !isUuid(filter.workspaceId)) return [];
  if (filter.projectId && !isUuid(filter.projectId)) return [];

  const today = todayInShanghai();
  const scope = myTasksScope(actorId);
  const conditions: (SQL | undefined)[] = [scope.where];

  if (filter.status) conditions.push(eq(tasks.status, filter.status));
  if (filter.workspaceId) conditions.push(eq(tasks.workspaceId, filter.workspaceId));
  if (filter.projectId) conditions.push(eq(tasks.projectId, filter.projectId));
  if (filter.projectIds) {
    if (filter.projectIds.length === 0) return [];
    conditions.push(inArray(tasks.projectId, filter.projectIds));
  }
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
      number: tasks.number,
      title: tasks.title,
      description: tasks.description,
      status: tasks.status,
      priority: tasks.priority,
      dueDate: tasks.dueDate,
      startDate: tasks.startDate,
      assigneeId: tasks.assigneeId,
      updatedAt: tasks.updatedAt,
      completedAt: tasks.completedAt,
      projectSlug: projects.slug,
      workspaceSlug: workspaces.slug,
    })
    .from(tasks)
    .leftJoin(projects, eq(tasks.projectId, projects.id))
    .leftJoin(workspaces, eq(tasks.workspaceId, workspaces.id))
    .leftJoin(workspaceMemberships, scope.membershipJoin)
    .where(and(...conditions))
    .orderBy(asc(tasks.dueDate), asc(tasks.createdAt));

  return rows.map((row) => ({
    id: row.id,
    number: row.number,
    title: row.title,
    description: row.description,
    status: row.status,
    priority: row.priority,
    dueDate: row.dueDate,
    startDate: row.startDate,
    workspaceSlug: row.workspaceSlug!,
    projectSlug: row.projectSlug,
    assigneeId: row.assigneeId,
    updatedAt: row.updatedAt.toISOString(),
    completedAt: row.completedAt?.toISOString() ?? null,
  }));
}
