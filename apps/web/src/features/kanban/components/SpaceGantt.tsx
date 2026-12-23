"use client";

import type { KanbanCardItem, TeamKanbanCardItem } from "@open-doing/core/features/kanban/service";
import { addDays, type TaskStatus } from "@open-doing/types";
import { ChevronDownIcon, ChevronRightIcon } from "lucide-react";
import { useLocale, useTranslations } from "next-intl";
import Link from "next/link";
import {
  Fragment,
  useCallback,
  useMemo,
  useRef,
  useState,
  type JSX,
  type ReactNode,
} from "react";

import { EmptyState } from "@/components/ui/EmptyState";
import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "@/components/ui/shadcn/tooltip";
import { appendTaskOrigin } from "@/lib/task-origin";
import { cn } from "@/lib/utils";

import { useGanttControls } from "../gantt-controls-context";
import {
  axisBands,
  barGeometry,
  coarseUnitFor,
  computeGanttRange,
  diffDays,
  ganttHealth,
  GANTT_DAY_WIDTH,
  layoutGanttRows,
  overrunGeometry,
  fineTickDates,
  type AxisBand,
  type AxisUnit,
  type GanttHealth,
  type GanttRowGroup,
  type GanttScale,
} from "../gantt-layout";

export interface SpaceGanttProps {
  variant: "personal" | "team";
  rows: KanbanCardItem[] | TeamKanbanCardItem[];
  today: string;
  taskHrefs: Record<string, string>;
  taskOrigin?: "tasks" | "project";
}

const LEFT_WIDTH = 340;
const LEFT_GRID_COLS = "grid-cols-[minmax(0,1fr)_56px_84px] gap-3 px-5";
const CARD_CLASS =
  "rounded-[var(--radius-card)] bg-[var(--surface-white)] shadow-[var(--shadow-rest)]";
const TIMELINE_SLACK = 64;
const AXIS_COARSE_HEIGHT = 28;
const AXIS_FINE_HEIGHT = 24;
const AXIS_HEADER_HEIGHT = AXIS_COARSE_HEIGHT + AXIS_FINE_HEIGHT;
const COARSE_LABEL_MIN_ROOM = 90;
const FINE_LABEL_MIN_ROOM = 40;
const PERCENT_LABEL_MIN_ROOM = 32;
const TODAY_CHIP_HALF_WIDTH = 17;
const ROW_HOVER_CLASS = "hover:bg-(--ink-900)/[0.03]";
const ROW_HOVER_LEFT_CLASS =
  "group-hover:bg-[color-mix(in_srgb,var(--ink-900)_3%,var(--surface-white))]";

const OPEN_BAR_MASK =
  "[mask-image:linear-gradient(to_right,black_calc(100%-16px),transparent)]";

const FINE_DOT_STYLE = {
  backgroundImage:
    "linear-gradient(to bottom, color-mix(in srgb, var(--ink-900) 16%, transparent) 1px, transparent 1px)",
  backgroundSize: "1px 5px",
};

const REMAINING_TONE: Record<GanttHealth, string> = {
  done: "text-[var(--ink-400)]",
  overdue: "text-[var(--error-600)] font-semibold",
  soon: "text-[var(--warning-600)] font-semibold",
  ok: "text-[var(--ink-500)]",
};

const GLYPH_TONE: Record<TaskStatus, string> = {
  todo: "text-[var(--ink-400)]",
  in_progress: "text-[var(--ink-700)]",
  done: "text-[var(--ink-400)]",
};

const BAR_TONE: Record<GanttHealth, string> = {
  done: "bg-[var(--border-strong)]",
  overdue: "bg-[var(--surface-inset)]",
  soon: "bg-[var(--status-due-soon-bg)]",
  ok: "bg-[var(--surface-inset)]",
};

const FILL_TONE: Record<GanttHealth, string> = {
  done: "bg-[var(--border-strong)]",
  overdue: "bg-[var(--ink-700)]",
  soon: "bg-[var(--status-due-soon)]",
  ok: "bg-[var(--ink-700)]",
};

const DUE_POINT_TONE: Record<GanttHealth, string> = {
  done: "bg-[var(--ink-400)]",
  overdue: "bg-[var(--status-overdue)]",
  soon: "bg-[var(--status-due-soon)]",
  ok: "bg-[var(--ink-500)]",
};

function statusGlyph(status: TaskStatus): ReactNode {
  if (status === "todo") {
    return (
      <svg viewBox="0 0 12 12" className="block size-3">
        <circle cx="6" cy="6" r="4.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
      </svg>
    );
  }
  if (status === "in_progress") {
    return (
      <svg viewBox="0 0 12 12" className="block size-3">
        <circle cx="6" cy="6" r="4.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
        <path d="M6 1.75a4.25 4.25 0 0 1 0 8.5z" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg viewBox="0 0 12 12" className="block size-3">
      <circle cx="6" cy="6" r="5.25" fill="currentColor" />
      <path
        d="M3.7 6.2l1.6 1.6 3-3.3"
        fill="none"
        stroke="var(--surface-white)"
        strokeWidth="1.5"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function formatMonth(date: string, locale: string, withYear: boolean): string {
  return new Intl.DateTimeFormat(locale, {
    year: withYear ? "numeric" : undefined,
    month: "short",
    timeZone: "UTC",
  }).format(new Date(`${date}T00:00:00Z`));
}

function fineLabel(date: string, scale: GanttScale, locale: string): string {
  if (scale === "week") return String(Number(date.slice(8, 10)));
  if (scale === "month") {
    return `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;
  }
  if (scale === "quarter") return formatMonth(date, locale, false);
  return String(Number(date.slice(5, 7)));
}

export function SpaceGantt({
  variant,
  rows,
  today,
  taskHrefs,
  taskOrigin,
}: SpaceGanttProps): JSX.Element {
  const t = useTranslations("kanban");
  const tTasks = useTranslations("tasks");
  const tDate = useTranslations("date");
  const locale = useLocale();
  const { scale, status, todayScrollRef } = useGanttControls();
  const [availWidth, setAvailWidth] = useState(0);
  const [collapsedGroupIds, setCollapsedGroupIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [unscheduledOpen, setUnscheduledOpen] = useState(false);
  const [olderDoneOpen, setOlderDoneOpen] = useState(status === "done");
  const [seenStatus, setSeenStatus] = useState(status);
  if (status !== seenStatus) {
    setSeenStatus(status);
    setOlderDoneOpen(status === "done");
  }

  const {
    groups,
    unscheduled,
    olderDone,
    rowCount,
    range,
    dayWidth,
    timelineWidth,
    contentWidth,
  } = useMemo(() => {
    const visibleRows =
      status === "all" ? rows : rows.filter((r) => r.status === status);
    const { groups, unscheduled, olderDone } = layoutGanttRows(visibleRows, today);
    const renderedRows = [
      ...groups.flatMap((group) => group.rows),
      ...(olderDoneOpen ? olderDone : []),
      ...(unscheduledOpen ? unscheduled : []),
    ];
    const range = computeGanttRange(renderedRows, today);
    const totalDays = diffDays(range.start, range.end) + 1;
    // WHY: 每档统一取 max(档位基数, 撑满所需)——content 恒 ≥ 视口，短日期范围下
    // 固定日宽会把时间轴缩成窄带、右侧留白（季度档实测 508 < 1145）；档位基数
    // 仍是密度下限（长范围压缩到基数后溢出滚动）。
    const dayWidth = Math.max(
      GANTT_DAY_WIDTH[scale],
      availWidth > 0 ? (availWidth - LEFT_WIDTH) / totalDays : 0,
    );
    // WHY: 撑满之外恒留 64px 保底余量——任何档位都有可拖空间，grab 承诺永不落空；
    // 溢出时基数已超余量，取 max 不改变周档等大基数行为。
    const timelineWidth = Math.max(
      totalDays * dayWidth,
      availWidth > 0 ? availWidth - LEFT_WIDTH + TIMELINE_SLACK : 0,
    );
    return {
      groups,
      unscheduled,
      olderDone,
      rowCount: visibleRows.length,
      range,
      dayWidth,
      timelineWidth,
      contentWidth: LEFT_WIDTH + timelineWidth,
    };
  }, [rows, status, today, olderDoneOpen, unscheduledOpen, scale, availWidth]);
  const rangeStart = range.start;
  const todayX = diffDays(rangeStart, today) * dayWidth + dayWidth / 2;
  const coarseBands = axisBands(range, coarseUnitFor(scale));
  const fineTicks = fineTickDates(range, scale);
  const monthStarts = axisBands(range, "month")
    .map((band) => band.start)
    .filter((start) => diffDays(rangeStart, start) > 0);

  const roRef = useRef<ResizeObserver | null>(null);

  const anchorRef = useCallback(
    (el: HTMLDivElement | null) => {
      if (el) {
        el.scrollLeft = Math.max(
          0,
          diffDays(rangeStart, today) * dayWidth +
            dayWidth / 2 -
            el.clientWidth / 2,
        );
        // WHY: the today button renders in the toolbar outside this component, so it drives the scroll through this registration rather than a direct ref.
        todayScrollRef.current = () => {
          el.scrollLeft = Math.max(
            0,
            diffDays(rangeStart, today) * dayWidth +
              dayWidth / 2 -
              el.clientWidth / 2,
          );
        };
        roRef.current?.disconnect();
        if (typeof ResizeObserver !== "undefined") {
          const ro = new ResizeObserver((entries) => {
            setAvailWidth(entries[0].target.clientWidth);
          });
          ro.observe(el);
          roRef.current = ro;
        }
      } else {
        todayScrollRef.current = null;
        roRef.current?.disconnect();
        roRef.current = null;
      }
    },
    [rangeStart, dayWidth, today, todayScrollRef],
  );

  const dragStartX = useRef<number | null>(null);
  const startScrollLeft = useRef(0);
  const draggingRef = useRef(false);
  const axisStripRef = useRef<HTMLDivElement | null>(null);

  if (rowCount === 0) {
    return (
      <div data-testid="space-gantt" className={CARD_CLASS}>
        <EmptyState
          title={t("listEmptyTitle")}
          description={t("listEmptyDescription")}
        />
      </div>
    );
  }

  function coarseLabel(band: AxisBand, unit: AxisUnit): string {
    if (unit === "quarter") {
      return t("ganttQuarterLabel", {
        year: band.start.slice(0, 4),
        quarter: Math.ceil(Number(band.start.slice(5, 7)) / 3),
      });
    }
    if (unit === "year") return band.start.slice(0, 4);
    return formatMonth(band.start, locale, true);
  }

  function renderAxis(): ReactNode {
    const unit = coarseUnitFor(scale);
    const todayChipLeft = Math.min(
      Math.max(todayX, TODAY_CHIP_HALF_WIDTH),
      Math.max(timelineWidth - TODAY_CHIP_HALF_WIDTH, TODAY_CHIP_HALF_WIDTH),
    );
    return (
      <div className="shrink-0" style={{ width: timelineWidth }}>
        <div
          data-testid="gantt-axis-coarse"
          className="relative"
          style={{ height: AXIS_COARSE_HEIGHT }}
        >
          {coarseBands.map((band) => {
            const left = diffDays(rangeStart, band.start) * dayWidth;
            const bandWidth = diffDays(band.start, band.end) * dayWidth;
            // WHY: the label must sit inside its own band; a leading sliver (range starts a few days before a boundary) is narrower than the label and would run into the next one.
            if (
              timelineWidth - left < COARSE_LABEL_MIN_ROOM ||
              bandWidth < COARSE_LABEL_MIN_ROOM
            ) {
              return null;
            }
            return (
              <span
                key={band.start}
                data-testid="gantt-coarse-label"
                className="absolute top-0 bottom-0 flex items-center whitespace-nowrap pl-2 text-[12px] font-medium text-[var(--ink-500)]"
                style={{ left }}
              >
                {coarseLabel(band, unit)}
              </span>
            );
          })}
        </div>
        <div
          data-testid="gantt-axis-fine"
          className="relative"
          style={{ height: AXIS_FINE_HEIGHT }}
        >
          {fineTicks.map((date) => {
            const left = diffDays(rangeStart, date) * dayWidth;
            if (timelineWidth - left < FINE_LABEL_MIN_ROOM) return null;
            return (
              <span
                key={date}
                data-testid="gantt-fine-label"
                className="absolute top-0 bottom-0 flex items-center whitespace-nowrap pl-1.5 text-[11px] text-[var(--ink-400)]"
                style={{ left }}
              >
                {fineLabel(date, scale, locale)}
              </span>
            );
          })}
          <span
            data-testid="gantt-today-marker"
            aria-hidden="true"
            className="absolute top-1 h-4 -translate-x-1/2 whitespace-nowrap rounded-full bg-[var(--primary)] px-[7px] text-[11px] font-semibold leading-4 text-white"
            style={{ left: todayChipLeft }}
          >
            {tDate("today")}
          </span>
        </div>
      </div>
    );
  }

  function renderGrid(): ReactNode {
    return (
      <>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 z-0"
          style={{ left: LEFT_WIDTH, width: timelineWidth }}
        >
          {fineTicks.map((date) => (
            <i
              key={date}
              data-testid="gantt-fine-line"
              className="absolute inset-y-0 w-px"
              style={{
                left: diffDays(rangeStart, date) * dayWidth,
                ...FINE_DOT_STYLE,
              }}
            />
          ))}
          {monthStarts.map((date) => (
            <i
              key={date}
              data-testid="gantt-month-line"
              className="absolute inset-y-0 w-px bg-[var(--ink-900)] opacity-[0.07]"
              style={{ left: diffDays(rangeStart, date) * dayWidth }}
            />
          ))}
        </div>
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-y-0 z-[3]"
          style={{ left: LEFT_WIDTH, width: timelineWidth }}
        >
          <i
            data-testid="gantt-today-line"
            className="absolute inset-y-0 w-px bg-[var(--primary)]"
            style={{ left: todayX }}
          />
        </div>
      </>
    );
  }

  function resolveHref(row: KanbanCardItem): string | null {
    const href = taskHrefs[row.id];
    if (!href) return null;
    if (!taskOrigin) return href;
    return appendTaskOrigin(
      href,
      taskOrigin === "project" ? { fromProject: true } : {},
    );
  }

  function scheduleTitle(row: KanbanCardItem): string[] {
    const segments: string[] = [];
    if (row.startDate) segments.push(`${t("ganttTipStart")}: ${row.startDate}`);
    if (row.dueDate) segments.push(`${t("ganttTipDue")}: ${row.dueDate}`);
    if (row.subtaskTotal > 0)
      segments.push(
        `${t("ganttTipSubtasks")}: ${row.subtaskDone}/${row.subtaskTotal}`,
      );
    return segments;
  }

  function scheduleTooltip(segments: string[], node: ReactNode): ReactNode {
    if (segments.length === 0) return node;
    return (
      <Tooltip>
        <TooltipTrigger asChild>{node}</TooltipTrigger>
        <TooltipContent>
          {segments.map((segment) => (
            <div key={segment}>{segment}</div>
          ))}
        </TooltipContent>
      </Tooltip>
    );
  }

  function renderGeometry(row: KanbanCardItem): ReactNode {
    const geometry = barGeometry(row, range, dayWidth);
    if (geometry.kind === "unscheduled") return null;
    const segments = scheduleTitle(row);
    const health = ganttHealth(row, today);

    if (geometry.kind === "duePoint") {
      return scheduleTooltip(
        segments,
        <div
          data-testid="gantt-due-point"
          data-health={health}
          className={cn(
            "absolute top-1/2 size-2 -translate-x-1/2 -translate-y-1/2 rotate-45 rounded-[1.5px]",
            DUE_POINT_TONE[health],
          )}
          style={{ left: geometry.left }}
        />,
      );
    }

    const isDone = row.status === "done";
    const fillRatio =
      row.subtaskTotal > 0 ? row.subtaskDone / row.subtaskTotal : 0;
    const percent = Math.round(fillRatio * 100);
    const overrun = overrunGeometry(row, range, today, dayWidth);
    const percentLeft = overrun ? todayX + 8 : geometry.left + geometry.width + 8;
    // WHY: a label pushed against the timeline's right edge would clip at the viewport; the axis labels hide for the same reason (COARSE/FINE_LABEL_MIN_ROOM).
    const showPercent =
      row.dueDate != null &&
      !isDone &&
      percent > 0 &&
      percent < 100 &&
      timelineWidth - percentLeft >= PERCENT_LABEL_MIN_ROOM;

    return (
      <>
        {scheduleTooltip(
          segments,
          <div
            data-testid="gantt-bar"
            data-kind={geometry.kind}
            data-health={health}
            className={cn(
              "absolute top-1/2 h-3 -translate-y-1/2 overflow-hidden rounded-full",
              BAR_TONE[health],
              geometry.kind === "openBar" && OPEN_BAR_MASK,
            )}
            style={{ left: geometry.left, width: geometry.width }}
          >
            {!isDone && row.subtaskTotal > 0 ? (
              <div
                data-testid="gantt-progress"
                className={cn("h-full rounded-full", FILL_TONE[health])}
                style={{ width: `${fillRatio * 100}%` }}
              />
            ) : null}
          </div>,
        )}
        {overrun ? (
          <div
            data-testid="gantt-overrun"
            className="absolute top-1/2 h-0.5 -translate-y-1/2 rounded-[1px] bg-[var(--status-overdue)]"
            style={{ left: overrun.left, width: overrun.width }}
          />
        ) : null}
        {showPercent ? (
          <span
            data-testid="gantt-percent"
            className="absolute top-1/2 -translate-y-1/2 whitespace-nowrap text-[11px] tabular-nums text-[var(--ink-500)]"
            style={{ left: percentLeft }}
          >
            {percent}%
          </span>
        ) : null}
      </>
    );
  }

  function remainingText(row: KanbanCardItem, health: GanttHealth): string {
    if (health === "done") return t("colDone");
    if (row.dueDate == null) return t("ganttNoDue");
    if (health === "overdue") {
      return t("ganttOverdueDays", { days: diffDays(row.dueDate, today) });
    }
    if (row.dueDate === today) return t("dueTodayShort");
    if (row.dueDate === addDays(today, 1)) return t("dueTomorrowShort");
    return t("ganttDaysLeft", { days: diffDays(today, row.dueDate) });
  }

  function renderRow(row: KanbanCardItem): ReactNode {
    const health = ganttHealth(row, today);
    const isDone = row.status === "done";
    const inner = (
      <>
        <div
          className={cn(
            "sticky left-0 z-10 grid shrink-0 items-center bg-[var(--surface-white)]",
            ROW_HOVER_LEFT_CLASS,
            LEFT_GRID_COLS,
          )}
          style={{ width: LEFT_WIDTH }}
        >
          <div className="flex min-w-0 items-center gap-2">
            <span
              data-testid="gantt-status-glyph"
              data-status={row.status}
              aria-hidden
              className={cn("size-3 shrink-0", GLYPH_TONE[row.status])}
            >
              {statusGlyph(row.status)}
            </span>
            <span
              data-testid="gantt-title"
              className={cn(
                "min-w-0 truncate text-[13px]",
                isDone ? "text-[var(--ink-400)]" : "text-[var(--ink-900)]",
              )}
              title={row.title}
            >
              {row.title}
            </span>
          </div>
          <span
            data-testid="gantt-due"
            className={cn(
              "text-[12px] tabular-nums",
              isDone ? "text-[var(--ink-400)]" : "text-[var(--ink-500)]",
            )}
          >
            {row.dueDate ? row.dueDate.slice(5) : "—"}
          </span>
          <span
            data-testid="gantt-remaining"
            data-health={health}
            className={cn("whitespace-nowrap text-[12px]", REMAINING_TONE[health])}
          >
            {remainingText(row, health)}
          </span>
        </div>
        <div className="relative shrink-0" style={{ width: timelineWidth }}>
          {renderGeometry(row)}
        </div>
      </>
    );
    const href = resolveHref(row);
    // WHY: no z-index here — a stacking context on the row would trap the sticky left block below the today line when the timeline is panned past today.
    const className = cn(
      "group flex h-11 items-stretch border-b border-(--ink-900)/[0.06]",
      ROW_HOVER_CLASS,
    );
    return href ? (
      <Link
        key={row.id}
        data-testid="gantt-row"
        href={href}
        className={className}
        draggable={false}
      >
        {inner}
      </Link>
    ) : (
      <div key={row.id} data-testid="gantt-row" className={className} draggable={false}>
        {inner}
      </div>
    );
  }

  function toggleGroup(projectId: string): void {
    setCollapsedGroupIds((current) => {
      const next = new Set(current);
      if (next.has(projectId)) next.delete(projectId);
      else next.add(projectId);
      return next;
    });
  }

  function renderGroupHeader(
    group: GanttRowGroup<KanbanCardItem>,
  ): ReactNode {
    const collapsed = collapsedGroupIds.has(group.projectId);
    return (
      <button
        key={group.projectId}
        type="button"
        data-testid="gantt-group-header"
        aria-expanded={!collapsed}
        onClick={() => toggleGroup(group.projectId)}
        className="flex h-9 items-stretch border-b border-(--ink-900)/[0.06] bg-[var(--surface-subtle)] text-left"
      >
        <span
          className="sticky left-0 z-10 flex shrink-0 items-center gap-2 bg-[var(--surface-subtle)] px-5"
          style={{ width: LEFT_WIDTH }}
        >
          <ChevronDownIcon
            aria-hidden
            className={cn(
              "size-3.5 shrink-0 text-[var(--ink-400)] transition-transform",
              collapsed && "-rotate-90",
            )}
          />
          <span className="min-w-0 truncate text-[13px] font-semibold text-[var(--ink-900)]">
            {variant === "team"
              ? group.projectName
              : group.projectName || t("personalFallback")}
          </span>
          <span className="text-[12px] text-[var(--ink-400)]">
            {group.rows.length}
          </span>
        </span>
        <span className="shrink-0" style={{ width: timelineWidth }} />
      </button>
    );
  }

  function renderFold(
    name: "unscheduled" | "olderDone",
    label: string,
    count: number,
    open: boolean,
    toggle: () => void,
  ): ReactNode {
    if (count === 0) return null;
    return (
      <button
        type="button"
        data-testid="gantt-fold"
        data-fold={name}
        aria-expanded={open}
        onClick={toggle}
        className="flex h-9 items-stretch border-b border-(--ink-900)/[0.06] bg-[var(--surface-white)] text-left"
      >
        <span
          className="sticky left-0 z-10 flex shrink-0 items-center gap-2 bg-[var(--surface-white)] px-5 text-[12px] text-[var(--ink-500)]"
          style={{ width: LEFT_WIDTH }}
        >
          <ChevronRightIcon
            aria-hidden
            className={cn(
              "size-3.5 shrink-0 text-[var(--ink-400)] transition-transform",
              open && "rotate-90",
            )}
          />
          <span>{label}</span>
          <span className="text-[var(--ink-400)]">{count}</span>
        </span>
        <span className="shrink-0" style={{ width: timelineWidth }} />
      </button>
    );
  }

  return (
    <TooltipProvider delayDuration={400}>
      <div data-testid="space-gantt" className={CARD_CLASS}>
        {/* 表头行独立于横向滚动容器：相对 window sticky 吸顶，并停在应用顶栏下方
            （若留在 overflow-x-auto 内，该容器会成为 sticky scrollport）；
            轴刻度经 scrollLeft 单向同步跟随主滚动器（同步目标 overflow-hidden，
            不可独立滚动，无反馈环）。 */}
        <div className="sticky top-[var(--app-sticky-offset)] z-20 flex border-b border-(--ink-900)/[0.06] bg-[var(--surface-white)]">
          <div
            data-testid="gantt-left-header"
            className={cn(
              "grid shrink-0 items-center text-[12px] text-[var(--ink-400)]",
              LEFT_GRID_COLS,
            )}
            style={{ width: LEFT_WIDTH, height: AXIS_HEADER_HEIGHT }}
          >
            <span className="min-w-0 truncate pl-5">{tTasks("colTask")}</span>
            <span>{t("ganttColDue")}</span>
            <span>{t("ganttColRemaining")}</span>
          </div>
          <div ref={axisStripRef} className="min-w-0 flex-1 overflow-hidden">
            <div style={{ width: timelineWidth }}>{renderAxis()}</div>
          </div>
        </div>
        {/* WHY: key={scale} remounts the scroller so the anchor ref re-runs at the new dayWidth. */}
        <div
          key={scale}
          ref={anchorRef}
          data-testid="gantt-scroll"
          className="overflow-x-auto cursor-grab active:cursor-grabbing"
          onScroll={(event) => {
            if (axisStripRef.current) {
              axisStripRef.current.scrollLeft = event.currentTarget.scrollLeft;
            }
          }}
          onPointerDown={(e) => {
            dragStartX.current = e.clientX;
            startScrollLeft.current = e.currentTarget.scrollLeft;
            draggingRef.current = false;
          }}
          onDragStart={(e) => e.preventDefault()}
          onPointerMove={(e) => {
            if (dragStartX.current == null) return;
            const dx = e.clientX - dragStartX.current;
            if (!draggingRef.current && Math.abs(dx) > 5) {
              draggingRef.current = true;
              // WHY: capture starts only once panning begins — holding it from pointerdown would retarget the compatibility mouseup/click to the scroller and break row <a> navigation; without it, dragging past the scroller edge stops pointermove and the pan dies mid-gesture. jsdom lacks active pointers, hence the guard.
              try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* jsdom / inactive pointer */ }
            }
            if (draggingRef.current) {
              e.currentTarget.scrollLeft = startScrollLeft.current - dx;
              e.preventDefault();
            }
          }}
          // WHY: click fires after pointerup, so the flag must survive until the capture-phase click handler consumes it.
          onPointerUp={() => {
            dragStartX.current = null;
          }}
          onPointerLeave={() => {
            dragStartX.current = null;
          }}
          onPointerCancel={() => {
            dragStartX.current = null;
            draggingRef.current = false;
          }}
          onClickCapture={(e) => {
            if (draggingRef.current) {
              e.preventDefault();
              e.stopPropagation();
              draggingRef.current = false;
            }
          }}
        >
          <div className="relative" style={{ width: contentWidth }}>
            {renderGrid()}
            <div className="relative" style={{ width: contentWidth }}>
              {groups.map((group) => (
                <Fragment key={group.projectId}>
                  {renderGroupHeader(group)}
                  {collapsedGroupIds.has(group.projectId)
                    ? null
                    : group.rows.map((row) => renderRow(row))}
                </Fragment>
              ))}
              {renderFold(
                "unscheduled",
                t("ganttUnscheduled"),
                unscheduled.length,
                unscheduledOpen,
                () => setUnscheduledOpen((open) => !open),
              )}
              {unscheduledOpen ? unscheduled.map((row) => renderRow(row)) : null}
              {renderFold(
                "olderDone",
                t("ganttOlderDone"),
                olderDone.length,
                olderDoneOpen,
                () => setOlderDoneOpen((open) => !open),
              )}
              {olderDoneOpen ? olderDone.map((row) => renderRow(row)) : null}
            </div>
          </div>
        </div>
      </div>
    </TooltipProvider>
  );
}
