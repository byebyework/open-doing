import type { TeamRole } from "../teams/permissions";

/**
 * 附件权限（纯函数，禁止 import DB）。
 *
 * 规则（spec「挂靠对象可见性 / 权限」）：
 * - 上传 = 团队成员即可（对齐 canComment）；个人空间仅 owner 本人（由
 *   service 层可见性判定保证，不经过本模块）；
 * - 删除 = 上传者本人，或 owner / admin；
 * - 下载 / 列表 = 可见即可（成员关系或本人），无角色要求。
 *
 * 与 `tasks/permissions` 同款：这里只做类型擦除引用 `TeamRole`，不把
 * teams 模块的 DB 连接池带进来。
 */

/** 附件上传权限：任何团队成员都能上传。 */
export function canUploadAttachment(role: TeamRole | null): boolean {
  return role !== null;
}

/** 删除权限判定入参。 */
export interface DeletePermissionInput {
  role: TeamRole | null;
  actorId: string;
  uploaderId: string;
}

/** 删除附件：owner / admin 任意；member 仅本人上传的附件。 */
export function canDeleteAttachment(input: DeletePermissionInput): boolean {
  const { role, actorId, uploaderId } = input;
  if (role === "owner" || role === "admin") return true;
  return role !== null && actorId === uploaderId;
}
