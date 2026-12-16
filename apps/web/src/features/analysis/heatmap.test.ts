import { describe, expect, it } from "vitest";

import type { AnalysisTrendPoint } from "@open-doing/core/features/analysis/service";

import { throughputHeatColumns } from "./heatmap";

const points = (start: string, counts: number[]): AnalysisTrendPoint[] =>
  counts.map((count, index) => ({
    label: dayAt(start, index),
    count,
  }));

/** 日历日 + N 天（UTC 毫秒算术，测试内本地工具）。 */
function dayAt(start: string, offset: number): string {
  const [year, month, day] = start.split("-").map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day! + offset));
  return date.toISOString().slice(0, 10);
}

describe("throughputHeatColumns", () => {
  it("起点恰为周一（7 天）：1 列 7 格、无 null、仅末格 isToday", () => {
    // 2026-10-26 是周一。
    const columns = throughputHeatColumns(
      points("2026-10-26", [1, 0, 2, 0, 0, 1, 3]),
      "2026-11-01",
    );

    expect(columns).toHaveLength(1);
    const column = columns[0]!;
    expect(column).toHaveLength(7);
    expect(column.every((slot) => slot !== null)).toBe(true);
    expect(column.map((slot) => slot!.isToday)).toEqual([
      false,
      false,
      false,
      false,
      false,
      false,
      true,
    ]);
    expect(column[6]!.date).toBe("2026-11-01");
    expect(column[0]!.count).toBe(1);
    expect(column[6]!.count).toBe(3);
  });

  it("起点为周三（3 天）：首列前 2 格 null、后 3 格为数据格", () => {
    const columns = throughputHeatColumns(
      points("2026-10-28", [1, 0, 2]),
      "2026-10-30",
    );

    expect(columns).toHaveLength(1);
    const column = columns[0]!;
    expect(column).toHaveLength(7);
    expect(column[0]).toBeNull();
    expect(column[1]).toBeNull();
    expect(column[2]!.date).toBe("2026-10-28");
    expect(column[4]!.date).toBe("2026-10-30");
    expect(column[4]!.isToday).toBe(true);
    // 3 数据格 + 2 leading = 5，末尾补 2 个 null。
    expect(column[5]).toBeNull();
    expect(column[6]).toBeNull();
  });

  it("起点周一跨 9 天：2 列，第 2 列 2 数据格 + 5 null", () => {
    const columns = throughputHeatColumns(
      points("2026-10-26", Array.from({ length: 9 }, (_, i) => (i % 3 ? 0 : 1))),
      "2026-11-03",
    );

    expect(columns).toHaveLength(2);
    const second = columns[1]!;
    expect(second).toHaveLength(7);
    expect(second.slice(0, 2).every((slot) => slot !== null)).toBe(true);
    expect(second[0]!.date).toBe("2026-11-02");
    expect(second[1]!.date).toBe("2026-11-03");
    expect(second[1]!.isToday).toBe(true);
    expect(second.slice(2).every((slot) => slot === null)).toBe(true);
  });

  it("起点周二跨两周（10 天）：每列 7 格、null 总数不变式成立", () => {
    const counts = Array.from({ length: 10 }, (_, i) => i);
    const columns = throughputHeatColumns(
      points("2026-10-27", counts),
      "2026-11-05",
    );

    expect(columns).toHaveLength(2);
    const slots = columns.flat();
    const dataSlots = slots.filter((slot) => slot !== null);
    expect(dataSlots).toHaveLength(10);
    expect(slots.filter((slot) => slot === null)).toHaveLength(4);
    // 起点周二 → 首列 leading null = 1。
    expect(columns[0]![0]).toBeNull();
    expect(columns[0]![1]!.date).toBe("2026-10-27");
    // 数据格连续：label 依序等于起点的逐日偏移。
    expect(dataSlots.map((slot) => slot!.date)).toEqual(
      counts.map((_, index) => dayAt("2026-10-27", index)),
    );
  });

  it("空数组：返回空列", () => {
    expect(throughputHeatColumns([], "2026-10-30")).toEqual([]);
  });
});
