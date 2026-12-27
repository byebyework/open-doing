import { TopbarBreadcrumb } from "@/components/layout/TopbarBreadcrumb";
import { PageContainer } from "@/components/ui/PageContainer";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { PageHeader } from "@/components/ui/PageHeader";
import { requireUser } from "@/features/auth/session";
import { KanbanStatStrip } from "@/features/kanban/components/KanbanStatStrip";
import { SpaceGantt } from "@/features/kanban/components/SpaceGantt";
import { SpaceKanban } from "@/features/kanban/components/SpaceKanban";
import { PersonalKanbanNewTaskButton } from "@/features/kanban/components/PersonalKanbanNewTaskButton";
import { SpaceTaskTable } from "@/features/kanban/components/SpaceTaskTable";
import { sortTaskRows } from "@/features/kanban/sort-task-rows";
import { TasksViewTabs } from "@/features/kanban/components/TasksViewTabs";
import {
  getOlderDonePersonalTasks,
  getPersonalKanbanStats,
  getPersonalSpaceBoard,
} from "@open-doing/core/features/kanban/service";
import { parseStatFilterParams } from "@/features/kanban/stat-filter";
import { listPersonalProjectMilestones, listPersonalProjects } from "@open-doing/core/features/personal/projects/service";
import { listTags } from "@open-doing/core/features/tags/service";
import { moduleHref, personalTaskHref } from "@open-doing/core/lib/routes";
import { parseTaskPage, parseTaskPageSize } from "@/lib/task-origin";
import { todayInShanghai } from "@open-doing/core/lib/today";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");

  return { title: t("tasksTitle") };
}

/**
 * 个人空间任务（v1.1 M2，原 Kanban 模块改名）。
 *
 * RSC 取数：`?project={slug}` 命中本人项目时服务端过滤三列与 done 计数；
 * 未知 / 他人 slug 静默回退为全部（不 500、不报错）。筛选状态写回 URL 的
 * 交互下沉到 client 筛选条；看板组件只消费过滤后的数据。
 */
export default async function PersonalTasksPage(
  props: PageProps<"/space/personal/tasks">,
) {
  const t = await getTranslations("kanban");
  const tNav = await getTranslations("nav");
  const tCommon = await getTranslations("common");
  const user = await requireUser();
  const today = todayInShanghai();
  const {
    project: projectParam,
    view: viewParam,
    page: pageParam,
    size: sizeParam,
    ...statParams
  } = await props.searchParams;
  const requestedSlug = Array.isArray(projectParam)
    ? projectParam[0]
    : projectParam;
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

  // 筛选条件依赖项目列表（slug → id），故先取项目再取看板。
  const projects = await listPersonalProjects(user.id);
  const activeProject = projects.find(
    (project) => project.slug === requestedSlug,
  );
  const milestoneOptionsByProject = Object.fromEntries(
    await Promise.all(
      projects.map(
        async (project) =>
          [
            project.id,
            (await listPersonalProjectMilestones(user.id, project.id)).map(
              ({ id, name }) => ({ id, name }),
            ),
          ] as const,
      ),
    ),
  );
  // 里程碑筛选选项：仅项目上下文（方案 A）；未选项目传空 → 下拉不渲染。
  const milestoneOptions = activeProject
    ? (milestoneOptionsByProject[activeProject.id] ?? [])
    : [];

  const filter = {
    ...(activeProject ? { projectId: activeProject.id } : {}),
    ...statFilter,
  };
  // 卡片、统计与列表的窗口外已完成共用同一组筛选谓词（统计带数字与看板内容不叉）。
  const [board, stats, olderDone, tagPool] = await Promise.all([
    getPersonalSpaceBoard(user.id, today, filter),
    getPersonalKanbanStats(user.id, today, filter),
    getOlderDonePersonalTasks(user.id, today, filter),
    listTags({ ownerId: user.id }),
  ]);
  const taskTagOptions = tagPool
    .filter((tag) => tag.type === "task")
    .map(({ id, name }) => ({ id, name }));

  const allCards = [
    ...board.todo,
    ...board.inProgress,
    ...board.doneRecent,
    ...olderDone,
  ];
  const taskHrefs = Object.fromEntries(
    allCards.map((card) => [card.id, personalTaskHref(card.id)]),
  );
  // 列表视图行 = 三列卡片 + 窗口外已完成，默认排序由 sortTaskRows 统一口径。
  const rows = sortTaskRows(allCards);

  return (
    <PageContainer>
      <TopbarBreadcrumb
        ariaLabel={tCommon("breadcrumb")}
        items={[{ label: tNav("personalSpace") }, { label: tNav("tasks") }]}
      />
      <PageHeader
        title={tNav("tasks")}
        subtitle={t("personalSubtitle")}
        actions={
          <PersonalKanbanNewTaskButton
            projects={projects.map(({ id, name }) => ({ id, name }))}
            defaultProjectId={activeProject?.id}
            tagPool={tagPool.filter((tag) => tag.type === "task")}
            milestoneOptionsByProject={milestoneOptionsByProject}
          />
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
        basePath={moduleHref("personal", "tasks")}
        preserveParams={
          activeProject ? { project: activeProject.slug } : {}
        }
      />

      <div className="mt-6">
        <TasksViewTabs
          initialView={initialView}
          projects={projects}
          tagOptions={taskTagOptions}
          milestoneOptions={milestoneOptions}
          board={
            <SpaceKanban
              variant="personal"
              board={board}
              projects={projects}
              today={today}
              taskHrefs={taskHrefs}
              expandFilter={
                activeProject ? { projectSlug: activeProject.slug } : undefined
              }
              taskOrigin="tasks"
            />
          }
          list={
            <SpaceTaskTable
              variant="personal"
              rows={rows}
              today={today}
              taskHrefs={taskHrefs}
              taskOrigin="tasks"
              initialPage={initialPage}
              initialPageSize={initialPageSize}
            />
          }
          gantt={
            <SpaceGantt
              variant="personal"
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
