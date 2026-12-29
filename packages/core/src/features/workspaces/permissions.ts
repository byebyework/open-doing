import { and, eq } from "drizzle-orm";
import type { WorkspaceMembership, WorkspaceRole } from "@open-doing/types";

import { db, type DbClient } from "../../server/db/client";
import { workspaceGuestProjects, workspaceMemberships } from "../../server/db/schema";

export type { WorkspaceRole };

/**
 * 工作空间级动作（对齐设计文档 §2.1 / §5 角色矩阵）。
 *
 * 其他模块只消费这些名字，不自行实现权限判定。
 */
export type WorkspaceAction =
  | "workspace:view"
  | "workspace:rename"
  | "workspace:settings"
  | "workspace:invite"
  | "workspace:remove_member"
  | "workspace:change_role"
  | "workspace:manage_projects"
  | "workspace:manage_tags"
  | "workspace:dissolve"
  | "workspace:transfer"
  | "workspace:leave";

/** 全仓唯一一类工作空间权限错误：调用方可稳定映射为 403。 */
export class WorkspacePermissionError extends Error {
  readonly action: WorkspaceAction;

  constructor(action: WorkspaceAction) {
    super("没有权限执行该操作");
    this.name = "WorkspacePermissionError";
    this.action = action;
  }
}

/**
 * 角色权限矩阵（唯一实现处，设计 §2.1）：
 *
 * | 动作                        | owner | admin | member | guest |
 * |-----------------------------|-------|-------|--------|-------|
 * | workspace:view              | ✅    | ✅    | ✅     | ✅（仅白名单项目） |
 * | workspace:rename            | ✅    | ✅    | ❌     | ❌    |
 * | workspace:settings          | ✅    | ✅    | ❌     | ❌    |
 * | workspace:invite            | ✅    | ✅    | ❌     | ❌    |
 * | workspace:remove_member     | ✅    | ✅    | ❌     | ❌    |
 * | workspace:change_role       | ✅    | ✅    | ❌     | ❌    |
 * | workspace:manage_projects   | ✅    | ✅    | ❌     | ❌    |
 * | workspace:manage_tags       | ✅    | ✅    | ❌     | ❌    |
 * | workspace:dissolve          | ✅    | ❌    | ❌     | ❌    |
 * | workspace:transfer          | ✅    | ❌    | ❌     | ❌    |
 * | workspace:leave             | ❌（须先转让/解散） | ✅ | ✅ | ✅ |
 *
 * `role` 为 null（非成员）时一律拒绝。
 */
export function can(role: WorkspaceRole | null, action: WorkspaceAction): boolean {
  if (role === null) return false;

  switch (action) {
    case "workspace:view":
      return true;
    case "workspace:rename":
    case "workspace:settings":
    case "workspace:invite":
    case "workspace:remove_member":
    case "workspace:change_role":
    case "workspace:manage_projects":
    case "workspace:manage_tags":
      return role === "owner" || role === "admin";
    case "workspace:dissolve":
    case "workspace:transfer":
      return role === "owner";
    case "workspace:leave":
      return role === "admin" || role === "member" || role === "guest";
  }
}

/** 断言角色可执行动作，否则抛出 `WorkspacePermissionError`。 */
export function assertCan(role: WorkspaceRole | null, action: WorkspaceAction): void {
  if (!can(role, action)) {
    throw new WorkspacePermissionError(action);
  }
}

/** 成员关系行 -> 领域对象（时间转 ISO 字符串）。 */
export function toMembership(row: typeof workspaceMemberships.$inferSelect): WorkspaceMembership {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    userId: row.userId,
    role: row.role,
    joinedAt: row.joinedAt.toISOString(),
  };
}

/** 查询用户在某工作空间的成员关系，未加入返回 null。 */
export async function getMembership(
  workspaceId: string,
  userId: string,
  client: DbClient = db,
): Promise<WorkspaceMembership | null> {
  const [row] = await client
    .select()
    .from(workspaceMemberships)
    .where(
      and(
        eq(workspaceMemberships.workspaceId, workspaceId),
        eq(workspaceMemberships.userId, userId),
      ),
    )
    .limit(1);
  return row ? toMembership(row) : null;
}

/** 查询用户在某工作空间的白名单项目 id（非 guest 或未加入返回空数组）。 */
export async function getGuestProjectIds(
  workspaceId: string,
  userId: string,
  client: DbClient = db,
): Promise<string[]> {
  const rows = await client
    .select({ projectId: workspaceGuestProjects.projectId })
    .from(workspaceGuestProjects)
    .innerJoin(
      workspaceMemberships,
      eq(workspaceGuestProjects.membershipId, workspaceMemberships.id),
    )
    .where(
      and(
        eq(workspaceMemberships.workspaceId, workspaceId),
        eq(workspaceMemberships.userId, userId),
      ),
    );
  return rows.map((row) => row.projectId);
}

/** 项目访问权：guest 仅限白名单项目，owner/admin/member 可访问全部项目。 */
export function canAccessProject(
  role: WorkspaceRole | null,
  guestProjectIds: readonly string[],
  projectId: string,
): boolean {
  if (role === null) return false;
  if (role === "guest") return guestProjectIds.includes(projectId);
  return true;
}

/**
 * 角色变更授权边界（设计 §2.1）：
 * - owner 只能经转让获得，任何改角色都不能把目标设为 owner；
 * - owner 不可被改角色；
 * - owner 可在 admin / member / guest 之间调整；
 * - admin 仅可调整 member / guest，且不能把人提升为 admin。
 */
export function canManageRoleChange(
  actorRole: WorkspaceRole | null,
  targetRole: WorkspaceRole,
  nextRole: WorkspaceRole,
): boolean {
  if (nextRole === "owner" || targetRole === "owner") return false;

  if (actorRole === "owner") return true;

  if (actorRole === "admin") {
    return (
      (targetRole === "member" || targetRole === "guest") &&
      (nextRole === "member" || nextRole === "guest")
    );
  }

  return false;
}

/** 转让目标只能是 admin 或 member（不能是 owner 或 guest）。 */
export function canTransferTo(targetRole: WorkspaceRole | null): boolean {
  return targetRole === "admin" || targetRole === "member";
}
