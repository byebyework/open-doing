"use client";

import { useTranslations } from "next-intl";
import { motion, useReducedMotion } from "motion/react";

import type { AnalysisTrendPoint } from "@open-doing/core/features/analysis/service";

import { HeatTip, heatTipAlign } from "./heat-tip";
import { heatCellTitle } from "../heatmap";

/**
 * 近 7 天吞吐轨道柱（原型样式）：浅灰圆角轨道 + 紫渐变底部填充，
 * 填充高度 ∝ count / max；无坐标轴与网格，轨道下标 MM-DD。
 * 悬停与热力图同款：深色气泡 + 原生 title（「{date} · 完成 {n} 项」）。
 */

/** 轨道基准高度（px）：202 + 间距 + 日期行 = 与热力图 7 行基准总高对齐，切换档位时卡片高度恒定。 */
const TRACK_BASIS = 202;
/** 轨道弹性：basis 202px，剩余空间全给轨道。 */
const TRACK_FLEX = "1 1 202px";

/** 轨道最大宽度（px）；窄屏由网格轨道收缩。 */
const MAX_TRACK_WIDTH = 64;

/** 填充渐变：底部品牌紫 → 顶部深紫（与热力阶末两档同源）。 */
const FILL_GRADIENT = "linear-gradient(to top, var(--heat-5), var(--heat-6))";

/** 轨道柱入参。 */
export interface ThroughputTrackBarsProps {
  /** 逐日吞吐点（近 7 天，`analysis.throughput`）。 */
  points: AnalysisTrendPoint[];
  /** 上海日历日「今天」（`YYYY-MM-DD`）。 */
  today: string;
}

export function ThroughputTrackBars({
  points,
  today,
}: ThroughputTrackBarsProps): React.ReactNode {
  const t = useTranslations("analysis");
  const reducedMotion = useReducedMotion();

  const max = Math.max(1, ...points.map((point) => point.count));

  if (points.length === 0) {
    return null;
  }

  const titleFor = (point: AnalysisTrendPoint) => {
    const label =
      point.label === today
        ? t("chartToday", { label: point.label })
        : point.label;

    return heatCellTitle(label, t("heatCellDone", { value: point.count }));
  };

  return (
    <div
      className="grid gap-3"
      style={{
        flex: "1 1 auto",
        gridTemplateColumns: `repeat(${points.length}, minmax(0, 1fr))`,
      }}
    >
      {points.map((point, index) => {
        const tip = titleFor(point);
        const fillPercent = Math.round((point.count / max) * 100);
        const align = heatTipAlign(
          index === 0,
          index === points.length - 1,
        );
        const fill = (
          <div
            className="absolute inset-x-0 bottom-0 rounded-[10px]"
            style={{
              height: `${fillPercent}%`,
              background: FILL_GRADIENT,
            }}
          />
        );

        const column = (
          <>
            <div
              className="group relative w-full"
              style={{
                flex: TRACK_FLEX,
                minHeight: TRACK_BASIS,
                maxWidth: MAX_TRACK_WIDTH,
              }}
            >
              <div
                title={tip}
                aria-label={tip}
                tabIndex={0}
                className="absolute inset-0 overflow-hidden rounded-[10px] focus:outline-none"
                style={{ background: "var(--heat-1)" }}
              >
                {reducedMotion ? (
                  fill
                ) : (
                  <motion.div
                    className="absolute inset-x-0 bottom-0 rounded-[10px]"
                    style={{
                      height: `${fillPercent}%`,
                      background: FILL_GRADIENT,
                      transformOrigin: "bottom",
                    }}
                    initial={{ scaleY: 0 }}
                    animate={{ scaleY: 1 }}
                    transition={{ delay: index * 0.05, duration: 0.3 }}
                  />
                )}
              </div>
              <HeatTip text={tip} align={align} />
            </div>
            <span className="text-[12px] text-[var(--ink-500)]">
              {point.label.slice(5)}
            </span>
          </>
        );

        // 整列 opacity 波浪点亮（与热力图同参数）；填充 scaleY 交由 MotionConfig 门控。
        if (reducedMotion) {
          return (
            <div
              key={point.label}
              className="flex flex-col items-center gap-2"
            >
              {column}
            </div>
          );
        }

        return (
          <motion.div
            key={point.label}
            className="flex flex-col items-center gap-2"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            transition={{ delay: index * 0.04, duration: 0.25 }}
          >
            {column}
          </motion.div>
        );
      })}
    </div>
  );
}
