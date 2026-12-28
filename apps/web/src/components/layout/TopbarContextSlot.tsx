"use client";

import { useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";

const TOPBAR_CONTEXT_SELECTOR = "[data-app-topbar-context]";

function subscribeTopbarContext(): () => void {
  return () => {};
}

function getTopbarContextSnapshot(): HTMLElement | null {
  return document.querySelector<HTMLElement>(TOPBAR_CONTEXT_SELECTOR);
}

function getServerTopbarContextSnapshot(): HTMLElement | null {
  return null;
}

/**
 * 把详情页头部内容传送进冻结 AppShell 的 Topbar 上下文插槽；
 * 插槽不存在时渲染 fallback，保持独立页面 / 测试环境可用。
 */
export function TopbarContextSlot({
  children,
  fallback,
}: {
  children: ReactNode;
  fallback: ReactNode;
}) {
  const topbarContext = useSyncExternalStore(
    subscribeTopbarContext,
    getTopbarContextSnapshot,
    getServerTopbarContextSnapshot,
  );

  if (!topbarContext) return <>{fallback}</>;

  return createPortal(children, topbarContext);
}
