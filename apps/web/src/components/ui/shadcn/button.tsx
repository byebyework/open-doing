"use client";

/**
 * Vendored from shadcn/ui (new-york, Tailwind v4) @ 2026-11-02.
 * 适配:颜色经 globals.css 的 @theme 桥接消费 tokens.css 语义槽位;
 * 全站按钮统一胶囊形（rounded-[var(--radius-pill)]，2026-11-21 设计系统统一）;
 * 渐变主按钮(品牌 CTA)按 docs/archive/prototypes/login.html 增加 `gradient` variant;
 * 按压反馈:active:scale-[0.98](150ms,无过冲,Corporate 动效人格)。
 * buttonVariants 定义在 ./button-variants.ts（无 "use client"），
 * RSC 可直接 import 它给 Link 拼 className。
 */
import { Slot } from "@radix-ui/react-slot";
import type { VariantProps } from "class-variance-authority";
import * as React from "react";

import { cn } from "@/lib/utils";

import { buttonVariants } from "./button-variants";

function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<"button"> &
  VariantProps<typeof buttonVariants> & {
    asChild?: boolean;
  }) {
  const Comp = asChild ? Slot : "button";

  return (
    <Comp
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      {...props}
    />
  );
}

export { Button, buttonVariants };
