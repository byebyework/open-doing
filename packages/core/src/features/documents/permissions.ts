import type { TeamRole } from "../teams/permissions";

/**
 * 文档权限（纯函数，禁止 import DB）。
 *
 * 规则（spec「文档模块」决策表）：
 * - 创建 = 团队成员即可（个人空间仅本人，由 service 层 space 判定保证，
 *   不经过本模块）；
 * - 编辑 = 可见即可编辑（协作语义）：private 仅作者本人；team / project
 *   要求成员关系（可见性本身已保证，这里做防御性二次判定）；
 * - 删除 = 作者本人，或空间 owner / admin。
 *
 * 与 `tasks/permissions` 同款：这里只做类型擦除引用 `TeamRole`，不把
 * teams 模块的 DB 连接池带进来。
 */

/** 文档 location：可见性与归属的唯一依据（挂靠是纯引用，不参与判定）。 */
export type DocLocation = "private" | "team" | "project";

/** 团队空间建文档：任何成员都可以（个人空间恒 true，由 space 判定）。 */
export function canCreateDocument(role: TeamRole | null): boolean {
  return role !== null;
}

/** 编辑权限判定入参（role 为文档所属团队的成员角色，private 恒 null）。 */
export interface EditPermissionInput {
  locationType: DocLocation;
  ownerId: string | null;
  actorId: string;
  role: TeamRole | null;
}

/**
 * 编辑文档：private → 仅作者本人；team / project → 团队成员均可。
 */
export function canEditDocument(input: EditPermissionInput): boolean {
  if (input.locationType === "private") {
    return input.ownerId !== null && input.actorId === input.ownerId;
  }
  return input.role !== null;
}

/** 删除权限判定入参。 */
export interface DeletePermissionInput {
  role: TeamRole | null;
  actorId: string;
  createdById: string;
}

/** 删除文档：空间 owner / admin 任意；作者本人（含 private 文档）可删。 */
export function canDeleteDocument(input: DeletePermissionInput): boolean {
  const { role, actorId, createdById } = input;
  if (role === "owner" || role === "admin") return true;
  return actorId === createdById;
}
