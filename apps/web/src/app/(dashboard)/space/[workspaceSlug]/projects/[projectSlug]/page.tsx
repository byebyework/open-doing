import { PageContainer } from "@/components/ui/PageContainer";
import { displayName } from "@open-doing/types";
import { notFound } from "next/navigation";
import { getTranslations } from "next-intl/server";
import type { ReactNode } from "react";

import { PageHeader } from "@/components/ui/PageHeader";
import { TopbarBreadcrumb } from "@/components/layout/TopbarBreadcrumb";
import { requireWorkspaceAccess } from "@/features/workspaces/access";
import { DocumentsCard } from "@/features/documents/components/DocumentsCard";
import { listProjectDocuments } from "@open-doing/core/features/documents/service";
import {
  buildProjectProgressPercent,
  getWorkspaceProjectBySlug,
  listProjectMembers,
  listProjectMilestones,
  listProjectMilestonesWithProgress,
  listWorkspaceProjects,
} from "@open-doing/core/features/projects/service";
import { ProjectDetailLayout } from "@/features/projects/components/ProjectDetailLayout";
import { ProjectDetailTabs } from "@/features/projects/components/ProjectDetailTabs";
import { ProjectTimeline } from "@/features/projects/components/ProjectTimeline";
import { listProjectTimeline } from "@open-doing/core/features/projects/activities";
import { listProjectDependencies } from "@open-doing/core/features/projects/dependencies";
import { ProjectMilestonesPanel } from "@/features/projects/components/ProjectMilestonesPanel";
import { ProjectProgressPanel } from "@/features/projects/components/ProjectProgressPanel";
import { ProjectOverviewPanel } from "@/features/projects/components/ProjectOverviewPanel";
import { ProjectPropertiesPanel } from "@/features/projects/components/ProjectPropertiesPanel";
import { TeamProjectHeader } from "@/features/tasks/components/TeamProjectHeader";
import { listTags } from "@open-doing/core/features/tags/service";
import { listProjectTasks } from "@open-doing/core/features/tasks/service";
import { canCreateTask } from "@open-doing/core/features/tasks/permissions";
import { can } from "@open-doing/core/features/workspaces/permissions";
import { listMembers } from "@open-doing/core/features/workspaces/service";
import { SpaceTaskTable } from "@/features/kanban/components/SpaceTaskTable";
import {
  getOlderDoneWorkspaceTasks,
  getWorkspaceBoard,
} from "@open-doing/core/features/kanban/service";
import { sortTaskRows } from "@/features/kanban/sort-task-rows";
import { ProjectTasksList } from "@/features/projects/components/ProjectTasksList";
import { parseProjectTabFrom, parseProjectTaskFilters } from "@/lib/project-tab";
import { parseTaskPage, parseTaskPageSize } from "@/lib/task-origin";
import {
  moduleHref,
  workspaceTaskHref,
} from "@open-doing/core/lib/routes";
import { todayInShanghai } from "@open-doing/core/lib/today";

interface WorkspaceProjectPageProps {
  /** Next 16：动态路由参数为 Promise，必须 await。 */
  params: Promise<{ workspaceSlug: string; projectSlug: string }>;
  /** `?tab=` / `?view=` / `?page=` / `?size=` / 统计筛选：tab 外壳与任务 tab 解析。 */
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}

/**
 * 工作空间项目页（详情 tabs）：概览 / 任务 / 动态。
 *
 * 任务 tab 为纯列表（`taskOrigin="project"` 回跳契约与任务模块一致），
 * 状态/标签/优先级筛选经 `?status=&priority=&tag=` 往返保持；
 * 动态 tab 为活动 + 评论时间线（`listProjectTimeline`）。
 * 工作空间不存在、非成员、项目不属于该工作空间、guest 非白名单一律 404，
 * 不泄露存在性（服务层过滤）。页面保持 RSC：按 tab 取数，交互全部下沉到
 * `"use client"` 组件。
 */
export default async function WorkspaceProjectPage({
  params,
  searchParams,
}: WorkspaceProjectPageProps) {
  const { workspaceSlug, projectSlug } = await params;
  const sp = await searchParams;
  const tab = parseProjectTabFrom(sp);
  const tCommon = await getTranslations("common");
  const tNav = await getTranslations("nav");

  const { user, workspace, membership } = await requireWorkspaceAccess(
    workspaceSlug,
  );

  const project = await getWorkspaceProjectBySlug(
    workspace.id,
    projectSlug,
    user.id,
  );
  if (!project) notFound();

  const isGuest = membership.role === "guest";
  const canManageProjects = can(
    membership.role,
    "workspace:manage_projects",
  );
  const canCreateTasks = canCreateTask(membership.role);
  const [tasks, projectList, memberList, tagPool, dependencies] =
    await Promise.all([
      listProjectTasks({
        workspaceId: workspace.id,
        projectId: project.id,
        actorId: user.id,
      }),
      listWorkspaceProjects(workspace.id, user.id),
      // guest 只读：不加载工作空间成员名册，也不把它带进 client 面板 props。
      isGuest ? Promise.resolve([]) : listMembers(workspace.id),
      listTags({ workspaceId: workspace.id, viewerId: user.id }),
      listProjectDependencies(project.id, user.id),
    ]);
  // 类型分流：任务打标入口只列 task 标签，项目编辑弹层只列 project 标签。
  const [milestoneProgress, projectMembers] = await Promise.all([
    listProjectMilestonesWithProgress(workspace.id, project.id, user.id),
    listProjectMembers(workspace.id, project.id, user.id),
  ]);
  const milestoneOptionsByProject = Object.fromEntries(
    await Promise.all(
      projectList.map(
        async (item) =>
          [
            item.id,
            item.id === project.id
              ? milestoneProgress.map(({ milestone }) => ({
                  id: milestone.id,
                  name: milestone.name,
                }))
              : (
                  await listProjectMilestones(workspace.id, item.id, user.id)
                ).map(({ id, name }) => ({ id, name })),
          ] as const,
      ),
    ),
  );
  // 编辑弹层的成员池 = 工作空间名册（可添加未入项目的成员）；meta 行展示用项目当前成员
  const memberRoster = memberList.map((view) => ({
    id: view.user.id,
    name: displayName(view.user),
    image: null,
  }));
  const taskTagPool = tagPool.filter((tag) => tag.type === "task");
  const projectTagPool = tagPool.filter((tag) => tag.type === "project");
  // 文档卡片只属于概览 tab；tasks / activity tab 不取数。
  const documents =
    tab === "overview" ? await listProjectDocuments(project.id, user.id) : [];

  const projectOptions = projectList.map(({ id, name }) => ({ id, name }));
  const dependencyPool = projectList
    .map(({ id, name, slug, leadId }) => ({
      id,
      name,
      slug,
      mine: leadId === user.id,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));
  const members = memberList.map(({ user: member }) => ({
    id: member.id,
    name: displayName(member),
  }));
  const today = todayInShanghai();
  // 面板用项目快照：members 由 listProjectMembers 装载（getWorkspaceProjectBySlug 不带成员），
  // Properties 卡据此回显成员；否则保存刷新后回显未设置。
  const detailProject = { ...project, members: projectMembers };
  const space = { kind: "team" as const, teamId: workspace.id };
  const spacePath = `/space/${workspace.slug}`;

  // ---- 动态 tab：活动 + 评论时间线（最近 100 条，createdAt 倒序）----
  let activityTabContent: ReactNode = null;
  if (tab === "activity") {
    const timelineItems = await listProjectTimeline(project.id);
    activityTabContent = (
      <ProjectTimeline
        projectId={project.id}
        items={timelineItems}
        currentUserId={user.id}
      />
    );
  }

  // ---- 任务 tab：纯列表 + 状态/标签/优先级筛选（筛选值经 URL 往返保持）----
  let tasksTabContent: ReactNode = null;
  if (tab === "tasks") {
    const initialPage = parseTaskPage(sp.page) ?? undefined;
    const initialPageSize = parseTaskPageSize(sp.size) ?? undefined;
    const listFilters = parseProjectTaskFilters(sp);

    const [board, olderDone] = await Promise.all([
      getWorkspaceBoard(workspace.id, user.id, today, {
        projectId: project.id,
      }),
      getOlderDoneWorkspaceTasks(workspace.id, user.id, today, {
        projectId: project.id,
      }),
    ]);

    const allCards = [
      ...board.todo,
      ...board.inProgress,
      ...board.doneRecent,
      ...olderDone,
    ];
    const taskHrefs: Record<string, string> = Object.fromEntries(
      allCards.map((card) => [
        card.id,
        workspaceTaskHref(workspace.slug, card.id),
      ]),
    );
    const rows = sortTaskRows(allCards);

    tasksTabContent = (
      <ProjectTasksList
        initialFilters={listFilters}
        tagOptions={taskTagPool.map(({ id, name }) => ({ id, name }))}
        milestoneOptions={milestoneProgress.map(({ milestone }) => ({
          id: milestone.id,
          name: milestone.name,
        }))}
      >
        <SpaceTaskTable
          variant="team"
          rows={rows}
          today={today}
          taskHrefs={taskHrefs}
          teamId={workspace.id}
          teamSlug={workspace.slug}
          role={membership.role}
          actorId={user.id}
          taskOrigin="project"
          initialPage={initialPage}
          initialPageSize={initialPageSize}
        />
      </ProjectTasksList>
    );
  }

  return (
    <PageContainer>
      <TopbarBreadcrumb
        ariaLabel={tCommon("breadcrumb")}
        items={[
          { label: workspace.name },
          { label: tNav("projects"), href: moduleHref(workspace.slug, "projects") },
          { label: project.name },
        ]}
      />

      {/* 概览页 PageHeader 不带标题（title 显式 undefined）：概览面板内的项目名是唯一 h1。 */}
      <PageHeader
        title={undefined}
        actions={
          canCreateTasks ? (
            <TeamProjectHeader
              teamId={workspace.id}
              project={{
                id: project.id,
                name: project.name,
                description: project.description,
                startDate: project.startDate,
                endDate: project.endDate,
                priority: project.priority,
                status: project.status,
                leadId: project.leadId,
                memberIds: projectMembers.map((m) => m.id),
                tags: project.tags,
              }}
              projects={projectOptions}
              members={members}
              actorId={user.id}
              tagPool={taskTagPool}
              milestoneOptionsByProject={milestoneOptionsByProject}
            />
          ) : null
        }
      />

      <ProjectDetailLayout
        mainKey={tab}
        width={tab === "tasks" ? "data" : "reading"}
        tabs={<ProjectDetailTabs active={tab} />}
        sidebar={
          <>
            <ProjectPropertiesPanel
              project={detailProject}
              memberPool={memberRoster}
              canManage={canManageProjects}
              space={space}
              dependencies={dependencies}
              dependencyPool={dependencyPool}
              spacePath={spacePath}
            />
            <ProjectMilestonesPanel
              space={space}
              projectId={project.id}
              milestones={milestoneProgress.map((item) => item.milestone)}
              progress={Object.fromEntries(
                milestoneProgress.map((item) => [
                  item.milestone.id,
                  {
                    taskCount: item.taskCount,
                    doneCount: item.doneCount,
                    percent: item.percent,
                  },
                ]),
              )}
              canManage={canManageProjects}
            />
            <ProjectProgressPanel
              percent={buildProjectProgressPercent(tasks, today)}
            />
          </>
        }
      >
        <div>
          {tab === "tasks" ? (
            tasksTabContent
          ) : tab === "activity" ? (
            activityTabContent
          ) : (
            <>
              <ProjectOverviewPanel
                project={detailProject}
                milestones={milestoneProgress}
                projectTagPool={projectTagPool}
                displayLead={
                  projectMembers.find((m) => m.id === project.leadId) ?? null
                }
                canManage={canManageProjects}
                space={space}
                dependencies={dependencies}
                dependencyPool={dependencyPool}
                spacePath={spacePath}
              />
              <div className="mt-5">
                <DocumentsCard
                  documents={documents}
                  target={{ kind: "project", projectId: project.id }}
                  space={{
                    kind: "team",
                    teamId: workspace.id,
                    teamSlug: workspace.slug,
                  }}
                  canLink
                  viewerId={user.id}
                />
              </div>
            </>
          )}
        </div>
      </ProjectDetailLayout>
    </PageContainer>
  );
}
