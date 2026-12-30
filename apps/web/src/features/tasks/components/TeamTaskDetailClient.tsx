"use client";

import type {
  Tag,
  TaskAttachmentItem,
  TaskDetailModel,
  TaskDetailPermissions,
  TaskDetailViewActions,
} from "@open-doing/types";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import type { BreadcrumbItem } from "@/components/ui/Breadcrumb";

import { TaskDetailView } from "@/components/ui/task-detail/TaskDetailView";
import type { ActionResult } from "@/features/auth/actions";
import { TaskTagsCell } from "@/features/tags/components/TaskTagsCell";
import { workspaceTaskHref } from "@open-doing/core/lib/routes";

import type { TaskFormSubmitValues } from "./TaskFormDialog";
import { deleteTaskAttachmentAction } from "@/features/task-attachments/actions";
import {
  addWorkspaceCommentAction,
  addWorkspaceSubtaskAction,
  deleteWorkspaceCommentAction,
  deleteWorkspaceTaskAction,
  removeWorkspaceSubtaskAction,
  toggleWorkspaceSubtaskAction,
  updateWorkspaceTaskAction,
} from "../actions";

/** Server Action 失败时取第一条可展示文案（兜底文案由调用方按语言传入）。 */
function firstError(errors: Record<string, string>, fallback: string): string {
  return errors.form ?? Object.values(errors)[0] ?? fallback;
}

/**
 * 包装件内部用于「提示后仍把失败抛给 UI」的错误。
 *
 * `TaskDetailView` 会在失败时回滚乐观状态或保持弹窗打开，
 * 因此提示文案只在这里出一次。
 */
class DetailActionError extends Error {
  constructor(text: string) {
    super(text);
    this.name = "DetailActionError";
  }
}


/** 工作空间任务详情页 client 包装件入参。 */
export interface TeamTaskDetailClientProps {
  /** 服务端组装的详情模型（含 `creatorName`）。 */
  task: TaskDetailModel;
  /** 任务归属的工作空间。 */
  workspaceId: string;
  /** 返回链接地址（项目页，或来源为任务模块时的任务模块地址）。 */
  backHref: string;
  /** 返回链接文案（缺省「← 返回项目」；任务模块来源传「← 返回任务」）。 */
  backLabel?: string;
  /** 顶部面包屑层级。 */
  breadcrumbItems?: BreadcrumbItem[];
  /** 面包屑导航可访问名称。 */
  breadcrumbAriaLabel?: string;
  /** 当前登录用户 ID（评论删除入口用）。 */
  currentUserId: string;
  /** 服务端按角色计算的权限位。 */
  permissions: TaskDetailPermissions;
  /** 工作空间成员（责任人选择器选项）；email 选填，用于负责人信息处展示。 */
  assigneeOptions: { id: string; name: string; email?: string | null }[];
  /** 本工作空间标签池（RSC 注入；详情页标签编辑区用）。 */
  tagPool?: Tag[];
  /** 项目里程碑选项（详情内联选择）。 */
  milestoneOptions?: { id: string; name: string }[];
  /** 各项目里程碑选项（编辑弹窗按项目切换）。 */
  milestoneOptionsByProject: Record<string, { id: string; name: string }[]>;
  /** 项目选择器选项（编辑弹窗；含 slug 供换项目导航）。 */
  projectOptions: { id: string; name: string; slug: string }[];
  /** 工作空间 slug（换项目后重建详情 URL 用）。 */
  workspaceSlug: string;
  /** RSC 预取的任务附件。 */
  attachments?: TaskAttachmentItem[];
}

/**
 * 工作空间任务详情页包装件：把共享件 `TaskDetailView` 的 `onAction` / `onAssign`
 * 映射到工作空间任务 Server Actions，并在成功后刷新服务端数据。
 *
 * 删除任务例外：跳转离开由 `TaskDetailView` 负责，避免先刷新已删除的
 * 详情页造成 404 闪屏。
 */
export function TeamTaskDetailClient({
  task,
  workspaceId,
  backHref,
  backLabel,
  breadcrumbItems,
  breadcrumbAriaLabel,
  currentUserId,
  permissions,
  assigneeOptions,
  tagPool,
  milestoneOptions,
  milestoneOptionsByProject,
  projectOptions,
  workspaceSlug,
  attachments,
}: TeamTaskDetailClientProps) {
  const router = useRouter();
  const tErrors = useTranslations("errors");
  const tCommon = useTranslations("common");

  /** 执行 Server Action：失败统一 `toast.error`，并向调用方抛出。 */
  async function runAction<T>(
    operation: () => Promise<ActionResult<T>>,
  ): Promise<void> {
    let result: ActionResult<T>;

    try {
      result = await operation();
    } catch {
      toast.error(tCommon("networkError"));
      throw new DetailActionError(tCommon("networkError"));
    }

    if (!result.ok) {
      const text = firstError(result.errors, tErrors("operationFailed"));
      toast.error(text);
      throw new DetailActionError(text);
    }
  }

  const onAction: TaskDetailViewActions = {
    toggleSubtask: async (subtaskId, completed) => {
      await runAction(() =>
        toggleWorkspaceSubtaskAction({
          workspaceId,
          taskId: task.id,
          subtaskId,
          completed,
        }),
      );
      router.refresh();
    },
    updateStatus: async (status) => {
      await runAction(() =>
        updateWorkspaceTaskAction(task.id, { workspaceId, status }),
      );
      router.refresh();
    },
    updateTask: async (input) => {
      const { projectId, ...rest } = input;
      await runAction(() =>
        updateWorkspaceTaskAction(task.id, {
          workspaceId,
          ...rest,
          ...(projectId !== undefined ? { projectId } : {}),
        }),
      );
      const target =
        typeof projectId === "string" && projectId !== task.projectId
          ? projectOptions.find((option) => option.id === projectId)
          : undefined;
      if (target) {
        router.replace(
          `${workspaceTaskHref(workspaceSlug, task.id)}${window.location.search}`,
        );
        return;
      }
      router.refresh();
    },
    deleteTask: async () => {
      await runAction(() =>
        deleteWorkspaceTaskAction({ workspaceId, taskId: task.id }),
      );
    },
    addComment: async (content) => {
      await runAction(() =>
        addWorkspaceCommentAction({ workspaceId, taskId: task.id, content }),
      );
      router.refresh();
    },
    deleteComment: async (commentId) => {
      await runAction(() =>
        deleteWorkspaceCommentAction({ workspaceId, taskId: task.id, commentId }),
      );
      router.refresh();
    },
    addSubtask: async (title) => {
      await runAction(() =>
        addWorkspaceSubtaskAction({ workspaceId, taskId: task.id, title }),
      );
      router.refresh();
    },
    removeSubtask: async (subtaskId) => {
      await runAction(() =>
        removeWorkspaceSubtaskAction({ workspaceId, taskId: task.id, subtaskId }),
      );
      router.refresh();
    },
  };

  async function handleAssign(assigneeId: string) {
    await runAction(() =>
      updateWorkspaceTaskAction(task.id, { workspaceId, assigneeId }),
    );
    router.refresh();
  }

  async function handleSaveTask(
    values: TaskFormSubmitValues,
  ): Promise<ActionResult<unknown>> {
    const result = await updateWorkspaceTaskAction(task.id, {
      workspaceId,
      title: values.title,
      description: values.description,
      priority: values.priority,
      dueDate: values.dueDate,
      startDate: values.startDate,
      projectId: values.projectId ?? task.projectId ?? null,
      milestoneId: values.milestoneId,
      assigneeId: values.assigneeId ?? undefined,
      tagIds: values.tagIds,
    });
    if (result.ok) {
      const target =
        values.projectId && values.projectId !== task.projectId
          ? projectOptions.find((option) => option.id === values.projectId)
          : undefined;
      if (target) {
        router.replace(
          `${workspaceTaskHref(workspaceSlug, task.id)}${window.location.search}`,
        );
      } else {
        router.refresh();
      }
    }
    return result;
  }

  async function handleDeleteAttachment(
    attachmentId: string,
  ): Promise<ActionResult<unknown>> {
    try {
      await runAction(() => deleteTaskAttachmentAction(attachmentId));
      router.refresh();
      return { ok: true, data: undefined };
    } catch (error) {
      return {
        ok: false,
        errors: {
          form:
            error instanceof Error
              ? error.message
              : tErrors("operationFailed"),
        },
      };
    }
  }

  return (
    <TaskDetailView
      task={task}
      workspaceId={workspaceId}
      tagPool={tagPool}
      milestoneOptions={milestoneOptions}
      milestoneOptionsByProject={milestoneOptionsByProject}
      permissions={permissions}
      onAction={onAction}
      onSaveTask={handleSaveTask}
      backHref={backHref}
      backLabel={backLabel}
      breadcrumbItems={breadcrumbItems}
      breadcrumbAriaLabel={breadcrumbAriaLabel}
      currentUserId={currentUserId}
      assigneeOptions={assigneeOptions}
      projectOptions={projectOptions}
      attachments={attachments}
      onDeleteAttachment={handleDeleteAttachment}
      onAssign={handleAssign}
      metaExtra={
        tagPool ? (
          <TaskTagsCell
            taskId={task.id}
            pool={tagPool}
            tags={task.tags ?? []}
            canEdit={permissions.canEdit}
            max={6}
          />
        ) : undefined
      }
    />
  );
}
