import Link from "next/link";
import { Fragment, type JSX } from "react";

import { cn } from "@/lib/utils";

export interface BreadcrumbItem {
  /** 已翻译的层级标签(页面负责取词,组件零 i18n 依赖)。 */
  label: string;
  /** 可点击层级的链接;无 href 渲染为纯文本(如空间名等静态首段)。 */
  href?: string;
}

export interface BreadcrumbProps {
  /** nav 的 aria-label(页面传 `common.breadcrumb`)。 */
  ariaLabel: string;
  /** 层级自根到当前页,末段渲染为加粗当前页。 */
  items: BreadcrumbItem[];
  /** 追加到 nav 的布局类名。 */
  className?: string;
}

/**
 * 全站统一的面包屑:末段为当前页(加粗、truncate),
 * 非末段带 href 渲染为链接(管理后台先例样式),无 href 保持纯文本。
 */
export function Breadcrumb({ ariaLabel, items, className }: BreadcrumbProps): JSX.Element {
  const lastIndex = items.length - 1;
  return (
    <nav
      aria-label={ariaLabel}
      className={cn(
        "flex min-w-0 items-center gap-2 text-[13px] text-[var(--ink-400)]",
        className,
      )}
    >
      {items.map((item, index) => (
        <Fragment key={`${index}-${item.label}`}>
          {index > 0 ? (
            <span aria-hidden="true" className="shrink-0">
              /
            </span>
          ) : null}
          {index === lastIndex ? (
            <strong
              aria-current="page"
              className="min-w-0 truncate font-semibold text-[var(--ink-900)]"
            >
              {item.label}
            </strong>
          ) : item.href ? (
            <Link
              href={item.href}
              className="-mx-1 inline-flex min-h-8 min-w-0 items-center truncate rounded-[var(--radius-8)] px-1 py-1 text-[var(--ink-400)] no-underline transition-colors hover:text-[var(--purple-600)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40"
            >
              {item.label}
            </Link>
          ) : (
            <span className="min-w-0 truncate">{item.label}</span>
          )}
        </Fragment>
      ))}
    </nav>
  );
}
