"use client";

import { addDays } from "@open-doing/types";
import { useTranslations } from "next-intl";
import { useRouter, useSearchParams } from "next/navigation";

import type { TaskStatus } from "@open-doing/types";

import { HintBadge } from "@/components/ui/HintBadge";
import { cn } from "@/lib/utils";

import type { KanbanStats } from "@open-doing/core/features/kanban/service";

/** 统计带入参（RSC 传入统计数与激活态，点击行为下沉到本客户端组件）。 */
export interface KanbanStatStripProps {
  stats: KanbanStats;
  /** 今天（Asia/Shanghai，`YYYY-MM-DD`），供临期窗口 delta 文案。 */
  today: string;
  /** 当前 URL 命中的统计筛选（chips 的激活态）。 */
  active: {
    status?: TaskStatus;
    overdue?: boolean;
    dueSoon?: boolean;
  };
  /** 空间 Kanban 基路径（query 在其上重写）。 */
  basePath: string;
  /** 重写 URL 时必须保留的既有筛选参数（project / assignee）。 */
  preserveParams: Record<string, string>;
}

/** chip 定义：URL 参数与原型 data-filter 的映射。 */
interface StatChip {
  filter: string;
  param: "status" | "overdue" | "dueSoon";
  /** 写入 URL 的值（status chip 用状态名，布尔 chip 用 "1"）。 */
  paramValue: string;
  label: string;
  value: number;
  delta: string;
  valueClass?: string;
}

/** Quiet filter metric: spacing/hover separate values; no card border or shadow. */
const CHIP_CLASS =
  "group flex min-h-[72px] flex-col justify-between gap-1 rounded-[var(--radius-12)] px-3 py-2 text-left transition-colors duration-150 hover:bg-[var(--color-surface-hover)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus-ring)] active:bg-[var(--color-surface-selected)]";

/**
 * 看板统计带（对照 `space-kanban-*.html` 的 `.kb-stats`）。
 *
 * 统计即筛选：点击 chip 切换视角，一次只激活一个（再点取消），RSC 按
 * 新参数重新取数；激活 chip 以 aria-pressed 标记（原型同款描边高亮）。
 * project / assignee 是视角内细化，经 preserveParams 保留。
 */
export function KanbanStatStrip({
  stats,
  today,
  active,
  basePath,
  preserveParams,
}: KanbanStatStripProps) {
  const router = useRouter();
  // 三视图（TasksViewTabs）切换是纯客户端 replaceState，RSC 的 props 感知不到；
  // 统计导航必须读实时 URL，否则列表 / 甘特视图下点 chip 会把用户甩回看板。
  const viewParam = useSearchParams().get("view");
  const t = useTranslations("kanban");

  const chips: StatChip[] = [
    {
      filter: "status:todo",
      param: "status",
      paramValue: "todo",
      label: t("statTodo"),
      value: stats.todo,
      delta: t("statTodoDelta"),
    },
    {
      filter: "status:in_progress",
      param: "status",
      paramValue: "in_progress",
      label: t("statInProgress"),
      value: stats.inProgress,
      delta: t("statInProgressDelta", { count: stats.overdue }),
    },
    {
      filter: "status:done",
      param: "status",
      paramValue: "done",
      label: t("statDone"),
      value: stats.doneRecent,
      delta: t("statDoneDelta", { count: stats.doneRecent }),
    },
    {
      filter: "overdue",
      param: "overdue",
      paramValue: "1",
      label: t("statOverdue"),
      value: stats.overdue,
      delta: t("statOverdueDelta"),
      valueClass: "text-[var(--error)]",
    },
    {
      filter: "due-soon",
      param: "dueSoon",
      paramValue: "1",
      label: t("statDueSoon"),
      value: stats.dueSoon,
      delta: t("statDueSoonDelta", { start: today, end: addDays(today, 3) }),
      valueClass: "text-[var(--warning-600)]",
    },
  ];

  function isActive(chip: StatChip): boolean {
    if (chip.param === "status") return active.status === chip.paramValue;
    if (chip.param === "overdue") return active.overdue === true;
    return active.dueSoon === true;
  }

  /** 点击即筛选：激活中的 chip 再点一次即取消（参数删除 → 干净地址）。 */
  function toggle(chip: StatChip) {
    const params = new URLSearchParams(preserveParams);

    if (isActive(chip)) {
      params.delete(chip.param);
    } else {
      params.set(chip.param, chip.paramValue);
    }
    if (viewParam === "list" || viewParam === "gantt") params.set("view", viewParam);

    const query = params.toString();
    router.push(query ? `${basePath}?${query}` : basePath);
  }

  return (
    <div className="mt-6">
      {/* 口径说明收敛为 ⓘ 徽章：静态说明，触发器只留短摘要。 */}
      <div className="mb-2 flex justify-end">
        <HintBadge
          ariaLabel={t("statsHintAria")}
          summary={t("statsHintSummary")}
          title={t("statsHintTitle")}
          items={[
            t("statsHintDone"),
            t("statsHintDueSoon"),
            t("statsHintClick"),
          ]}
        />
      </div>
      <div
        role="group"
        aria-label={t("statsHintAria")}
        className="grid grid-cols-2 gap-2 min-[481px]:grid-cols-3 min-[861px]:grid-cols-5"
      >
        {chips.map((chip) => {
          const pressed = isActive(chip);

          return (
            <button
              key={chip.filter}
              type="button"
              data-filter={chip.filter}
              aria-pressed={pressed}
              onClick={() => toggle(chip)}
              className={cn(
                CHIP_CLASS,
                pressed &&
                  "bg-[var(--color-surface-selected)] hover:bg-[var(--color-surface-selected)]",
              )}
            >
              <div className="truncate text-[12px] font-medium text-[var(--color-text-muted)]">
                {chip.label}
              </div>
              <div
                className={`text-[20px] font-semibold leading-6 tracking-[-0.02em] tabular-nums ${
                  chip.valueClass ?? "text-[var(--color-text)]"
                }`}
              >
                {chip.value}
              </div>
              <div
                title={chip.delta}
                className="truncate text-[11px] leading-4 text-[var(--color-text-faint)]"
              >
                {chip.delta}
              </div>
            </button>
          );
        })}
      </div>
    </div>
  );
}
