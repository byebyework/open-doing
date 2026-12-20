"use client";

import type { Tag } from "@open-doing/types";
import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { createTeamTaskAction } from "../actions";
import { TaskFormDialog } from "./TaskFormDialog";

/** 新建团队任务弹窗入参。 */
export interface NewTeamTaskModalProps {
  open: boolean;
  teamId: string;
  /** 可选的团队项目（**仅本团队**；不提供个人空间选项）。 */
  projects: { id: string; name: string }[];
  defaultProjectId?: string | null;
  members: { id: string; name: string }[];
  defaultAssigneeId?: string | null;
  /** 预填的截止日期（`YYYY-MM-DD`；日历格子「+」入口按所点日期预填）。 */
  defaultDueDate?: string | null;
  onSuccess: () => void;
  onCancel: () => void;
  tagPool: Tag[];
  /** 按项目预加载的里程碑选项（RSC 注入）。 */
  milestoneOptionsByProject: Record<string, { id: string; name: string }[]>;
}

/** 新建团队任务弹窗：薄包装 TaskFormDialog，提交走 createTeamTaskAction。 */
export function NewTeamTaskModal({
  open,
  teamId,
  projects,
  defaultProjectId,
  members,
  defaultAssigneeId,
  defaultDueDate,
  onSuccess,
  onCancel,
  tagPool,
  milestoneOptionsByProject,
}: NewTeamTaskModalProps) {
  const t = useTranslations("tasks");

  return (
    <TaskFormDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
      mode="create"
      space="team"
      teamId={teamId}
      projects={projects}
      allowNoProject={false}
      defaultProjectId={defaultProjectId}
      defaultAssigneeId={defaultAssigneeId}
      members={members}
      tagPool={tagPool}
      milestoneOptionsByProject={milestoneOptionsByProject}
      initialValues={{ dueDate: defaultDueDate ?? null }}
      titleTestId="task-title-input"
      submitTestId="task-create-submit-button"
      onSubmit={async (values) => {
        const result = values.projectId
          ? await createTeamTaskAction({
              teamId,
              projectId: values.projectId,
              title: values.title,
              description: values.description,
              priority: values.priority,
              dueDate: values.dueDate,
              startDate: values.startDate,
              assigneeId: values.assigneeId,
              milestoneId: values.milestoneId,
              tagIds: values.tagIds.length > 0 ? values.tagIds : undefined,
            })
          : { ok: false as const, errors: { projectId: t("projectRequired") } };

        if (result.ok) toast.success(t("taskCreated"));
        return result;
      }}
      onSuccess={onSuccess}
    />
  );
}
