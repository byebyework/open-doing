import { displayName } from "@open-doing/types";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";

import { requireUser } from "@/features/auth/session";
import { listTags } from "@open-doing/core/features/tags/service";
import { moduleHref, personalProjectHref } from "@open-doing/core/lib/routes";
import { parseTaskOrigin, projectTasksBackHref, taskModuleBackHref } from "@/lib/task-origin";
import { listPersonalProjects, listPersonalProjectMilestones } from "@open-doing/core/features/personal/projects/service";
import { TaskDetailClient } from "@/features/personal/tasks/components/TaskDetailClient";
import { getPersonalTaskDetail } from "@open-doing/core/features/personal/tasks/service";
import { listTaskAttachments } from "@open-doing/core/features/task-attachments/service";

interface PersonalTaskDetailPageProps {
  /** Next 16：动态路由参数为 Promise，必须 await。 */
  params: Promise<{ taskId: string }>;
  /** `?from=tasks[&view=list&page&size]`：从任务模块进入时返回任务模块。 */
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * 个人任务详情页（P-4）。
 *
 * 页面保持 RSC：`requireUser()` 后按归属读取详情；不存在 / 非本人 /
 * 非法 ID 一律 404，不泄露任务是否存在。交互全部下沉到 client 包装件。
 */
export default async function PersonalTaskDetailPage({
  params,
  searchParams,
}: PersonalTaskDetailPageProps) {
  const { taskId } = await params;
  const origin = parseTaskOrigin(await searchParams);

  const user = await requireUser();
  const t = await getTranslations("tasks");
  const tNav = await getTranslations("nav");
  const tCommon = await getTranslations("common");
  const task = await getPersonalTaskDetail(user.id, taskId);

  if (!task) notFound();

  const attachments = await listTaskAttachments(task.id, user.id);

  const projects = await listPersonalProjects(user.id);

  const project = task.projectId
    ? projects.find((item) => item.id === task.projectId)
    : undefined;

  // 返回地址：任务模块来源回到任务列表同一页；否则回所属个人项目页，
  // 不属于项目时回到「我的任务」。
  let backHref = project
    ? personalProjectHref(project.slug)
    : moduleHref("personal", "tasks");
  let backLabel = project ? t("backToProject") : t("backToMyTasks");
  if (origin.fromTasks) {
    backHref = taskModuleBackHref("personal", origin);
    backLabel = t("backToTasks");
  } else if (project && origin.fromProject) {
    // 项目详情任务 tab 来源：回到 ?tab=tasks 同视图；否则回项目概览。
    backHref = projectTasksBackHref(personalProjectHref(project.slug), origin);
  }

  const breadcrumbItems = origin.fromTasks
    ? [
        { label: tNav("personalSpace") },
        { label: tNav("tasks"), href: backHref },
        { label: task.title },
      ]
    : project
      ? [
          { label: tNav("personalSpace") },
          { label: tNav("projects"), href: moduleHref("personal", "projects") },
          { label: project.name, href: backHref },
          { label: task.title },
        ]
      : [
          { label: tNav("personalSpace") },
          { label: tNav("tasks"), href: moduleHref("personal", "tasks") },
          { label: task.title },
        ];

  // 任务打标只接受 task 类型标签。
  const taskTagPool = (await listTags({ ownerId: user.id })).filter(
    (tag) => tag.type === "task",
  );

  const milestoneOptionsByProject = Object.fromEntries(
    await Promise.all(
      projects.map(
        async (item) =>
          [
            item.id,
            (await listPersonalProjectMilestones(user.id, item.id)).map(
              ({ id, name }) => ({ id, name }),
            ),
          ] as const,
      ),
    ),
  );
  const milestoneOptions = task.projectId
    ? (milestoneOptionsByProject[task.projectId] ?? [])
    : [];
  return (
    <TaskDetailClient
      task={{ ...task, creatorName: displayName(user) }}
      milestoneOptions={milestoneOptions}
      milestoneOptionsByProject={milestoneOptionsByProject}
      projectOptions={projects.map(({ id, name, slug }) => ({ id, name, slug }))}
      backHref={backHref}
      backLabel={backLabel}
      breadcrumbItems={breadcrumbItems}
      breadcrumbAriaLabel={tCommon("breadcrumb")}
      currentUserId={user.id}
      tagPool={taskTagPool}
      attachments={attachments}
    />
  );
}
