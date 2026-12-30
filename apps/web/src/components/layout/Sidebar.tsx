import Link from "next/link";
import type { ReactNode } from "react";

import { BrandMark } from "@/components/ui/BrandMark";
import type { User } from "@open-doing/types";
import { listWorkspacesWithRoleForUser } from "@open-doing/core/features/workspaces/service";
import { resolveHomeHref } from "@/features/workspaces/home";

import { SidebarFooter } from "./SidebarFooter";
import { SidebarShell } from "./SidebarShell";
import { SpaceSwitcher } from "./SpaceSwitcher";

/** Sidebar 入参。 */
export interface SidebarProps {
  /** 当前空间导航段（由 `<SpaceNav />` 渲染）。 */
  nav: ReactNode;
  /** 当前登录用户；底部账户区与团队列表共用。 */
  user: User | null;
}

/**
 * 应用左侧栏：Logo + 工作空间切换器 + 当前空间导航 + 底部账户/通知区。
 *
 * 本组件为 server component：读取当前用户的工作空间与本人角色，把可序列化的
 * `{ slug, name, role }` 交给 `SpaceSwitcher` 渲染真实切换菜单。
 * 导航内容（当前空间模块 + 账号分组）由 `SpaceNav` 负责，
 * 本组件只提供顺序与滚动容器。
 * ≤860px 整体隐藏（移动端入口由 `MobileNav` 提供）。
 * 伸缩（展开 232px / 收起 68px 图标栏）由 `SidebarShell` 提供：
 * aside 元素与收起状态在 client 壳上，本组件只渲染壳内内容。
 */
export async function Sidebar({ nav, user }: SidebarProps) {
  const [workspaces, homeHref] = await Promise.all([
    user ? listWorkspacesWithRoleForUser(user.id) : [],
    user ? resolveHomeHref(user.id) : "/",
  ]);

  return (
    <SidebarShell>
      <div className="flex min-h-0 flex-1 flex-col gap-2">
        {/* 品牌区：收起态只留渐变 mark，居中 */}
        <Link
          href={homeHref}
          className="mb-2 flex items-center gap-2.5 px-3 py-2 text-[var(--ink-900)] no-underline hover:text-[var(--ink-900)] group-data-[collapsed]/sidebar:justify-center group-data-[collapsed]/sidebar:px-0"
        >
          <BrandMark className="h-[30px] w-[30px] shrink-0" />
          <span className="text-[15px] font-extrabold tracking-[-0.01em] group-data-[collapsed]/sidebar:hidden">
            Open Doing
          </span>
        </Link>

        {/* 空间切换器：工作空间列表由服务端取数，交互在 client 组件内 */}
        <SpaceSwitcher
          workspaces={workspaces.map(({ workspace, role }) => ({
            slug: workspace.slug,
            name: workspace.name,
            role,
          }))}
        />

        {/* 当前空间导航 */}
        <nav className="flex min-h-0 flex-1 flex-col gap-1 overflow-y-auto">
          {nav}
        </nav>
      </div>

      <SidebarFooter user={user} />
    </SidebarShell>
  );
}
