import { TopbarBreadcrumb } from "@/components/layout/TopbarBreadcrumb";
import { PageContainer } from "@/components/ui/PageContainer";
import type { Metadata } from "next";
import { aggregateProjectProgress, displayName } from "@open-doing/types";
import { getTranslations } from "next-intl/server";

import { PageHeader } from "@/components/ui/PageHeader";
import { requireUser } from "@/features/auth/session";
import { KanbanStatStrip } from "@/features/kanban/components/KanbanStatStrip";
import { SpaceGantt } from "@/features/kanban/components/SpaceGantt";
import { SpaceKanban } from "@/features/kanban/components/SpaceKanban";
import { SpaceKanbanFilterBar } from "@/features/kanban/components/SpaceKanbanFilterBar";
import { SpaceTaskTable } from "@/features/kanban/components/SpaceTaskTable";
import { sortTaskRows } from "@/features/kanban/sort-task-rows";
import { TasksViewTabs } from "@/features/kanban/components/TasksViewTabs";
import { TeamTasksNewTaskButton } from "@/features/kanban/components/TeamTasksNewTaskButton";
import {
  getOlderDoneWorkspaceTasks,
  getWorkspaceBoard,
  getWorkspaceKanbanProjectProgress,
  getWorkspaceKanbanStats,
} from "@open-doing/core/features/kanban/service";
import { parseStatFilterParams } from "@/features/kanban/stat-filter";
import {
  listProjectMilestones,
  listWorkspaceProjects,
} from "@open-doing/core/features/projects/service";
import { listTags } from "@open-doing/core/features/tags/service";
import { canCreateTask } from "@open-doing/core/features/tasks/permissions";
import { listMembers } from "@open-doing/core/features/workspaces/service";
import {
  getWorkspaceAccessForUser,
  requireWorkspaceAccess,
} from "@/features/workspaces/access";
import { moduleHref, workspaceTaskHref } from "@open-doing/core/lib/routes";
import { parseTaskPage, parseTaskPageSize } from "@/lib/task-origin";
import { todayInShanghai } from "@open-doing/core/lib/today";

export async function generateMetadata(
  props: PageProps<"/space/[workspaceSlug]/tasks">,
): Promise<Metadata> {
  const { workspaceSlug } = await props.params;
  const user = await requireUser();
  const t = await getTranslations("meta");
  const tNav = await getTranslations("nav");

  // 非成员不通过标题泄露工作空间名（页面本身也会 404）。
  const access = await getWorkspaceAccessForUser(workspaceSlug, user.id);
  if (!access) return { title: t("tasksTitle") };

  return {
    title: t("teamModuleTitle", {
      team: access.workspace.name,
      module: await tNav("tasks"),
    }),
  };
}

/**
 * 工作空间任务（看板 / 列表 / 甘特）。
 *
 * 权限：工作空间不存在或非成员一律 404（不泄露存在性）；guest 仅见白名单
 * 项目任务且只读（不能新建）。筛选：`?project={slug}` +
 * `?assignee=unassigned` 由 RSC 解析成 projectId / boolean 后服务端过滤三列与
 * done 计数；无效 slug 静默忽略。URL 写回由 client 筛选条负责。
 */
export default async function WorkspaceTasksPage(
  props: PageProps<"/space/[workspaceSlug]/tasks">,
) {
  const { workspaceSlug } = await props.params;
  const {
    project: projectParam,
    assignee: assigneeParam,
    view: viewParam,
    page: pageParam,
    size: sizeParam,
    ...statParams
  } = await props.searchParams;
  const requestedSlug = Array.isArray(projectParam)
    ? projectParam[0]
    : projectParam;
  const assigneeValue = Array.isArray(assigneeParam)
    ? assigneeParam[0]
    : assigneeParam;
  // 三视图：`?view=list` 即列表、`?view=gantt` 即甘特图，无 view（含非法值）回归看板默认。
  const requestedView = Array.isArray(viewParam) ? viewParam[0] : viewParam;
  const initialView =
    requestedView === "gantt"
      ? "gantt"
      : requestedView === "list"
        ? "list"
        : "board";
  // 列表分页：详情页「← 返回任务」带回 `?page` / `?size`，非法值静默回默认。
  const initialPage = parseTaskPage(pageParam) ?? undefined;
  const initialPageSize = parseTaskPageSize(sizeParam) ?? undefined;
  const statFilter = parseStatFilterParams(statParams);

  const t = await getTranslations("kanban");
  const tNav = await getTranslations("nav");
  const tCommon = await getTranslations("common");
  const { user, workspace, membership } = await requireWorkspaceAccess(
    workspaceSlug,
  );

  const today = todayInShanghai();
  const projects = await listWorkspaceProjects(workspace.id, user.id);
  const activeProject = projects.find(
    (project) => project.slug === requestedSlug,
  );
  const milestoneOptionsByProject = Object.fromEntries(
    await Promise.all(
      projects.map(
        async (project) =>
          [
            project.id,
            (
              await listProjectMilestones(workspace.id, project.id, user.id)
            ).map(({ id, name }) => ({ id, name })),
          ] as const,
      ),
    ),
  );
  // 里程碑筛选选项：仅项目上下文（方案 A）；未选项目传空 → 下拉不渲染。
  const milestoneOptions = activeProject
    ? (milestoneOptionsByProject[activeProject.id] ?? [])
    : [];
  const unassignedOnly = assigneeValue === "unassigned";

  const filter = {
    ...(activeProject ? { projectId: activeProject.id } : {}),
    unassignedOnly,
    ...statFilter,
  };
  // 卡片、统计、列表的窗口外已完成与项目进度共用同一组筛选谓词
  // （统计带数字与看板内容不叉）；成员 / 标签池供页头新建任务弹窗。
  const [board, stats, progressEntries, olderDone, memberList, tagPool] =
    await Promise.all([
      getWorkspaceBoard(workspace.id, user.id, today, filter),
      getWorkspaceKanbanStats(workspace.id, user.id, today, filter),
      getWorkspaceKanbanProjectProgress(workspace.id, user.id, today),
      getOlderDoneWorkspaceTasks(workspace.id, user.id, today, filter),
      listMembers(workspace.id),
      listTags({ workspaceId: workspace.id, viewerId: user.id }),
    ]);
  // 类型分流：任务打标入口只列 task 标签（先例项目页）。
  const taskTagPool = tagPool.filter((tag) => tag.type === "task");

  // 项目筛选下拉的 `· NN%`：slug → 进度 + 全部项目的简单平均。
  const progressBySlug = new Map(
    projects.map((project) => {
      const entry = progressEntries.find(
        (item) => item.projectId === project.id,
      );
      return [project.slug, entry?.progress ?? 0];
    }),
  );
  const allProjectsProgress = aggregateProjectProgress(
    progressEntries.map((entry) => entry.progress),
    progressEntries.length,
  );

  // 任务详情统一走 /space/{workspaceSlug}/tasks/{taskId}。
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
  // 列表视图行 = 三列卡片 + 窗口外已完成。
  const rows = sortTaskRows(allCards);

  // 展开「更早」时沿用当前 URL 筛选（无筛选则不传）。
  const expandFilter =
    activeProject || unassignedOnly
      ? {
          ...(activeProject ? { projectSlug: activeProject.slug } : {}),
          ...(unassignedOnly ? { unassignedOnly: true } : {}),
        }
      : undefined;

  return (
    <PageContainer>
      <TopbarBreadcrumb
        ariaLabel={tCommon("breadcrumb")}
        items={[{ label: workspace.name }, { label: tNav("tasks") }]}
      />
      <PageHeader
        title={tNav("tasks")}
        subtitle={t("teamSubtitle")}
        actions={
          /* 新建任务对 owner/admin/member 开放，guest 只读；service 层再做权限裁决。 */
          canCreateTask(membership.role) ? (
            <TeamTasksNewTaskButton
              teamId={workspace.id}
              projects={projects.map(({ id, name }) => ({ id, name }))}
              defaultProjectId={activeProject?.id ?? null}
              members={memberList.map(({ user: member }) => ({
                id: member.id,
                name: displayName(member),
              }))}
              defaultAssigneeId={user.id}
              tagPool={taskTagPool}
              milestoneOptionsByProject={milestoneOptionsByProject}
            />
          ) : null
        }
      />

      <KanbanStatStrip
        stats={stats}
        today={today}
        active={{
          status: statFilter.status,
          overdue: statFilter.overdueOnly,
          dueSoon: statFilter.dueSoonOnly,
        }}
        basePath={moduleHref(workspace.slug, "tasks")}
        preserveParams={{
          ...(activeProject ? { project: activeProject.slug } : {}),
          ...(unassignedOnly ? { assignee: "unassigned" } : {}),
        }}
      />

      <div className="mt-6">
        <TasksViewTabs
          initialView={initialView}
          secondaryToolbar={
            <SpaceKanbanFilterBar
              basePath={moduleHref(workspace.slug, "tasks")}
              unassignedOnly={unassignedOnly}
            />
          }
          projects={projects}
          tagOptions={taskTagPool.map(({ id, name }) => ({ id, name }))}
          milestoneOptions={milestoneOptions}
          projectProgress={Object.fromEntries(progressBySlug)}
          allProjectsProgress={allProjectsProgress}
          board={
            <SpaceKanban
              variant="team"
              board={board}
              projects={projects}
              today={today}
              teamId={workspace.id}
              teamSlug={workspace.slug}
              role={membership.role}
              actorId={user.id}
              taskHrefs={taskHrefs}
              expandFilter={expandFilter}
              taskOrigin="tasks"
            />
          }
          list={
            <SpaceTaskTable
              variant="team"
              rows={rows}
              today={today}
              taskHrefs={taskHrefs}
              teamId={workspace.id}
              teamSlug={workspace.slug}
              role={membership.role}
              actorId={user.id}
              taskOrigin="tasks"
              initialPage={initialPage}
              initialPageSize={initialPageSize}
            />
          }
          gantt={
            <SpaceGantt
              variant="team"
              rows={rows}
              today={today}
              taskHrefs={taskHrefs}
              taskOrigin="tasks"
            />
          }
        />
      </div>
    </PageContainer>
  );
}
