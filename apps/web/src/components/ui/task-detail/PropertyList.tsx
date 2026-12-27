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

/**
 * 属性栏控件的统一对齐类。
 *
 * 控件自身保留 8px 内边距作为 Hover/Focus 命中区域，同时用 -ml-2 把内容
 * 左缘拉回 dd 的 0 坐标，使 Select / DatePicker / 文本值从同一条基线开始。
 */
export const PROPERTY_VALUE_CONTROL_CLASS =
  "-ml-2 h-8 max-w-full rounded-[var(--radius-8)] px-2 text-[13px] md:text-[13px]";

/** Badge 自带 10px 左内边距，用等宽负外边距把文案拉回统一基线。 */
export const PROPERTY_VALUE_BADGE_CLASS = "-ml-2.5";

/** 单个属性行；interactive 仅用于含选择器/菜单等可操作控件的行。 */
export function PropertyRow({
  label,
  icon,
  children,
  interactive = false,
  className,
}: {
  label: ReactNode;
  icon?: ReactNode;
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
      <dt className="flex min-w-0 items-center gap-1.5 text-[13px] leading-5 text-[var(--color-text-muted)]">
        {icon ? (
          <span aria-hidden="true" className="inline-flex size-3.5 flex-none items-center justify-center text-[var(--color-text-faint)] [&_svg]:size-3.5">
            {icon}
          </span>
        ) : null}
        <span className="min-w-0 truncate">{label}</span>
      </dt>
      <dd className="m-0 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-[13px] font-medium leading-5 text-[var(--color-text)] [&>*]:min-w-0 [&>*]:break-words">
        {children}
      </dd>
    </div>
  );
}
