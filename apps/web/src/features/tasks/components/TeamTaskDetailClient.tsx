"use client";

import type {
  Tag,
  TaskDetailModel,
  TaskDetailPermissions,
  TaskDetailViewActions,
} from "@open-doing/types";
import type { Attachment } from "@open-doing/core/features/attachments/service";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import { TaskDetailView } from "@/components/ui/task-detail/TaskDetailView";
import type { ActionResult } from "@/features/auth/actions";
import { AttachmentCard } from "@/features/attachments/components/AttachmentCard";
import { TaskTagsCell } from "@/features/tags/components/TaskTagsCell";
import { teamTaskHref } from "@open-doing/core/lib/routes";

import {
  addTeamCommentAction,
  addTeamSubtaskAction,
  deleteTeamCommentAction,
  deleteTeamTaskAction,
  removeTeamSubtaskAction,
  toggleTeamSubtaskAction,
  updateTeamTaskAction,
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


/** 团队任务详情页 client 包装件入参。 */
export interface TeamTaskDetailClientProps {
  /** 服务端组装的详情模型（含 `creatorName`）。 */
  task: TaskDetailModel;
  teamId: string;
  /** 返回链接地址（项目页，或来源为任务模块时的任务模块地址）。 */
  backHref: string;
  /** 返回链接文案（缺省「← 返回项目」；任务模块来源传「← 返回任务」）。 */
  backLabel?: string;
  /** 当前登录用户 ID（评论删除入口用）。 */
  currentUserId: string;
  /** 服务端按角色计算的权限位。 */
  permissions: TaskDetailPermissions;
  /** 团队成员（责任人选择器选项）；email 选填，用于负责人信息处展示。 */
  assigneeOptions: { id: string; name: string; email?: string | null }[];
  /** 本团队标签池（RSC 注入；详情页标签编辑区用）。 */
  tagPool?: Tag[];
  /** 项目里程碑选项（详情内联选择）。 */
  milestoneOptions?: { id: string; name: string }[];
  /** 项目选择器选项（编辑弹窗；含 slug 供换项目导航）。 */
  projectOptions: { id: string; name: string; slug: string }[];
  /** 团队 slug（换项目后重建详情 URL 用）。 */
  teamSlug: string;
  /**
   * 附件卡片入参（加法扩展）：RSC 按 `listTaskAttachments` + 权限矩阵组装；
   * 缺省不渲染附件区，零行为变化。
   */
  attachmentsCard?: {
    attachments: Attachment[];
    canUpload: boolean;
    canDelete: boolean;
  };
}

/**
 * 团队任务详情页包装件：把共享件 `TaskDetailView` 的 `onAction` / `onAssign`
 * 映射到团队任务 Server Actions，并在成功后刷新服务端数据。
 *
 * 删除任务例外：跳转离开由 `TaskDetailView` 负责，避免先刷新已删除的
 * 详情页造成 404 闪屏。
 */
export function TeamTaskDetailClient({
  task,
  teamId,
  backHref,
  backLabel,
  currentUserId,
  permissions,
  assigneeOptions,
  tagPool,
  milestoneOptions,
  projectOptions,
  teamSlug,
  attachmentsCard,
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
        toggleTeamSubtaskAction({
          teamId,
          taskId: task.id,
          subtaskId,
          completed,
        }),
      );
      router.refresh();
    },
    updateStatus: async (status) => {
      await runAction(() =>
        updateTeamTaskAction(task.id, { teamId, status }),
      );
      router.refresh();
    },
    updateTask: async (input) => {
      const { projectId, ...rest } = input;
      await runAction(() =>
        updateTeamTaskAction(task.id, {
          teamId,
          ...rest,
          ...(typeof projectId === "string" ? { projectId } : {}),
        }),
      );
      const target =
        typeof projectId === "string" && projectId !== task.projectId
          ? projectOptions.find((option) => option.id === projectId)
          : undefined;
      if (target) {
        router.replace(
          `${teamTaskHref(teamSlug, target.slug, task.id)}${window.location.search}`,
        );
        return;
      }
      router.refresh();
    },
    deleteTask: async () => {
      await runAction(() => deleteTeamTaskAction({ teamId, taskId: task.id }));
    },
    addComment: async (content) => {
      await runAction(() =>
        addTeamCommentAction({ teamId, taskId: task.id, content }),
      );
      router.refresh();
    },
    deleteComment: async (commentId) => {
      await runAction(() =>
        deleteTeamCommentAction({ teamId, taskId: task.id, commentId }),
      );
      router.refresh();
    },
    addSubtask: async (title) => {
      await runAction(() =>
        addTeamSubtaskAction({ teamId, taskId: task.id, title }),
      );
      router.refresh();
    },
    removeSubtask: async (subtaskId) => {
      await runAction(() =>
        removeTeamSubtaskAction({ teamId, taskId: task.id, subtaskId }),
      );
      router.refresh();
    },
  };

  async function handleAssign(assigneeId: string) {
    await runAction(() =>
      updateTeamTaskAction(task.id, { teamId, assigneeId }),
    );
    router.refresh();
  }

  return (
    <TaskDetailView
      task={task}
      space="team"
      milestoneOptions={milestoneOptions}
      permissions={permissions}
      onAction={onAction}
      backHref={backHref}
      backLabel={backLabel}
      currentUserId={currentUserId}
      assigneeOptions={assigneeOptions}
      projectOptions={projectOptions}
      onAssign={handleAssign}
      attachments={
        attachmentsCard ? (
          <AttachmentCard
            attachments={attachmentsCard.attachments}
            target={{ kind: "task", taskId: task.id }}
            canUpload={attachmentsCard.canUpload}
            canDelete={attachmentsCard.canDelete}
            viewerId={currentUserId}
          />
        ) : undefined
      }
      metaExtra={
        tagPool ? (
          <TaskTagsCell
            taskId={task.id}
            space={{ kind: "team", teamId }}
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
