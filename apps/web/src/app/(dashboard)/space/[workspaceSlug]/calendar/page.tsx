import { TopbarBreadcrumb } from "@/components/layout/TopbarBreadcrumb";
import { PageContainer } from "@/components/ui/PageContainer";
import type { Metadata } from "next";
import { displayName } from "@open-doing/types";
import { getTranslations } from "next-intl/server";

import { PageHeader } from "@/components/ui/PageHeader";
import { requireUser } from "@/features/auth/session";
import { SpaceCalendar } from "@/features/calendar/components/SpaceCalendar";
import { getWorkspaceSpaceCalendar } from "@/features/calendar/service";
import {
  getWorkspaceAccessForUser,
  requireWorkspaceAccess,
} from "@/features/workspaces/access";
import { listTags } from "@open-doing/core/features/tags/service";
import {
  listProjectMilestones,
  listWorkspaceProjects,
} from "@open-doing/core/features/projects/service";
import { canCreateTask } from "@open-doing/core/features/tasks/permissions";
import { listMembers } from "@open-doing/core/features/workspaces/service";
import {
  moduleHref,
  spaceDashboardHref,
  workspaceTaskHref,
} from "@open-doing/core/lib/routes";
import { todayInShanghai } from "@open-doing/core/lib/today";

export async function generateMetadata(
  props: PageProps<"/space/[workspaceSlug]/calendar">,
): Promise<Metadata> {
  const { workspaceSlug } = await props.params;
  const user = await requireUser();
  const t = await getTranslations("meta");
  const tNav = await getTranslations("nav");

  // 非成员不通过标题泄露工作空间名（页面本身也会 404）。
  const access = await getWorkspaceAccessForUser(workspaceSlug, user.id);
  if (!access) return { title: t("calendarTitle") };

  return {
    title: t("teamModuleTitle", {
      team: access.workspace.name,
      module: await tNav("calendar"),
    }),
  };
}

/** `?month=YYYY-MM` 合法格式（月份段 01–12）；其余一律回退当前月。 */
const MONTH_PATTERN = /^\d{4}-(0[1-9]|1[0-2])$/;

/**
 * 工作空间 Calendar。
 *
 * 权限：工作空间不存在或非成员一律 404（不泄露存在性）；guest 仅见白名单
 * 项目任务且只读。取数：`?month=YYYY-MM` 决定月网格窗口；缺失 / 非法 / 数组
 * 参数静默回退当前月。翻月交互下沉到 client 组件，写回 URL。
 */
export default async function WorkspaceCalendarPage(
  props: PageProps<"/space/[workspaceSlug]/calendar">,
) {
  const { workspaceSlug } = await props.params;
  const { month: monthParam } = await props.searchParams;

  const t = await getTranslations("calendar");
  const tNav = await getTranslations("nav");
  const tCommon = await getTranslations("common");
  const { user, workspace, membership } = await requireWorkspaceAccess(
    workspaceSlug,
  );

  const today = todayInShanghai();
  const month =
    typeof monthParam === "string" && MONTH_PATTERN.test(monthParam)
      ? monthParam
      : today.slice(0, 7);

  const data = await getWorkspaceSpaceCalendar({
    workspaceId: workspace.id,
    viewerId: user.id,
    month,
    today,
  });

  const projects = await listWorkspaceProjects(workspace.id, user.id);
  // 格子「+」新建任务入口：项目选项 + 可指派成员（默认当前用户）；guest 只读不渲染。
  const showCreateTask = canCreateTask(membership.role);
  const [memberList, tagPool, milestoneOptionsByProject] =
    await Promise.all([
      listMembers(workspace.id),
      listTags({ workspaceId: workspace.id, viewerId: user.id }),
      Promise.all(
        projects.map(
          async (project) =>
            [
              project.id,
              (
                await listProjectMilestones(workspace.id, project.id, user.id)
              ).map(({ id, name }) => ({ id, name })),
            ] as const,
        ),
      ).then((entries) => Object.fromEntries(entries)),
    ]);
  const taskTagPool = tagPool.filter((tag) => tag.type === "task");
  const taskHrefs = Object.fromEntries(
    [...data.items, ...data.weekItems, ...data.monthUpcoming].map((card) => [
      card.id,
      workspaceTaskHref(workspace.slug, card.identifier),
    ]),
  );

  return (
    <PageContainer>
      <TopbarBreadcrumb
        ariaLabel={tCommon("breadcrumb")}
        items={[{ label: workspace.name }, { label: tNav("calendar") }]}
      />
      <PageHeader title={tNav("calendar")} subtitle={t("subtitle")} />

      <div className="mt-5">
        <SpaceCalendar
          month={month}
          today={today}
          data={data}
          taskHrefs={taskHrefs}
          basePath={moduleHref(workspace.slug, "calendar")}
          noDueHref={spaceDashboardHref(workspace.slug)}
          createTask={
            showCreateTask
              ? {
                  projects: projects.map(({ id, name }) => ({ id, name })),
                  tagPool: taskTagPool,
                  milestoneOptionsByProject,
                  workspaceId: workspace.id,
                  members: memberList.map(({ user: member }) => ({
                    id: member.id,
                    name: displayName(member),
                  })),
                  defaultAssigneeId: user.id,
                }
              : undefined
          }
        />
      </div>
    </PageContainer>
  );
}
