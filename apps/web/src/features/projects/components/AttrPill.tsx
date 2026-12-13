"use client";

import { useState, type ReactNode } from "react";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/shadcn/popover";

/**
 * 属性行 pill（Linear 式）：图标 + 标签 + 当前值，点击弹出轻量编辑层。
 * 从 ProjectForm 抽出共用（状态 pill / 表单属性行）。
 */
export interface AttrPillProps {
  testid: string;
  icon: React.ReactNode;
  /** 当前值（字符串或头像栈等节点）。 */
  label: React.ReactNode;
  value?: string;
  valueActive?: boolean;
  children: (close: () => void) => React.ReactNode;
  disabled?: boolean;
  /** 安静样式：无边框透明底（Linear 主列属性行口径）。 */
  quiet?: boolean;
  /** 追加到触发器的样式（如统一胶囊宽度的 min-w）。 */
  className?: string;
}

/** pill 触发器统一外壳（AttrPill 与 AttrPillMenu 共用；规格：docs/design-system.md）。 */
export function attrPillTriggerClass(quiet: boolean, className?: string) {
  return `inline-flex cursor-pointer items-center gap-1.5 rounded-full px-3 py-1.5 text-[13px] leading-none text-[var(--color-text)] transition-colors hover:bg-[var(--color-surface-hover)] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus-ring)] ${quiet ? "" : "border border-[var(--border)] bg-[var(--card)]"} ${className ?? ""}`;
}

export function AttrPill({
  testid,
  icon,
  label,
  value,
  valueActive,
  children,
  disabled,
  quiet = false,
  className,
}: AttrPillProps) {
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <button
          type="button"
          data-testid={testid}
          disabled={disabled}
          className={attrPillTriggerClass(quiet, className)}
        >
          <span className="text-[var(--color-text-muted)]">{icon}</span>
          <span>{label}</span>
          {value ? (
            <span className={valueActive ? "font-medium text-[var(--color-primary)]" : "text-[var(--color-text-secondary)]"}>
              {value}
            </span>
          ) : null}
        </button>
      </PopoverTrigger>
      <PopoverContent align="start" className="w-auto min-w-[180px] p-2">
        {children(() => setOpen(false))}
      </PopoverContent>
    </Popover>
  );
}

