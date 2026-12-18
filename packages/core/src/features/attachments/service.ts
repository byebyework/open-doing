import { randomUUID } from "node:crypto";

import { asc, eq } from "drizzle-orm";

import { canDeleteAttachment, canUploadAttachment } from "./permissions";
import type { AttachmentStorage } from "./storage";
import { recordProjectActivity } from "../projects/activities";
import type { TeamRole } from "../teams/permissions";
import { getMembership } from "../teams/permissions";
import { DomainError } from "../../lib/domain-error";
import { isUuid } from "../../lib/task-fields";
import { db, type DbClient } from "../../server/db/client";
import { attachments, projects, tasks, users } from "../../server/db/schema";

/**
 * 附件 service（spec「附件领域」）。
 *
 * 所有鉴权在本层完成：调用方只传 `actorId` / `viewerId`，不信任前端角色位。
 * - 可见性：个人任务 / 个人项目仅 owner 本人；团队任务 / 项目要求成员关系。
 * - 不可见一律按「不存在」抛 `attachments.notFound`，不泄露存在性。
 * - 上传 = 团队成员即可（个人空间仅本人）；删除 = 上传者本人或 owner / admin。
 */

/** 单文件大小上限（spec 固定值 20MB）。 */
export const MAX_FILE_SIZE = 20 * 1024 * 1024;

/** 扩展名白名单（spec 固定值，小写比较）。 */
const ALLOWED_EXTENSIONS = new Set([
  "pdf",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
  "png",
  "jpg",
  "gif",
  "webp",
  "txt",
  "md",
  "zip",
]);

export function isAllowedFileName(name: string): boolean {
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return false;
  return ALLOWED_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}

export interface UploadFile {
  name: string;
  mimeType: string;
  size: number;
  body: ReadableStream | Buffer;
}

export interface Attachment {
  id: string;
  taskId: string | null;
  projectId: string | null;
  uploaderId: string;
  uploaderName: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
}

export type AttachmentErrorKey =
  | "attachments.fileTooLarge"
  | "attachments.typeNotAllowed"
  | "attachments.notFound"
  | "attachments.deleteDenied"
  | "attachments.mcpFileTooLarge";

/** 附件领域错误：key 进 `attachments` 命名空间，由 action / route 层翻译。 */
export class AttachmentError extends DomainError {
  constructor(message: string, key: AttachmentErrorKey, field?: string) {
    super(message, field, { key });
    this.name = "AttachmentError";
  }
}

type AttachmentRow = typeof attachments.$inferSelect;

/** 挂靠上下文：personal 已保证 viewer 是 owner；team 携带成员角色。 */
type AttachmentContext = { kind: "personal" } | { kind: "team"; role: TeamRole };

/** 数据库行 -> 可跨边界传递的领域 Attachment（展示名：昵称优先，回退用户名）。 */
function toAttachment(
  row: AttachmentRow,
  uploaderName: string,
  uploaderUsername: string | null,
): Attachment {
  return {
    id: row.id,
    taskId: row.taskId,
    projectId: row.projectId,
    uploaderId: row.uploaderId,
    uploaderName: uploaderName || uploaderUsername || "",
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: row.sizeBytes,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * 对象键的文件名段：保留原文件名，只去掉路径分隔符（防止键注入到别的
 * 「目录」）；文件名本体存库用原值，下载时原样回传。
 */
function sanitizeFileName(name: string): string {
  return name.replace(/[/\\]/g, "_");
}

/** 按任务定位挂靠上下文；不可见 / 不存在 / 非法 id 一律返回 null。 */
async function resolveTaskContext(
  taskId: string,
  viewerId: string,
  client: DbClient,
): Promise<AttachmentContext | null> {
  if (!isUuid(taskId)) return null;

  const [row] = await client
    .select({ spaceType: tasks.spaceType, assigneeId: tasks.assigneeId, teamId: projects.teamId })
    .from(tasks)
    .leftJoin(projects, eq(tasks.projectId, projects.id))
    .where(eq(tasks.id, taskId))
    .limit(1);

  if (!row) return null;
  if (row.spaceType === "personal") {
    return row.assigneeId === viewerId ? { kind: "personal" } : null;
  }
  if (row.teamId === null) return null;

  const membership = await getMembership(row.teamId, viewerId, client);
  if (!membership) return null;
  return { kind: "team", role: membership.role };
}

/** 按项目定位挂靠上下文（ownerId 非空即个人项目，仅 owner 可见）。 */
async function resolveProjectContext(
  projectId: string,
  viewerId: string,
  client: DbClient,
): Promise<AttachmentContext | null> {
  if (!isUuid(projectId)) return null;

  const [row] = await client
    .select({ ownerId: projects.ownerId, teamId: projects.teamId })
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);

  if (!row) return null;
  if (row.teamId === null) {
    return row.ownerId === viewerId ? { kind: "personal" } : null;
  }

  const membership = await getMembership(row.teamId, viewerId, client);
  if (!membership) return null;
  return { kind: "team", role: membership.role };
}

/** 校验大小与扩展名（顺序固定：先限额后类型）。 */
function validateFile(file: UploadFile): void {
  if (file.size > MAX_FILE_SIZE) {
    throw new AttachmentError("附件大小不能超过 20MB", "attachments.fileTooLarge");
  }
  if (!isAllowedFileName(file.name)) {
    throw new AttachmentError("不支持的文件类型", "attachments.typeNotAllowed");
  }
}

/** 先传对象再插行；插行失败回滚已传对象，不留孤儿上传。 */
async function putAndInsert(
  input: {
    actorId: string;
    file: UploadFile;
    storage: AttachmentStorage;
    parent: { kind: "task"; taskId: string } | { kind: "project"; projectId: string };
  },
  client: DbClient,
): Promise<Attachment> {
  const { actorId, file, storage, parent } = input;
  const attachmentId = randomUUID();
  const objectKey = `attachments/${attachmentId}/${sanitizeFileName(file.name)}`;

  await storage.put({
    key: objectKey,
    body: file.body,
    contentType: file.mimeType,
    contentLength: file.size,
  });

  try {
    const [row] = await client
      .insert(attachments)
      .values({
        id: attachmentId,
        taskId: parent.kind === "task" ? parent.taskId : null,
        projectId: parent.kind === "project" ? parent.projectId : null,
        uploaderId: actorId,
        fileName: file.name,
        objectKey,
        mimeType: file.mimeType,
        sizeBytes: file.size,
      })
      .returning();

    const [uploader] = await client
      .select({ name: users.name, username: users.username })
      .from(users)
      .where(eq(users.id, actorId))
      .limit(1);

    return toAttachment(row, uploader?.name ?? "", uploader?.username ?? null);
  } catch (error) {
    // WHY: 回滚失败只记日志——抛出它会掩盖真正的插行错误，调用方拿到的是误导性的存储错误。
    await storage.remove(objectKey).catch((removeError) => {
      console.error("[attachments] 回滚已上传对象失败", objectKey, removeError);
    });
    throw error;
  }
}

/** 读取附件行并附带上传者展示名；不存在返回 undefined。 */
async function findAttachmentRow(
  fileId: string,
  client: DbClient,
): Promise<{ row: AttachmentRow; uploaderName: string | null; uploaderUsername: string | null } | undefined> {
  if (!isUuid(fileId)) return undefined;

  const [row] = await client
    .select({
      row: attachments,
      uploaderName: users.name,
      uploaderUsername: users.username,
    })
    .from(attachments)
    .leftJoin(users, eq(attachments.uploaderId, users.id))
    .where(eq(attachments.id, fileId))
    .limit(1);

  return row;
}

/** 附件行 -> 挂靠上下文（任务 / 项目双向解析；行必定恰好挂靠一侧）。 */
async function resolveRowContext(
  row: AttachmentRow,
  viewerId: string,
  client: DbClient,
): Promise<AttachmentContext | null> {
  if (row.taskId !== null) {
    return resolveTaskContext(row.taskId, viewerId, client);
  }
  if (row.projectId !== null) {
    return resolveProjectContext(row.projectId, viewerId, client);
  }
  return null;
}

/** 列出任务附件（可见性 = 挂靠对象可见；不可见按不存在拒绝）。 */
export async function listTaskAttachments(
  taskId: string,
  viewerId: string,
  client: DbClient = db,
): Promise<Attachment[]> {
  const context = await resolveTaskContext(taskId, viewerId, client);
  if (!context) {
    throw new AttachmentError("附件不存在或无权访问", "attachments.notFound");
  }

  const rows = await client
    .select({
      row: attachments,
      uploaderName: users.name,
      uploaderUsername: users.username,
    })
    .from(attachments)
    .leftJoin(users, eq(attachments.uploaderId, users.id))
    .where(eq(attachments.taskId, taskId))
    .orderBy(asc(attachments.createdAt));

  return rows.map(({ row, uploaderName, uploaderUsername }) =>
    toAttachment(row, uploaderName ?? "", uploaderUsername),
  );
}

/** 列出项目附件（同 `listTaskAttachments` 口径）。 */
export async function listProjectAttachments(
  projectId: string,
  viewerId: string,
  client: DbClient = db,
): Promise<Attachment[]> {
  const context = await resolveProjectContext(projectId, viewerId, client);
  if (!context) {
    throw new AttachmentError("附件不存在或无权访问", "attachments.notFound");
  }

  const rows = await client
    .select({
      row: attachments,
      uploaderName: users.name,
      uploaderUsername: users.username,
    })
    .from(attachments)
    .leftJoin(users, eq(attachments.uploaderId, users.id))
    .where(eq(attachments.projectId, projectId))
    .orderBy(asc(attachments.createdAt));

  return rows.map(({ row, uploaderName, uploaderUsername }) =>
    toAttachment(row, uploaderName ?? "", uploaderUsername),
  );
}

export async function createTaskAttachment(
  input: {
    actorId: string;
    taskId: string;
    file: UploadFile;
    storage: AttachmentStorage;
    client?: DbClient;
  },
): Promise<Attachment> {
  const client = input.client ?? db;
  validateFile(input.file);

  const context = await resolveTaskContext(input.taskId, input.actorId, client);
  if (!context) {
    throw new AttachmentError("附件不存在或无权访问", "attachments.notFound");
  }
  if (context.kind === "team" && !canUploadAttachment(context.role)) {
    throw new AttachmentError("附件不存在或无权访问", "attachments.notFound");
  }

  return putAndInsert(
    {
      actorId: input.actorId,
      file: input.file,
      storage: input.storage,
      parent: { kind: "task", taskId: input.taskId },
    },
    client,
  );
}

export async function createProjectAttachment(
  input: {
    actorId: string;
    projectId: string;
    file: UploadFile;
    storage: AttachmentStorage;
    client?: DbClient;
  },
): Promise<Attachment> {
  const client = input.client ?? db;
  validateFile(input.file);

  const context = await resolveProjectContext(input.projectId, input.actorId, client);
  if (!context) {
    throw new AttachmentError("附件不存在或无权访问", "attachments.notFound");
  }
  if (context.kind === "team" && !canUploadAttachment(context.role)) {
    throw new AttachmentError("附件不存在或无权访问", "attachments.notFound");
  }

  const attachment = await putAndInsert(
    {
      actorId: input.actorId,
      file: input.file,
      storage: input.storage,
      parent: { kind: "project", projectId: input.projectId },
    },
    client,
  );
  // WHY: 只有项目附件进项目时间线（append-only 审计流），任务附件不产生动态。
  await recordProjectActivity(
    {
      projectId: input.projectId,
      actorId: input.actorId,
      type: "attachment_added",
      payload: { kind: "attachment_added", name: input.file.name },
    },
    client,
  );
  return attachment;
}

/** 下载元数据：meta 供 Content-Disposition，objectKey / contentType 供取流。 */
export interface AttachmentDownload {
  meta: Attachment;
  objectKey: string;
  contentType: string;
  sizeBytes: number;
}

export async function getAttachmentForDownload(
  fileId: string,
  viewerId: string,
  client: DbClient = db,
): Promise<AttachmentDownload> {
  const found = await findAttachmentRow(fileId, client);
  if (!found) {
    throw new AttachmentError("附件不存在或无权访问", "attachments.notFound");
  }

  const context = await resolveRowContext(found.row, viewerId, client);
  if (!context) {
    throw new AttachmentError("附件不存在或无权访问", "attachments.notFound");
  }

  return {
    meta: toAttachment(found.row, found.uploaderName ?? "", found.uploaderUsername),
    objectKey: found.row.objectKey,
    contentType: found.row.mimeType,
    sizeBytes: found.row.sizeBytes,
  };
}

/**
 * 删除附件：先删对象再删行（显式删除路径不留孤儿对象）。
 *
 * 返回 `{ projectId, fileName }` 供项目附件删除后的 activity 留痕（Task 4）。
 */
export async function deleteAttachment(
  input: {
    fileId: string;
    actorId: string;
    storage: AttachmentStorage;
    client?: DbClient;
  },
): Promise<{ projectId: string | null; fileName: string }> {
  const client = input.client ?? db;

  const found = await findAttachmentRow(input.fileId, client);
  if (!found) {
    throw new AttachmentError("附件不存在或无权访问", "attachments.notFound");
  }

  const context = await resolveRowContext(found.row, input.actorId, client);
  if (!context) {
    throw new AttachmentError("附件不存在或无权访问", "attachments.notFound");
  }

  if (context.kind === "team") {
    if (!canDeleteAttachment({ role: context.role, actorId: input.actorId, uploaderId: found.row.uploaderId })) {
      throw new AttachmentError("没有权限删除该附件", "attachments.deleteDenied");
    }
  }
  // WHY: 个人空间 owner 全权（spec），且只有 owner 可见个人任务 / 项目，
  // 能走到这里的必然是 owner 本人，无需再过团队角色矩阵。

  await input.storage.remove(found.row.objectKey);

  const [deleted] = await client
    .delete(attachments)
    .where(eq(attachments.id, input.fileId))
    .returning({ id: attachments.id });

  if (!deleted) {
    throw new AttachmentError("附件不存在或无权访问", "attachments.notFound");
  }

  if (found.row.projectId !== null) {
    await recordProjectActivity(
      {
        projectId: found.row.projectId,
        actorId: input.actorId,
        type: "attachment_removed",
        payload: { kind: "attachment_removed", name: found.row.fileName },
      },
      client,
    );
  }

  return { projectId: found.row.projectId, fileName: found.row.fileName };
}
