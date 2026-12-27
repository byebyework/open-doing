"use client";

import { useSyncExternalStore } from "react";
import { createPortal } from "react-dom";

import { Breadcrumb, type BreadcrumbProps } from "@/components/ui/Breadcrumb";
import { cn } from "@/lib/utils";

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
 * 将路由级面包屑渲染进冻结 AppShell 已提供的 Topbar 上下文插槽。
 *
 * 插槽不存在时回退到文档流，保持独立页面/测试环境中的原有可用性。
 */
export function TopbarBreadcrumb({ className, ...props }: BreadcrumbProps) {
  const topbarContext = useSyncExternalStore(
    subscribeTopbarContext,
    getTopbarContextSnapshot,
    getServerTopbarContextSnapshot,
  );

  const breadcrumb = (
    <Breadcrumb
      {...props}
      className={cn(topbarContext ? "min-w-0 flex-1" : "mb-4", className)}
    />
  );

  if (!topbarContext) return breadcrumb;

  return createPortal(breadcrumb, topbarContext);
}
