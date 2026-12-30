import { getCurrentUser } from "@/features/auth/session";
import { listReceivedInvites } from "@/features/workspaces/invites/service";
import { listWorkspacesWithRoleForUser } from "@open-doing/core/features/workspaces/service";
import type { WorkspaceRole } from "@open-doing/types";

/** 侧栏 / 移动 Drawer 共用的导航数据（可序列化，供 client 组件消费）。 */
export interface SpaceNavData {
  /** 当前用户所属工作空间及本人角色（按创建时间升序，首项即默认工作空间）。 */
  workspaces: { slug: string; name: string; role: WorkspaceRole }[];
  /** 待处理邀请数（仅统计 status === "pending"）。 */
  pendingInviteCount: number;
  /** 是否已登录；未登录时导航整体不渲染。 */
  loggedIn: boolean;
  /** 系统管理员标记；账号分组里据此渲染「管理控制台」入口。 */
  isAdmin: boolean;
}

/**
 * 一次取齐导航所需数据。
 *
 * 布局层调用一次，分别交给桌面侧栏（`SpaceNav`）与移动 Drawer
 * 渲染同一棵导航树，避免两处各查一次库。
 * 未登录返回空数据（`loggedIn: false`），由消费方短路为 null。
 */
export async function getSpaceNavData(): Promise<SpaceNavData> {
  const user = await getCurrentUser();
  if (!user) {
    return { workspaces: [], pendingInviteCount: 0, loggedIn: false, isAdmin: false };
  }

  const [memberships, received] = await Promise.all([
    listWorkspacesWithRoleForUser(user.id),
    listReceivedInvites(user.id),
  ]);

  return {
    workspaces: memberships.map(({ workspace, role }) => ({
      slug: workspace.slug,
      name: workspace.name,
      role,
    })),
    pendingInviteCount: received.filter(
      (view) => view.invite.status === "pending",
    ).length,
    loggedIn: true,
    isAdmin: user.isAdmin,
  };
}
