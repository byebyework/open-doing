import { addDays, isDueSoon, isOverdue, type TaskStatus } from "@open-doing/types";

export type GanttScale = "week" | "month" | "quarter" | "year";

export const GANTT_DAY_WIDTH: Record<GanttScale, number> = {
  week: 32,
  month: 10,
  quarter: 3.5,
  year: 1.2,
};

export const GANTT_MIN_BAR_WIDTH = 2;

export interface GanttRange {
  start: string;
  end: string;
}

export function computeGanttRange(
  rows: readonly { startDate?: string | null; dueDate: string | null }[],
  today: string,
): GanttRange {
  let min = today;
  let max = today;
  for (const row of rows) {
    for (const date of [row.startDate, row.dueDate]) {
      if (date == null) continue;
      if (date < min) min = date;
      if (date > max) max = date;
    }
  }
  return { start: addDays(min, -3), end: addDays(max, 3) };
}

export function diffDays(from: string, to: string): number {
  const [fromYear, fromMonth, fromDay] = from.split("-").map(Number);
  const [toYear, toMonth, toDay] = to.split("-").map(Number);
  return (
    (Date.UTC(toYear, toMonth - 1, toDay) -
      Date.UTC(fromYear, fromMonth - 1, fromDay)) /
    86_400_000
  );
}

export type GanttBarGeometry =
  | { kind: "bar"; left: number; width: number }
  | { kind: "openBar"; left: number; width: number }
  | { kind: "duePoint"; left: number }
  | { kind: "unscheduled" };

export function barGeometry(
  row: { startDate?: string | null; dueDate: string | null },
  range: GanttRange,
  dayWidth: number,
): GanttBarGeometry {
  if (row.startDate != null && row.dueDate != null) {
    const left = diffDays(range.start, row.startDate) * dayWidth;
    // WHY: the due day is drawn in full, so the span counts it as a whole day.
    const width = Math.max(
      (diffDays(row.startDate, row.dueDate) + 1) * dayWidth,
      GANTT_MIN_BAR_WIDTH,
    );
    return { kind: "bar", left, width };
  }
  if (row.startDate != null) {
    const offsetDays = diffDays(range.start, row.startDate);
    const totalDays = diffDays(range.start, range.end) + 1;
    // WHY: an open-ended bar runs to the range edge; the component fades the cut.
    const width = Math.max(
      (totalDays - offsetDays) * dayWidth,
      GANTT_MIN_BAR_WIDTH,
    );
    return { kind: "openBar", left: offsetDays * dayWidth, width };
  }
  if (row.dueDate != null) {
    return {
      kind: "duePoint",
      left: diffDays(range.start, row.dueDate) * dayWidth + dayWidth / 2,
    };
  }
  return { kind: "unscheduled" };
}

export type GanttHealth = "done" | "overdue" | "soon" | "ok";

export function ganttHealth(
  row: { status: TaskStatus; dueDate: string | null },
  today: string,
): GanttHealth {
  if (row.status === "done") return "done";
  if (row.dueDate == null) return "ok";
  if (isOverdue(row.dueDate, row.status, today)) return "overdue";
  if (isDueSoon(row.dueDate, row.status, today)) return "soon";
  return "ok";
}

export interface GanttOverrun {
  left: number;
  width: number;
}

const OVERRUN_GAP = 2;
const OVERRUN_MIN_WIDTH = 6;

export function overrunGeometry(
  row: {
    status: TaskStatus;
    startDate?: string | null;
    dueDate: string | null;
  },
  range: GanttRange,
  today: string,
  dayWidth: number,
): GanttOverrun | null {
  if (ganttHealth(row, today) !== "overdue") return null;
  const geometry = barGeometry(row, range, dayWidth);
  if (geometry.kind !== "bar") return null;
  const left = geometry.left + geometry.width + OVERRUN_GAP;
  const todayX = diffDays(range.start, today) * dayWidth + dayWidth / 2;
  // WHY: at quarter and year scale an overrun of a day or two is narrower than a pixel, so the line keeps a floor to stay visible.
  return { left, width: Math.max(OVERRUN_MIN_WIDTH, todayX - left) };
}

export function isOlderDone(
  row: {
    status: TaskStatus;
    startDate?: string | null;
    dueDate: string | null;
    completedAt: string | null;
  },
  today: string,
): boolean {
  if (row.status !== "done" || row.completedAt == null) return false;
  if (row.startDate == null && row.dueDate == null) return false;
  const [year, month, day] = today.split("-").map(Number);
  // WHY: the window is the board's "recent 7 days" (Shanghai midnight of today − 6), so all three views fold the same tasks.
  const windowStart = Date.UTC(year, month - 1, day - 6) - 8 * 3_600_000;
  return Date.parse(row.completedAt) < windowStart;
}

export type AxisUnit = "day" | "month" | "quarter" | "year";

export interface AxisBand {
  start: string;
  end: string;
  label: string | null;
}

export function axisBands(range: GanttRange, unit: AxisUnit): AxisBand[] {
  const rangeEnd = addDays(range.end, 1);
  const bands: AxisBand[] = [];
  let cursor = range.start;
  while (cursor < rangeEnd) {
    const boundary = nextUnitBoundary(cursor, unit);
    const end = boundary < rangeEnd ? boundary : rangeEnd;
    bands.push({ start: cursor, end, label: axisBandLabel(cursor, unit) });
    cursor = end;
  }
  return bands;
}

export function coarseUnitFor(scale: GanttScale): AxisUnit {
  if (scale === "quarter") return "quarter";
  if (scale === "year") return "year";
  return "month";
}

export function fineTickDates(range: GanttRange, scale: GanttScale): string[] {
  if (scale === "week") {
    const dates: string[] = [];
    const totalDays = diffDays(range.start, range.end);
    for (let offset = 0; offset <= totalDays; offset++) {
      dates.push(addDays(range.start, offset));
    }
    return dates;
  }
  if (scale === "month") {
    const dates: string[] = [];
    let cursor = range.start;
    while (!isMonday(cursor)) cursor = addDays(cursor, 1);
    for (; cursor <= range.end; cursor = addDays(cursor, 7)) dates.push(cursor);
    return dates;
  }
  return axisBands(range, "month")
    .map((band) => band.start)
    .filter((start) => start.endsWith("-01"));
}

function isMonday(date: string): boolean {
  const [year, month, day] = date.split("-").map(Number);
  return new Date(Date.UTC(year, month - 1, day)).getUTCDay() === 1;
}

function nextUnitBoundary(date: string, unit: AxisUnit): string {
  const [year, month] = date.split("-").map(Number);
  switch (unit) {
    case "day":
      return addDays(date, 1);
    case "month":
      return month === 12
        ? `${year + 1}-01-01`
        : `${year}-${String(month + 1).padStart(2, "0")}-01`;
    case "quarter": {
      const quarter = Math.ceil(month / 3);
      return quarter === 4
        ? `${year + 1}-01-01`
        : `${year}-${String(quarter * 3 + 1).padStart(2, "0")}-01`;
    }
    case "year":
      return `${year + 1}-01-01`;
  }
}

function axisBandLabel(start: string, unit: AxisUnit): string | null {
  switch (unit) {
    case "day":
      return null;
    case "month":
      return start.slice(0, 7);
    case "quarter":
      return `${start.slice(0, 4)}-Q${Math.ceil(Number(start.slice(5, 7)) / 3)}`;
    case "year":
      return start.slice(0, 4);
  }
}

export interface GanttRowGroup<T> {
  projectId: string;
  projectName: string;
  rows: T[];
}

interface SchedulableRow {
  status: TaskStatus;
  startDate?: string | null;
  dueDate: string | null;
}

function scheduleKey(row: SchedulableRow): string {
  return row.dueDate ?? row.startDate ?? "";
}

function bySchedule(a: SchedulableRow, b: SchedulableRow): number {
  const doneA = a.status === "done" ? 1 : 0;
  const doneB = b.status === "done" ? 1 : 0;
  if (doneA !== doneB) return doneA - doneB;
  const keyA = scheduleKey(a);
  const keyB = scheduleKey(b);
  if (keyA !== keyB) return keyA < keyB ? -1 : 1;
  return 0;
}

function byScheduleDesc(a: SchedulableRow, b: SchedulableRow): number {
  const keyA = scheduleKey(a);
  const keyB = scheduleKey(b);
  if (keyA !== keyB) return keyA > keyB ? -1 : 1;
  return 0;
}

export function layoutGanttRows<
  T extends SchedulableRow & {
    projectId: string;
    projectName: string;
    completedAt: string | null;
  },
>(
  rows: readonly T[],
  today: string,
): { groups: GanttRowGroup<T>[]; unscheduled: T[]; olderDone: T[] } {
  const unscheduled: T[] = [];
  const olderDone: T[] = [];
  const groups = new Map<string, { name: string; min: string; entries: T[] }>();

  for (const row of rows) {
    const key = scheduleKey(row);
    if (key === "") {
      unscheduled.push(row);
      continue;
    }
    if (isOlderDone(row, today)) {
      olderDone.push(row);
      continue;
    }
    const group = groups.get(row.projectId);
    if (group) {
      group.entries.push(row);
      if (key < group.min) group.min = key;
    } else {
      groups.set(row.projectId, { name: row.projectName, min: key, entries: [row] });
    }
  }

  const orderedGroups = [...groups.entries()]
    .sort(([, a], [, b]) => {
      if (a.min !== b.min) return a.min < b.min ? -1 : 1;
      if (a.name !== b.name) return a.name < b.name ? -1 : 1;
      return 0;
    })
    .map(([projectId, group]) => ({
      projectId,
      projectName: group.name,
      rows: [...group.entries].sort(bySchedule),
    }));

  return { groups: orderedGroups, unscheduled, olderDone: [...olderDone].sort(byScheduleDesc) };
}
