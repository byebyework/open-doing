import { TopbarBreadcrumb } from "@/components/layout/TopbarBreadcrumb";
import { PageContainer } from "@/components/ui/PageContainer";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { CircleAlert, Clock, FolderKanban, Target } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";

import { EmptyState } from "@/components/ui/EmptyState";
import { HintBadge } from "@/components/ui/HintBadge";
import { PageHeader } from "@/components/ui/PageHeader";
import { ProgressBar } from "@/components/ui/ProgressBar";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { Panel } from "@/components/ui/Panel";
import { StatStrip, StatStripCell } from "@/components/ui/StatStrip";
import { requireUser } from "@/features/auth/session";
import { MemberLoadList } from "@/features/dashboard/team-overview/components/MemberLoadList";
import {
  HEALTH_COLOR_RULES,
  HEALTH_LABEL_KEYS,
  resolveProjectHealthLevel,
} from "@/features/dashboard/team-overview/constants";
import { getTeamOverview } from "@open-doing/core/features/dashboard/team-overview/service";
import { MilestoneList } from "@/features/dashboard/team-dashboard/components/MilestoneList";
import { getMembership } from "@open-doing/core/features/teams/permissions";
import { getTeamBySlug } from "@open-doing/core/features/teams/service";
import { moduleHref, teamProjectHref } from "@open-doing/core/lib/routes";
import { todayInShanghai } from "@open-doing/core/lib/today";

export async function generateMetadata(
  props: PageProps<"/space/[teamSlug]/dashboard">,
): Promise<Metadata> {
  const { teamSlug } = await props.params;
  const user = await requireUser();
  const t = await getTranslations("meta");
  const tNav = await getTranslations("nav");

  // 非成员不通过标题泄露团队名（页面本身也会 404）。
  const team = await getTeamBySlug(teamSlug);
  const membership = team ? await getMembership(team.id, user.id) : null;
  if (!team || !membership) return { title: t("dashboardTitle") };

  return { title: t("teamModuleTitle", { team: team.name, module: await tNav("dashboard") }) };
}

/**
 * 团队 Dashboard（D-2/D-3）。
 *
 * 所有成员可进：团队不存在或非成员一律 404（与设置页一致，不泄露存在性）。
 * 页面保持只读：项目健康度 + 重要节点双栏，下方成员负载；
 * 未指派任务只保留一行 info callout，完整列表与指派引导在 Kanban。
 * 成员负载的行内下钻是唯一交互，下沉到 client 组件。
 */
export default async function TeamDashboardPage(
  props: PageProps<"/space/[teamSlug]/dashboard">,
) {
  const { teamSlug } = await props.params;
  const user = await requireUser();

  // 团队不存在或非成员一律 404，不泄露存在性。
  const team = await getTeamBySlug(teamSlug);
  const membership = team ? await getMembership(team.id, user.id) : null;
  if (!team || !membership) notFound();

  const t = await getTranslations("dashboard");
  const tNav = await getTranslations("nav");
  const tCommon = await getTranslations("common");
  const today = todayInShanghai();
  const overview = await getTeamOverview({
    teamId: team.id,
    teamSlug: team.slug,
    today,
  });

  return (
    <PageContainer width="admin">
      <TopbarBreadcrumb
        ariaLabel={tCommon("breadcrumb")}
        items={[{ label: team.name }, { label: tNav("dashboard") }]}
      />
      <PageHeader title={tNav("dashboard")} subtitle={t("teamSubtitle")} />

      <StatStrip className="mt-8">
        <StatStripCell
          label={t("statProjects")}
          value={overview.teamStats.projectCount}
          hint={t("statProjectsHint")}
          icon={<FolderKanban />}
        />
        <StatStripCell
          label={t("statOverallProgress")}
          value={`${Math.round(overview.teamStats.avgProgress * 100)}%`}
          hint={t("statOverallProgressHint")}
          color="var(--purple-600)"
          icon={<Target />}
          tone="purple"
        />
        <StatStripCell
          label={t("statDueSoonTasks")}
          value={overview.teamStats.dueSoonCount}
          hint={t("statDueSoonTasksHint")}
          color="var(--warning-600)"
          icon={<Clock />}
          tone="warning"
        />
        <StatStripCell
          label={t("statOverdue")}
          value={overview.teamStats.overdueCount}
          hint={t("statOverdueTasksHint")}
          color="var(--status-overdue)"
          icon={<CircleAlert />}
          tone="overdue"
        />
      </StatStrip>

      <div className="mt-8 grid min-w-0 grid-cols-1 gap-10 min-[861px]:grid-cols-2 min-[861px]:gap-x-12 min-[861px]:gap-y-12">
        <Panel className="min-w-0 p-4 min-[861px]:p-5">
          <SectionHeading
            size="dashboard"
            title={t("healthTitle")}
            actions={<span>{t("healthHint")}</span>}
          />

          {overview.projects.length === 0 ? (
            <EmptyState
              title={t("emptyProjectsTitle")}
              description={t("emptyProjectsDescription")}
            />
          ) : (
            <ul className="flex flex-col gap-2">
              {overview.projects.map((project) => {
                const level = resolveProjectHealthLevel(
                  project.hasOverdue,
                  project.hasDueSoon,
                );
                const rule = HEALTH_COLOR_RULES[level];
                const percent = Math.round(project.progress * 100);

                return (
                  <li key={project.projectId} className="min-w-0">
                    <Link
                      href={teamProjectHref(team.slug, project.projectSlug)}
                      className="-m-1 block min-w-0 rounded-lg p-1 hover:bg-[var(--surface-subtle)]"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <div className="min-w-0 flex-1">
                          <div className="truncate text-[13px] font-semibold text-[var(--ink-900)]">
                            {project.projectName}
                          </div>
                          <div className="mt-0.5 text-[12px] text-[var(--ink-400)]">
                            {t("taskCount", { count: project.taskCount })}
                          </div>
                        </div>
                        <span
                          className="shrink-0 whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium"
                          style={{
                            color: rule.color,
                            background: rule.background,
                          }}
                        >
                          {t(HEALTH_LABEL_KEYS[level])}
                        </span>
                        <span
                          className="w-10 shrink-0 text-right text-[13px] font-semibold"
                          style={{ color: rule.color }}
                        >
                          {percent}%
                        </span>
                      </div>
                      <div className="mt-2">
                        <ProgressBar value={project.progress} />
                      </div>
                    </Link>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>

        <MilestoneList
          teamSlug={team.slug}
          tasks={overview.milestoneTasks}
          today={today}
        />
      </div>

      <Panel className="mt-12 min-w-0 p-4 min-[861px]:p-5">
        <SectionHeading
          size="dashboard"
          title={t("memberLoadTitle")}
          actions={<span>{t("memberLoadHint")}</span>}
        />
        <MemberLoadList members={overview.members} today={today} />

        {/* 未指派信息块收敛为 ⓘ 徽章：触发摘要保留实时计数，
            完整说明与 Kanban 跳转留在弹层。 */}
        <div className="mt-6 flex justify-end">
          <HintBadge
            ariaLabel={t("unassignedHintAria")}
            summary={t("unassignedHintSummary", {
              count: overview.unassigned.length,
            })}
            title={t("unassignedHintTitle")}
          >
            {t("unassignedHintLead")}
            <Link
              href={moduleHref(team.slug, "tasks")}
              className="font-medium underline underline-offset-2"
            >
              {t("unassignedHintLink")}
            </Link>
            {t("unassignedHintTail")}
          </HintBadge>
        </div>
      </Panel>
    </PageContainer>
  );
}
