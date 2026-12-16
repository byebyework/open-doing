"use client";

import { useId, useState, type ReactNode } from "react";
import { AnimatePresence, motion, useReducedMotion } from "motion/react";
import { useTranslations } from "next-intl";

import {
  HEALTH_COLOR_RULES,
  HEALTH_LABEL_KEYS,
  resolveProjectHealthLevel,
} from "@/features/dashboard/team-overview/constants";
import { tagColorStyle } from "@/features/tags/components/tag-colors";
import type {
  ProjectOverviewRow,
  ProjectTagTotal,
  TagStatsRow,
} from "@open-doing/core/features/analysis/service";

/** 图例与色带共享的截断阈值：按序取前 4，其余并入「其他 / +N」。 */
export const LEGEND_LIMIT = 4;

const RING_RADIUS = 15.5;
const RING_CIRCUMFERENCE = 2 * Math.PI * RING_RADIUS;
const WEEK_BAR_HEIGHT = 26;
const RIBBON_STAGGER_MS = 0.04;

interface RibbonSegment {
  key: string;
  label: string;
  color: string;
  count: number;
  percent: number;
}

function ProgressRing({
  percent,
  ariaLabel,
}: {
  percent: number;
  ariaLabel: string;
}) {
  const reduceMotion = useReducedMotion();
  // WHY: 同屏多卡各持一份 <defs>，渐变 id 必须逐卡唯一；useId 的冒号在 url(#…) 片段里不合法，剥掉。
  const gradientId = `ring-gradient-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const dash = `${((RING_CIRCUMFERENCE * percent) / 100).toFixed(2)} ${(
    (RING_CIRCUMFERENCE * (100 - percent)) /
    100
  ).toFixed(2)}`;

  return (
    <svg
      width={112}
      height={112}
      viewBox="0 0 40 40"
      role="img"
      aria-label={ariaLabel}
      className="flex-none"
    >
      <defs>
        <linearGradient id={gradientId} x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" style={{ stopColor: "var(--purple-600)" }} />
          <stop offset="1" style={{ stopColor: "var(--cyan-500)" }} />
        </linearGradient>
      </defs>
      <circle
        cx={20}
        cy={20}
        r={RING_RADIUS}
        fill="none"
        stroke="var(--surface-subtle)"
        strokeWidth={3.6}
      />
      <g transform="rotate(-90 20 20)">
        {/* WHY: round linecap 在 dasharray=0 时仍画出 12 点方向的圆点，0% 会被误读为有进度。 */}
        {percent > 0 ? (
          <motion.circle
            cx={20}
            cy={20}
            r={RING_RADIUS}
            fill="none"
            stroke={`url(#${gradientId})`}
            strokeWidth={3.6}
            strokeLinecap="round"
            strokeDasharray={dash}
            initial={
              reduceMotion
                ? false
                : { strokeDasharray: `0 ${RING_CIRCUMFERENCE.toFixed(2)}` }
            }
            animate={{ strokeDasharray: dash }}
            transition={
              reduceMotion ? undefined : { duration: 0.8, ease: "easeOut" }
            }
          />
        ) : null}
      </g>
      <text
        x={20}
        y={24}
        textAnchor="middle"
        fontSize={7}
        fontWeight={700}
        fill="var(--ink-900)"
      >
        {percent}%
      </text>
    </svg>
  );
}

/** 近 6 周迷你柱（26px 槽位）：灰柱按周值等比缩放，末桶（本周）品牌紫。 */
function WeekBars({ values }: { values: number[] }) {
  const max = Math.max(1, ...values);

  return (
    <div
      className="flex items-end gap-[3px]"
      style={{ height: WEEK_BAR_HEIGHT }}
      aria-hidden="true"
    >
      {values.map((value, index) => (
        <i
          key={index}
          className="block w-[9px]"
          style={{
            height:
              value === 0
                ? 2
                : Math.max(4, Math.round((value / max) * WEEK_BAR_HEIGHT)),
            background:
              index === values.length - 1
                ? "var(--purple-600)"
                : "var(--border-strong)",
            borderRadius: "3px 3px 0 0",
          }}
        />
      ))}
    </div>
  );
}

function KpiCell({
  label,
  children,
  className = "",
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  return (
    <div className={`min-w-0 px-[18px] py-[10px] ${className}`}>
      <div className="whitespace-nowrap text-[11px] tracking-[0.02em] text-[var(--ink-500)]">
        {label}
      </div>
      {children}
    </div>
  );
}

function KpiGrid({
  doneInRange,
  taskCount,
  statusCounts,
  weeklyDone,
  labels,
}: {
  doneInRange: number;
  taskCount: number;
  statusCounts: { todo: number; inProgress: number; done: number };
  weeklyDone: number[];
  labels: {
    doneInRange: string;
    totalTasks: string;
    openStates: string;
    weekly: string;
  };
}) {
  return (
    <div className="grid min-w-0 flex-1 grid-cols-2 overflow-hidden rounded-[12px] border border-[var(--border-default)]">
      <KpiCell label={labels.doneInRange}>
        <div className="mt-1 text-[22px] font-bold tabular-nums tracking-[-0.02em] text-[var(--ink-900)]">
          {doneInRange}
        </div>
      </KpiCell>
      <KpiCell label={labels.totalTasks} className="border-l border-[var(--border-subtle)]">
        <div className="mt-1 text-[22px] font-bold tabular-nums tracking-[-0.02em] text-[var(--ink-900)]">
          {taskCount}
        </div>
      </KpiCell>
      <KpiCell
        label={labels.openStates}
        className="border-t border-[var(--border-subtle)]"
      >
        <div className="mt-1 text-[16px] font-bold tabular-nums text-[var(--ink-900)]">
          {statusCounts.todo} · {statusCounts.inProgress}
        </div>
      </KpiCell>
      <KpiCell
        label={labels.weekly}
        className="border-t border-l border-[var(--border-subtle)]"
      >
        <div className="mt-[5px]">
          <WeekBars values={weeklyDone} />
        </div>
      </KpiCell>
    </div>
  );
}

function RibbonSegment({
  segment,
  index,
  isFirst,
  isLast,
  active,
  reduceMotion,
  onShow,
  onHide,
}: {
  segment: RibbonSegment;
  index: number;
  isFirst: boolean;
  isLast: boolean;
  active: boolean;
  reduceMotion: boolean;
  onShow: (key: string) => void;
  onHide: (key: string) => void;
}) {
  const radius = isFirst && isLast
    ? "9999px"
    : isFirst
      ? "9999px 0 0 9999px"
      : isLast
        ? "0 9999px 9999px 0"
        : "0";

  return (
    <span className="relative" style={{ width: `${segment.percent}%` }}>
      <motion.span
        data-tip={segment.label}
        className="block h-full hover:brightness-110"
        style={{
          background: segment.color,
          borderRadius: radius,
          transformOrigin: "left",
        }}
        initial={reduceMotion ? false : { scaleX: 0 }}
        animate={{ scaleX: 1 }}
        transition={
          reduceMotion
            ? undefined
            : { duration: 0.45, ease: "easeOut", delay: index * RIBBON_STAGGER_MS }
        }
        onMouseEnter={() => onShow(segment.key)}
        onMouseLeave={() => onHide(segment.key)}
      />
      <AnimatePresence>
        {active ? (
          <span className="pointer-events-none absolute bottom-[18px] left-1/2 z-10 -translate-x-1/2">
            <motion.span
              role="tooltip"
              className="block whitespace-nowrap rounded-[7px] bg-[var(--ink-900)] px-[9px] py-[5px] text-[11px] leading-[1.4] text-[var(--surface-white)]"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={{ duration: 0.15 }}
            >
              {segment.label}
            </motion.span>
          </span>
        ) : null}
      </AnimatePresence>
    </span>
  );
}

/**
 * 本周期标签分布色带：doneCount 降序前 `LEGEND_LIMIT` 段 + 灰色「其他」段。
 *
 * WHY: 容器刻意不加 overflow:hidden——tooltip 从段内向上伸出，裁切会挡住明细；
 * 首尾圆角直接落在分段上。
 */
function TagRibbon({ stats }: { stats: TagStatsRow[] }) {
  const t = useTranslations("analysis");
  const reduceMotion = useReducedMotion();
  const [activeKey, setActiveKey] = useState<string | null>(null);

  const total = stats.reduce((sum, stat) => sum + stat.doneCount, 0);
  const ranked = [...stats]
    .filter((stat) => stat.doneCount > 0)
    .sort((a, b) => b.doneCount - a.doneCount);
  const head = ranked.slice(0, LEGEND_LIMIT);
  const rest = ranked.slice(LEGEND_LIMIT);
  const toPercent = (count: number) => Math.round((count / total) * 100);

  const segments: RibbonSegment[] = head.map((stat) => ({
    key: stat.tagId,
    label: t("tagRibbonTooltip", {
      tag: stat.tagName,
      count: stat.doneCount,
      percent: toPercent(stat.doneCount),
    }),
    color: tagColorStyle(stat.color).color,
    count: stat.doneCount,
    percent: toPercent(stat.doneCount),
  }));
  if (rest.length > 0) {
    const count = rest.reduce((sum, stat) => sum + stat.doneCount, 0);
    segments.push({
      key: "others",
      label: t("tagRibbonTooltip", {
        tag: t("tagRibbonOthers", { count: rest.length }),
        count,
        percent: toPercent(count),
      }),
      color: "var(--border-strong)",
      count,
      percent: toPercent(count),
    });
  }

  return (
    <div className="flex h-[9px] gap-[2px]">
      {segments.map((segment, index) => (
        <RibbonSegment
          key={segment.key}
          segment={segment}
          index={index}
          isFirst={index === 0}
          isLast={index === segments.length - 1}
          active={activeKey === segment.key}
          reduceMotion={reduceMotion ?? false}
          onShow={setActiveKey}
          onHide={() => setActiveKey(null)}
        />
      ))}
    </div>
  );
}

function TagLegend({
  totals,
  doneByTag,
}: {
  totals: ProjectTagTotal[];
  doneByTag: Map<string, number>;
}) {
  const t = useTranslations("analysis");
  const ranked = [...totals].sort((a, b) => b.totalCount - a.totalCount);
  const head = ranked.slice(0, LEGEND_LIMIT);
  const rest = ranked.slice(LEGEND_LIMIT);

  const ratio = (total: ProjectTagTotal) => {
    const done = doneByTag.get(total.tagId) ?? 0;
    return t("tagLegendRatio", {
      done: done > 0 ? done : t("tagLegendNone"),
      total: total.totalCount,
    });
  };

  return (
    <div className="flex flex-wrap content-start gap-[5px]">
      {head.map((total) => (
        <span
          key={total.tagId}
          className="inline-flex items-center gap-1.5 rounded-full border border-[var(--border-subtle)] bg-[var(--surface-subtle)] px-[9px] py-[3px] text-[11.5px] tabular-nums text-[var(--ink-700)]"
        >
          <span
            className="h-2 w-2 flex-none"
            style={{
              borderRadius: 3,
              background: tagColorStyle(total.color).color,
            }}
            aria-hidden="true"
          />
          {total.tagName}
          {" "}
          <b className="font-bold text-[var(--ink-900)]">{ratio(total)}</b>
        </span>
      ))}
      {rest.length > 0 ? (
        <span
          title={rest.map((total) => `${total.tagName} ${ratio(total)}`).join(" · ")}
          className="inline-flex items-center rounded-full border border-dashed px-[9px] py-[3px] text-[11.5px] tabular-nums"
          style={{
            color: "var(--purple-600)",
            background: "var(--purple-08)",
            borderColor: "var(--purple-30)",
          }}
        >
          {t("tagLegendMore", { count: rest.length })}
        </span>
      ) : null}
    </div>
  );
}

/** 项目概览 Bento 卡：健康环 + KPI 网格 + 本周期标签色带 + 全时段图例。 */
export function ProjectOverviewCard({
  row,
  showSourceTeam,
}: {
  row: ProjectOverviewRow;
  showSourceTeam: boolean;
}) {
  const t = useTranslations("analysis");
  const tDashboard = useTranslations("dashboard");
  const level = resolveProjectHealthLevel(row.hasOverdue, row.hasDueSoon);
  const rule = HEALTH_COLOR_RULES[level];
  const isNoProject = row.projectId === null;
  const name = row.projectName === "" ? t("noProject") : row.projectName;
  const doneByTag = new Map(
    row.drillDown.tagStats.map((stat) => [stat.tagId, stat.doneCount]),
  );
  const showRibbon = row.drillDown.tagStats.length > 0;
  const showRibbonBand =
    showRibbon && row.drillDown.tagStats.some((stat) => stat.doneCount > 0);

  return (
    <motion.article
      data-testid={`project-card-${row.projectId ?? "none"}`}
      className={`flex flex-col rounded-[18px] border border-[var(--border-default)] shadow-[var(--shadow-rest)] hover:shadow-[var(--shadow-card-hover)] ${
        isNoProject ? "border-dashed bg-[var(--surface-subtle)]" : "bg-[var(--surface-white)]"
      }`}
      whileHover={{ y: -2, boxShadow: "var(--shadow-card-hover)" }}
      transition={{ type: "spring", stiffness: 260, damping: 24 }}
    >
      <div className="flex items-center gap-2 px-[22px] pt-[18px]">
        <span className="min-w-0 flex-none truncate text-[15.5px] font-bold tracking-[-0.01em] text-[var(--ink-900)]">
          {name}
        </span>
        {showSourceTeam ? (
          <span className="flex-none whitespace-nowrap rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-[11px] text-[var(--ink-500)]">
            {tDashboard("sourceTeam")}
          </span>
        ) : null}
        <span
          className="ml-auto inline-flex flex-none items-center gap-[5px] whitespace-nowrap rounded-full px-2.5 py-[3px] text-[12px] font-semibold"
          style={{ background: rule.background, color: rule.color }}
        >
          <span
            className="inline-block h-1.5 w-1.5 rounded-full"
            style={{ background: "currentColor" }}
            aria-hidden="true"
          />
          {tDashboard(HEALTH_LABEL_KEYS[level])}
        </span>
      </div>

      <div className="flex items-center gap-6 px-[22px] pb-4 pt-[14px]">
        <ProgressRing
          percent={row.progressPercent}
          ariaLabel={t("progressRingAria", {
            name,
            percent: row.progressPercent,
          })}
        />
        <KpiGrid
          doneInRange={row.doneInRange}
          taskCount={row.taskCount}
          statusCounts={row.drillDown.statusCounts}
          weeklyDone={row.weeklyDone}
          labels={{
            doneInRange: t("kpiDoneInRange"),
            totalTasks: t("kpiTotalTasks"),
            openStates: t("kpiOpenStates"),
            weekly: t("kpiWeeklyCurrent", { count: row.weeklyDone[5] ?? 0 }),
          }}
        />
      </div>

      {showRibbon ? (
        <div className="mx-[22px] mb-[18px] mt-auto border-t border-[var(--border-subtle)] pt-[14px]">
          <div className="mb-2 text-[11px] text-[var(--ink-500)]">
            {t("tagRibbonLabel")}
          </div>
          {showRibbonBand ? <TagRibbon stats={row.drillDown.tagStats} /> : null}
          <div className={showRibbonBand ? "mt-[9px]" : ""}>
            <TagLegend totals={row.tagTotals} doneByTag={doneByTag} />
          </div>
        </div>
      ) : (
        // WHY: 等高网格下零标签卡若整块留空，底部会积出一大片空白；占位行把空间锚住，同时传达"未使用标签"这一真实状态。
        <div className="mx-[22px] mb-[18px] mt-auto border-t border-[var(--border-subtle)] py-3 text-[12px] text-[var(--ink-500)]">
          {t("tagRibbonEmpty")}
        </div>
      )}
    </motion.article>
  );
}
