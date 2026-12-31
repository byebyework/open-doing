import { displayName } from "@open-doing/types";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";

import { requireWorkspaceAccess } from "@/features/workspaces/access";
import {
  listProjectMilestones,
  listWorkspaceProjects,
} from "@open-doing/core/features/projects/service";
import { listTags } from "@open-doing/core/features/tags/service";
import { getTaskDetail, resolveTaskRef } from "@open-doing/core/features/tasks/service";
import { listTaskAttachments } from "@open-doing/core/features/task-attachments/service";
import { TeamTaskDetailClient } from "@/features/tasks/components/TeamTaskDetailClient";
import {
  canAssignTask,
  canDeleteTask,
  canEditTask,
} from "@open-doing/core/features/tasks/permissions";
import { listMembers } from "@open-doing/core/features/workspaces/service";
import {
  moduleHref,
  workspaceProjectHref,
} from "@open-doing/core/lib/routes";
import {
  parseTaskOrigin,
  projectTasksBackHref,
  taskModuleBackHref,
} from "@/lib/task-origin";

interface WorkspaceTaskDetailPageProps {
  /** Next 16：动态路由参数为 Promise，必须 await。 */
  params: Promise<{
    workspaceSlug: string;
    taskRef: string;
  }>;
  /** `?from=tasks[&view=list&page&size]`：来源参数决定返回链接。 */
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * 统一工作空间任务详情页。
 *
 * 工作空间不存在 / 非成员 / 任务不存在 / 跨工作空间 / guest 非白名单项目
 * 一律 404，不泄露存在性（服务层过滤）。权限位在服务端按工作空间角色计算，
 * 交互下沉到 `TeamTaskDetailClient`。
 */
export default async function WorkspaceTaskDetailPage({
  params,
  searchParams,
}: WorkspaceTaskDetailPageProps) {
  const { workspaceSlug, taskRef } = await params;
  const origin = parseTaskOrigin(await searchParams);

  const t = await getTranslations("tasks");
  const tNav = await getTranslations("nav");
  const tCommon = await getTranslations("common");
  const { user, workspace, membership } = await requireWorkspaceAccess(
    workspaceSlug,
  );

  // taskRef 为编号（PREFIX-N，前缀必须等于当前工作空间前缀）或旧 uuid。
  const taskId = await resolveTaskRef({
    workspaceId: workspace.id,
    workspacePrefix: workspace.prefix,
    taskRef,
  });
  if (!taskId) notFound();

  const task = await getTaskDetail({
    workspaceId: workspace.id,
    taskId,
    actorId: user.id,
  });
  if (!task) notFound();

  const attachments = await listTaskAttachments(task.id, user.id);

  const projects = await listWorkspaceProjects(workspace.id, user.id);
  const project = task.projectId
    ? projects.find((item) => item.id === task.projectId)
    : undefined;

  // guest 只读且不可改派：不加载成员名册，也不把成员名/邮箱带进 RSC payload。
  const assigneeOptions =
    membership.role === "guest"
      ? []
      : (await listMembers(workspace.id)).map(({ user: member }) => ({
          id: member.id,
          name: displayName(member),
          email: member.email,
        }));

  const permissionInput = {
    role: membership.role,
    actorId: user.id,
    assigneeId: task.assigneeId,
  };

  // 任务打标只接受 task 类型标签；project 类型不入任务 picker。
  const taskTagPool = (
    await listTags({ workspaceId: workspace.id, viewerId: user.id })
  ).filter((tag) => tag.type === "task");
  const milestoneOptionsByProject = Object.fromEntries(
    await Promise.all(
      projects.map(
        async (item) =>
          [
            item.id,
            (
              await listProjectMilestones(workspace.id, item.id, user.id)
            ).map(({ id, name }) => ({ id, name })),
          ] as const,
      ),
    ),
  );
  const milestoneOptions = task.projectId
    ? (milestoneOptionsByProject[task.projectId] ?? [])
    : [];

  let backHref = project
    ? workspaceProjectHref(workspace.slug, project.slug)
    : moduleHref(workspace.slug, "tasks");
  let backLabel: string | undefined = project ? undefined : t("backToTasks");
  if (origin.fromTasks) {
    backHref = taskModuleBackHref(workspace.slug, origin);
    backLabel = t("backToTasks");
  } else if (project && origin.fromProject) {
    backHref = projectTasksBackHref(
      workspaceProjectHref(workspace.slug, project.slug),
      origin,
    );
  }

  const breadcrumbItems = origin.fromTasks
    ? [
        { label: workspace.name },
        { label: tNav("tasks"), href: backHref },
        { label: task.title },
      ]
    : project
      ? [
          { label: workspace.name },
          {
            label: tNav("projects"),
            href: moduleHref(workspace.slug, "projects"),
          },
          { label: project.name, href: backHref },
          { label: task.title },
        ]
      : [
          { label: workspace.name },
          {
            label: tNav("tasks"),
            href: moduleHref(workspace.slug, "tasks"),
          },
          { label: task.title },
        ];

  return (
    <TeamTaskDetailClient
      task={task}
      milestoneOptions={milestoneOptions}
      milestoneOptionsByProject={milestoneOptionsByProject}
      workspaceId={workspace.id}
      workspaceSlug={workspace.slug}
      projectOptions={projects.map(({ id, name, slug }) => ({
        id,
        name,
        slug,
      }))}
      backHref={backHref}
      backLabel={backLabel}
      breadcrumbItems={breadcrumbItems}
      breadcrumbAriaLabel={tCommon("breadcrumb")}
      currentUserId={user.id}
      permissions={{
        canEdit: canEditTask(permissionInput),
        canDelete: canDeleteTask(permissionInput),
        canAssign: canAssignTask(permissionInput),
      }}
      assigneeOptions={assigneeOptions}
      tagPool={taskTagPool}
      attachments={attachments}
    />
  );
}
