"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState } from "react";

import { Button } from "@/components/ui/shadcn/button";
import { NewTaskModal } from "@/features/tasks/components/NewTaskModal";
import type { Tag } from "@open-doing/types";

/** 任务页头「新建任务」：复用工作空间新建任务弹窗（成员均可见）。 */
export function TeamTasksNewTaskButton({
  workspaceId,
  projects,
  defaultProjectId,
  members,
  defaultAssigneeId,
  tagPool,
  milestoneOptionsByProject,
}: {
  workspaceId: string;
  /** 可选的工作空间项目（当前可见范围）。 */
  projects: { id: string; name: string }[];
  /** 当前 URL 筛选的项目；作为弹窗默认选中项（可改）。 */
  defaultProjectId?: string | null;
  /** 可指派的工作空间成员。 */
  members?: { id: string; name: string }[];
  /** 默认责任人（通常为当前用户）。 */
  defaultAssigneeId?: string | null;
  /** 本工作空间任务类型标签池（RSC 注入；为空时弹窗不渲染标签选择区）。 */
  tagPool: Tag[];
  /** 按项目预加载的里程碑选项。 */
  milestoneOptionsByProject: Record<string, { id: string; name: string }[]>;
}) {
  const router = useRouter();
  const t = useTranslations("kanban");
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button data-testid="new-task-button" onClick={() => setOpen(true)}>
        {t("newTaskButton")}
      </Button>

      <NewTaskModal
        open={open}
        workspaceId={workspaceId}
        projects={projects}
        defaultProjectId={defaultProjectId}
        members={members}
        defaultAssigneeId={defaultAssigneeId}
        tagPool={tagPool}
        milestoneOptionsByProject={milestoneOptionsByProject}
        onSuccess={() => {
          setOpen(false);
          router.refresh();
        }}
        onCancel={() => setOpen(false)}
      />
    </>
  );
}
