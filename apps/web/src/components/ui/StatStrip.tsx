import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import { SOFT_PANEL_SHELL } from "./card";

export type StatStripColumns = 4 | 5;

export type StatStripTone = "neutral" | "purple" | "warning" | "overdue" | "success";

const TONE_CLASS: Record<StatStripTone, string> = {
  neutral: "text-[var(--ink-500)]",
  purple: "text-[var(--purple-600)]",
  warning: "text-[var(--warning-600)]",
  overdue: "text-[var(--status-overdue)]",
  success: "text-[var(--success-500)]",
};

const GRID_CLASS: Record<StatStripColumns, string> = {
  4: "grid grid-cols-2 min-[861px]:grid-cols-4",
  5: "grid grid-cols-2 min-[481px]:grid-cols-3 min-[861px]:grid-cols-5",
};

const DIVIDER_CLASS: Record<StatStripColumns, string> = {
  4: "[&>*]:border-[var(--border-subtle)] [&>*:nth-child(2)]:border-l [&>*:nth-child(3)]:border-t min-[861px]:[&>*:nth-child(3)]:border-t-0 min-[861px]:[&>*:nth-child(3)]:border-l [&>*:nth-child(4)]:border-t [&>*:nth-child(4)]:border-l min-[861px]:[&>*:nth-child(4)]:border-t-0",
  5: "[&>*]:border-[var(--border-subtle)] [&>*:nth-child(2)]:border-l [&>*:nth-child(3)]:border-t min-[481px]:[&>*:nth-child(3)]:border-t-0 min-[481px]:[&>*:nth-child(3)]:border-l [&>*:nth-child(4)]:border-t [&>*:nth-child(4)]:border-l min-[481px]:[&>*:nth-child(4)]:border-l-0 min-[861px]:[&>*:nth-child(4)]:border-l min-[861px]:[&>*:nth-child(4)]:border-t-0 [&>*:nth-child(5)]:border-t min-[481px]:[&>*:nth-child(5)]:border-l min-[861px]:[&>*:nth-child(5)]:border-t-0",
};

export interface StatStripProps {
  columns?: StatStripColumns;
  ariaLabel?: string;
  className?: string;
  children: ReactNode;
}

export function StatStrip({
  columns = 4,
  ariaLabel,
  className,
  children,
}: StatStripProps) {
  return (
    <div
      data-testid="stat-strip"
      role={ariaLabel ? "group" : undefined}
      aria-label={ariaLabel}
      className={cn(SOFT_PANEL_SHELL, "overflow-hidden", className)}
    >
      <div className={cn(GRID_CLASS[columns], DIVIDER_CLASS[columns])}>
        {children}
      </div>
    </div>
  );
}

export interface StatStripCellProps {
  label: string;
  value: string | number;
  hint: string;
  color?: string;
  icon?: ReactNode;
  tone?: StatStripTone;
}

export function StatStripCell({
  label,
  value,
  hint,
  color,
  icon,
  tone = "neutral",
}: StatStripCellProps) {
  return (
    <div
      data-testid="stat-card"
      className="min-w-0 bg-[var(--surface-white)] p-4 min-[861px]:p-5"
    >
      <div className="flex items-center gap-2">
        {icon ? (
          <span
            aria-hidden="true"
            className={cn(
              "grid size-4 shrink-0 place-items-center [&_svg]:size-4",
              TONE_CLASS[tone],
            )}
          >
            {icon}
          </span>
        ) : null}
        <span className="min-w-0 truncate text-[13px] font-medium text-[var(--ink-500)]">
          {label}
        </span>
      </div>
      <div
        className="mt-1 text-[30px] font-bold leading-none tracking-[-0.01em] text-[var(--ink-900)]"
        style={color ? { color } : undefined}
      >
        {value}
      </div>
      <div className="mt-2 text-[12px] leading-[1.45] text-[var(--ink-400)]">
        {hint}
      </div>
    </div>
  );
}
