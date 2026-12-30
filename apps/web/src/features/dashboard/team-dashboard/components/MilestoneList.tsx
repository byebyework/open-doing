import { getTranslations } from "next-intl/server";
import Link from "next/link";

import { EmptyState } from "@/components/ui/EmptyState";
import { Panel } from "@/components/ui/Panel";
import { SectionHeading } from "@/components/ui/SectionHeading";
import type { MilestoneTaskItem } from "@open-doing/core/features/dashboard/team-overview/service";
import { moduleHref } from "@open-doing/core/lib/routes";

import { MilestoneCarousel } from "./MilestoneCarousel";

/** 重要节点列表入参。 */
export interface MilestoneListProps {
  /** 工作空间 slug，用于拼 Kanban 链接。 */
  workspaceSlug: string;
  /** 未完成任务（服务端已按截止日期升序、封顶 10 条）。 */
  tasks: MilestoneTaskItem[];
  /** 今天（Asia/Shanghai，`YYYY-MM-DD`），用于计算逾期天数。 */
  today: string;
}

/**
 * 团队 Dashboard「重要节点」（server，纯渲染）。
 *
 * 头部与「查看全部」脚注留在服务端；列表本体由客户端
 * `MilestoneCarousel` 承接——横向幻灯片翻页（每页 5 行），卡片高度恒定，
 * 与同排「项目健康度」等高（grid stretch），见 2026-11-18 视觉反馈。
 */
export async function MilestoneList({
  workspaceSlug,
  tasks,
  today,
}: MilestoneListProps) {
  const t = await getTranslations("dashboard");

  return (
    <Panel className="flex min-w-0 flex-col p-4 min-[861px]:p-5">
      <SectionHeading
        size="dashboard"
        title={t("milestonesTitle")}
        actions={<span>{t("milestonesHint")}</span>}
      />

      {tasks.length === 0 ? (
        <EmptyState
          title={t("emptyMilestonesTitle")}
          description={t("emptyMilestonesDescription")}
        />
      ) : (
        <MilestoneCarousel tasks={tasks} today={today} />
      )}

      <div className="mt-3">
        <Link
          href={moduleHref(workspaceSlug, "tasks")}
          className="inline-flex min-h-8 items-center rounded-[var(--radius-btn)] px-2 -ml-2 text-[13px] font-medium text-[var(--purple-600)] no-underline transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--purple-700)] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--purple-600)]"
        >
          {t("viewAllTasks")}
        </Link>
      </div>
    </Panel>
  );
}
