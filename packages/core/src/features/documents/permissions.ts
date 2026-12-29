import type { WorkspaceRole } from "../workspaces/permissions";

/**
 * 文档权限（纯函数，禁止 import DB）。
 *
 * 规则（spec「文档模块」决策表 + 工作空间权限 §5）：
 * - 创建 = owner / admin / member（guest 不能建；private 仅作者，由 service 层判定）；
 * - 编辑 = 可见即可编辑（协作语义）：private 仅作者本人；workspace / project
 *   要求 owner / admin / member（guest 只读）；
 * - 删除 = 作者本人，或工作空间 owner / admin。
 *
 * 与 `tasks/permissions` 同款：这里只做类型擦除引用 `WorkspaceRole`，不把
 * workspaces 模块的 DB 连接池带进来。
 */

/** 文档 location：可见性与归属的唯一依据（挂靠是纯引用，不参与判定）。 */
export type DocLocation = "private" | "workspace" | "project";

/** owner / admin / member 可建文档；guest 与非成员不能。 */
export function canCreateDocument(role: WorkspaceRole | null): boolean {
  return role === "owner" || role === "admin" || role === "member";
}

/** 编辑权限判定入参（role 为文档所属工作空间的成员角色，private 恒 null）。 */
export interface EditPermissionInput {
  locationType: DocLocation;
  ownerId: string | null;
  actorId: string;
  role: WorkspaceRole | null;
}

/**
 * 编辑文档：private → 仅作者本人；workspace / project → owner / admin / member 可编辑。
 */
export function canEditDocument(input: EditPermissionInput): boolean {
  if (input.locationType === "private") {
    return input.ownerId !== null && input.actorId === input.ownerId;
  }
  const { role } = input;
  return role === "owner" || role === "admin" || role === "member";
}

/** 删除权限判定入参。 */
export interface DeletePermissionInput {
  role: WorkspaceRole | null;
  actorId: string;
  createdById: string;
}

/** 删除文档：工作空间 owner / admin 任意；作者本人（含 private 文档）可删。 */
export function canDeleteDocument(input: DeletePermissionInput): boolean {
  const { role, actorId, createdById } = input;
  if (role === "owner" || role === "admin") return true;
  return actorId === createdById;
}
