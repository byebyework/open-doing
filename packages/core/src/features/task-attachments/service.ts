import { randomUUID } from "node:crypto";

import { asc, eq } from "drizzle-orm";

import type { TaskAttachmentItem } from "@open-doing/types";

import { DomainError } from "../../lib/domain-error";
import { isUuid } from "../../lib/task-fields";
import { db, type DbClient } from "../../server/db/client";
import { projects, taskAttachments, tasks, users } from "../../server/db/schema";
import { getMembership, type TeamRole } from "../teams/permissions";
import {
  canDeleteTaskAttachment,
  canUploadTaskAttachment,
  type TaskAttachmentContext,
} from "./permissions";
import {
  isAllowedTaskAttachmentFileName,
  MAX_TASK_ATTACHMENT_FILE_SIZE,
} from "./policy";
import type { TaskAttachmentStorage } from "./storage";

export type { TaskAttachmentStorage };
export {
  isAllowedTaskAttachmentFileName,
  MAX_TASK_ATTACHMENT_FILE_SIZE,
} from "./policy";

export interface UploadTaskAttachmentFile {
  name: string;
  mimeType: string;
  size: number;
  body: ReadableStream | Buffer;
}

export type TaskAttachmentErrorKey =
  | "taskAttachments.fileTooLarge"
  | "taskAttachments.typeNotAllowed"
  | "taskAttachments.notFound"
  | "taskAttachments.deleteDenied";

export class TaskAttachmentError extends DomainError {
  constructor(message: string, key: TaskAttachmentErrorKey, field?: string) {
    super(message, field, { key });
    this.name = "TaskAttachmentError";
  }
}

type AttachmentRow = typeof taskAttachments.$inferSelect;

interface ResolvedAttachmentContext {
  context: TaskAttachmentContext;
}

function notFound(): never {
  throw new TaskAttachmentError("附件不存在或无权访问", "taskAttachments.notFound");
}

function validateFile(file: UploadTaskAttachmentFile): void {
  if (file.size > MAX_TASK_ATTACHMENT_FILE_SIZE) {
    throw new TaskAttachmentError("附件大小不能超过 20MB", "taskAttachments.fileTooLarge");
  }
  if (!isAllowedTaskAttachmentFileName(file.name)) {
    throw new TaskAttachmentError("不支持的文件类型", "taskAttachments.typeNotAllowed");
  }
}

function sanitizeFileName(name: string): string {
  return name.replace(/[/\\]/g, "_");
}

async function resolveTaskContext(
  taskId: string,
  viewerId: string,
  client: DbClient,
): Promise<TaskAttachmentContext | null> {
  if (!isUuid(taskId) || !isUuid(viewerId)) return null;

  const [row] = await client
    .select({
      spaceType: tasks.spaceType,
      assigneeId: tasks.assigneeId,
      teamId: projects.teamId,
    })
    .from(tasks)
    .leftJoin(projects, eq(tasks.projectId, projects.id))
    .where(eq(tasks.id, taskId))
    .limit(1);

  if (!row) return null;

  if (row.spaceType === "personal") {
    // 个人任务创建服务保证 assigneeId 为 owner；与 getPersonalTaskDetail 同口径。
    return row.assigneeId === viewerId ? { kind: "personal" } : null;
  }

  if (row.spaceType !== "team" || !row.teamId) return null;
  const membership = await getMembership(row.teamId, viewerId, client);
  if (!membership) return { kind: "team", role: null };
  return { kind: "team", role: membership.role as TeamRole };
}

async function resolveAttachmentContext(
  row: AttachmentRow,
  viewerId: string,
  client: DbClient,
): Promise<TaskAttachmentContext | null> {
  return resolveTaskContext(row.taskId, viewerId, client);
}

function toAttachmentItem(
  row: AttachmentRow,
  uploaderName: string,
  context: TaskAttachmentContext,
  actorId?: string,
): TaskAttachmentItem {
  return {
    id: row.id,
    taskId: row.taskId,
    uploaderId: row.uploaderId,
    uploaderName: uploaderName || "",
    fileName: row.fileName,
    mimeType: row.mimeType,
    sizeBytes: Number(row.sizeBytes),
    createdAt: row.createdAt.toISOString(),
    canDelete: actorId
      ? canDeleteTaskAttachment({ context, actorId, uploaderId: row.uploaderId })
      : false,
  };
}

async function findAttachmentRow(attachmentId: string, client: DbClient) {
  if (!isUuid(attachmentId)) return undefined;
  const [row] = await client
    .select({
      row: taskAttachments,
      uploaderName: users.name,
    })
    .from(taskAttachments)
    .leftJoin(users, eq(taskAttachments.uploaderId, users.id))
    .where(eq(taskAttachments.id, attachmentId))
    .limit(1);
  return row;
}

export async function listTaskAttachments(
  taskId: string,
  viewerId: string,
  client: DbClient = db,
): Promise<TaskAttachmentItem[]> {
  const context = await resolveTaskContext(taskId, viewerId, client);
  if (!context || !canUploadTaskAttachment(context)) notFound();

  const rows = await client
    .select({ row: taskAttachments, uploaderName: users.name })
    .from(taskAttachments)
    .leftJoin(users, eq(taskAttachments.uploaderId, users.id))
    .where(eq(taskAttachments.taskId, taskId))
    .orderBy(asc(taskAttachments.createdAt));

  return rows.map(({ row, uploaderName }) =>
    toAttachmentItem(row, uploaderName ?? "", context, viewerId),
  );
}

export async function createTaskAttachment(input: {
  actorId: string;
  taskId: string;
  file: UploadTaskAttachmentFile;
  storage: TaskAttachmentStorage;
  client?: DbClient;
}): Promise<TaskAttachmentItem> {
  const client = input.client ?? db;
  validateFile(input.file);

  const context = await resolveTaskContext(input.taskId, input.actorId, client);
  if (!context || !canUploadTaskAttachment(context)) notFound();

  const attachmentId = randomUUID();
  const objectKey = `task-attachments/${attachmentId}/${sanitizeFileName(input.file.name)}`;

  await input.storage.put({
    key: objectKey,
    body: input.file.body,
    contentType: input.file.mimeType,
    contentLength: input.file.size,
  });

  try {
    const [row] = await client
      .insert(taskAttachments)
      .values({
        id: attachmentId,
        taskId: input.taskId,
        uploaderId: input.actorId,
        fileName: input.file.name,
        objectKey,
        mimeType: input.file.mimeType,
        sizeBytes: input.file.size,
      })
      .returning();

    const [uploader] = await client
      .select({ name: users.name })
      .from(users)
      .where(eq(users.id, input.actorId))
      .limit(1);

    return toAttachmentItem(row!, uploader?.name ?? "", context, input.actorId);
  } catch (error) {
    await input.storage.remove(objectKey).catch((removeError) => {
      console.error("[task-attachments] 回滚已上传对象失败", objectKey, removeError);
    });
    throw error;
  }
}

export interface TaskAttachmentDownload {
  meta: TaskAttachmentItem;
  objectKey: string;
  contentType: string;
  sizeBytes: number;
}

export async function getTaskAttachmentForDownload(
  attachmentId: string,
  viewerId: string,
  client: DbClient = db,
): Promise<TaskAttachmentDownload> {
  const found = await findAttachmentRow(attachmentId, client);
  if (!found) notFound();

  const context = await resolveAttachmentContext(found.row, viewerId, client);
  if (!context || !canUploadTaskAttachment(context)) notFound();

  return {
    meta: toAttachmentItem(found.row, found.uploaderName ?? "", context, viewerId),
    objectKey: found.row.objectKey,
    contentType: found.row.mimeType,
    sizeBytes: Number(found.row.sizeBytes),
  };
}

export async function deleteTaskAttachment(input: {
  actorId: string;
  attachmentId: string;
  storage: TaskAttachmentStorage;
  client?: DbClient;
}): Promise<TaskAttachmentItem> {
  const client = input.client ?? db;
  const found = await findAttachmentRow(input.attachmentId, client);
  if (!found) notFound();

  const context = await resolveAttachmentContext(found.row, input.actorId, client);
  if (!context) notFound();

  if (
    !canDeleteTaskAttachment({
      context,
      actorId: input.actorId,
      uploaderId: found.row.uploaderId,
    })
  ) {
    throw new TaskAttachmentError("没有权限删除该附件", "taskAttachments.deleteDenied");
  }

  await input.storage.remove(found.row.objectKey);

  const [deleted] = await client
    .delete(taskAttachments)
    .where(eq(taskAttachments.id, input.attachmentId))
    .returning();

  if (!deleted) notFound();

  return toAttachmentItem(deleted, found.uploaderName ?? "", context, input.actorId);
}
