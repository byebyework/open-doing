
import { TopbarBreadcrumb } from "@/components/layout/TopbarBreadcrumb";
import { PageContainer } from "@/components/ui/PageContainer";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { averageProjectProgress } from "@open-doing/types";

import { EmptyState } from "@/components/ui/EmptyState";
import { PageHeader } from "@/components/ui/PageHeader";
import { requireUser } from "@/features/auth/session";
import { NewPersonalProjectButton } from "@/features/personal/projects/components/NewPersonalProjectButton";
import { getPersonalProjectListWithStats } from "@open-doing/core/features/personal/projects/service";
import {
  ProjectListTable,
  type ProjectListRow,
} from "@/features/projects/components/ProjectListTable";
import { listTags, tagsByProjectId } from "@open-doing/core/features/tags/service";
import { personalProjectHref } from "@open-doing/core/lib/routes";
import { todayInShanghai } from "@open-doing/core/lib/today";
import { parseProjectListView } from "@/lib/project-list-view";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");
  return { title: t("projectsTitle") };
}

/**
 * 个人空间项目列表（表格模式，与团队列表同构）。
 *
 * 数据只按当前用户过滤（service 内保证）；新建入口为列表页弹窗
 * （`NewPersonalProjectButton`）。状态与进度百分数由 RSC 侧推导组装，
 * 筛选/搜索在客户端进行。
 */
export default async function PersonalProjectsPage(
  props: PageProps<"/space/personal/projects">,
) {
  const searchParams = await props.searchParams;
  const t = await getTranslations("projects");
  const tNav = await getTranslations("nav");
  const tCommon = await getTranslations("common");
  const user = await requireUser();

  const today = todayInShanghai();
  const [list, projectTagPool] = await Promise.all([
    getPersonalProjectListWithStats(user.id, today),
    listTags({ ownerId: user.id }).then((tags) =>
      tags.filter((tag) => tag.type === "project"),
    ),
  ]);
  const projectTagsMap = await tagsByProjectId(list.map((item) => item.project.id));

  const dependencyPool = list
    .map(({ project }) => ({
      id: project.id,
      name: project.name,
      slug: project.slug,
      mine: true,
    }))
    .sort((a, b) => a.name.localeCompare(b.name));

  const rows: ProjectListRow[] = list.map((item) => ({
    id: item.project.id,
    name: item.project.name,
    summary: item.project.summary,
    description: item.project.description,
    href: personalProjectHref(item.project.slug),
    priority: item.project.priority,
    tags: projectTagsMap.get(item.project.id) ?? [],
    status: item.project.status,
    lead: null,
    members: [],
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
        items={[{ label: tNav("personalSpace") }, { label: tNav("projects") }]}
      />
      <PageHeader
        title={
          <>
            {t("listTitle")}{" "}
            <span className="ml-2 align-middle text-[13px] font-normal text-[var(--color-text-muted)]">
              {t("headerBadge", {
                count: rows.length,
                percent: Math.round(
                  averageProjectProgress(
                    list.map((item) => item.stats.progress),
                  ) * 100,
                ),
              })}
            </span>
          </>
        }
        subtitle={t("listSubtitlePersonal")}
        actions={
          <NewPersonalProjectButton
            projectTagPool={projectTagPool}
            dependencyPool={dependencyPool}
          />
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
            space={{ kind: "personal" }}
            canManage
            today={today}
            initialView={initialView}
          />
        </div>
      )}
    </PageContainer>
  );
}
