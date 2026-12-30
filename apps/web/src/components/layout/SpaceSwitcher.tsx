"use client";

import { CheckIcon } from "lucide-react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import { useTransition } from "react";

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/shadcn/dropdown-menu";

import {
  createWorkspaceHref,
  isSpacePathname,
  joinWorkspaceHref,
  resolveAmbientSpaceRef,
  spaceDashboardHref,
} from "@open-doing/core/lib/routes";
import type { WorkspaceRole } from "@open-doing/types";

/** 切换器展示所需的最小工作空间数据（由 Sidebar / MobileNav 传入）。 */
export interface SpaceSwitcherWorkspace {
  slug: string;
  name: string;
  role: WorkspaceRole;
}

/** SpaceSwitcher 入参。 */
export interface SpaceSwitcherProps {
  /** 当前用户所属工作空间，按服务端返回顺序渲染（首项为默认工作空间）。 */
  workspaces: SpaceSwitcherWorkspace[];
}

/**
 * 计算当前路由所属的工作空间 slug。
 *
 * `/space/{slug}` 及其子路径命中对应工作空间（slug ∈ workspaceSlugs 时）；
 * 其余路由（如 `/invites`、`/workspaces/new`）命中链接携带的 `?space=`
 * 参数（经白名单校验），保持侧栏空间上下文；无参数时不选中。
 * 作为纯函数导出，便于在 node 环境单独测试。
 */
export function selectedSpaceKey(
  pathname: string,
  workspaceSlugs: string[],
  ambientSpaceRef?: string | null,
): string | null {
  for (const slug of workspaceSlugs) {
    const base = `/space/${slug}`;
    // 用 `/` 边界判断前缀，避免 `/space/growthx` 误命中 `growth`。
    if (pathname === base || pathname.startsWith(`${base}/`)) return slug;
  }

  return ambientSpaceRef ?? null;
}

/**
 * 侧栏工作空间切换器。
 *
 * 菜单结构：全部工作空间（当前项高亮）/ 新建工作空间 / 凭码加入，
 * 不再有独立的个人空间项——个人数据就在默认工作空间里。
 * 工作空间列表由 Sidebar（server）取数后传入，当前选中项由 `usePathname`
 * 推导，点击菜单项用 `router.push` 跳转。
 */
export function SpaceSwitcher({ workspaces }: SpaceSwitcherProps) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const router = useRouter();
  const t = useTranslations("nav");
  // 空间切换是 RSC 重取数，用 transition 标记 pending：触发器降透明度
  // 作为「正在切换」的反馈（内容区由 loading 骨架接管）。
  const [switchPending, startSwitchTransition] = useTransition();

  const workspaceSlugs = workspaces.map((workspace) => workspace.slug);
  // 系统页上下文来自链接携带的 ?space= 参数（白名单校验）；空间路由以 pathname 为准。
  const urlSpace = isSpacePathname(pathname)
    ? null
    : resolveAmbientSpaceRef(searchParams.get("space"), workspaceSlugs);
  const selectedKey = selectedSpaceKey(pathname, workspaceSlugs, urlSpace);
  // 触发按钮展示当前路由对应的工作空间名；无上下文时回退默认工作空间
  //（列表按创建时间升序，首项即默认工作空间）。
  const currentLabel =
    workspaces.find((workspace) => workspace.slug === selectedKey)?.name ??
    workspaces[0]?.name ??
    t("myWorkspaces");

  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <button
          type="button"
          data-testid="space-switcher-trigger"
          title={currentLabel}
          className={`mx-2 mb-2 flex w-[calc(100%-1rem)] items-center gap-2 rounded-lg border border-[var(--border-default)] bg-white px-2.5 py-2 text-left text-[13px] transition-[color,background-color,border-color,opacity] duration-150 hover:border-[var(--border-strong)] hover:bg-[var(--surface-subtle)] group-data-[collapsed]/sidebar:mx-0 group-data-[collapsed]/sidebar:w-full group-data-[collapsed]/sidebar:justify-center group-data-[collapsed]/sidebar:px-0 ${
            switchPending ? "opacity-50" : ""
          }`}
        >
          <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--purple-600)]" />
          <span className="min-w-0 flex-1 truncate font-semibold text-[var(--ink-900)] group-data-[collapsed]/sidebar:hidden">
            {currentLabel}
          </span>
          <svg
            width="11"
            height="11"
            viewBox="0 0 24 24"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
            className="shrink-0 text-[var(--ink-400)] group-data-[collapsed]/sidebar:hidden"
            aria-hidden="true"
          >
            <path d="M6 9l6 6 6-6" />
          </svg>
        </button>
      </DropdownMenuTrigger>
      {/* 菜单宽度跟随触发器（antd 菜单默认不小于触发器宽度）。 */}
      <DropdownMenuContent
        align="start"
        className="w-[var(--radix-dropdown-menu-trigger-width)] min-w-48"
      >
        {/* 无工作空间时省略分组标题，避免出现空分组。 */}
        {workspaces.length > 0 ? (
          <DropdownMenuLabel>{t("myWorkspaces")}</DropdownMenuLabel>
        ) : null}
        {workspaces.map((workspace) => (
          <DropdownMenuItem
            key={workspace.slug}
            data-selected={selectedKey === workspace.slug ? "" : undefined}
            onSelect={() =>
              startSwitchTransition(() =>
                router.push(spaceDashboardHref(workspace.slug)),
              )
            }
          >
            <span className="flex min-w-0 flex-1 items-center gap-2">
              <span className="h-2 w-2 shrink-0 rounded-full bg-[var(--accent-lavender)]" />
              <span className="truncate">{workspace.name}</span>
            </span>
            {selectedKey === workspace.slug ? (
              <CheckIcon className="ml-auto size-4" aria-hidden="true" />
            ) : null}
          </DropdownMenuItem>
        ))}
        <DropdownMenuSeparator />
        <DropdownMenuItem
          onSelect={() =>
            startSwitchTransition(() => router.push(createWorkspaceHref()))
          }
        >
          {t("createWorkspace")}
        </DropdownMenuItem>
        <DropdownMenuItem
          onSelect={() =>
            startSwitchTransition(() => router.push(joinWorkspaceHref()))
          }
        >
          {t("joinByCode")}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
