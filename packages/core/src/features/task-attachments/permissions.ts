import type { WorkspaceRole } from "../workspaces/permissions";

/**
 * 任务附件权限上下文。
 *
 * 可见性由 service 层解析：任务归属工作空间，guest 仅能访问白名单项目的任务。
 * 这里只做纯角色判断，避免把数据库连接带入权限模块。
 */
export type TaskAttachmentContext = { kind: "workspace"; role: WorkspaceRole | null };

/** 上传附件：owner / admin / member；guest 只读，非成员不可。 */
export function canUploadTaskAttachment(context: TaskAttachmentContext): boolean {
  const { role } = context;
  return role === "owner" || role === "admin" || role === "member";
}

/** 删除附件：工作空间 owner/admin 任意，member 仅限本人上传；guest 不可删。 */
export function canDeleteTaskAttachment(input: {
  context: TaskAttachmentContext;
  actorId: string;
  uploaderId: string;
}): boolean {
  const { context, actorId, uploaderId } = input;
  if (context.role === "owner" || context.role === "admin") return true;
  return context.role === "member" && actorId === uploaderId;
}
