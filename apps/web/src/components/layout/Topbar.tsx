"use client";

import { useTranslations } from "next-intl";
import type { ReactNode } from "react";

import { BrandMark } from "@/components/ui/BrandMark";

import {
  toggleSidebarCollapsed,
  useSidebarCollapsed,
} from "./SidebarShell";

/** Topbar 入参。 */
export interface TopbarProps {
  /** 移动端导航入口（Task 6 接入 `<MobileNav />`），渲染在品牌标记之前。 */
  mobileNav?: ReactNode;
}

/**
 * 画布顶栏：侧栏伸缩按钮 + 移动端导航入口。
 *
 * 账户菜单与通知铃铛已移至侧栏底部（`SidebarFooter`）。
 */
export function Topbar({ mobileNav }: TopbarProps) {
  const t = useTranslations("nav");
  const sidebarCollapsed = useSidebarCollapsed();

  return (
    <header className="flex h-[60px] shrink-0 items-center gap-3 border-b border-[var(--border-subtle)] px-4 min-[861px]:gap-4 min-[861px]:px-6 has-[[data-app-topbar-context]:not(:empty)]:h-auto has-[[data-app-topbar-context]:not(:empty)]:min-h-[60px] has-[[data-app-topbar-context]:not(:empty)]:flex-wrap has-[[data-app-topbar-context]:not(:empty)]:gap-y-1 has-[[data-app-topbar-context]:not(:empty)]:py-2 min-[861px]:has-[[data-app-topbar-context]:not(:empty)]:flex-nowrap min-[861px]:has-[[data-app-topbar-context]:not(:empty)]:py-0">
      {/* 移动端导航入口（<861px 显示，由 MobileNav 负责） */}
      {mobileNav}

      {/* 桌面侧栏伸缩按钮（≤860px 无侧栏，随侧栏一并隐藏）；ghost 样式，
          hover 才显形，避免在扁平顶栏里突兀。 */}
      <button
        type="button"
        onClick={toggleSidebarCollapsed}
        aria-expanded={!sidebarCollapsed}
        aria-label={
          sidebarCollapsed ? t("expandSidebar") : t("collapseSidebar")
        }
        title={sidebarCollapsed ? t("expandSidebar") : t("collapseSidebar")}
        className="hidden size-9 shrink-0 items-center justify-center rounded-lg text-[var(--ink-500)] transition-colors duration-150 hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-900)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--primary)] min-[861px]:inline-flex"
      >
        {/* 面板折叠图标：外框 + 左分隔线 + chevron（收起时朝右） */}
        <svg
          width="18"
          height="18"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
        >
          <rect x="3" y="4.5" width="18" height="15" rx="2.5" />
          <path d="M9 4.5v15" />
          {sidebarCollapsed ? (
            <path d="M12.5 10l2.5 2-2.5 2" />
          ) : (
            <path d="M14.5 10L12 12l2.5 2" />
          )}
        </svg>
      </button>

      {/* 品牌标识仅移动端保留（<861px 无侧栏）；桌面端侧栏已有品牌区，
          顶栏重复展示信息冗余。 */}
      <BrandMark className="h-[26px] w-[26px] shrink-0 min-[861px]:hidden" />
      <div className="min-[861px]:hidden truncate text-[13px] text-[var(--ink-500)]">
        Open Doing
      </div>

      {/* 路由级上下文槽：详情页可把面包屑 portal 到顶栏，保持 AppShell 契约不变。 */}
      <div
        data-app-topbar-context=""
        className="flex min-w-0 flex-1 items-center max-[860px]:order-last max-[860px]:basis-full min-[861px]:basis-auto"
      />
    </header>
  );
}
