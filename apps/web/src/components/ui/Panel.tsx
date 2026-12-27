import type { ComponentProps } from "react";

import { cn } from "@/lib/utils";

import { SOFT_PANEL_SHELL } from "./card";

/**
 * SoftPanel：工作区淡框分区。
 *
 * 只承担表面分组；内边距由调用方按信息密度传入。浮层、弹窗和关键表单仍应使用
 * CARD_SHELL / Dialog / Popover 自己的层级，不要用本组件替代 L5/L6 浮层。
 */
export function Panel({ className, ...props }: ComponentProps<"section">) {
  return <section className={cn(SOFT_PANEL_SHELL, className)} {...props} />;
}
