"use client";

import type { ReactNode } from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuTrigger,
} from "@/components/ui/shadcn/dropdown-menu";

import { attrPillTriggerClass } from "./AttrPill";

/**
 * 属性行 pill 的菜单形态（组件层统一 Task 2）：Linear 式触发器 + vendored
 * DropdownMenu 基座——获得键盘导航与统一菜单项 hover（bg-accent）。
 * 宿主 Calendar 的 pill 走 AttrPill（Popover 保留气泡类），纯选项列表走本组件。
 * 内容由调用方用 DropdownMenuItem / DropdownMenuCheckboxItem 组装。
 */
export interface AttrPillMenuProps {
  testid: string;
  icon: ReactNode;
  label: ReactNode;
  value?: string;
  valueActive?: boolean;
  disabled?: boolean;
  quiet?: boolean;
  /** 追加到触发器的样式（如统一胶囊宽度的 min-w）。 */
  className?: string;
  /** 追加到 DropdownMenuContent 的样式（如 max-h 滚动）。 */
  contentClassName?: string;
  children: ReactNode;
}

export function AttrPillMenu({
  testid,
  icon,
  label,
  value,
  valueActive,
  disabled,
  quiet = false,
  className,
  contentClassName,
  children,
}: AttrPillMenuProps) {
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild disabled={disabled}>
        <button type="button" data-testid={testid} className={attrPillTriggerClass(quiet, className)}>
          <span className="text-[var(--color-text-muted)]">{icon}</span>
          <span>{label}</span>
          {value ? (
            <span
              className={
                valueActive ? "font-medium text-[var(--color-primary)]" : "text-[var(--color-text-secondary)]"
              }
            >
              {value}
            </span>
          ) : null}
        </button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="start" className={contentClassName}>
        {children}
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
