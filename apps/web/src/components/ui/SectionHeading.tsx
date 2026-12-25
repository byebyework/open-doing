import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

/** 详情页开放区块标题：用 16px 排版和可选操作区组织内容，不携带卡片外壳。 */
export function SectionHeading({
  title,
  actions,
  testId,
  id,
  className,
}: {
  title: ReactNode;
  actions?: ReactNode;
  testId?: string;
  id?: string;
  className?: string;
}) {
  return (
    <div
      className={cn(
        "mb-3 flex min-w-0 items-center justify-between gap-3",
        className,
      )}
    >
      <h2
        id={id}
        data-testid={testId}
        className="m-0 min-w-0 text-[16px] font-semibold leading-6 text-[var(--color-text)]"
      >
        {title}
      </h2>
      {actions ? (
        <div className="flex shrink-0 items-center gap-1">{actions}</div>
      ) : null}
    </div>
  );
}
