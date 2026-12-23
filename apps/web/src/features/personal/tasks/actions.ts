"use server";

import type {
  Comment,
  Subtask,
  Task,
  TaskPriority,
  TaskStatus,
} from "@open-doing/types";

import type { ActionResult } from "@/features/auth/actions";
import { requireUser } from "@/features/auth/session";
import { DomainError } from "@open-doing/core/lib/domain-error";

import {
  addPersonalComment,
  addPersonalSubtask,
  createPersonalTask,
  deletePersonalComment,
  deletePersonalTask,
  deletePersonalTasks,
  removePersonalSubtask,
  setPersonalTaskTags,
  togglePersonalSubtask,
  updatePersonalTask,
  updatePersonalTasks,
  type PersonalTaskInput,
} from "@open-doing/core/features/personal/tasks/service";
import { standardFailuresForRequest } from "@/lib/action-failure";

type Failure = Extract<ActionResult<never>, { ok: false }>;

/**
 * 领域错误 -> 字段错误；未知错误只返回通用提示，避免泄露内部信息。
 *
 * 复用 auth 的 `ActionResult` 契约，个人空间所有 Server Action 返回值一致。
 */
async function toFailure(
  error: unknown,
  domainNs: "tasks" | "tags" = "tasks",
): Promise<Failure> {
  if (error instanceof DomainError) {
    // 个人任务的领域文案共用 tasks 命名空间；无 i18n 通道时回退 message（zh 兜底）。
    // 打标转调 features/tags 抛出的 DomainError 用 tags（setPersonalTaskTagsAction）。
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

  console.error("[personal/tasks] Server Action 执行失败", error);
  return (await standardFailuresForRequest()).unexpected();
}

/**
 * 创建个人任务。
 *
 * `requireUser()` 在 try 之外调用：未登录时 `redirect()` 抛出的
 * NEXT_REDIRECT 必须继续向上冒泡，不能被错误映射吞掉。
 */
export async function createPersonalTaskAction(
  input: PersonalTaskInput,
): Promise<ActionResult<Task>> {
  const user = await requireUser();

  try {
    const task = await createPersonalTask(user.id, input);
    return { ok: true, data: task };
  } catch (error) {
    return toFailure(error);
  }
}

/** 更新个人任务（标题 / 描述 / 优先级 / 截止日期 / 开始时间 / 状态；状态仅经此手动流转）。 */
export async function updatePersonalTaskAction(
  taskId: string,
  input: {
    title?: string;
    description?: string;
    priority?: TaskPriority;
    dueDate?: string | null;
    startDate?: string | null;
    status?: TaskStatus;
    /** 所属项目（本人项目；`null` 挪出项目）。 */
    projectId?: string | null;
    /** 所属里程碑（须属于所填项目）；`null` 清空。 */
    milestoneId?: string | null;
    /** 标签全量覆写；仅标签变更不推进 updatedAt（updatedAt = 内容编辑语义）。 */
    tagIds?: string[];
  },
): Promise<ActionResult<Task>> {
  const user = await requireUser();

  try {
    const task = await updatePersonalTask(user.id, taskId, input);
    return { ok: true, data: task };
  } catch (error) {
    return toFailure(error);
  }
}

/** 删除个人任务（仅本人；子任务与评论由数据库级联删除）。 */
export async function deletePersonalTaskAction(
  taskId: string,
): Promise<ActionResult<true>> {
  const user = await requireUser();

  try {
    await deletePersonalTask(user.id, taskId);
    return { ok: true, data: true };
  } catch (error) {
    return toFailure(error);
  }
}

/** 批量更新个人任务状态/优先级（归属条件内 all-or-nothing）。 */
export async function updatePersonalTasksAction(
  ids: string[],
  patch: { status?: TaskStatus; priority?: TaskPriority },
): Promise<ActionResult<{ count: number }>> {
  const user = await requireUser();

  try {
    const count = await updatePersonalTasks(user.id, ids, patch);
    return { ok: true, data: { count } };
  } catch (error) {
    return toFailure(error);
  }
}

/** 批量删除个人任务（归属条件内 all-or-nothing）。 */
export async function deletePersonalTasksAction(
  ids: string[],
): Promise<ActionResult<{ count: number }>> {
  const user = await requireUser();

  try {
    const count = await deletePersonalTasks(user.id, ids);
    return { ok: true, data: { count } };
  } catch (error) {
    return toFailure(error);
  }
}

/** 新增子任务。 */
export async function addPersonalSubtaskAction(
  taskId: string,
  title: string,
): Promise<ActionResult<Subtask>> {
  const user = await requireUser();

  try {
    const subtask = await addPersonalSubtask(user.id, taskId, title);
    return { ok: true, data: subtask };
  } catch (error) {
    return toFailure(error);
  }
}

/** 勾选 / 取消勾选子任务（不影响主任务状态）。 */
export async function togglePersonalSubtaskAction(
  taskId: string,
  subtaskId: string,
  completed: boolean,
): Promise<ActionResult<Subtask>> {
  const user = await requireUser();

  try {
    const subtask = await togglePersonalSubtask(
      user.id,
      taskId,
      subtaskId,
      completed,
    );
    return { ok: true, data: subtask };
  } catch (error) {
    return toFailure(error);
  }
}

/** 删除子任务。 */
export async function removePersonalSubtaskAction(
  taskId: string,
  subtaskId: string,
): Promise<ActionResult<true>> {
  const user = await requireUser();

  try {
    await removePersonalSubtask(user.id, taskId, subtaskId);
    return { ok: true, data: true };
  } catch (error) {
    return toFailure(error);
  }
}

/** 发表评论（个人任务下即自我备注）。 */
export async function addPersonalCommentAction(
  taskId: string,
  content: string,
): Promise<ActionResult<Comment>> {
  const user = await requireUser();

  try {
    const comment = await addPersonalComment(user.id, taskId, content);
    return { ok: true, data: comment };
  } catch (error) {
    return toFailure(error);
  }
}

/** 删除评论（仅作者）。 */
export async function deletePersonalCommentAction(
  taskId: string,
  commentId: string,
): Promise<ActionResult<true>> {
  const user = await requireUser();

  try {
    await deletePersonalComment(user.id, taskId, commentId);
    return { ok: true, data: true };
  } catch (error) {
    return toFailure(error);
  }
}

/** 个人任务打标（全量覆写；owner-only）。 */
export async function setPersonalTaskTagsAction(input: {
  taskId: string;
  tagIds: string[];
}): Promise<ActionResult<Task>> {
  const user = await requireUser();
  try {
    const task = await setPersonalTaskTags({ taskId: input.taskId, actorId: user.id, tagIds: input.tagIds });
    return { ok: true, data: task };
  } catch (error) {
    return toFailure(error, "tags");
  }
}
