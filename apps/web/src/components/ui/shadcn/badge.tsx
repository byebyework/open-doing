/**
 * Vendored from shadcn/ui (new-york, Tailwind v4) @ 2026-11-02.
 * 适配:增加 `success`/`warning`/`info`/`status-*` 等项目扩展变体,
 * 颜色取自 tokens.css 任务状态组(--status-*),对齐原型 `.badge-*`。
 */
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import * as React from "react";

import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center justify-center rounded-[var(--tag-radius)] border px-2.5 py-0.5 text-[length:var(--tag-font-size)] font-medium w-fit whitespace-nowrap shrink-0 [&>svg]:size-3 gap-1 [&>svg]:pointer-events-none focus-visible:ring-[3px] focus-visible:ring-ring/40 transition-[color,box-shadow] overflow-hidden",
  {
    variants: {
      variant: {
        default: "border-transparent bg-primary text-primary-foreground",
        secondary: "border-transparent bg-secondary text-secondary-foreground",
        destructive: "border-transparent bg-destructive text-white",
        outline: "text-foreground",
        success: "border-transparent bg-[var(--status-done-bg)] text-[var(--status-done)]",
        warning: "border-transparent bg-[var(--status-due-soon-bg)] text-[var(--status-due-soon)]",
        info: "border-transparent bg-[var(--status-progress-bg)] text-[var(--status-progress)]",
        neutral: "border-transparent bg-[var(--status-todo-bg)] text-[var(--status-todo)]",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

function Badge({
  className,
  variant,
  asChild = false,
  ...props
}: React.ComponentProps<"span"> &
  VariantProps<typeof badgeVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot : "span";

  return (
    <Comp
      data-slot="badge"
      className={cn(badgeVariants({ variant }), className)}
      {...props}
    />
  );
}

export { Badge, badgeVariants };
