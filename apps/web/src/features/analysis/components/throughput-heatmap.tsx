"use client";

import { useTranslations } from "next-intl";
import { motion, useReducedMotion } from "motion/react";

import type { AnalysisTrendPoint } from "@open-doing/core/features/analysis/service";

import {
  throughputHeatColumns,
  type HeatCell,
  type HeatCellSlot,
} from "../heatmap";

/**
 * 吞吐热力图（近 30/90 天档）：列 = 自然周（周一始），7 行 × N 列自适应铺满。
 *
 * - 5 级品牌紫阶（--heat-1…5）按 `count / max` 相对映射（GitHub contributions
 *   式）——数据稀疏期仍有层次，绝对数值由 title 悬停兜底；
 * - 悬停沿用原生 title，文案与柱状图共用 `chartToday` / `chartDoneValue` /
 *   `chartEmpty`（e2e 依赖「今天 {date} · 完成 {n}」字节级文案）；
 * - 列级从左向右波浪点亮（Motion stagger）；reduced motion 时静态渲染。
 */

/** 相对最大值 6 级映射：0 落第 1 级，最大值落第 6 级（深紫 --heat-6）。 */
export function heatLevel(count: number, max: number): number {
  if (count === 0 || max <= 0) {
    return 1;
  }

  return Math.min(6, 1 + Math.ceil((count / max) * 5));
}

/** 热力图入参。 */
export interface ThroughputHeatmapProps {
  /** 逐日吞吐点（`analysis.throughput`，三档均为逐日口径）。 */
  points: AnalysisTrendPoint[];
  /** 上海日历日「今天」（`YYYY-MM-DD`）。 */
  today: string;
}

/** 格子尺寸（正方格边长，px）。 */
const CELL_SIZE = 22;

export function ThroughputHeatmap({
  points,
  today,
}: ThroughputHeatmapProps): React.ReactNode {
  const t = useTranslations("analysis");
  const reducedMotion = useReducedMotion();

  const columns = throughputHeatColumns(points, today);
  const max = Math.max(0, ...points.map((point) => point.count));

  const titleForCell = (cell: HeatCell) => {
    const label = cell.isToday
      ? t("chartToday", { label: cell.date })
      : cell.date;
    const value =
      cell.count > 0
        ? t("chartDoneValue", { value: cell.count })
        : t("chartEmpty");

    return `${label} · ${value}`;
  };

  const renderSlot = (slot: HeatCellSlot, slotIndex: number) => {
    if (slot === null) {
      return <div key={slotIndex} aria-hidden="true" style={{ height: CELL_SIZE }} />;
    }

    return (
      <div
        key={slotIndex}
        title={titleForCell(slot)}
        className="rounded-[4px]"
        style={{
          width: "100%",
          height: CELL_SIZE,
          background: `var(--heat-${heatLevel(slot.count, max)})`,
        }}
      />
    );
  };

  return (
    <div
      className="grid gap-[3px]"
      style={{ gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))` }}
    >
      {columns.map((column, columnIndex) => {
        const cells = (
          <div key={columnIndex} className="flex flex-col gap-[3px]">
            {column.map(renderSlot)}
          </div>
        );

        if (reducedMotion) {
          return cells;
        }

        return (
          <motion.div
            key={columnIndex}
            className="flex flex-col gap-[3px]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: columnIndex * 0.04, duration: 0.25 }}
          >
            {column.map(renderSlot)}
          </motion.div>
        );
      })}
    </div>
  );
}
