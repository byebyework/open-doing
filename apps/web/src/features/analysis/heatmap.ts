import type { AnalysisTrendPoint } from "@open-doing/core/features/analysis/service";
import { daysBetween, getWeekStart } from "@open-doing/core/lib/today";

/** 热力图数据格：一个日历日的完成量。 */
export interface HeatCell {
  date: string;
  count: number;
  isToday: boolean;
}

/** null = 不满周的空白占位格（无底色、无悬停）。 */
export type HeatCellSlot = HeatCell | null;

/** 悬停与 aria 共用文案：日期（今天格加前缀）与计数以「 · 」拼接。 */
export function heatCellTitle(label: string, value: string): string {
  return `${label} · ${value}`;
}

/**
 * 逐日吞吐点 → 热力图列：列 = 自然周（周一始），行序周一…周日。
 * 窗口起点非周一 → 首列顶部补 null；末列不足 7 格 → 尾部补 null。
 */
export function throughputHeatColumns(
  points: AnalysisTrendPoint[],
  today: string,
): HeatCellSlot[][] {
  if (points.length === 0) {
    return [];
  }

  const leading = daysBetween(getWeekStart(points[0]!.label), points[0]!.label);
  const slots: HeatCellSlot[] = Array.from({ length: leading }, () => null);
  for (const point of points) {
    slots.push({
      date: point.label,
      count: point.count,
      isToday: point.label === today,
    });
  }

  const trailing = (7 - (slots.length % 7)) % 7;
  for (let index = 0; index < trailing; index++) {
    slots.push(null);
  }

  const columns: HeatCellSlot[][] = [];
  for (let index = 0; index < slots.length; index += 7) {
    columns.push(slots.slice(index, index + 7));
  }

  return columns;
}
