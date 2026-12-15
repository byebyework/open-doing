"use client";

import { useTranslations } from "next-intl";
import { motion, useReducedMotion } from "motion/react";

import type { AnalysisTrendPoint } from "@open-doing/core/features/analysis/service";

import {
  throughputHeatColumns,
  type HeatCell,
  type HeatCellSlot,
} from "../heatmap";
import { HeatTip, heatTipAlign } from "./heat-tip";

/**
 * 吞吐热力图（近 30/90 天档）：列 = 自然周（周一始），7 行 × N 列自适应铺满。
 *
 * - 6 级品牌紫阶（--heat-1…6，末档深紫 #4c1d95）固定阈值映射：
 *   0 灰白 / 1 浅紫 / 2–3 / 4–6 / 7–9 / ≥10 最深——图例条件恒定可读，
 *   不随窗口峰值漂移，悬停文案兜底精确数值；
 * - 悬停：样式化深色气泡（CSS group-hover）+ 原生 title（同文案，e2e 依赖
 *   「今天 {date} · 完成 {n} 项」）；
 * - 图表下方：左日期范围、右「少 → 多」图例；
 * - 列级从左向右波浪点亮（Motion stagger）；reduced motion 时静态渲染。
 */

/** 固定阈值 6 级映射：0 / 1 / 2–3 / 4–6 / 7–9 / ≥10（图例条件与之严格同源）。 */
export function heatLevel(count: number): number {
  if (count <= 0) {
    return 1;
  }

  if (count === 1) {
    return 2;
  }

  if (count <= 3) {
    return 3;
  }

  if (count <= 6) {
    return 4;
  }

  if (count <= 9) {
    return 5;
  }

  return 6;
}

/** 图例色块：档位 + 悬停条件文案（与 heatLevel 阈值严格同源，静态构造）。 */
const LEGEND_ITEMS = [
  { level: 2, text: (t: ReturnType<typeof useTranslations>) => t("heatCellDone", { value: 1 }) },
  { level: 3, text: (t: ReturnType<typeof useTranslations>) => t("heatCellDoneRange", { min: 2, max: 3 }) },
  { level: 4, text: (t: ReturnType<typeof useTranslations>) => t("heatCellDoneRange", { min: 4, max: 6 }) },
  { level: 5, text: (t: ReturnType<typeof useTranslations>) => t("heatCellDoneRange", { min: 7, max: 9 }) },
  { level: 6, text: (t: ReturnType<typeof useTranslations>) => t("heatCellDoneMax", { count: 10 }) },
];

/** 热力图入参。 */
export interface ThroughputHeatmapProps {
  /** 逐日吞吐点（`analysis.throughput`，三档均为逐日口径）。 */
  points: AnalysisTrendPoint[];
  /** 上海日历日「今天」（`YYYY-MM-DD`）。 */
  today: string;
}

/** 格子基准高度（px）；实际高度随左列剩余空间弹性生长（消除面板侧留白）。 */
const HEAT_CELL_BASIS = 30;
/** 格子弹性：basis 30px，剩余空间按行均分。 */
const CELL_FLEX = "1 1 30px";

/** 行星期标签：仅奇数序行显示（一/三/五/日），与原型一致。 */
const ROW_LABEL_KEYS = [
  "heatRowMon",
  "",
  "heatRowWed",
  "",
  "heatRowFri",
  "",
  "heatRowSun",
] as const;

/** 悬停文案：今天格加前缀；计数一律「完成 {n} 项」（0 也照常显示）。 */
export function heatCellTitle(
  label: string,
  value: string,
): string {
  return `${label} · ${value}`;
}

export function ThroughputHeatmap({
  points,
  today,
}: ThroughputHeatmapProps): React.ReactNode {
  const t = useTranslations("analysis");
  const reducedMotion = useReducedMotion();

  const columns = throughputHeatColumns(points, today);
  const windowStart = points[0]?.label ?? today;

  const titleForCell = (cell: HeatCell) => {
    const label = cell.isToday
      ? t("chartToday", { label: cell.date })
      : cell.date;

    return heatCellTitle(label, t("heatCellDone", { value: cell.count }));
  };

  const renderSlot = (
    slot: HeatCellSlot,
    slotIndex: number,
    align: "start" | "center" | "end",
  ) => {
    if (slot === null) {
      return (
        <div
          key={slotIndex}
          aria-hidden="true"
          style={{ flex: CELL_FLEX, minHeight: HEAT_CELL_BASIS }}
        />
      );
    }

    return (
      <div key={slotIndex} className="group relative" style={{ flex: CELL_FLEX }}>
        <div
          title={titleForCell(slot)}
          className="rounded-[8px]"
          style={{
            width: "100%",
            height: "100%",
            minHeight: HEAT_CELL_BASIS,
            background: `var(--heat-${heatLevel(slot.count)})`,
          }}
        />
        <HeatTip text={titleForCell(slot)} align={align} />
      </div>
    );
  };

  const renderColumn = (column: HeatCellSlot[], columnIndex: number) => {
    const align = heatTipAlign(
      columnIndex === 0,
      columnIndex === columns.length - 1,
    );
    const cells = column.map((slot, slotIndex) =>
      renderSlot(slot, slotIndex, align),
    );

    if (reducedMotion) {
      return (
        <div key={columnIndex} className="flex flex-col gap-[3px]">
          {cells}
        </div>
      );
    }

    return (
      <motion.div
        key={columnIndex}
        className="flex flex-col gap-[3px]"
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ delay: columnIndex * 0.04, duration: 0.25 }}
      >
        {cells}
      </motion.div>
    );
  };

  return (
    <div className="flex flex-col" style={{ flex: "1 1 auto" }}>
      <div className="flex gap-2" style={{ flex: "1 1 auto" }}>
        <div className="flex flex-col gap-[3px]">
          {ROW_LABEL_KEYS.map((key, index) => (
            <div
              key={index}
              className="flex items-center justify-end text-[12px] text-[var(--ink-500)]"
              style={{ flex: CELL_FLEX, minHeight: HEAT_CELL_BASIS }}
            >
              {key === "" ? null : t(key)}
            </div>
          ))}
        </div>
        <div
          className="grid min-w-0 gap-[3px]"
          style={{
            flex: "1 1 auto",
            gridTemplateColumns: `repeat(${columns.length}, minmax(0, 1fr))`,
          }}
        >
          {columns.map(renderColumn)}
        </div>
      </div>
      <div className="mt-3 flex items-center justify-between">
        <span className="text-[12px] text-[var(--ink-500)]">
          {t("heatRangeText", { start: windowStart, end: today })}
        </span>
        <div className="flex items-center gap-1.5">
          <span className="text-[12px] text-[var(--ink-500)]">
            {t("heatLegendLess")}
          </span>
          {LEGEND_ITEMS.map((item, index) => {
            const text = item.text(t);

            return (
              <span key={item.level} className="group relative">
                <span
                  title={text}
                  className="inline-block h-3 w-3 rounded-[3px]"
                  style={{ background: `var(--heat-${item.level})` }}
                />
                <HeatTip
                  text={text}
                  align={index === LEGEND_ITEMS.length - 1 ? "end" : "center"}
                />
              </span>
            );
          })}
          <span className="text-[12px] text-[var(--ink-500)]">
            {t("heatLegendMore")}
          </span>
        </div>
      </div>
    </div>
  );
}
