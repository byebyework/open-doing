import { TopbarBreadcrumb } from "@/components/layout/TopbarBreadcrumb";
import { PageContainer } from "@/components/ui/PageContainer";
import { averageProjectProgress, displayName } from "@open-doing/types";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { requireUser } from "@/features/auth/session";
import { ProjectCreateDialog } from "@/features/projects/components/ProjectCreateDialog";
import {
  ProjectListTable,
  type ProjectListRow,
} from "@/features/projects/components/ProjectListTable";
import {
  getWorkspaceAccessForUser,
  requireWorkspaceAccess,
} from "@/features/workspaces/access";
import { getWorkspaceProjectListWithStats } from "@open-doing/core/features/projects/service";
import {
  listTags,
  tagsByProjectId,
} from "@open-doing/core/features/tags/service";
import { can } from "@open-doing/core/features/workspaces/permissions";
import { listMembers } from "@open-doing/core/features/workspaces/service";
import { workspaceProjectHref } from "@open-doing/core/lib/routes";
import { todayInShanghai } from "@open-doing/core/lib/today";
import { parseProjectListView } from "@/lib/project-list-view";

export async function generateMetadata(
  props: PageProps<"/space/[workspaceSlug]/projects">,
): Promise<Metadata> {
  const { workspaceSlug } = await props.params;
  const user = await requireUser();
  const t = await getTranslations("meta");
  const tNav = await getTranslations("nav");

  // 非成员不通过标题泄露工作空间名（页面本身也会 404）。
  const access = await getWorkspaceAccessForUser(workspaceSlug, user.id);
  if (!access) return { title: t("projectsTitle") };

  return {
    title: t("teamModuleTitle", {
      team: access.workspace.name,
      module: await tNav("projects"),
    }),
  };
}

/**
 * 工作空间项目列表（表格模式）。
 *
 * 权限：工作空间不存在或非成员一律 404（不泄露存在性）；guest 仅见白名单
 * 项目且只读；「新建项目」弹窗只对 owner/admin 渲染，与 action 层的服务端
 * 权限门槛一致。状态与进度百分数由 RSC 侧推导组装进行数据，筛选/搜索在
 * 客户端进行（spec 裁定）；工作空间整体进度为项目等权平均。
 */
export default async function WorkspaceProjectsPage(
  props: PageProps<"/space/[workspaceSlug]/projects">,
) {
  const { workspaceSlug } = await props.params;
  const searchParams = await props.searchParams;
  const t = await getTranslations("projects");
  const tNav = await getTranslations("nav");
  const tCommon = await getTranslations("common");
  const { user, workspace, membership } = await requireWorkspaceAccess(
    workspaceSlug,
  );

  const today = todayInShanghai();
  const list = await getWorkspaceProjectListWithStats(
    workspace.id,
    user.id,
    today,
  );
  const projectTagsMap = await tagsByProjectId(
    list.map((item) => item.project.id),
  );
  const overallPercent = Math.round(
    averageProjectProgress(list.map((item) => item.stats.progress)) * 100,
  );
  const canManageProjects = can(membership.role, "workspace:manage_projects");
  const [tagPool, memberViews] = canManageProjects
    ? await Promise.all([
        listTags({ workspaceId: workspace.id, viewerId: user.id }),
        listMembers(workspace.id),
      ])
    : [[], []];
  const projectTagPool = tagPool.filter((tag) => tag.type === "project");
  const memberPool = memberViews.map((view) => ({
    id: view.user.id,
    name: displayName(view.user),
    image: null,
  }));

  const dependencyPool = list
    .map(({ project }) => ({
      id: project.id,
      name: project.name,
      slug: project.slug,
      mine: project.leadId === user.id,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const rows: ProjectListRow[] = list.map((item) => ({
    id: item.project.id,
    name: item.project.name,
    summary: item.project.summary,
    description: item.project.description,
    href: workspaceProjectHref(workspace.slug, item.project.slug),
    priority: item.project.priority,
    tags: projectTagsMap.get(item.project.id) ?? [],
    status: item.project.status,
    lead: item.project.lead ?? null,
    members: item.project.members ?? [],
    progressPercent: Math.round(item.stats.progress * 100),
    milestoneCount: item.milestoneCount,
    startDate: item.project.startDate,
    endDate: item.project.endDate,
    createdAt: item.project.createdAt,
    taskCount: item.stats.taskCount,
    doneCount: item.stats.doneCount,
    overdueCount: item.stats.overdueCount,
  }));
  const initialView = parseProjectListView(
    searchParams,
    new Set(rows.flatMap((row) => row.tags.map((tag) => tag.id))),
  );

  return (
    <PageContainer data-testid="projects-list-page">
      <TopbarBreadcrumb
        ariaLabel={tCommon("breadcrumb")}
        items={[{ label: workspace.name }, { label: tNav("projects") }]}
      />
      <PageHeader
        title={
          <>
            {t("listTitle")}{" "}
            <span className="ml-2 align-middle text-[13px] font-normal text-[var(--color-text-muted)]">
              {t("headerBadge", { count: rows.length, percent: overallPercent })}
            </span>
          </>
        }
        subtitle={t("listSubtitleTeam")}
        actions={
          canManageProjects ? (
            <ProjectCreateDialog
              space={{ kind: "team", teamId: workspace.id }}
              projectTagPool={projectTagPool}
              memberPool={memberPool}
              dependencyPool={dependencyPool}
              testIdPrefix="team-project"
              triggerTestId="projects-new-team-button"
            />
          ) : null
        }
      />

      {rows.length === 0 ? (
        <div className="mt-6">
          <EmptyState title={t("listEmptyTitle")} description={t("listEmptyHint")} />
        </div>
      ) : (
        <div className="mt-6">
          <ProjectListTable
            rows={rows}
            space={{ kind: "team", teamId: workspace.id }}
            canManage={canManageProjects}
            today={today}
            initialView={initialView}
          />
        </div>
      )}
    </PageContainer>
  );
}
