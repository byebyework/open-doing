import { displayName } from "@open-doing/types";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";

import { requireUser } from "@/features/auth/session";
import { canUploadAttachment } from "@open-doing/core/features/attachments/permissions";
import { listTaskAttachments } from "@open-doing/core/features/attachments/service";
import { getTeamProjectBySlug, listTeamProjects } from "@open-doing/core/features/projects/service";
import { TeamTaskDetailClient } from "@/features/tasks/components/TeamTaskDetailClient";
import { listProjectMilestonesWithProgress } from "@open-doing/core/features/projects/service";
import {
  canAssignTask,
  canDeleteTask,
  canEditTask,
} from "@open-doing/core/features/tasks/permissions";
import { listTags } from "@open-doing/core/features/tags/service";
import { getTeamTaskDetail } from "@open-doing/core/features/tasks/service";
import { getMembership } from "@open-doing/core/features/teams/permissions";
import { getTeamBySlug, listMembers } from "@open-doing/core/features/teams/service";
import { teamProjectHref } from "@open-doing/core/lib/routes";
import { parseTaskOrigin, projectTasksBackHref, taskModuleBackHref } from "@/lib/task-origin";

interface TeamTaskDetailPageProps {
  /** Next 16：动态路由参数为 Promise，必须 await。 */
  params: Promise<{
    teamSlug: string;
    projectSlug: string;
    taskId: string;
  }>;
  /** `?from=tasks[&view=list&page&size]`：从任务模块进入时返回任务模块。 */
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * 团队任务详情页（J-5）。
 *
 * 团队不存在 / 非成员 / 项目不属于该团队 / 任务不存在或跨空间（个人任务、
 * 跨团队任务）一律 404，不泄露存在性。权限位在服务端按角色计算，
 * 交互下沉到 `TeamTaskDetailClient`。
 */
export default async function TeamTaskDetailPage({
  params,
  searchParams,
}: TeamTaskDetailPageProps) {
  const { teamSlug, projectSlug, taskId } = await params;
  const origin = parseTaskOrigin(await searchParams);

  const user = await requireUser();
  const t = await getTranslations("tasks");
  const team = await getTeamBySlug(teamSlug);
  if (!team) notFound();

  const membership = await getMembership(team.id, user.id);
  if (!membership) notFound();

  const projects = await listTeamProjects(team.id);

  const project = await getTeamProjectBySlug(team.id, projectSlug);
  if (!project) notFound();

  const task = await getTeamTaskDetail({
    teamId: team.id,
    taskId,
    actorId: user.id,
  });

  // 任务必须存在，且确实属于 URL 中的项目（防止同团队内跨项目拼地址）。
  if (!task || task.projectId !== project.id) notFound();

  const memberList = await listMembers(team.id);
  const assigneeOptions = memberList.map(({ user: member }) => ({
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
  const taskTagPool = (await listTags({ teamId: team.id })).filter(
    (tag) => tag.type === "task",
  );
  const milestoneOptions = (await listProjectMilestonesWithProgress(team.id, project.id)).map(
    (item) => ({ id: item.milestone.id, name: item.milestone.name }),
  );

  // 附件（可见性同任务）：上传 = 团队成员；删除 = owner / admin，
  // 「上传者本人」逐行由卡片按 viewerId 补判。
  const attachments = await listTaskAttachments(task.id, user.id);

  return (
    <TeamTaskDetailClient
      task={task}
      milestoneOptions={milestoneOptions}
      teamId={team.id}
      teamSlug={team.slug}
      projectOptions={projects.map(({ id, name, slug }) => ({ id, name, slug }))}
      backHref={
        origin.fromTasks
          ? taskModuleBackHref(team.slug, origin)
          : origin.fromProject
            ? projectTasksBackHref(teamProjectHref(team.slug, project.slug), origin)
            : teamProjectHref(team.slug, project.slug)
      }
      backLabel={origin.fromTasks ? t("backToTasks") : undefined}
      currentUserId={user.id}
      permissions={{
        canEdit: canEditTask(permissionInput),
        canDelete: canDeleteTask(permissionInput),
        canAssign: canAssignTask(permissionInput),
      }}
      assigneeOptions={assigneeOptions}
      tagPool={taskTagPool}
      attachmentsCard={{
        attachments,
        canUpload: canUploadAttachment(membership.role),
        canDelete: membership.role === "owner" || membership.role === "admin",
      }}
    />
  );
}
