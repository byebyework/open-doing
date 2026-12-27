import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** 详情页开放区块标题：用 16px 排版和可选操作区组织内容，不携带卡片外壳。 */
export function SectionHeading({
  title,
  actions,
  testId,
  id,
  className,
  size = "detail",
}: {
  title: ReactNode;
  actions?: ReactNode;
  testId?: string;
  id?: string;
  className?: string;
  /** detail = 详情页 16px 子区块；dashboard = 工作台 22px 一级分区。 */
  size?: "detail" | "dashboard";
}) {
  const dashboard = size === "dashboard";

  return (
    <div
      className={cn(
        "flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2",
        dashboard ? "mb-4" : "mb-3 gap-3",
        className,
      )}
    >
      <h2
        id={id}
        data-testid={testId}
        className={cn(
          "m-0 min-w-0",
          dashboard
            ? "text-[22px] font-bold leading-[1.25] tracking-[-0.01em] text-[var(--color-text)]"
            : "text-[16px] font-semibold leading-6 text-[var(--color-text)]",
        )}
      >
        {title}
      </h2>
      {actions ? (
        <div
          className={cn(
            "flex min-w-0 flex-wrap items-center justify-end gap-x-3 gap-y-1",
            dashboard
              ? "text-[12px] font-normal text-[var(--color-text-muted)]"
              : "shrink-0 gap-1",
          )}
        >
          {actions}
        </div>
      ) : null}
    </div>
  );
}
