import { describe, expect, it } from "vitest";

import { addDays } from "@open-doing/types";

import {
  axisBands,
  barGeometry,
  computeGanttRange,
  diffDays,
  layoutGanttRows,
} from "./gantt-layout";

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
  const layoutRows = [
    { id: "a1", projectId: "p2", projectName: "B组", startDate: "2026-12-05", dueDate: "2026-12-06" },
    { id: "a2", projectId: "p1", projectName: "A组", startDate: null, dueDate: "2026-12-20" },
    { id: "a3", projectId: "p1", projectName: "A组", startDate: "2026-12-01", dueDate: "2026-12-02" },
    { id: "a4", projectId: "p1", projectName: "A组", startDate: null, dueDate: null },
    { id: "a5", projectId: "p2", projectName: "B组", startDate: "2026-11-01", dueDate: "2026-11-02" },
  ];

  it("layout: groups by project (earliest first), sorts within group by start??due, unscheduled last", () => {
    const { groups, unscheduled } = layoutGanttRows(layoutRows);
    expect(groups.map((g) => [g.projectId, g.rows.map((r) => r.id)])).toEqual([
      ["p2", ["a5", "a1"]], // B组 earliest 11-01 first; within-group date order
      ["p1", ["a3", "a2"]],
    ]);
    expect(groups.map((g) => g.projectName)).toEqual(["B组", "A组"]);
    expect(unscheduled.map((r) => r.id)).toEqual(["a4"]);
  });

  it("groups carry contiguous rows: flatMap(groups.rows) equals the old scheduled order", () => {
    const { groups, unscheduled } = layoutGanttRows(layoutRows);
    expect(groups.flatMap((g) => g.rows).map((r) => r.id)).toEqual([
      "a5",
      "a1",
      "a3",
      "a2",
    ]);
    expect(unscheduled.map((r) => r.id)).toEqual(["a4"]);
  });
});
