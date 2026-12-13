"use client";

/**
 * Vendored from shadcn/ui (new-york, Tailwind v4) @ 2026-12-12.
 * 无令牌适配。
 * 动效：按「动效全走 Motion」约定挂 overlay-motion.ts 的 popVariants。
 * 关闭保持桥用 createHeldOverlayRoot 的 immediate 模式（保持 OD_MS.popOut=
 * 150ms）——tooltip 为 hover 触发、无 toggle 语义，Root open 即时跟随
 * desiredOpen，退场内容经 MountContext 的保持值挂 Portal/Content 的
 * forceMount 维持挂载，窗口内内容 pointer-events:none。缩放原点跟随
 * Radix 弹出锚点角（--radix-tooltip-content-transform-origin）。
 * Provider 不内嵌：多触发器共享同一 delay 计时，由消费方在面板根部
 * 统一挂 TooltipProvider。
 */
import * as TooltipPrimitive from "@radix-ui/react-tooltip";
import { motion } from "motion/react";
import * as React from "react";

import {
  createHeldOverlayRoot,
  OD_MS,
  popVariants,
} from "@/components/ui/overlay-motion";
import { cn } from "@/lib/utils";

const {
  Root: TooltipRoot,
  VisibleContext: TooltipVisibleContext,
  MountContext: TooltipMountContext,
} = createHeldOverlayRoot(TooltipPrimitive.Root, {
  dataSlot: "tooltip",
  exitMs: OD_MS.popOut,
  displayName: "Tooltip",
  mode: "immediate",
});

function Tooltip({ ...props }: React.ComponentProps<typeof TooltipPrimitive.Root>) {
  return <TooltipRoot {...props} />;
}

function TooltipTrigger({
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Trigger>) {
  return <TooltipPrimitive.Trigger data-slot="tooltip-trigger" {...props} />;
}

function TooltipContent({
  className,
  children,
  sideOffset = 4,
  ...props
}: React.ComponentProps<typeof TooltipPrimitive.Content>) {
  const visible = React.useContext(TooltipVisibleContext);
  const keepMounted = React.useContext(TooltipMountContext);
  return (
    <TooltipPrimitive.Portal forceMount={keepMounted || undefined}>
      <TooltipPrimitive.Content
        asChild
        forceMount={keepMounted || undefined}
        sideOffset={sideOffset}
        {...props}
      >
        <motion.div
          data-slot="tooltip-content"
          className={cn(
            "bg-popover text-popover-foreground z-50 rounded-[var(--radius-8)] border px-3 py-1.5 text-xs shadow-[var(--shadow-popover)] outline-hidden",
            className,
          )}
          style={{
            transformOrigin: "var(--radix-tooltip-content-transform-origin)",
            // 退场保持窗口内内容不可交互。仅在 !visible 时才写入该键：
            // Radix 经 Slot 合并 style，打开态若显式写 undefined 会覆盖掉
            // DismissableLayer 的 pointer-events:auto，导致打开的浮层点不了。
            ...(visible ? {} : { pointerEvents: "none" as const }),
          }}
          initial={{ opacity: 0, scale: 0.96 }}
          animate={visible ? "open" : "closed"}
          variants={popVariants}
        >
          {children}
        </motion.div>
      </TooltipPrimitive.Content>
    </TooltipPrimitive.Portal>
  );
}

const TooltipProvider = TooltipPrimitive.Provider;

export { Tooltip, TooltipTrigger, TooltipContent, TooltipProvider };
