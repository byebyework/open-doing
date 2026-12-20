"use client";

/**
 * Vendored from shadcn/ui (new-york, Tailwind v4) @ 2026-11-02.
 * 无令牌适配(全部消费桥接槽位)。
 * 动效(2026-11-11 迁移到 motion/react):shadcn 自带的 tailwindcss-animate
 * 工具类在本仓库不存在(死类),此前改挂一层 iOS 风格的 CSS 动效(内容
 * 小行程弹簧);现按「动效全走 Motion」约定迁到 overlay-motion.ts
 * 的 popVariants。关闭保持桥用 createHeldOverlayRoot 的 immediate 模式
 * (保持 OD_MS.popOut=150ms):Root open 即时跟随 desiredOpen(否则保持窗口
 * 内再点触发器会被 Radix 算成「请求关闭」,首次重开点击是死的),退场内容经
 * MountContext 的保持值挂 Portal/Content 的 forceMount 维持挂载,窗口过后
 * 才真正卸载;窗口内内容 pointer-events:none 不可交互。缩放原点由 style 的
 * transform-origin 跟随 Radix 弹出的锚点角(--radix-dropdown-menu-content-
 * transform-origin),原 origin-(--radix-...) 类与旧的 CSS 动效类已删。
 *
 * SubContent(嵌套子菜单)只做入场:Radix Sub 关闭时同步卸载,没有可保持的
 * Root 窗口。保持桥给 Portal 挂的 forceMount 会经 PortalContext 泄漏给
 * MenuSubContent(它默认取 portalContext.forceMount),故 SubContent 显式
 * 传 forceMount={false} 关掉继承——否则子菜单与根菜单同批挂载:关闭态面板
 * 常驻可见,且子菜单的 DismissableLayer 先于根菜单注册进 layers,被 Radix
 * 算成 pointer-events:none 而点不了(项目依赖菜单踩过)。
 */
import * as DropdownMenuPrimitive from "@radix-ui/react-dropdown-menu";
import { CheckIcon, ChevronRightIcon, CircleIcon } from "lucide-react";
import { motion } from "motion/react";
import * as React from "react";

import {
  createHeldOverlayRoot,
  OD_MS,
  popVariants,
} from "@/components/ui/overlay-motion";
import { cn } from "@/lib/utils";

const {
  Root: DropdownMenuRoot,
  VisibleContext: DropdownMenuVisibleContext,
  MountContext: DropdownMenuMountContext,
} = createHeldOverlayRoot(DropdownMenuPrimitive.Root, {
  dataSlot: "dropdown-menu",
  exitMs: OD_MS.popOut,
  displayName: "DropdownMenu",
  mode: "immediate",
});

function DropdownMenu({
  // WHY: 默认非 modal——多选 CheckboxItem（onSelect preventDefault 保持开启）挂在
  // 表单 Dialog 内时，modal=true 的 body pointer-events:none 会吞掉提交点击
  // （组件层统一审查 I1）；非 modal 与旧 Popover 交互语义一致。
  modal = false,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Root>) {
  return <DropdownMenuRoot modal={modal} {...props} />;
}

function DropdownMenuPortal({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Portal>) {
  return (
    <DropdownMenuPrimitive.Portal data-slot="dropdown-menu-portal" {...props} />
  );
}

function DropdownMenuTrigger({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Trigger>) {
  return (
    <DropdownMenuPrimitive.Trigger
      data-slot="dropdown-menu-trigger"
      {...props}
    />
  );
}

function DropdownMenuContent({
  className,
  children,
  sideOffset = 4,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Content>) {
  const visible = React.useContext(DropdownMenuVisibleContext);
  const keepMounted = React.useContext(DropdownMenuMountContext);
  return (
    <DropdownMenuPrimitive.Portal forceMount={keepMounted || undefined}>
      <DropdownMenuPrimitive.Content
        asChild
        forceMount={keepMounted || undefined}
        sideOffset={sideOffset}
        {...props}
      >
        <motion.div
          data-slot="dropdown-menu-content"
          className={cn(
            "bg-popover text-popover-foreground z-50 max-h-(--radix-dropdown-menu-content-available-height) min-w-[8rem] overflow-x-hidden overflow-y-auto rounded-[var(--radius-12)] border border-[var(--border-subtle)] p-1.5 shadow-[var(--shadow-popover)] outline-hidden",
            className,
          )}
          style={{
            transformOrigin:
              "var(--radix-dropdown-menu-content-transform-origin)",
            // 退场保持窗口内内容不可交互。仅在 !visible 时才写入该键:
            // Radix 经 Slot 合并 style,打开态若显式写 undefined 会覆盖掉
            // DismissableLayer 的 pointer-events:auto,导致打开的浮层点不了。
            ...(visible ? {} : { pointerEvents: "none" as const }),
          }}
          initial={{ opacity: 0, scale: 0.96 }}
          animate={visible ? "open" : "closed"}
          variants={popVariants}
        >
          {children}
        </motion.div>
      </DropdownMenuPrimitive.Content>
    </DropdownMenuPrimitive.Portal>
  );
}

function DropdownMenuGroup({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Group>) {
  return (
    <DropdownMenuPrimitive.Group data-slot="dropdown-menu-group" {...props} />
  );
}

function DropdownMenuItem({
  className,
  inset,
  variant = "default",
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Item> & {
  inset?: boolean;
  variant?: "default" | "destructive";
}) {
  return (
    <DropdownMenuPrimitive.Item
      data-slot="dropdown-menu-item"
      data-inset={inset}
      data-variant={variant}
      className={cn(
        "focus:bg-accent data-[variant=destructive]:text-destructive data-[variant=destructive]:focus:bg-[var(--error-bg)] data-[variant=destructive]:focus:text-destructive data-[variant=destructive]:*:[svg]:!text-destructive [&_svg:not([class*='text-'])]:text-muted-foreground relative flex min-h-[34px] cursor-default items-center gap-2 rounded-[var(--radius-8)] px-2.5 py-1.5 text-[13px] outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 data-[inset]:pl-8 data-[selected]:bg-[var(--primary-bg)] data-[selected]:font-medium data-[selected]:text-[var(--primary)] [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    />
  );
}

function DropdownMenuCheckboxItem({
  className,
  children,
  checked,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.CheckboxItem>) {
  return (
    <DropdownMenuPrimitive.CheckboxItem
      data-slot="dropdown-menu-checkbox-item"
      className={cn(
        "focus:bg-accent relative flex min-h-[34px] cursor-default items-center gap-2 rounded-[var(--radius-8)] py-1.5 pr-2 pl-8 text-[13px] outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      checked={checked}
      {...props}
    >
      <span className="pointer-events-none absolute left-2 flex size-3.5 items-center justify-center">
        <DropdownMenuPrimitive.ItemIndicator>
          <CheckIcon className="size-4" />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.CheckboxItem>
  );
}

function DropdownMenuRadioGroup({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.RadioGroup>) {
  return (
    <DropdownMenuPrimitive.RadioGroup
      data-slot="dropdown-menu-radio-group"
      {...props}
    />
  );
}

function DropdownMenuRadioItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.RadioItem>) {
  return (
    <DropdownMenuPrimitive.RadioItem
      data-slot="dropdown-menu-radio-item"
      className={cn(
        "focus:bg-accent relative flex min-h-[34px] cursor-default items-center gap-2 rounded-[var(--radius-8)] py-1.5 pr-2 pl-8 text-[13px] outline-hidden select-none data-[disabled]:pointer-events-none data-[disabled]:opacity-50 [&_svg]:pointer-events-none [&_svg]:shrink-0 [&_svg:not([class*='size-'])]:size-4",
        className,
      )}
      {...props}
    >
      <span className="pointer-events-none absolute left-2 flex size-3.5 items-center justify-center">
        <DropdownMenuPrimitive.ItemIndicator>
          <CircleIcon className="size-2 fill-current" />
        </DropdownMenuPrimitive.ItemIndicator>
      </span>
      {children}
    </DropdownMenuPrimitive.RadioItem>
  );
}

function DropdownMenuLabel({
  className,
  inset,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Label> & {
  inset?: boolean;
}) {
  return (
    <DropdownMenuPrimitive.Label
      data-slot="dropdown-menu-label"
      data-inset={inset}
      className={cn(
        "px-2.5 pt-2 pb-1 text-[12px] font-medium text-[color:var(--color-text-muted)] data-[inset]:pl-8",
        className,
      )}
      {...props}
    />
  );
}

function DropdownMenuSeparator({
  className,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Separator>) {
  return (
    <DropdownMenuPrimitive.Separator
      data-slot="dropdown-menu-separator"
      className={cn("bg-[var(--border-subtle)] mx-2 my-1.5 h-px", className)}
      {...props}
    />
  );
}

function DropdownMenuShortcut({
  className,
  ...props
}: React.ComponentProps<"span">) {
  return (
    <span
      data-slot="dropdown-menu-shortcut"
      className={cn(
        "text-muted-foreground ml-auto text-xs tracking-widest",
        className,
      )}
      {...props}
    />
  );
}

function DropdownMenuSub({
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.Sub>) {
  return <DropdownMenuPrimitive.Sub data-slot="dropdown-menu-sub" {...props} />;
}

function DropdownMenuSubTrigger({
  className,
  inset,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubTrigger> & {
  inset?: boolean;
}) {
  return (
    <DropdownMenuPrimitive.SubTrigger
      data-slot="dropdown-menu-sub-trigger"
      data-inset={inset}
      className={cn(
        "focus:bg-accent data-[state=open]:bg-accent flex min-h-[34px] cursor-default items-center rounded-[var(--radius-8)] px-2.5 py-1.5 text-[13px] outline-hidden select-none data-[inset]:pl-8",
        className,
      )}
      {...props}
    >
      {children}
      <ChevronRightIcon className="ml-auto size-4" />
    </DropdownMenuPrimitive.SubTrigger>
  );
}

function DropdownMenuSubContent({
  className,
  children,
  ...props
}: React.ComponentProps<typeof DropdownMenuPrimitive.SubContent>) {
  return (
    // WHY: 关掉对 Portal forceMount(保持桥)的继承,见文件头注释。Radix 解构
    // `forceMount = portalContext.forceMount`,显式 false 即压过继承;其类型
    // 只声明了 `true | undefined`(false 运行时合法但未入型),故收窄断言。
    <DropdownMenuPrimitive.SubContent
      asChild
      forceMount={false as unknown as undefined}
      {...props}
    >
      <motion.div
        data-slot="dropdown-menu-sub-content"
        className={cn(
          "bg-popover text-popover-foreground z-50 min-w-[8rem] overflow-hidden rounded-[var(--radius-12)] border border-[var(--border-subtle)] p-1.5 shadow-[var(--shadow-popover)] outline-hidden",
          className,
        )}
        style={{
          transformOrigin: "var(--radix-dropdown-menu-content-transform-origin)",
        }}
        initial={{ opacity: 0, scale: 0.96 }}
        animate="open"
        variants={popVariants}
      >
        {children}
      </motion.div>
    </DropdownMenuPrimitive.SubContent>
  );
}

export {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuGroup,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuPortal,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuShortcut,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
};
