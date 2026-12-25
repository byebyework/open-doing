import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** 任务详情属性列表：以 dl/dt/dd 建立标签—值语义与对齐。 */
export function PropertyList({
  children,
  className,
}: {
  children: ReactNode;
  className?: string;
}) {
  return <dl className={cn("m-0 flex min-w-0 flex-col", className)}>{children}</dl>;
}

/** 单个属性行；interactive 仅用于含选择器/菜单等可操作控件的行。 */
export function PropertyRow({
  label,
  children,
  interactive = false,
  className,
}: {
  label: ReactNode;
  children: ReactNode;
  interactive?: boolean;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "grid min-h-[var(--task-detail-property-row-height)] grid-cols-[var(--task-detail-label-width)_minmax(0,1fr)] items-center gap-3 rounded-[var(--radius-8)] px-2",
        interactive &&
          "transition-colors hover:bg-[var(--color-surface-hover)] focus-within:bg-[var(--color-surface-hover)]",
        className,
      )}
    >
      <dt className="min-w-0 truncate text-[13px] leading-5 text-[var(--color-text-muted)]">
        {label}
      </dt>
      <dd className="m-0 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[13px] font-medium leading-5 text-[var(--color-text)] [&>*]:min-w-0 [&>*]:break-words">
        {children}
      </dd>
    </div>
  );
}
