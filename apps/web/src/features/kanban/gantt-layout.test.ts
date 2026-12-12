import { describe, expect, it } from "vitest";

import { addDays, type TaskStatus } from "@open-doing/types";

import {
  axisBands,
  barGeometry,
  coarseUnitFor,
  computeGanttRange,
  diffDays,
  fineTickDates,
  ganttHealth,
  isOlderDone,
  layoutGanttRows,
  overrunGeometry,
} from "./gantt-layout";

const TODAY = "2026-12-12";
const RANGE = { start: "2026-12-01", end: "2026-12-31" };

type LayoutRow = {
  id: string;
  projectId: string;
  projectName: string;
  status: TaskStatus;
  startDate: string | null;
  dueDate: string | null;
  completedAt: string | null;
};
const L = (o: Partial<LayoutRow>): LayoutRow => ({
  id: "",
  projectId: "p1",
  projectName: "A组",
  status: "todo",
  startDate: null,
  dueDate: null,
  completedAt: null,
  ...o,
});
const layoutRows = [
  L({ id: "a1", startDate: "2026-12-05", dueDate: "2026-12-20" }),
  L({ id: "a2", startDate: "2026-12-01", dueDate: "2026-12-02" }),
  L({ id: "a3", status: "done", startDate: "2026-12-04", dueDate: "2026-12-10", completedAt: "2026-12-11T02:00:00.000Z" }),
  L({ id: "b1", projectId: "p2", projectName: "B组", startDate: "2026-12-03", dueDate: "2026-12-07" }),
  L({ id: "b2", projectId: "p2", projectName: "B组", status: "done", dueDate: "2026-12-01", completedAt: "2026-11-01T00:00:00.000Z" }),
  L({ id: "b3", projectId: "p2", projectName: "B组", status: "in_progress", startDate: "2026-12-15" }),
  L({ id: "c1" }),
  L({ id: "c2", status: "done", completedAt: "2026-01-01T00:00:00.000Z" }),
];

describe("gantt-layout", () => {
  it("range: includes today + all dates, pads ±3 days", () => {
    const range = computeGanttRange([{ startDate: "2026-12-01", dueDate: "2026-12-20" }], "2026-12-08");
    expect(range).toEqual({ start: "2026-11-28", end: "2026-12-23" });
  });
  it("range: empty rows → today±3; old done date stretches start", () => {
    expect(computeGanttRange([], "2026-12-08")).toEqual({ start: addDays("2026-12-08", -3), end: addDays("2026-12-08", 3) });
    expect(computeGanttRange([{ dueDate: "2025-06-01" }], "2026-12-08").start).toBe("2025-05-29");
  });
  it("diffDays crosses month/year boundaries", () => {
    expect(diffDays("2026-12-01", "2026-12-08")).toBe(7);
    expect(diffDays("2026-12-31", "2027-01-01")).toBe(1);
  });
  it("geometry: both dates → bar includes due day; min width clamped", () => {
    const range = { start: "2026-12-01", end: "2026-12-31" };
    expect(barGeometry({ startDate: "2026-12-05", dueDate: "2026-12-10" }, range, 10))
      .toEqual({ kind: "bar", left: 40, width: 60 });
    // 1-day span at year scale (1.2px) clamps to GANTT_MIN_BAR_WIDTH
    expect(barGeometry({ startDate: "2026-12-05", dueDate: "2026-12-05" }, range, 1.2))
      .toEqual({ kind: "bar", left: 4.8, width: 2 });
  });
  it("geometry: start-only runs to range edge; due-only is centered point; neither unscheduled", () => {
    const range = { start: "2026-12-01", end: "2026-12-31" }; // 31 days
    expect(barGeometry({ startDate: "2026-12-10", dueDate: null }, range, 10))
      .toEqual({ kind: "openBar", left: 90, width: 220 });
    expect(barGeometry({ startDate: null, dueDate: "2026-12-10" }, range, 10))
      .toEqual({ kind: "duePoint", left: 95 });
    expect(barGeometry({ startDate: null, dueDate: null }, range, 10)).toEqual({ kind: "unscheduled" });
  });
  it("axisBands: month clipped to range with YYYY-MM label; quarter/year labels", () => {
    const bands = axisBands({ start: "2026-11-28", end: "2026-12-23" }, "month");
    expect(bands.map((b) => [b.start, b.end, b.label])).toEqual([
      ["2026-11-28", "2026-12-01", "2026-11"],
      ["2026-12-01", "2026-12-24", "2026-12"],
    ]);
    expect(axisBands({ start: "2026-10-01", end: "2026-12-31" }, "quarter")[0].label).toBe("2026-Q4");
    expect(axisBands({ start: "2026-12-01", end: "2027-01-31" }, "year").map((b) => b.label)).toEqual(["2026", "2027"]);
  });

  it("health: done 优先；逾期/临期沿用 isOverdue / isDueSoon；无截止算正常", () => {
    expect(ganttHealth({ status: "done", dueDate: "2026-12-01" }, TODAY)).toBe("done");
    expect(ganttHealth({ status: "todo", dueDate: "2026-12-11" }, TODAY)).toBe("overdue");
    expect(ganttHealth({ status: "in_progress", dueDate: TODAY }, TODAY)).toBe("soon");
    expect(ganttHealth({ status: "todo", dueDate: "2026-12-13" }, TODAY)).toBe("soon");
    expect(ganttHealth({ status: "todo", dueDate: "2026-12-14" }, TODAY)).toBe("ok");
    expect(ganttHealth({ status: "todo", dueDate: null }, TODAY)).toBe("ok");
  });

  it("overrun: 逾期条从条尾 +2px 画到今天", () => {
    // 条 left 40、width 60 → 尾 100；todayX = 11 × 10 + 5 = 115
    expect(overrunGeometry({ status: "in_progress", startDate: "2026-12-05", dueDate: "2026-12-10" }, RANGE, TODAY, 10))
      .toEqual({ left: 102, width: 13 });
  });

  it("overrun: 不足 6px 时补足（季度刻度逾期 1 天）", () => {
    // 条 left 0、width 38.5 → 尾 38.5；todayX = 40.25；差值 −0.25
    expect(overrunGeometry({ status: "todo", startDate: "2026-12-01", dueDate: "2026-12-11" }, RANGE, TODAY, 3.5))
      .toEqual({ left: 40.5, width: 6 });
  });

  it("overrun: 未逾期、只有截止日期、已完成 → null", () => {
    const row = { status: "todo" as const, startDate: "2026-12-05", dueDate: "2026-12-20" };
    expect(overrunGeometry(row, RANGE, TODAY, 10)).toBeNull();
    expect(overrunGeometry({ status: "todo", startDate: null, dueDate: "2026-12-10" }, RANGE, TODAY, 10)).toBeNull();
    expect(overrunGeometry({ ...row, status: "done", dueDate: "2026-12-10" }, RANGE, TODAY, 10)).toBeNull();
  });

  it("olderDone 窗口：上海零点 today−6 起算", () => {
    const row = { status: "done" as const, startDate: null, dueDate: "2026-12-01", completedAt: "2026-12-05T16:00:00.000Z" };
    expect(isOlderDone(row, TODAY)).toBe(false); // 2026-12-06 00:00 +08:00，窗口内
    expect(isOlderDone({ ...row, completedAt: "2026-12-05T15:59:59.999Z" }, TODAY)).toBe(true);
    expect(isOlderDone({ ...row, completedAt: null }, TODAY)).toBe(false);
    expect(isOlderDone({ ...row, dueDate: null }, TODAY)).toBe(false); // 无日期 → 不算，归未排期
  });

  it("layout: 组按最小排序键（截止优先，无截止用开始）；组内未完成在前、按排序键升序", () => {
    const { groups } = layoutGanttRows(layoutRows, TODAY);
    expect(groups.map((g) => [g.projectId, g.rows.map((r) => r.id)])).toEqual([
      ["p1", ["a2", "a1", "a3"]],
      ["p2", ["b1", "b3"]],
    ]);
  });

  it("layout: 无日期进未排期（不论状态）；旧的已完成进 olderDone", () => {
    const { unscheduled, olderDone } = layoutGanttRows(layoutRows, TODAY);
    expect(unscheduled.map((r) => r.id)).toEqual(["c1", "c2"]);
    expect(olderDone.map((r) => r.id)).toEqual(["b2"]);
  });

  it("layout: olderDone 按排序键降序；排序键相同保持传入顺序", () => {
    const rows = [
      L({ id: "x1", status: "done", dueDate: "2026-10-01", completedAt: "2026-10-01T00:00:00.000Z" }),
      L({ id: "x2", status: "done", dueDate: "2026-11-01", completedAt: "2026-11-01T00:00:00.000Z" }),
      L({ id: "x3", status: "done", dueDate: "2026-11-01", completedAt: "2026-11-01T00:00:00.000Z" }),
      L({ id: "t1", dueDate: "2026-12-20" }),
      L({ id: "t2", dueDate: "2026-12-20" }),
    ];
    const { groups, olderDone } = layoutGanttRows(rows, TODAY);
    expect(olderDone.map((r) => r.id)).toEqual(["x2", "x3", "x1"]);
    expect(groups[0].rows.map((r) => r.id)).toEqual(["t1", "t2"]);
  });

  it("fineTickDates: 周=每天，月=每周一，季度/年=每月 1 日", () => {
    const r = { start: "2026-11-28", end: "2026-12-23" };
    expect(fineTickDates(r, "week")).toHaveLength(26);
    expect(fineTickDates(r, "month")).toEqual(["2026-11-30", "2026-12-07", "2026-12-14", "2026-12-21"]);
    expect(fineTickDates(r, "quarter")).toEqual(["2026-12-01"]);
    expect(fineTickDates(r, "year")).toEqual(["2026-12-01"]);
  });

  it("coarseUnitFor: 周/月 → month，季度 → quarter，年 → year", () => {
    expect((["week", "month", "quarter", "year"] as const).map(coarseUnitFor)).toEqual(["month", "month", "quarter", "year"]);
  });
});
