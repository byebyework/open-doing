"use client";

/**
 * Vendored from shadcn/ui (new-york, Tailwind v4) @ 2026-11-02.
 * 适配:危险色 aria-invalid;尺寸保留官方默认。
 * 动效(2026-11-11 迁移到 motion/react):shadcn 自带的 tailwindcss-animate
 * 工具类在本仓库不存在(死类),此前改挂一层 iOS 风格的 CSS 动效(内容
 * 小行程弹簧);现按「动效全走 Motion」约定迁到 overlay-motion.ts
 * 的 popVariants。关闭保持桥用 createHeldOverlayRoot 的 immediate 模式
 * (保持 OD_MS.popOut=150ms):Root open 即时跟随 desiredOpen,退场内容经
 * MountContext 的保持值挂 Portal/Content 的 forceMount 维持挂载,窗口过后
 * 才真正卸载;窗口内内容 pointer-events:none 不可交互。缩放原点由 style 的
 * transform-origin 跟随 Radix 弹出的锚点角(--radix-select-content-
 * transform-origin),原 origin-(--radix-...) 类与旧的 CSS 动效类已删。
 * 选项点选/键盘回车仍即时触发 value 变更与 Root onOpenChange(false),
 * 关闭后由保持桥播放退场再卸载,不影响选择语义。
 */
import * as SelectPrimitive from "@radix-ui/react-select";
import { CheckIcon, ChevronDownIcon, ChevronUpIcon } from "lucide-react";
import { motion } from "motion/react";
import * as React from "react";

import {
  createHeldOverlayRoot,
  OD_MS,
  popVariants,
} from "@/components/ui/overlay-motion";
import { cn } from "@/lib/utils";

const {
  Root: SelectRoot,
  VisibleContext: SelectVisibleContext,
  MountContext: SelectMountContext,
} = createHeldOverlayRoot(SelectPrimitive.Root, {
  dataSlot: "select",
  exitMs: OD_MS.popOut,
  displayName: "Select",
  mode: "immediate",
});

function Select({
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Root>) {
  return <SelectRoot {...props} />;
}

function SelectGroup({
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Group>) {
  return <SelectPrimitive.Group data-slot="select-group" {...props} />;
}

function SelectValue({
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Value>) {
  return <SelectPrimitive.Value data-slot="select-value" {...props} />;
}

function SelectTrigger({
  className,
  size = "default",
  variant = "default",
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Trigger> & {
  size?: "sm" | "default";
  variant?: "default" | "ghost";
}) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      data-size={size}
      className={cn(
        "border-input data-[placeholder]:text-muted-foreground [&_svg:not([class*='text-'])]:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/40 aria-invalid:border-[var(--error)] aria-invalid:ring-[var(--error)]/25 flex w-fit items-center justify-between gap-2 rounded-[var(--radius-8)] border bg-card px-3 py-2 text-sm whitespace-nowrap shadow-xs transition-[color,box-shadow] outline-none focus-visible:ring-[3px] aria-invalid:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50 data-[size=default]:h-[var(--input-height)] data-[size=sm]:h-8 *:data-[slot=select-value]:line-clamp-1 *:data-[slot=select-value]:flex *:data-[slot=select-value]:items-center *:data-[slot=select-value]:gap-2 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        variant === "ghost" &&
          "h-8 border-transparent bg-transparent px-2 shadow-none hover:bg-[var(--color-surface-hover)] focus-visible:border-transparent data-[placeholder]:text-[var(--color-text-muted)] data-[size=default]:h-8 [&_svg]:text-[var(--color-text-faint)]",
        className,
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <ChevronDownIcon className="size-4 opacity-50" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

function SelectContent({
  className,
  children,
  position = "popper",
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Content>) {
  const visible = React.useContext(SelectVisibleContext);
  const keepMounted = React.useContext(SelectMountContext);
  return (
    <SelectPrimitive.Portal forceMount={keepMounted || undefined}>
      <SelectPrimitive.Content
        asChild
        forceMount={keepMounted || undefined}
        position={position}
        {...props}
      >
        <motion.div
          data-slot="select-content"
          className={cn(
            "bg-popover text-popover-foreground relative z-50 max-h-(--radix-select-content-available-height) min-w-[8rem] overflow-x-hidden overflow-y-auto rounded-[var(--radius-12)] border border-[var(--border-subtle)] p-1.5 shadow-[var(--shadow-popover)] outline-hidden",
            position === "popper" &&
              "data-[side=bottom]:translate-y-1 data-[side=left]:-translate-x-1 data-[side=right]:translate-x-1 data-[side=top]:-translate-y-1",
            className,
          )}
          style={{
            transformOrigin: "var(--radix-select-content-transform-origin)",
            // 退场保持窗口内内容不可交互。仅在 !visible 时才写入该键:
            // Radix 经 Slot 合并 style,打开态若显式写 undefined 会覆盖掉
            // DismissableLayer 的 pointer-events:auto,导致打开的浮层点不了。
            ...(visible ? {} : { pointerEvents: "none" as const }),
          }}
          initial={{ opacity: 0, scale: 0.96 }}
          animate={visible ? "open" : "closed"}
          variants={popVariants}
        >
          <SelectScrollUpButton />
          <SelectPrimitive.Viewport
            className={cn(
              "p-1.5",
              position === "popper" &&
                "h-[var(--radix-select-trigger-height)] w-full min-w-[var(--radix-select-trigger-width)] scroll-my-1",
            )}
          >
            {children}
          </SelectPrimitive.Viewport>
          <SelectScrollDownButton />
        </motion.div>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
}

function SelectLabel({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Label>) {
  return (
    <SelectPrimitive.Label
      data-slot="select-label"
      className={cn(
        "px-2.5 pt-2 pb-1 text-[12px] font-medium text-[color:var(--color-text-muted)]",
        className,
      )}
      {...props}
    />
  );
}

function SelectItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        "focus:bg-accent [&_svg:not([class*='text-'])]:text-muted-foreground relative flex min-h-[34px] w-full cursor-default items-center gap-2 rounded-[var(--radius-8)] py-1.5 pr-8 pl-2.5 text-[13px] outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4 *:[span]:last:flex *:[span]:last:items-center *:[span]:last:gap-2",
        className,
      )}
      {...props}
    >
      <span className="absolute right-2 flex size-3.5 items-center justify-center">
        <SelectPrimitive.ItemIndicator>
          <CheckIcon className="size-4" />
        </SelectPrimitive.ItemIndicator>
      </span>
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
    </SelectPrimitive.Item>
  );
}

function SelectSeparator({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Separator>) {
  return (
    <SelectPrimitive.Separator
      data-slot="select-separator"
      className={cn(
        "bg-[var(--border-subtle)] pointer-events-none mx-2 my-1.5 h-px",
        className,
      )}
      {...props}
    />
  );
}

function SelectScrollUpButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollUpButton>) {
  return (
    <SelectPrimitive.ScrollUpButton
      data-slot="select-scroll-up-button"
      className={cn(
        "flex cursor-default items-center justify-center py-1",
        className,
      )}
      {...props}
    >
      <ChevronUpIcon className="size-4" />
    </SelectPrimitive.ScrollUpButton>
  );
}

function SelectScrollDownButton({
  className,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.ScrollDownButton>) {
  return (
    <SelectPrimitive.ScrollDownButton
      data-slot="select-scroll-down-button"
      className={cn(
        "flex cursor-default items-center justify-center py-1",
        className,
      )}
      {...props}
    >
      <ChevronDownIcon className="size-4" />
    </SelectPrimitive.ScrollDownButton>
  );
}

export {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectScrollDownButton,
  SelectScrollUpButton,
  SelectSeparator,
  SelectTrigger,
  SelectValue,
};
