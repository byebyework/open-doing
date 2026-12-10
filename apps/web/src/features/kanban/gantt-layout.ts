import { addDays } from "@open-doing/types";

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

export function layoutGanttRows<T extends {
  startDate?: string | null;
  dueDate: string | null;
  projectId: string;
  projectName: string;
}>(rows: readonly T[]): { groups: GanttRowGroup<T>[]; unscheduled: T[] } {
  const unscheduled: T[] = [];
  const groups = new Map<
    string,
    { name: string; min: string; entries: Array<{ row: T; key: string }> }
  >();

  for (const row of rows) {
    const key = row.startDate ?? row.dueDate;
    if (key == null) {
      unscheduled.push(row);
      continue;
    }
    const group = groups.get(row.projectId);
    if (group) {
      group.entries.push({ row, key });
      if (key < group.min) group.min = key;
    } else {
      groups.set(row.projectId, {
        name: row.projectName,
        min: key,
        entries: [{ row, key }],
      });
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
      rows: group.entries
        .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
        .map((entry) => entry.row),
    }));

  return { groups: orderedGroups, unscheduled };
}
