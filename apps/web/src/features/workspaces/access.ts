import type { User, Workspace, WorkspaceMembership } from "@open-doing/types";
import { notFound } from "next/navigation";

import { requireUser } from "@/features/auth/session";
import { db, type DbClient } from "@open-doing/core/server/db/client";
import {
  getGuestProjectIds,
  getMembership,
} from "@open-doing/core/features/workspaces/permissions";
import { getWorkspaceBySlug } from "@open-doing/core/features/workspaces/service";

/** 工作空间路由访问上下文：布局与页面共用，子页面各自独立校验。 */
export interface WorkspaceAccess {
  workspace: Workspace;
  membership: WorkspaceMembership;
  /** guest 的白名单项目 id；非 guest 恒为空数组。 */
  guestProjectIds: string[];
  userId: string;
}

export interface AuthedWorkspaceAccess extends WorkspaceAccess {
  user: User;
}

/**
 * 按 slug + 用户解析工作空间访问上下文。
 *
 * 工作空间不存在、非成员一律返回 null（调用方决定 404 语义，保持
 * anti-oracle）。guest 额外加载白名单项目 id 供页面过滤/判定。
 */
export async function getWorkspaceAccessForUser(
  workspaceSlug: string,
  userId: string,
  client: DbClient = db,
): Promise<WorkspaceAccess | null> {
  const workspace = await getWorkspaceBySlug(workspaceSlug, client);
  if (!workspace) return null;

  const membership = await getMembership(workspace.id, userId, client);
  if (!membership) return null;

  const guestProjectIds =
    membership.role === "guest"
      ? await getGuestProjectIds(workspace.id, userId, client)
      : [];

  return { workspace, membership, guestProjectIds, userId };
}

/** 同 `getWorkspaceAccessForUser`，但非成员直接 notFound（布局/页面守卫用）。 */
export async function requireWorkspaceAccessForUser(
  workspaceSlug: string,
  userId: string,
  client: DbClient = db,
): Promise<WorkspaceAccess> {
  const access = await getWorkspaceAccessForUser(workspaceSlug, userId, client);
  if (!access) notFound();
  return access;
}

/** 读取当前会话用户并解析工作空间访问；非成员 notFound。 */
export async function requireWorkspaceAccess(
  workspaceSlug: string,
  client: DbClient = db,
): Promise<AuthedWorkspaceAccess> {
  const user = await requireUser();
  const access = await requireWorkspaceAccessForUser(
    workspaceSlug,
    user.id,
    client,
  );
  return { ...access, user };
}
