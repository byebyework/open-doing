"use client";

import type { Tag } from "@open-doing/types";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { createWorkspaceTaskAction } from "../actions";
import { TaskFormDialog } from "./TaskFormDialog";

/** 新建任务弹窗入参。 */
export interface NewTaskModalProps {
  open: boolean;
  /** 任务归属的工作空间。 */
  workspaceId: string;
  /** 可选的工作空间项目（**仅本工作空间**）。 */
  projects: { id: string; name: string }[];
  defaultProjectId?: string | null;
  /** 可指派成员；为空时隐藏责任人选择。 */
  members?: { id: string; name: string }[];
  defaultAssigneeId?: string | null;
  /** 预填的截止日期（`YYYY-MM-DD`；日历格子「+」入口按所点日期预填）。 */
  defaultDueDate?: string | null;
  onSuccess: () => void;
  onCancel: () => void;
  tagPool: Tag[];
  /** 按项目预加载的里程碑选项（RSC 注入）。 */
  milestoneOptionsByProject: Record<string, { id: string; name: string }[]>;
}

/** 新建任务弹窗：薄包装 TaskFormDialog，提交走 createWorkspaceTaskAction。 */
export function NewTaskModal({
  open,
  workspaceId,
  projects,
  defaultProjectId,
  members,
  defaultAssigneeId,
  defaultDueDate,
  onSuccess,
  onCancel,
  tagPool,
  milestoneOptionsByProject,
}: NewTaskModalProps) {
  const t = useTranslations("tasks");

  return (
    <TaskFormDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
      mode="create"
      workspaceId={workspaceId}
      projects={projects}
      allowNoProject
      defaultProjectId={defaultProjectId}
      defaultAssigneeId={defaultAssigneeId}
      members={members}
      tagPool={tagPool}
      milestoneOptionsByProject={milestoneOptionsByProject}
      initialValues={{ dueDate: defaultDueDate ?? null }}
      titleTestId="task-title-input"
      submitTestId="task-create-submit-button"
      onSubmit={async (values) => {
        const result = await createWorkspaceTaskAction({
          workspaceId,
          projectId: values.projectId,
          title: values.title,
          description: values.description,
          priority: values.priority,
          dueDate: values.dueDate,
          startDate: values.startDate,
          assigneeId: values.assigneeId,
          milestoneId: values.milestoneId,
          tagIds: values.tagIds.length > 0 ? values.tagIds : undefined,
        });

        if (result.ok) toast.success(t("taskCreated"));
        return result;
      }}
      onSuccess={onSuccess}
    />
  );
}
