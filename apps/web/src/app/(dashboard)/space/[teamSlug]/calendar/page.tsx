import { TopbarBreadcrumb } from "@/components/layout/TopbarBreadcrumb";
import { PageContainer } from "@/components/ui/PageContainer";
import type { Metadata } from "next";
import { displayName } from "@open-doing/types";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";

import { PageHeader } from "@/components/ui/PageHeader";
import { requireUser } from "@/features/auth/session";
import { listTags } from "@open-doing/core/features/tags/service";
import { SpaceCalendar } from "@/features/calendar/components/SpaceCalendar";
import { getTeamSpaceCalendar } from "@/features/calendar/service";
import { listTeamProjectMilestones, listTeamProjects } from "@open-doing/core/features/projects/service";
import { getMembership } from "@open-doing/core/features/teams/permissions";
import { getTeamBySlug, listMembers } from "@open-doing/core/features/teams/service";
import { moduleHref, teamTaskHref } from "@open-doing/core/lib/routes";
import { todayInShanghai } from "@open-doing/core/lib/today";

export async function generateMetadata(
  props: PageProps<"/space/[teamSlug]/calendar">,
): Promise<Metadata> {
  const { teamSlug } = await props.params;
  const user = await requireUser();
  const t = await getTranslations("meta");
  const tNav = await getTranslations("nav");

  // 非成员不通过标题泄露团队名（页面本身也会 404）。
  const team = await getTeamBySlug(teamSlug);
  const membership = team ? await getMembership(team.id, user.id) : null;
  if (!team || !membership) return { title: t("calendarTitle") };

  return { title: t("teamModuleTitle", { team: team.name, module: await tNav("calendar") }) };
}

/** `?month=YYYY-MM` 合法格式（月份段 01–12）；其余一律回退当前月。 */
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * 团队空间 Calendar（v1.1 M4）。
 *
 * 权限：团队不存在或非成员一律 404（不泄露存在性）。
 * 取数：`?month=YYYY-MM` 决定月网格窗口；缺失 / 非法 / 数组参数静默回退
 * 当前月。翻月交互下沉到 client 组件，写回 URL。
 */
export default async function TeamCalendarPage(
  props: PageProps<"/space/[teamSlug]/calendar">,
) {
  const { teamSlug } = await props.params;
  const { month: monthParam } = await props.searchParams;

  const t = await getTranslations("calendar");
  const tNav = await getTranslations("nav");
  const tCommon = await getTranslations("common");
  const user = await requireUser();

  // 团队不存在或非成员一律 404，不泄露存在性。
  const team = await getTeamBySlug(teamSlug);
  const membership = team ? await getMembership(team.id, user.id) : null;
  if (!team || !membership) notFound();

  const today = todayInShanghai();
  const month =
    typeof monthParam === "string" && MONTH_PATTERN.test(monthParam)
      ? monthParam
      : today.slice(0, 7);

  const data = await getTeamSpaceCalendar(team.id, month, today);

  // 卡片只有 projectId；href 需要 project slug，用当前项目列表反查。
  const projects = await listTeamProjects(team.id);
  // 格子「+」新建任务入口：项目选项 + 可指派成员（默认当前用户）。
  const [memberList, tagPool, milestoneOptionsByProject] = await Promise.all([
    listMembers(team.id),
    listTags({ teamId: team.id }),
    Promise.all(
      projects.map(
        async (project) =>
          [
            project.id,
            (await listTeamProjectMilestones(team.id, project.id)).map(
              ({ id, name }) => ({ id, name }),
            ),
          ] as const,
      ),
    ).then((entries) => Object.fromEntries(entries)),
  ]);
  const taskTagPool = tagPool.filter((tag) => tag.type === "task");
  const projectSlugById = new Map(
    projects.map((project) => [project.id, project.slug]),
  );
  const taskHrefs: Record<string, string> = {};
  for (const card of [...data.items, ...data.weekItems, ...data.monthUpcoming]) {
    const projectSlug = card.projectId
      ? projectSlugById.get(card.projectId)
      : undefined;
    if (projectSlug) {
      taskHrefs[card.id] = teamTaskHref(team.slug, projectSlug, card.id);
    }
  }

  return (
    <PageContainer>
      <TopbarBreadcrumb
        ariaLabel={tCommon("breadcrumb")}
        items={[{ label: team.name }, { label: tNav("calendar") }]}
      />
      <PageHeader title={tNav("calendar")} subtitle={t("teamSubtitle")} />

      <div className="mt-5">
        <SpaceCalendar
          variant="team"
          month={month}
          today={today}
          data={data}
          taskHrefs={taskHrefs}
          basePath={moduleHref(team.slug, "calendar")}
          createTask={{
            projects: projects.map(({ id, name }) => ({ id, name })),
            tagPool: taskTagPool,
            milestoneOptionsByProject,
            teamId: team.id,
            members: memberList.map(({ user: member }) => ({
              id: member.id,
              name: displayName(member),
            })),
            defaultAssigneeId: user.id,
          }}
        />
      </div>
    </PageContainer>
  );
}
