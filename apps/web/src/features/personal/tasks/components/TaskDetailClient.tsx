"use client";

import type {
  Tag,
  TaskAttachmentItem,
  TaskDetailModel,
  TaskDetailViewActions,
} from "@open-doing/types";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import type { BreadcrumbItem } from "@/components/ui/Breadcrumb";

import { TaskDetailView } from "@/components/ui/task-detail/TaskDetailView";
import type { ActionResult } from "@/features/auth/actions";
import { TaskTagsCell } from "@/features/tags/components/TaskTagsCell";
import type { TaskFormSubmitValues } from "@/features/tasks/components/TaskFormDialog";
import { deleteTaskAttachmentAction } from "@/features/task-attachments/actions";

import {
  addPersonalCommentAction,
  addPersonalSubtaskAction,
  deletePersonalCommentAction,
  deletePersonalTaskAction,
  removePersonalSubtaskAction,
  togglePersonalSubtaskAction,
  updatePersonalTaskAction,
} from "../actions";

/** Server Action 失败时取第一条可展示文案（兜底文案由调用方按语言传入）。 */
function firstError(errors: Record<string, string>, fallback: string): string {
  return errors.form ?? Object.values(errors)[0] ?? fallback;
}

/**
 * 包装件内部用于「提示后仍把失败抛给 UI」的错误。
 *
 * `TaskDetailView` / `SubtaskList` / `CommentBox` 会在失败时回滚乐观状态
 * 或保持弹窗打开，因此提示文案只在这里出一次。
 */
class DetailActionError extends Error {
  constructor(text: string) {
    super(text);
    this.name = "DetailActionError";
  }
}



/** 个人任务详情页 client 包装件入参。 */
export interface TaskDetailClientProps {
  /** 服务端组装的详情模型（已补充 `creatorName`）。 */
  task: TaskDetailModel;
  /** 「← 返回项目」地址：所属项目页，或个人空间首页。 */
  backHref: string;
  /** 返回链接文案；无项目任务传「← 返回我的任务」。 */
  backLabel?: string;
  /** 顶部面包屑层级。 */
  breadcrumbItems?: BreadcrumbItem[];
  /** 面包屑导航可访问名称。 */
  breadcrumbAriaLabel?: string;
  /** 当前登录用户 ID（个人任务恒为责任人）。 */
  currentUserId: string;
  /** 本人标签池（RSC 注入；详情页标签编辑区用）。 */
  tagPool?: Tag[];
  /** 项目里程碑选项（详情内联选择）。 */
  milestoneOptions?: { id: string; name: string }[];
  /** 各项目里程碑选项（编辑弹窗按项目切换）。 */
  milestoneOptionsByProject: Record<string, { id: string; name: string }[]>;
  /** 项目选择器选项（编辑弹窗；含「不属于项目」空值语义）。 */
  projectOptions: { id: string; name: string; slug: string }[];
  /** RSC 预取的任务附件。 */
  attachments?: TaskAttachmentItem[];
}

/**
 * 个人任务详情页包装件：把共享件 `TaskDetailView` 的 `onAction`
 * 映射到个人空间 Server Actions，并在成功后刷新服务端数据。
 *
 * 删除任务例外：跳转离开由 `TaskDetailView` 负责，避免先刷新已删除的
 * 详情页造成 404 闪屏。
 */
export function TaskDetailClient({
  task,
  backHref,
  backLabel,
  breadcrumbItems,
  breadcrumbAriaLabel,
  currentUserId,
  tagPool,
  milestoneOptions,
  milestoneOptionsByProject,
  projectOptions,
  attachments,
}: TaskDetailClientProps) {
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
        togglePersonalSubtaskAction(task.id, subtaskId, completed),
      );
      router.refresh();
    },
    updateStatus: async (status) => {
      await runAction(() =>
        updatePersonalTaskAction(task.id, { status }),
      );
      router.refresh();
    },
    updateTask: async (input) => {
      await runAction(() => updatePersonalTaskAction(task.id, input));
      router.refresh();
    },
    deleteTask: async () => {
      await runAction(() => deletePersonalTaskAction(task.id));
    },
    addComment: async (content) => {
      await runAction(() => addPersonalCommentAction(task.id, content));
      router.refresh();
    },
    deleteComment: async (commentId) => {
      await runAction(() =>
        deletePersonalCommentAction(task.id, commentId),
      );
      router.refresh();
    },
    addSubtask: async (title) => {
      await runAction(() => addPersonalSubtaskAction(task.id, title));
      router.refresh();
    },
    removeSubtask: async (subtaskId) => {
      await runAction(() =>
        removePersonalSubtaskAction(task.id, subtaskId),
      );
      router.refresh();
    },
  };

  async function handleSaveTask(
    values: TaskFormSubmitValues,
  ): Promise<ActionResult<unknown>> {
    const result = await updatePersonalTaskAction(task.id, {
      title: values.title,
      description: values.description,
      priority: values.priority,
      dueDate: values.dueDate,
      startDate: values.startDate,
      projectId: values.projectId,
      milestoneId: values.milestoneId,
      tagIds: values.tagIds,
    });
    if (result.ok) router.refresh();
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
      space="personal"
      tagPool={tagPool}
      milestoneOptions={milestoneOptions}
      milestoneOptionsByProject={milestoneOptionsByProject}
      projectOptions={projectOptions}
      attachments={attachments}
      onDeleteAttachment={handleDeleteAttachment}
      permissions={{ canEdit: true, canDelete: true, canAssign: false }}
      onAction={onAction}
      onSaveTask={handleSaveTask}
      backHref={backHref}
      backLabel={backLabel}
      breadcrumbItems={breadcrumbItems}
      breadcrumbAriaLabel={breadcrumbAriaLabel}
      currentUserId={currentUserId}
      metaExtra={
        tagPool ? (
          <TaskTagsCell
            taskId={task.id}
            space={{ kind: "personal" }}
            pool={tagPool}
            tags={task.tags ?? []}
            canEdit
            max={6}
          />
        ) : undefined
      }
    />
  );
}
