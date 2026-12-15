import { describe, expect, it } from "vitest";

import { computeThroughputPace } from "./pace";

describe("computeThroughputPace", () => {
  const points = (counts: number[]) =>
    counts.map((count, index) => ({
      label: `2026-10-${String(index + 1).padStart(2, "0")}`,
      count,
    }));

  it("混合数据：日均 1 位小数、峰值并列取最早、streak 取最长连续段", () => {
    expect(computeThroughputPace(points([1, 0, 2, 2, 0, 1, 2]))).toEqual({
      averagePerDay: 1.1,
      peakDay: { date: "2026-10-03", count: 2 },
      longestStreakDays: 2,
    });
  });

  it("全 0：均值为 0、峰值为 null、streak 为 0", () => {
    expect(computeThroughputPace(points([0, 0, 0]))).toEqual({
      averagePerDay: 0,
      peakDay: null,
      longestStreakDays: 0,
    });
  });

  it("空数组：同全 0，不抛错", () => {
    expect(computeThroughputPace([])).toEqual({
      averagePerDay: 0,
      peakDay: null,
      longestStreakDays: 0,
    });
  });

  it("单日：三项均取该日", () => {
    expect(computeThroughputPace(points([5]))).toEqual({
      averagePerDay: 5,
      peakDay: { date: "2026-10-01", count: 5 },
      longestStreakDays: 1,
    });
  });

  it("断连取最长：[1,1,0,1,1,1,0] → streak 3", () => {
    expect(computeThroughputPace(points([1, 1, 0, 1, 1, 1, 0]))).toMatchObject({
      longestStreakDays: 3,
    });
  });

  it("1 位小数不进位：[1,0] → 0.5", () => {
    expect(computeThroughputPace(points([1, 0]))).toMatchObject({
      averagePerDay: 0.5,
    });
  });
});
