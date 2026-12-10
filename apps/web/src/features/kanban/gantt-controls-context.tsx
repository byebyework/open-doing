"use client";

import type { TaskStatus } from "@open-doing/types";
import { createContext, useContext, type ReactNode } from "react";

import type { GanttScale } from "./gantt-layout";

export type GanttStatusFilter = TaskStatus | "all";

export interface GanttControlsValue {
  scale: GanttScale;
  setScale: (scale: GanttScale) => void;
  status: GanttStatusFilter;
  setStatus: (status: GanttStatusFilter) => void;
  /** SpaceGantt 挂载时写入滚动回调；今天按钮触发（登记方在 Task 3）。 */
  todayScrollRef: { current: (() => void) | null };
}

export const GANTT_SCALE_PILL_LAYOUT_ID = "gantt-scale-pill";

const FALLBACK_VALUE: GanttControlsValue = {
  scale: "month",
  setScale: () => {},
  status: "all",
  setStatus: () => {},
  todayScrollRef: { current: null },
};

export const GanttControlsContext =
  createContext<GanttControlsValue>(FALLBACK_VALUE);

export function GanttControlsProvider({
  value,
  children,
}: {
  value: GanttControlsValue;
  children: ReactNode;
}) {
  return (
    <GanttControlsContext.Provider value={value}>
      {children}
    </GanttControlsContext.Provider>
  );
}

/** 读取甘特控件；无 provider（独立渲染 / 单测）时回退默认值（月刻度）。 */
export function useGanttControls(): GanttControlsValue {
  return useContext(GanttControlsContext);
}
