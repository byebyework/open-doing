import { TopbarBreadcrumb } from "@/components/layout/TopbarBreadcrumb";
import { PageContainer } from "@/components/ui/PageContainer";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { CircleAlert, Clock, FolderKanban, Target } from "lucide-react";
import Link from "next/link";

import { EmptyState } from "@/components/ui/EmptyState";
import { HintBadge } from "@/components/ui/HintBadge";
import { PageHeader } from "@/components/ui/PageHeader";
import { Panel } from "@/components/ui/Panel";
import { ProgressBar } from "@/components/ui/ProgressBar";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { StatStrip, StatStripCell } from "@/components/ui/StatStrip";
import { StatusTag } from "@/components/ui/StatusTag";
import { requireUser } from "@/features/auth/session";
import { MemberLoadList } from "@/features/dashboard/team-overview/components/MemberLoadList";
import {
  HEALTH_COLOR_RULES,
  HEALTH_LABEL_KEYS,
  resolveProjectHealthLevel,
} from "@/features/dashboard/team-overview/constants";
import { MilestoneList } from "@/features/dashboard/team-dashboard/components/MilestoneList";
import {
  getWorkspaceAccessForUser,
  requireWorkspaceAccess,
} from "@/features/workspaces/access";
import { formatTaskDate } from "@/lib/date-display";
import { getWorkspaceOverview } from "@open-doing/core/features/dashboard/team-overview/service";
import { listWorkspaceProjects } from "@open-doing/core/features/projects/service";
import {
  moduleHref,
  workspaceProjectHref,
} from "@open-doing/core/lib/routes";
import { todayInShanghai } from "@open-doing/core/lib/today";

export async function generateMetadata(
  props: PageProps<"/space/[workspaceSlug]/dashboard">,
): Promise<Metadata> {
  const { workspaceSlug } = await props.params;
  const user = await requireUser();
  const t = await getTranslations("meta");
  const tNav = await getTranslations("nav");

  // 非成员不通过标题泄露工作空间名（页面本身也会 404）。
  const access = await getWorkspaceAccessForUser(workspaceSlug, user.id);
  if (!access) return { title: t("dashboardTitle") };

  return {
    title: t("teamModuleTitle", {
      team: access.workspace.name,
      module: await tNav("dashboard"),
    }),
  };
}

/**
 * 工作空间 Dashboard（统一工作空间）。
 *
 * 成员视图：工作空间概览（项目健康度 / 重要节点 / 成员负载）+ 当前工作空间
 * 的「我的任务」（未完成且指派给当前用户）。guest 视图：仅白名单项目列表，
 * 不加载成员负载与工作空间统计（spec §2.7）。非成员由布局与页面自身校验
 * 一律 404（不泄露存在性）。
 */
export default async function WorkspaceDashboardPage(
  props: PageProps<"/space/[workspaceSlug]/dashboard">,
) {
  const { workspaceSlug } = await props.params;
  const { user, workspace, membership } = await requireWorkspaceAccess(
    workspaceSlug,
  );
  const t = await getTranslations("dashboard");
  const tNav = await getTranslations("nav");
  const tCommon = await getTranslations("common");
  const today = todayInShanghai();

  if (membership.role === "guest") {
    const projects = await listWorkspaceProjects(workspace.id, user.id);

    return (
      <PageContainer width="admin">
        <TopbarBreadcrumb
          ariaLabel={tCommon("breadcrumb")}
          items={[{ label: workspace.name }, { label: tNav("dashboard") }]}
        />
        <PageHeader title={tNav("dashboard")} subtitle={t("guestSubtitle")} />

        <Panel className="mt-8 min-w-0 p-4 min-[861px]:p-5">
          <SectionHeading
            size="dashboard"
            title={t("guestProjectsTitle")}
          />
          {projects.length === 0 ? (
            <EmptyState
              title={t("emptyGuestProjectsTitle")}
              description={t("emptyGuestProjectsDescription")}
            />
          ) : (
            <ul className="flex flex-col gap-2">
              {projects.map((project) => (
                <li key={project.id} className="min-w-0">
                  <Link
                    href={workspaceProjectHref(workspace.slug, project.slug)}
                    className="-m-1 block min-w-0 rounded-lg p-1 hover:bg-[var(--surface-subtle)]"
                  >
                    <div className="truncate text-[13px] font-semibold text-[var(--ink-900)]">
                      {project.name}
                    </div>
                    {project.summary ? (
                      <div className="mt-0.5 truncate text-[12px] text-[var(--ink-400)]">
                        {project.summary}
                      </div>
                    ) : null}
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>
      </PageContainer>
    );
  }

  const overview = await getWorkspaceOverview({
    workspaceId: workspace.id,
    workspaceSlug: workspace.slug,
    viewerId: user.id,
    today,
  });
  const myTasks =
    overview.members
      .find((member) => member.userId === user.id)
      ?.tasks.filter((task) => task.status !== "done") ?? [];

  return (
    <PageContainer width="admin">
      <TopbarBreadcrumb
        ariaLabel={tCommon("breadcrumb")}
        items={[{ label: workspace.name }, { label: tNav("dashboard") }]}
      />
      <PageHeader title={tNav("dashboard")} subtitle={t("teamSubtitle")} />

      <StatStrip className="mt-8">
        <StatStripCell
          label={t("statProjects")}
          value={overview.stats.projectCount}
          hint={t("statProjectsHint")}
          icon={<FolderKanban />}
        />
        <StatStripCell
          label={t("statOverallProgress")}
          value={`${Math.round(overview.stats.avgProgress * 100)}%`}
          hint={t("statOverallProgressHint")}
          color="var(--purple-600)"
          icon={<Target />}
          tone="purple"
        />
        <StatStripCell
          label={t("statDueSoonTasks")}
          value={overview.stats.dueSoonCount}
          hint={t("statDueSoonTasksHint")}
          color="var(--warning-600)"
          icon={<Clock />}
          tone="warning"
        />
        <StatStripCell
          label={t("statOverdue")}
          value={overview.stats.overdueCount}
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
                      href={workspaceProjectHref(
                        workspace.slug,
                        project.projectSlug,
                      )}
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
          workspaceSlug={workspace.slug}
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
              href={moduleHref(workspace.slug, "tasks")}
              className="font-medium underline underline-offset-2"
            >
              {t("unassignedHintLink")}
            </Link>
            {t("unassignedHintTail")}
          </HintBadge>
        </div>
      </Panel>

      <Panel className="mt-12 min-w-0 p-4 min-[861px]:p-5">
        <SectionHeading
          size="dashboard"
          title={t("myTasksTitle")}
          actions={<span>{t("myTasksHint")}</span>}
        />
        {myTasks.length === 0 ? (
          <EmptyState
            title={t("emptyMyTasksTitle")}
            description={t("emptyMyTasksDescription")}
          />
        ) : (
          <ul className="flex flex-col gap-1">
            {myTasks.map((task) => (
              <li key={task.id} className="min-w-0">
                <Link
                  href={task.href}
                  className="-m-1 flex min-w-0 items-center gap-3 rounded-lg p-1 hover:bg-[var(--surface-subtle)]"
                >
                  <StatusTag status={task.status} />
                  <span className="min-w-0 flex-1 truncate text-[13px] font-medium text-[var(--ink-900)]">
                    {task.title}
                  </span>
                  {task.projectName ? (
                    <span className="hidden max-w-[180px] shrink-0 truncate text-[12px] text-[var(--ink-400)] sm:inline">
                      {task.projectName}
                    </span>
                  ) : null}
                  <span className="shrink-0 whitespace-nowrap text-[12px] text-[var(--ink-400)]">
                    {task.dueDate
                      ? t("dueLine", { date: formatTaskDate(task.dueDate) })
                      : t("noDueDate")}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </PageContainer>
  );
}
