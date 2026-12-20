"use client";

import type { Tag } from "@open-doing/types";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/shadcn/button";
import { createPersonalTaskAction } from "@/features/personal/tasks/actions";
import {
  TaskFormDialog,
  type TaskFormProjectGroup,
} from "@/features/tasks/components/TaskFormDialog";
import { createTeamTaskAction } from "@/features/tasks/actions";

import type { CrossSpaceProjectOption } from "../service";

/** 团队空间的新建任务选项（成员 + task 标签池），按 teamId 预加载。 */
export interface CrossSpaceTeamOptions {
  members: { id: string; name: string }[];
  tagPool: Tag[];
}

/** 新建任务弹窗入参（项目来自跨空间聚合：个人项目 + 本人所在团队项目）。 */
export interface NewTaskModalProps {
  open: boolean;
  /** 可选项目；个人项目（teamId = null）排在前，团队项目按团队分组。 */
  projects: CrossSpaceProjectOption[];
  /** teamId → 团队可用成员与 task 标签池（RSC 预加载）。 */
  teamOptions: Record<string, CrossSpaceTeamOptions>;
  /** 按项目预加载的里程碑选项（个人 + 团队共用一张 map）。 */
  milestoneOptionsByProject: Record<string, { id: string; name: string }[]>;
  /** 个人空间 task 标签池（RSC 预加载）。 */
  tagPool: Tag[];
  /** 团队任务默认责任人（当前用户）。 */
  defaultAssigneeId?: string | null;
  onSuccess: () => void;
  onCancel: () => void;
}

function buildProjectGroups(
  projects: CrossSpaceProjectOption[],
  t: (key: "teamGroupLabel" | "personalSpaceGroup" | "noProjectOption") => string,
): TaskFormProjectGroup[] {
  const personal = projects.filter((project) => project.teamId === null);
  const teamGroups = new Map<string, TaskFormProjectGroup>();

  for (const project of projects) {
    if (project.teamId === null) continue;

    const group = teamGroups.get(project.teamId) ?? {
      label: project.teamName ?? t("teamGroupLabel"),
      options: [],
    };
    group.options.push({
      projectId: project.projectId,
      label: project.projectName,
    });
    teamGroups.set(project.teamId, group);
  }

  return [
    {
      label: t("personalSpaceGroup"),
      options: [
        { projectId: null, label: t("noProjectOption") },
        ...personal.map((project) => ({
          projectId: project.projectId,
          label: project.projectName,
        })),
      ],
    },
    ...teamGroups.values(),
  ];
}

/**
 * 跨空间新建任务弹窗：项目 pill 按空间分组，选中团队项目时取该团队的
 * 责任人 / 标签池 / 里程碑，切回个人项目时隐藏并清空团队字段（不下发）。
 */
export function NewTaskModal({
  open,
  projects,
  teamOptions,
  milestoneOptionsByProject,
  tagPool: personalTagPool,
  defaultAssigneeId,
  onSuccess,
  onCancel,
}: NewTaskModalProps) {
  const t = useTranslations("tasks");
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [syncedOpen, setSyncedOpen] = useState(open);

  if (open !== syncedOpen) {
    setSyncedOpen(open);
    if (open) setSelectedProjectId(null);
  }

  const selectedProject = selectedProjectId
    ? (projects.find((project) => project.projectId === selectedProjectId) ?? null)
    : null;
  const space: "personal" | "team" = selectedProject?.teamId ? "team" : "personal";
  const teamId = selectedProject?.teamId ?? undefined;
  const teamOption = teamId ? teamOptions[teamId] : undefined;
  const members = space === "team" ? (teamOption?.members ?? []) : [];
  const tagPool = space === "team" ? (teamOption?.tagPool ?? []) : personalTagPool;
  const projectGroups = buildProjectGroups(projects, t);

  return (
    <TaskFormDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
      mode="create"
      space={space}
      teamId={teamId}
      projects={projects.map(({ projectId, projectName }) => ({
        id: projectId,
        name: projectName,
      }))}
      allowNoProject={space === "personal"}
      defaultProjectId={null}
      defaultAssigneeId={defaultAssigneeId}
      members={members}
      tagPool={tagPool}
      milestoneOptionsByProject={milestoneOptionsByProject}
      onProjectChange={setSelectedProjectId}
      projectGroups={projectGroups}
      projectMenuLabel={t("spaceProjectLabel")}
      titleTestId="task-title-input"
      submitTestId="task-create-submit-button"
      onSubmit={async (values) => {
        const selected = values.projectId
          ? (projects.find((project) => project.projectId === values.projectId) ??
            null)
          : null;

        const result = selected?.teamId
          ? await createTeamTaskAction({
              teamId: selected.teamId,
              projectId: selected.projectId,
              title: values.title,
              description: values.description,
              priority: values.priority,
              dueDate: values.dueDate,
              startDate: values.startDate,
              assigneeId: values.assigneeId,
              milestoneId: values.milestoneId,
              tagIds: values.tagIds.length > 0 ? values.tagIds : undefined,
            })
          : await createPersonalTaskAction({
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

/** 「我的任务」页顶部的新建任务入口：按钮 + 弹窗 + 成功刷新。 */
export function NewTaskButton({
  projects,
  teamOptions,
  milestoneOptionsByProject,
  tagPool,
  defaultAssigneeId,
}: Omit<NewTaskModalProps, "open" | "onSuccess" | "onCancel">) {
  const router = useRouter();
  const t = useTranslations("tasks");
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button onClick={() => setOpen(true)}>{t("newTaskButton")}</Button>

      <NewTaskModal
        open={open}
        projects={projects}
        teamOptions={teamOptions}
        milestoneOptionsByProject={milestoneOptionsByProject}
        tagPool={tagPool}
        defaultAssigneeId={defaultAssigneeId}
        onSuccess={() => {
          setOpen(false);
          router.refresh();
        }}
        onCancel={() => setOpen(false)}
      />
    </>
  );
}
