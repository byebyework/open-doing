"use client";

import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { EmptyState } from "@/components/ui/EmptyState";
import { Panel } from "@/components/ui/Panel";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { Checkbox } from "@/components/ui/shadcn/checkbox";
import type { MyTaskListItem } from "@/features/dashboard/my-tasks/service";
import { updatePersonalTaskAction } from "@/features/personal/tasks/actions";
import { updateTeamTaskAction } from "@/features/tasks/actions";
import { formatTaskDate } from "@/lib/date-display";
import { moduleHref } from "@open-doing/core/lib/routes";
import { WEEKDAY_KEYS, weekdayIndex } from "@open-doing/core/lib/today";

/** TodayTaskList 入参。 */
export interface TodayTaskListProps {
  /** 未完成且截止 ≤ 今天（服务端已按截止日期升序）。 */
  tasks: MyTaskListItem[];
  /** 今天（Asia/Shanghai，`YYYY-MM-DD`），由 RSC 传入以保证判定一致。 */
  today: string;
  /** 同条件全量任务数；大于 `tasks.length` 时展示页脚。 */
  total: number;
  /** 全量逾期数（不封顶，来自 getMyTaskStats）。 */
  overdueCount: number;
  /** 全量今天到期数（不封顶，来自 getMyTaskStats）。 */
  todayCount: number;
}

/** 两个 `YYYY-MM-DD` 之间的整天数（UTC 毫秒算术，不依赖本地时区）。 */
function daysBetween(later: string, earlier: string): number {
  const toUtc = (date: string) => {
    const [year, month, day] = date.split("-").map(Number);
    return Date.UTC(year!, month! - 1, day!);
  };

  return Math.round((toUtc(later) - toUtc(earlier)) / 86_400_000);
}

/** 卡片头日期的星期消息 key：「今天 · 10 月 21 日 周三」。 */
function headerWeekdayKey(today: string): (typeof WEEKDAY_KEYS)[number] {
  return WEEKDAY_KEYS[weekdayIndex(today)];
}

/** 来源标签：团队任务品牌紫浅底 / 个人任务薄荷浅底（原型 tag 配色）。 */
function SourceTag({ task }: { task: MyTaskListItem }) {
  const t = useTranslations("dashboard");
  const isTeam = task.spaceType === "team";

  const label = isTeam
    ? task.projectName
      ? t("sourceTeamWithProject", { name: task.projectName })
      : t("sourceTeam")
    : task.projectName
      ? t("sourcePersonalWithProject", { name: task.projectName })
      : t("sourcePersonal");

  return (
    <span
      className="inline-flex max-w-[240px] items-center truncate rounded-full px-2 py-0.5 text-[11px] font-medium"
      style={
        isTeam
          ? { background: "var(--accent-lavender-bg)", color: "var(--accent-lavender-text)" }
          : { background: "var(--accent-mint-bg)", color: "var(--accent-mint)" }
      }
    >
      {label}
    </span>
  );
}

/** 右侧截止文案：逾期红「截止 YYYY-MM-DD · 已逾期 N 天」/ 今日琥珀色完整日期（徽标样式保留）。 */
function DueLabel({
  dueDate,
  today,
}: {
  dueDate: string | null;
  today: string;
}) {
  const t = useTranslations("dashboard");
  if (!dueDate) return null;

  if (dueDate < today) {
    return (
      <span
        className="text-[12px] font-semibold leading-[1.45] text-[var(--status-overdue)] min-[861px]:whitespace-nowrap min-[861px]:text-[13px]"
        title={dueDate}
      >
        {t("dueOverdueBadge", { date: formatTaskDate(dueDate), days: daysBetween(today, dueDate) })}
      </span>
    );
  }

  return (
    <span
      className="text-[12px] font-semibold leading-[1.45] text-[var(--warning-600)] min-[861px]:whitespace-nowrap min-[861px]:text-[13px]"
      title={dueDate}
    >
      {formatTaskDate(dueDate)}
    </span>
  );
}

/**
 * 个人 Dashboard「今天」任务列表（client）。
 *
 * 勾选完成采用乐观更新：本地立即置为完成（划线淡出），再调用对应空间的
 * Server Action；失败回滚并提示。成功后 `router.refresh()` 让 RSC 重新取数，
 * 已完成任务自然从列表中消失。服务端刷新后以最新 props 为准
 * （渲染期同步 props → state，避免 effect 多跑一轮）。
 */
export function TodayTaskList({
  tasks,
  today,
  total,
  overdueCount,
  todayCount,
}: TodayTaskListProps) {
  const router = useRouter();
  const t = useTranslations("dashboard");
  const tDate = useTranslations("date");
  const weekdayKey = headerWeekdayKey(today);
  const [syncedTasks, setSyncedTasks] = useState(tasks);
  const [doneIds, setDoneIds] = useState<ReadonlySet<string>>(
    () => new Set<string>(),
  );

  // props 变化（router.refresh 后）即重置本地乐观状态。
  if (tasks !== syncedTasks) {
    setSyncedTasks(tasks);
    setDoneIds(new Set<string>());
  }

  function restore(id: string) {
    setDoneIds((previous) => {
      const next = new Set(previous);
      next.delete(id);
      return next;
    });
  }

  async function completeTask(task: MyTaskListItem) {
    if (doneIds.has(task.id)) return;

    // 乐观更新：先划线淡出，失败再回滚。
    setDoneIds((previous) => new Set(previous).add(task.id));

    try {
      let ok = false;

      if (task.spaceType === "team") {
        if (task.teamId) {
          const result = await updateTeamTaskAction(task.id, {
            teamId: task.teamId,
            status: "done",
          });
          ok = result.ok;
        }
      } else {
        const result = await updatePersonalTaskAction(task.id, {
          status: "done",
        });
        ok = result.ok;
      }

      if (!ok) {
        restore(task.id);
        toast.error(t("updateFailed"));
        return;
      }

      router.refresh();
    } catch {
      restore(task.id);
      toast.error(t("updateFailed"));
    }
  }

  return (
    <Panel className="mt-8 min-w-0 p-4 min-[861px]:p-5">
      <SectionHeading
        size="dashboard"
        title={t("todayHeader", {
          month: Number(today.slice(5, 7)),
          day: Number(today.slice(8, 10)),
          weekday: tDate(weekdayKey),
        })}
        actions={
          <>
            <span
              className="whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium"
              style={{ background: "var(--status-overdue-bg)", color: "var(--status-overdue)" }}
            >
              {t("badgeOverdue", { count: overdueCount })}
            </span>
            <span
              className="whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-medium"
              style={{ background: "var(--status-due-soon-bg)", color: "var(--warning-600)" }}
            >
              {t("badgeToday", { count: todayCount })}
            </span>
          </>
        }
      />

      {tasks.length === 0 ? (
        <EmptyState
          title={t("emptyTodayTitle")}
          description={t("emptyTodayDescription")}
        />
      ) : (
        <ul>
          {tasks.map((task) => {
            const done = doneIds.has(task.id);

            return (
              <li key={task.id} className="min-w-0">
                <div
                  className={`grid min-w-0 grid-cols-[16px_minmax(0,1fr)] items-start gap-x-3 gap-y-1 py-3 transition-opacity min-[861px]:grid-cols-[16px_minmax(0,1fr)_auto] ${
                    done ? "opacity-60" : ""
                  }`}
                >
                  <Checkbox
                    aria-label={t("markCompleteAria", { title: task.title })}
                    checked={done}
                    disabled={done}
                    onCheckedChange={() => {
                      void completeTask(task);
                    }}
                    className="mt-0.5 shrink-0"
                  />

                  <Link
                    href={task.href}
                    className={`col-start-2 row-start-1 line-clamp-2 min-w-0 break-words text-[13px] font-medium leading-[1.45] ${
                      done
                        ? "text-[var(--ink-400)] line-through"
                        : "text-[var(--ink-900)] no-underline hover:underline"
                    }`}
                  >
                    {task.title}
                  </Link>

                  <div className="col-start-2 row-start-2 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-[var(--ink-500)] min-[861px]:row-start-2">
                    <SourceTag task={task} />
                    <span>{t("me")}</span>
                  </div>

                  <div className="col-start-2 row-start-3 min-w-0 min-[861px]:col-start-3 min-[861px]:row-start-1 min-[861px]:row-span-2 min-[861px]:flex min-[861px]:items-start">
                    <DueLabel dueDate={task.dueDate} today={today} />
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {total > tasks.length ? (
        <div className="pt-2">
          <Link
            href={moduleHref("personal", "tasks")}
            className="inline-flex min-h-8 items-center rounded-[var(--radius-btn)] px-2 -ml-2 text-[13px] font-medium text-[var(--purple-600)] no-underline transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--purple-700)] hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--purple-600)]"
          >
            {t("moreTasksFooter", {
              count: total - tasks.length,
            })}
          </Link>
        </div>
      ) : null}
    </Panel>
  );
}
