"use client";

import type { Tag } from "@open-doing/types";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { TaskFormDialog } from "@/features/tasks/components/TaskFormDialog";
import { createPersonalTaskAction } from "../actions";

/** 新建任务弹窗入参。 */
export interface NewTaskModalProps {
  open: boolean;
  /** 可选的个人项目（「个人空间 / <项目名>」）。 */
  projects: { id: string; name: string }[];
  /** 默认选中的项目；缺省或不在列表中时选中「不属于项目」。 */
  defaultProjectId?: string | null;
  /** 预填的截止日期（`YYYY-MM-DD`；日历格子「+」入口按所点日期预填）。 */
  defaultDueDate?: string | null;
  onSuccess: () => void;
  onCancel: () => void;
  tagPool: Tag[];
  /** 按项目预加载的里程碑选项（RSC 注入）。 */
  milestoneOptionsByProject: Record<string, { id: string; name: string }[]>;
}

/** 新建任务弹窗（个人空间）：薄包装 TaskFormDialog，提交走 createPersonalTaskAction。 */
export function NewTaskModal({
  open,
  projects,
  defaultProjectId,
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
      space="personal"
      projects={projects}
      allowNoProject
      defaultProjectId={defaultProjectId}
      tagPool={tagPool}
      milestoneOptionsByProject={milestoneOptionsByProject}
      initialValues={{ dueDate: defaultDueDate ?? null }}
      titleTestId="task-title-input"
      submitTestId="task-create-submit-button"
      onSubmit={async (values) => {
        const result = await createPersonalTaskAction({
          title: values.title,
          description: values.description,
          priority: values.priority,
          dueDate: values.dueDate,
          startDate: values.startDate,
          projectId: values.projectId,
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
