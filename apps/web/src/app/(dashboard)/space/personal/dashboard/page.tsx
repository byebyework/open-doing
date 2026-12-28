import { TopbarBreadcrumb } from "@/components/layout/TopbarBreadcrumb";
import { PageContainer } from "@/components/ui/PageContainer";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { CircleAlert, CircleCheck, Clock, ListTodo } from "lucide-react";

import { HintBadge } from "@/components/ui/HintBadge";
import { PageHeader } from "@/components/ui/PageHeader";
import { WelcomeToast } from "@/features/dashboard/personal-dashboard/WelcomeToast";
import { StatStrip, StatStripCell } from "@/components/ui/StatStrip";
import { requireUser } from "@/features/auth/session";
import { displayName } from "@open-doing/types";
import {
  getMyTaskStats,
  getTodayBoard,
  getWeekStart,
  listCrossSpaceProjects,
} from "@/features/dashboard/my-tasks/service";
import { NewTaskButton } from "@/features/dashboard/my-tasks/components/NewTaskModal";
import { TodayTaskList } from "@/features/dashboard/personal-dashboard/components/TodayTaskList";
import { MomentsWidget } from "@/features/moments/components/MomentsWidget";
import { listMoments } from "@/features/moments/service";
import { NewPersonalProjectButton } from "@/features/personal/projects/components/NewPersonalProjectButton";
import {
  listPersonalProjectMilestones,
  listPersonalProjects,
} from "@open-doing/core/features/personal/projects/service";
import { listTeamProjectMilestones } from "@open-doing/core/features/projects/service";
import { listTags } from "@open-doing/core/features/tags/service";
import { listMembers, listTeamsForUser } from "@open-doing/core/features/teams/service";
import { todayInShanghai } from "@open-doing/core/lib/today";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");

  return { title: t("dashboardTitle") };
}

/** 两个 `YYYY-MM-DD` 之间的整天数（UTC 毫秒算术，不依赖本地时区）。 */
function daysBetween(later: string, earlier: string): number {
  const toUtc = (date: string) => {
    const [year, month, day] = date.split("-").map(Number);
    return Date.UTC(year!, month! - 1, day!);
  };

  return Math.round((toUtc(later) - toUtc(earlier)) / 86_400_000);
}

/**
 * 个人空间 Dashboard。
 *
 * RSC 取数：四项统计 + 「今天」列表（未完成且截止 ≤ 今天，逾期置顶）+
 * 新建任务可选项目 + 前 3 个「时刻」速览（置顶优先，不足按最近发生补齐）；
 * 「置顶速览」位于统计卡与「今天」列表之间，只负责展示，勾选完成的交互
 * 下沉到 client 组件。
 * 「今天」口径统一为 Asia/Shanghai，由 `todayInShanghai()` 计算后作为
 * prop 传给 client，保证服务端/客户端渲染一致。
 */
export default async function PersonalDashboardPage() {
  const t = await getTranslations("dashboard");
  const tNav = await getTranslations("nav");
  const tCommon = await getTranslations("common");
  const user = await requireUser();
  const today = todayInShanghai();
  const weekStart = getWeekStart(today);

  const [stats, board, projects, moments, personalTags, personalProjects, teams] =
    await Promise.all([
      getMyTaskStats({ userId: user.id, today, weekStart }),
      getTodayBoard({ userId: user.id, today }),
      listCrossSpaceProjects(user.id),
      listMoments({ userId: user.id, today, limit: 3 }),
      listTags({ ownerId: user.id }),
      listPersonalProjects(user.id),
      listTeamsForUser(user.id),
    ]);

  const [teamOptionsEntries, milestoneEntries] = await Promise.all([
    Promise.all(
      teams.map(async (team) => {
        const [memberList, teamTags] = await Promise.all([
          listMembers(team.id),
          listTags({ teamId: team.id }),
        ]);
        return [
          team.id,
          {
            members: memberList.map(({ user: member }) => ({
              id: member.id,
              name: displayName(member),
            })),
            tagPool: teamTags.filter((tag) => tag.type === "task"),
          },
        ] as const;
      }),
    ),
    Promise.all(
      projects.map(async (project) => {
        const milestones =
          project.teamId === null
            ? await listPersonalProjectMilestones(user.id, project.projectId)
            : await listTeamProjectMilestones(project.teamId, project.projectId);
        return [
          project.projectId,
          milestones.map(({ id, name }) => ({ id, name })),
        ] as const;
      }),
    ),
  ]);
  const teamOptions = Object.fromEntries(teamOptionsEntries);
  const milestoneOptionsByProject = Object.fromEntries(milestoneEntries);
  const projectTagPool = personalTags.filter((tag) => tag.type === "project");
  const personalTaskTagPool = personalTags.filter((tag) => tag.type === "task");

  const dependencyPool = personalProjects
    .map(({ id, name, slug }) => ({ id, name, slug, mine: true }))
    .sort((a, b) => a.name.localeCompare(b.name));

  // 「今日 / 明日到期」delta 使用不封顶的统计值：今天列表被 limit 截断，
  // 不能用来计数。dueSoon 是今天 + 明天，dueToday 是其中的今天部分。
  const tomorrowCount = Math.max(stats.dueSoon - stats.dueToday, 0);

  // 已逾期 delta 取今天列表里最久的一项（服务端已按截止日期升序）。
  const maxOverdueDays = board.tasks.reduce((max, task) => {
    if (task.dueDate === null || task.dueDate >= today) return max;
    return Math.max(max, daysBetween(today, task.dueDate));
  }, 0);
  const overdueHint =
    stats.overdue > 0
      ? t("overdueHintDays", { days: maxOverdueDays })
      : t("overdueHintNone");

  return (
    <PageContainer width="admin">
      <TopbarBreadcrumb
        ariaLabel={tCommon("breadcrumb")}
        items={[{ label: tNav("personalSpace") }, { label: tNav("dashboard") }]}
      />
      <WelcomeToast name={displayName(user)} />
      <PageHeader
        title={tNav("dashboard")}
        subtitle={t("personalSubtitle")}
        actions={
          <>
            <NewPersonalProjectButton
              projectTagPool={projectTagPool}
              dependencyPool={dependencyPool}
            />
            <NewTaskButton
              projects={projects}
              teamOptions={teamOptions}
              milestoneOptionsByProject={milestoneOptionsByProject}
              tagPool={personalTaskTagPool}
              defaultAssigneeId={user.id}
            />
          </>
        }
      />

      <StatStrip className="mt-8">
        <StatStripCell
          label={t("statInProgress")}
          value={stats.inProgress}
          hint={t("statInProgressHint", {
            personal: stats.inProgressPersonal,
            team: stats.inProgressTeam,
          })}
          icon={<ListTodo />}
        />
        <StatStripCell
          label={t("statDueSoon")}
          value={stats.dueSoon}
          hint={t("statDueSoonHint", {
            today: stats.dueToday,
            tomorrow: tomorrowCount,
          })}
          color="var(--warning-600)"
          icon={<Clock />}
          tone="warning"
        />
        <StatStripCell
          label={t("statOverdue")}
          value={stats.overdue}
          hint={overdueHint}
          color="var(--status-overdue)"
          icon={<CircleAlert />}
          tone="overdue"
        />
        <StatStripCell
          label={t("statDoneThisWeek")}
          value={stats.doneThisWeek}
          hint={t("statDoneThisWeekHint", { date: weekStart.slice(5) })}
          color="var(--success-500)"
          icon={<CircleCheck />}
          tone="success"
        />
      </StatStrip>

      <MomentsWidget moments={moments} today={today} />

      <TodayTaskList
        tasks={board.tasks}
        today={today}
        total={board.total}
        overdueCount={stats.overdue}
        todayCount={stats.dueToday}
      />

      {/* 列表口径说明收敛为 ⓘ 徽章（触发摘要短句，明细在弹层）。 */}
      <div className="mt-6 flex justify-end">
        <HintBadge
          ariaLabel={t("listHintAria")}
          summary={t("listHintSummary")}
          title={t("listHintTitle")}
          items={[t("listHintItem1"), t("listHintItem2")]}
        />
      </div>
    </PageContainer>
  );
}
