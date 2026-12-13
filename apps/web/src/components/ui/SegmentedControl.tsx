"use client";

import { motion } from "motion/react";
import { useId, useRef, type KeyboardEvent, type ReactNode } from "react";

import { OD_EASE, OD_MS } from "@/components/ui/overlay-motion";
import { cn } from "@/lib/utils";

/**
 * 分段控件（组件层统一 Task 9 的唯一规格，源自 TasksViewTabs 的 pill 形态）：
 * 浅灰轨道 + 白色滑动指示胶囊（Motion layoutId，reducedMotion 下瞬时定位）。
 *
 * 语义两档：`semantics="tab"` 为 tabs 惯例（roving tabindex + 方向键游走不回绕、
 * 焦点随迁、aria-selected，配 id/panelId）；`semantics="group"` 为 aria-pressed
 * 按钮组。尺寸两档：default（h-7/13px）、sm（h-6/12px，密排工具栏）。
 */
export interface SegmentedOption {
  value: string;
  label: ReactNode;
  icon?: ReactNode;
  testId?: string;
  /** semantics="tab" 时该 tab 的 DOM id（与 panelId 配对供 aria-controls）。 */
  id?: string;
  /** semantics="tab" 时 aria-controls 指向的面板 id。 */
  panelId?: string;
}

export function SegmentedControl({
  options,
  value,
  onValueChange,
  size = "default",
  semantics = "group",
  layoutId,
  ariaLabel,
  className,
  testId,
}: {
  options: readonly SegmentedOption[];
  value: string;
  onValueChange: (value: string) => void;
  size?: "default" | "sm";
  semantics?: "tab" | "group";
  /** 指示胶囊的 Motion layoutId；缺省由 useId 派生（多实例互不冲突）。 */
  layoutId?: string;
  ariaLabel?: string;
  className?: string;
  /** 轨道容器的 data-testid（e2e 锚定用）。 */
  testId?: string;
}) {
  const autoId = useId();
  const pillLayoutId = layoutId ?? `segmented-${autoId}`;
  const refs = useRef(new Map<string, HTMLButtonElement>());

  const activeIndex = Math.max(
    0,
    options.findIndex((option) => option.value === value),
  );

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (semantics !== "tab") return;
    if (event.key !== "ArrowRight" && event.key !== "ArrowLeft") return;
    const next =
      event.key === "ArrowRight"
        ? Math.min(activeIndex + 1, options.length - 1)
        : Math.max(activeIndex - 1, 0);
    const nextValue = options[next]?.value;
    if (!nextValue || nextValue === value) return;
    onValueChange(nextValue);
    refs.current.get(nextValue)?.focus();
  }

  const track =
    "inline-flex items-center gap-0.5 rounded-[var(--radius-pill)] bg-(--ink-900)/[0.04] p-[3px]";
  const segment =
    size === "sm"
      ? "relative inline-flex h-6 cursor-pointer items-center justify-center gap-1 rounded-[var(--radius-pill)] px-2.5 text-[12px] leading-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--primary)]"
      : "relative inline-flex h-7 cursor-pointer items-center justify-center gap-1 rounded-[var(--radius-pill)] px-3 text-[13px] leading-none focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--primary)]";

  return (
    <div
      role={semantics === "tab" ? "tablist" : "group"}
      aria-label={ariaLabel}
      data-layout-id={pillLayoutId}
      data-testid={testId}
      onKeyDown={handleKeyDown}
      className={cn(track, className)}
    >
      {options.map((option) => {
        const active = option.value === value;
        const common = {
          "data-testid": option.testId,
          className: cn(
            segment,
            active
              ? "font-semibold text-primary"
              : "text-[var(--ink-500)] hover:text-[var(--ink-900)]",
          ),
          children: (
            <>
              {active && (
                <motion.span
                  layoutId={pillLayoutId}
                  aria-hidden="true"
                  className="absolute inset-0 rounded-[var(--radius-pill)] bg-(--surface-white) shadow-[var(--shadow-rest)]"
                  transition={{ duration: OD_MS.popIn / 1000, ease: OD_EASE.springIn }}
                />
              )}
              <span className="relative z-10 flex items-center gap-1">
                {option.icon}
                {option.label}
              </span>
            </>
          ),
        };
        if (semantics === "tab") {
          return (
            <button
              key={option.value}
              {...common}
              type="button"
              role="tab"
              id={option.id}
              aria-controls={option.panelId}
              aria-selected={active}
              tabIndex={active ? 0 : -1}
              ref={(node) => {
                if (node) refs.current.set(option.value, node);
                else refs.current.delete(option.value);
              }}
              onClick={() => onValueChange(option.value)}
            />
          );
        }
        return (
          <button
            key={option.value}
            {...common}
            type="button"
            aria-pressed={active}
            onClick={() => onValueChange(option.value)}
          />
        );
      })}
    </div>
  );
}
