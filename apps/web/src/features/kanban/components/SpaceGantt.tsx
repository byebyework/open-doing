"use client";

import type { KanbanCardItem, TeamKanbanCardItem } from "@open-doing/core/features/kanban/service";
import { addDays, isOverdue, type TaskStatus } from "@open-doing/types";
import { ChevronDownIcon, ChevronRightIcon, TriangleAlertIcon } from "lucide-react";
import { useTranslations } from "next-intl";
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
  computeGanttRange,
  diffDays,
  ganttHealth,
  GANTT_DAY_WIDTH,
  layoutGanttRows,
  type AxisBand,
  type AxisUnit,
  type GanttHealth,
  type GanttRange,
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
const MIN_BAND_LABEL_WIDTH = 64;
const AXIS_COARSE_HEIGHT = 28;
const AXIS_FINE_HEIGHT = 24;
const AXIS_HEADER_HEIGHT = AXIS_COARSE_HEIGHT + AXIS_FINE_HEIGHT;

const BAR_BG: Record<TaskStatus, string> = {
  todo: "bg-[var(--status-todo-bg)]",
  in_progress: "bg-[var(--status-progress-bg)]",
  done: "bg-[var(--status-done-bg)]",
};

const FILL_BG: Record<TaskStatus, string> = {
  todo: "bg-[var(--status-todo)]",
  in_progress: "bg-[var(--status-progress)]",
  done: "bg-[var(--status-done)]",
};

const OPEN_BAR_MASK =
  "[mask-image:linear-gradient(to_right,black_calc(100%-16px),transparent)]";

const REMAINING_TONE: Record<GanttHealth, string> = {
  done: "text-[var(--ink-400)]",
  overdue: "text-[var(--error-600)] font-semibold",
  soon: "text-[#a66b00] font-semibold",
  ok: "text-[var(--ink-500)]",
};

const GLYPH_TONE: Record<TaskStatus, string> = {
  todo: "text-[var(--ink-400)]",
  in_progress: "text-[var(--ink-700)]",
  done: "text-[var(--ink-400)]",
};

const RING_RADIUS = 8;
const RING_CIRC = 2 * Math.PI * RING_RADIUS;

function isMonday(date: string): boolean {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay() === 1;
}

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

function coarseUnitFor(scale: GanttScale): AxisUnit {
  if (scale === "quarter") return "quarter";
  if (scale === "year") return "year";
  return "month";
}

function bandBox(band: AxisBand, range: GanttRange, dayWidth: number) {
  return {
    left: diffDays(range.start, band.start) * dayWidth,
    width: diffDays(band.start, band.end) * dayWidth,
  };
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

  const visibleRows =
    status === "all" ? rows : rows.filter((r) => r.status === status);
  const { groups, unscheduled, olderDone } = layoutGanttRows(visibleRows, today);
  const renderedRows = [
    ...groups.flatMap((group) => group.rows),
    ...(olderDoneOpen ? olderDone : []),
    ...(unscheduledOpen ? unscheduled : []),
  ];
  const { range, dayWidth, timelineWidth, contentWidth } = useMemo(() => {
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
    return { range, dayWidth, timelineWidth, contentWidth: LEFT_WIDTH + timelineWidth };
  }, [renderedRows, today, scale, availWidth]);
  const rangeStart = range.start;
  const weekTile = 7 * dayWidth;
  let firstMonday = range.start;
  while (!isMonday(firstMonday)) firstMonday = addDays(firstMonday, 1);
  const gridOffsetPx =
    ((diffDays(range.start, firstMonday) * dayWidth) % weekTile + weekTile) %
    weekTile;
  const firstMondayOffset = diffDays(range.start, firstMonday);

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

  if (visibleRows.length === 0) {
    return (
      <div data-testid="space-gantt" className={CARD_CLASS}>
        <EmptyState
          title={t("listEmptyTitle")}
          description={t("listEmptyDescription")}
        />
      </div>
    );
  }

  const coarseBands = axisBands(range, coarseUnitFor(scale));
  const fineBands = axisBands(range, scale === "week" || scale === "month" ? "day" : "month");

  function renderCoarseAxis(): ReactNode {
    return coarseBands.map((band) => {
      const box = bandBox(band, range, dayWidth);
      return (
        <div
          key={band.start}
          className="absolute top-0 bottom-0 flex items-center overflow-hidden whitespace-nowrap border-l border-(--ink-900)/[0.08] px-1.5 text-[11px] font-medium text-[var(--ink-500)]"
          style={{ left: box.left, width: box.width }}
        >
          {box.width < MIN_BAND_LABEL_WIDTH ? null : band.label}
        </div>
      );
    });
  }

  function renderFineAxis(): ReactNode {
    if (scale === "week" || scale === "month") {
      return fineBands.map((band) => {
        const day = Number(band.start.slice(8, 10));
        // WHY: anchor sparse month labels to the same first-Monday cadence as the row grid lines, so a label never sits a day off its grid line.
        if (
          scale === "month" &&
          (diffDays(range.start, band.start) - firstMondayOffset) % 7 !== 0
        )
          return null;
        return (
          <div
            key={band.start}
            className="absolute top-0 bottom-0 flex items-center justify-center overflow-hidden text-[10px] text-[var(--ink-500)]"
            style={{ left: diffDays(range.start, band.start) * dayWidth, width: dayWidth }}
          >
            {day}
          </div>
        );
      });
    }
    return fineBands.map((band) => {
      const box = bandBox(band, range, dayWidth);
      return (
        <div
          key={band.start}
          className="absolute top-0 bottom-0 flex items-center justify-center overflow-hidden border-l border-(--ink-900)/[0.08] text-[10px] text-[var(--ink-500)]"
          style={{ left: box.left, width: box.width }}
        >
          {band.start.slice(5, 7)}
        </div>
      );
    });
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

  // WHY: the progress column and the in-bar percent must read the same number
  // for the same row (a done row without subtasks is 100% in both, never a 0
  // cell next to a full 100% bar).
  function progressPercentOf(row: KanbanCardItem): number {
    if (row.status === "done") return 100;
    return row.subtaskTotal > 0
      ? Math.round((row.subtaskDone / row.subtaskTotal) * 100)
      : 0;
  }

  function overdueDaysOf(row: KanbanCardItem): number | null {
    return row.dueDate != null && isOverdue(row.dueDate, row.status, today)
      ? diffDays(row.dueDate, today)
      : null;
  }

  function renderGeometry(row: KanbanCardItem): ReactNode {
    const geometry = barGeometry(row, range, dayWidth);
    if (geometry.kind === "unscheduled") return null;
    const segments = scheduleTitle(row);
    const overdueDays = overdueDaysOf(row);

    if (geometry.kind === "duePoint") {
      const hasRing = row.subtaskTotal > 0 && row.status !== "done";
      const pct = hasRing
        ? Math.round((row.subtaskDone / row.subtaskTotal) * 100)
        : 0;
      return (
        <>
          {scheduleTooltip(
            segments,
            <div
              className="absolute top-1/2 flex size-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center"
              style={{ left: geometry.left }}
            >
              {hasRing ? (
                <svg
                  data-testid="gantt-due-ring"
                  data-progress={pct}
                  viewBox="0 0 20 20"
                  aria-hidden="true"
                  className="pointer-events-none absolute inset-0 -rotate-90"
                >
                  <circle
                    cx="10"
                    cy="10"
                    r={RING_RADIUS}
                    fill="none"
                    stroke="var(--ink-400)"
                    strokeWidth="2.5"
                  />
                  <circle
                    cx="10"
                    cy="10"
                    r={RING_RADIUS}
                    fill="none"
                    stroke="var(--primary)"
                    strokeWidth="2.5"
                    strokeLinecap="round"
                    strokeDasharray={`${(pct / 100) * RING_CIRC} ${RING_CIRC}`}
                  />
                </svg>
              ) : null}
              <div
                data-testid="gantt-due-point"
                className={cn(
                  "size-2.5 rotate-45",
                  overdueDays != null
                    ? "bg-[var(--status-overdue)]"
                    : "bg-[var(--ink-400)]",
                )}
              />
            </div>,
          )}
          {overdueDays != null ? (
            <span
              data-testid="gantt-overdue-days"
              className="absolute top-1/2 flex -translate-y-1/2 items-center gap-1 whitespace-nowrap text-[12px] text-[var(--error-600)]"
              style={{ left: geometry.left + 12 }}
            >
              <TriangleAlertIcon
                aria-hidden
                className="size-3.5 shrink-0 text-[var(--status-overdue)]"
              />
              {t("ganttOverdueDays", { days: overdueDays })}
            </span>
          ) : null}
        </>
      );
    }

    const fillWidth =
      row.subtaskTotal > 0
        ? (row.subtaskDone / row.subtaskTotal) * 100
        : 0;
    const isDone = row.status === "done";
    const percent = progressPercentOf(row);
    const overdue = overdueDays != null;
    // WHY: white percent text is only legible while the fill still covers the label (left-3 + ~28px); below that it would sit white-on-pastel, so small fills use ink like the 0% case. done 行恒 ink——白字压 #00b894 仅 2.54:1。
    const labelOnFill = isDone || (fillWidth / 100) * geometry.width >= 40;
    return (
      <>
        {scheduleTooltip(
          segments,
          <div
            data-testid="gantt-bar"
            data-kind={geometry.kind}
            className={cn(
              "absolute top-1/2 h-7 -translate-y-1/2 rounded-full",
              isDone
                ? "bg-[var(--status-done)]"
                : overdue
                  ? "bg-[var(--status-overdue-bg)] border border-[var(--status-overdue)]"
                  : BAR_BG[row.status],
              geometry.kind === "openBar" &&
                !overdue &&
                !isDone &&
                "border border-[var(--ink-400)]",
              geometry.kind === "openBar" && OPEN_BAR_MASK,
            )}
            style={{ left: geometry.left, width: geometry.width }}
          >
            {row.subtaskTotal > 0 && !isDone ? (
              <div
                data-testid="gantt-progress"
                className={cn("h-full rounded-full", FILL_BG[row.status])}
                style={{ width: `${fillWidth}%` }}
              />
            ) : null}
            {row.subtaskTotal > 0 ? (
              <span
                data-testid="gantt-bar-percent"
                className={cn(
                  "absolute left-3 top-1/2 -translate-y-1/2 text-[12px] font-semibold",
                  percent > 0 && labelOnFill && !isDone
                    ? "text-[var(--surface-white)]"
                    : "text-[var(--ink-900)]",
                )}
              >
                {percent}%
              </span>
            ) : null}
          </div>,
        )}
        {overdue ? (
          <span
            data-testid="gantt-overdue-days"
            className="absolute top-1/2 flex -translate-y-1/2 items-center gap-1 whitespace-nowrap text-[12px] text-[var(--error-600)]"
            style={{ left: geometry.left + geometry.width + 8 }}
          >
            <TriangleAlertIcon
              aria-hidden
              className="size-3.5 shrink-0 text-[var(--status-overdue)]"
            />
            {t("ganttOverdueDays", { days: overdueDays })}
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
            "sticky left-0 z-10 grid shrink-0 items-center bg-inherit",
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
        <div
          className="relative shrink-0"
          style={{
            width: timelineWidth,
            backgroundImage:
              "linear-gradient(to right, var(--border-default) 1px, transparent 1px)",
            backgroundSize: `${weekTile}px 100%`,
            backgroundPosition: `${gridOffsetPx}px 0`,
          }}
        >
          {coarseBands.slice(1).map((band) => (
            <div
              key={band.start}
              data-testid="gantt-month-line"
              className="absolute inset-y-0 w-px bg-[var(--ink-400)]"
              style={{ left: bandBox(band, range, dayWidth).left }}
            />
          ))}
          {renderGeometry(row)}
        </div>
      </>
    );
    const href = resolveHref(row);
    const className =
      "flex h-11 items-stretch border-b border-(--ink-900)/[0.06] bg-[var(--surface-white)]";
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
        {/* WHY: key={scale} remounts the scroller so the anchor ref re-runs at the new dayWidth. */}
      <div
        key={scale}
        ref={anchorRef}
        data-testid="gantt-scroll"
        className="overflow-x-auto cursor-grab active:cursor-grabbing"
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
        <div style={{ width: contentWidth }}>
          <div className="flex border-b border-(--ink-900)/[0.06]">
            <div
              data-testid="gantt-left-header"
              className={cn(
                "sticky left-0 z-10 grid shrink-0 items-center bg-[var(--surface-white)] text-[12px] text-[var(--ink-400)]",
                LEFT_GRID_COLS,
              )}
              style={{ width: LEFT_WIDTH, height: AXIS_HEADER_HEIGHT }}
            >
              <span className="min-w-0 truncate">{tTasks("colTask")}</span>
              <span>{t("ganttColDue")}</span>
              <span>{t("ganttColRemaining")}</span>
            </div>
            <div className="shrink-0" style={{ width: timelineWidth }}>
              <div
                data-testid="gantt-axis-coarse"
                className="relative"
                style={{ height: AXIS_COARSE_HEIGHT }}
              >
                {renderCoarseAxis()}
              </div>
              <div
                data-testid="gantt-axis-fine"
                className="relative"
                style={{ height: AXIS_FINE_HEIGHT }}
              >
                {renderFineAxis()}
                <div
                  data-testid="gantt-today-marker"
                  aria-hidden="true"
                  className="absolute top-0 bottom-0 flex -translate-x-1/2 items-center whitespace-nowrap rounded-full bg-[var(--surface-white)] px-1 text-[10px] font-medium text-[var(--primary)]"
                  style={{
                    left:
                      diffDays(range.start, today) * dayWidth + dayWidth / 2,
                  }}
                >
                  {tDate("today")}
                </div>
              </div>
            </div>
          </div>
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
            <div
              data-testid="gantt-today-line"
              aria-hidden="true"
              className="pointer-events-none absolute inset-y-0 w-px bg-[var(--primary)] opacity-50"
              style={{
                left:
                  LEFT_WIDTH +
                  diffDays(range.start, today) * dayWidth +
                  dayWidth / 2,
              }}
            />
          </div>
        </div>
      </div>
    </div>
    </TooltipProvider>
  );
}
