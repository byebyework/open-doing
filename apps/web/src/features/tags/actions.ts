"use server";

import type { Tag, TagColor, TagType, Task } from "@open-doing/types";

import type { ActionResult } from "@/features/auth/actions";
import { getCurrentUser } from "@/features/auth/session";
import { WorkspacePermissionError } from "@open-doing/core/features/workspaces/permissions";
import { DomainError } from "@open-doing/core/lib/domain-error";
import { standardFailuresForRequest } from "@/lib/action-failure";

import {
  createTag,
  deleteTag,
  deleteTags,
  updateTag,
} from "@open-doing/core/features/tags/service";
import {
  resolveVisibleTask,
  setTaskTags,
} from "@open-doing/core/features/tasks/service";

type Failure = Extract<ActionResult<never>, { ok: false }>;

/**
 * 领域错误 -> 字段错误（tags 命名空间）；权限错误 -> 表单级 403 文案；
 * 未知错误只返回通用提示，避免泄露内部信息。
 */
async function toFailure(error: unknown): Promise<Failure> {
  if (error instanceof DomainError) {
    if (error.i18n) {
      const failures = await standardFailuresForRequest();
      return {
        ok: false,
        errors: {
          [error.field ?? "form"]: failures
            .custom(`tags.${error.i18n.key}`, error.i18n.params).errors.form!,
        },
      };
    }
    return { ok: false, errors: { [error.field ?? "form"]: error.message } };
  }
  if (error instanceof WorkspacePermissionError) {
    return (await standardFailuresForRequest()).forbidden();
  }

  console.error("[tags] Server Action 执行失败", error);
  return (await standardFailuresForRequest()).unexpected();
}

/** 新建标签（workspace:manage_tags）。 */
export async function createTagAction(input: {
  workspaceId: string;
  name: string;
  color: TagColor;
  /** 标签类型；缺省 'task'。 */
  type?: TagType;
  /** 可选描述；`null` = 未填写。 */
  description?: string | null;
}): Promise<ActionResult<Tag>> {
  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  try {
    const tag = await createTag({
      workspaceId: input.workspaceId,
      actorId: user.id,
      name: input.name,
      color: input.color,
      type: input.type,
      description: input.description,
    });
    return { ok: true, data: tag };
  } catch (error) {
    return toFailure(error);
  }
}

/** 更新标签（改名 / 换色；未传字段保持不变）。 */
export async function updateTagAction(input: {
  workspaceId: string;
  tagId: string;
  name?: string;
  color?: TagColor;
  /** 可选描述；`null` 清空。类型不可改（刻意不接受 type）。 */
  description?: string | null;
}): Promise<ActionResult<Tag>> {
  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  try {
    const tag = await updateTag({
      workspaceId: input.workspaceId,
      actorId: user.id,
      tagId: input.tagId,
      name: input.name,
      color: input.color,
      description: input.description,
    });
    return { ok: true, data: tag };
  } catch (error) {
    return toFailure(error);
  }
}

/** 数据表批量删除标签（工作空间内 all-or-nothing）。 */
export async function deleteTagsAction(input: {
  workspaceId: string;
  ids: string[];
}): Promise<ActionResult<{ count: number }>> {
  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  try {
    const count = await deleteTags({
      ids: input.ids,
      workspaceId: input.workspaceId,
      actorId: user.id,
    });
    return { ok: true, data: { count } };
  } catch (error) {
    return toFailure(error);
  }
}

/** 删除标签（task_tags 外键级联清理）。 */
export async function deleteTagAction(input: {
  workspaceId: string;
  tagId: string;
}): Promise<ActionResult<true>> {
  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  try {
    await deleteTag({
      workspaceId: input.workspaceId,
      actorId: user.id,
      tagId: input.tagId,
    });
    return { ok: true, data: true };
  } catch (error) {
    return toFailure(error);
  }
}

/**
 * 任务打标（详情页即改即存）：先按任务 id 解析可见任务定位工作空间，
 * 再走 `setTaskTags`（task:edit 权限）。全量覆写语义；仅标签变更不推进
 * updated_at。不可见任务与其他任务同口径返回 taskNotFound（anti-oracle）。
 */
export async function setTaskTagsAction(input: {
  taskId: string;
  tagIds: string[];
}): Promise<ActionResult<Task>> {
  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  try {
    const context = await resolveVisibleTask(input.taskId, user.id);
    if (!context) {
      throw new DomainError("任务不存在或无权访问", undefined, { key: "taskNotFound" });
    }

    const task = await setTaskTags({
      workspaceId: context.workspace.id,
      taskId: input.taskId,
      actorId: user.id,
      tagIds: input.tagIds,
    });
    return { ok: true, data: task };
  } catch (error) {
    return toFailure(error);
  }
}
