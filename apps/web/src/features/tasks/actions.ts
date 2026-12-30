"use server";

import type {
  Comment,
  Subtask,
  Task,
  TaskPriority,
  TaskStatus,
} from "@open-doing/types";

import type { ActionResult } from "@/features/auth/actions";
import { getCurrentUser } from "@/features/auth/session";
import { WorkspacePermissionError } from "@open-doing/core/features/workspaces/permissions";
import { DomainError } from "@open-doing/core/lib/domain-error";

import { TaskPermissionError } from "@open-doing/core/features/tasks/permissions";
import {
  addComment,
  addSubtask,
  createTask,
  deleteComment,
  deleteTask,
  deleteTasks,
  removeSubtask,
  setTaskTags,
  toggleSubtask,
  updateTask,
  updateTasks,
} from "@open-doing/core/features/tasks/service";
import { standardFailuresForRequest } from "@/lib/action-failure";

type Failure = Extract<ActionResult<never>, { ok: false }>;

/**
 * 领域错误 -> 字段错误；权限错误 -> 表单级 403 文案；
 * 未知错误只返回通用提示，避免泄露内部信息。
 *
 * `domainNs`：领域文案命名空间——任务本体用 tasks；打标转调
 * features/tags 抛出的 DomainError 用 tags（`setWorkspaceTaskTagsAction`）。
 */
async function toFailure(
  error: unknown,
  domainNs: "tasks" | "tags" = "tasks",
): Promise<Failure> {
  if (error instanceof DomainError) {
    // 工作空间任务领域文案在 tasks 命名空间；无 i18n 通道时回退 message（zh 兜底）。
    if (error.i18n) {
      const failures = await standardFailuresForRequest();
      return {
        ok: false,
        errors: {
          [error.field ?? "form"]: failures
            .custom(`${domainNs}.${error.i18n.key}`, error.i18n.params).errors.form!,
        },
      };
    }
    return { ok: false, errors: { [error.field ?? "form"]: error.message } };
  }
  if (error instanceof TaskPermissionError || error instanceof WorkspacePermissionError) {
    return (await standardFailuresForRequest()).forbidden();
  }

  console.error("[tasks] Server Action 执行失败", error);
  return (await standardFailuresForRequest()).unexpected();
}

/** 创建工作空间任务（owner/admin/member；指派缺省为自己）。 */
export async function createWorkspaceTaskAction(input: {
  workspaceId: string;
  /** 项目任务与零散任务共用一条入口；`null`/缺省即零散任务。 */
  projectId?: string | null;
  title: string;
  description?: string;
  priority?: TaskPriority;
  dueDate?: string | null;
  startDate?: string | null;
  assigneeId?: string | null;
  /** 所属里程碑（须属于项目）。 */
  milestoneId?: string | null;
  tagIds?: string[];
}): Promise<ActionResult<Task>> {
  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  try {
    const task = await createTask({ ...input, actorId: user.id });
    return { ok: true, data: task };
  } catch (error) {
    return toFailure(error);
  }
}

/** 更新工作空间任务（标题 / 描述 / 优先级 / 截止日期 / 开始时间 / 状态 / 责任人）。 */
export async function updateWorkspaceTaskAction(
  taskId: string,
  input: {
    workspaceId: string;
    title?: string;
    description?: string;
    priority?: TaskPriority;
    dueDate?: string | null;
    startDate?: string | null;
    status?: TaskStatus;
    assigneeId?: string;
    /** 所属项目（同工作空间内换项目；`null` 挪出项目）。 */
    projectId?: string | null;
    /** 所属里程碑（须属于项目）；`null` 清空。 */
    milestoneId?: string | null;
    tagIds?: string[];
  },
): Promise<ActionResult<Task>> {
  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  try {
    const task = await updateTask({ ...input, taskId, actorId: user.id });
    return { ok: true, data: task };
  } catch (error) {
    return toFailure(error);
  }
}

/** 数据表批量更新：状态/优先级（all-or-nothing，逐行 canEditTask）。 */
export async function updateWorkspaceTasksAction(input: {
  workspaceId: string;
  ids: string[];
  patch: { status?: TaskStatus; priority?: TaskPriority };
}): Promise<ActionResult<{ count: number }>> {
  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  try {
    const count = await updateTasks({
      workspaceId: input.workspaceId,
      actorId: user.id,
      ids: input.ids,
      patch: input.patch,
    });
    return { ok: true, data: { count } };
  } catch (error) {
    return toFailure(error);
  }
}

/** 数据表批量删除（all-or-nothing，逐行 canDeleteTask）。 */
export async function deleteWorkspaceTasksAction(input: {
  workspaceId: string;
  ids: string[];
}): Promise<ActionResult<{ count: number }>> {
  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  try {
    const count = await deleteTasks({
      workspaceId: input.workspaceId,
      actorId: user.id,
      ids: input.ids,
    });
    return { ok: true, data: { count } };
  } catch (error) {
    return toFailure(error);
  }
}

/** 删除任务（owner/admin 任意，member 仅本人任务）。 */
export async function deleteWorkspaceTaskAction(input: {
  workspaceId: string;
  taskId: string;
}): Promise<ActionResult<true>> {
  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  try {
    await deleteTask({ ...input, actorId: user.id });
    return { ok: true, data: true };
  } catch (error) {
    return toFailure(error);
  }
}

/** 新增子任务。 */
export async function addWorkspaceSubtaskAction(input: {
  workspaceId: string;
  taskId: string;
  title: string;
}): Promise<ActionResult<Subtask>> {
  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  try {
    const subtask = await addSubtask({ ...input, actorId: user.id });
    return { ok: true, data: subtask };
  } catch (error) {
    return toFailure(error);
  }
}

/** 删除子任务。 */
export async function removeWorkspaceSubtaskAction(input: {
  workspaceId: string;
  taskId: string;
  subtaskId: string;
}): Promise<ActionResult<true>> {
  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  try {
    await removeSubtask({ ...input, actorId: user.id });
    return { ok: true, data: true };
  } catch (error) {
    return toFailure(error);
  }
}

/** 勾选 / 取消勾选子任务（不影响主任务状态）。 */
export async function toggleWorkspaceSubtaskAction(input: {
  workspaceId: string;
  taskId: string;
  subtaskId: string;
  completed: boolean;
}): Promise<ActionResult<Subtask>> {
  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  try {
    const subtask = await toggleSubtask({ ...input, actorId: user.id });
    return { ok: true, data: subtask };
  } catch (error) {
    return toFailure(error);
  }
}

/** 发表评论（owner/admin/member）。 */
export async function addWorkspaceCommentAction(input: {
  workspaceId: string;
  taskId: string;
  content: string;
}): Promise<ActionResult<Comment>> {
  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  try {
    const comment = await addComment({ ...input, actorId: user.id });
    return { ok: true, data: comment };
  } catch (error) {
    return toFailure(error);
  }
}

/** 删除评论（仅作者本人）。 */
export async function deleteWorkspaceCommentAction(input: {
  workspaceId: string;
  taskId: string;
  commentId: string;
}): Promise<ActionResult<true>> {
  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  try {
    await deleteComment({ ...input, actorId: user.id });
    return { ok: true, data: true };
  } catch (error) {
    return toFailure(error);
  }
}

/** 任务打标（全量覆写；权限 = task:edit）。标签错误走 tags 域文案。 */
export async function setWorkspaceTaskTagsAction(input: {
  workspaceId: string;
  taskId: string;
  tagIds: string[];
}): Promise<ActionResult<Task>> {
  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  try {
    const task = await setTaskTags({ ...input, actorId: user.id });
    return { ok: true, data: task };
  } catch (error) {
    return toFailure(error, "tags");
  }
}
