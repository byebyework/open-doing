import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import {
  AttachmentError,
  getAttachmentForDownload,
  listProjectAttachments,
  listTaskAttachments,
  type Attachment,
  type AttachmentDownload,
} from "@open-doing/core/features/attachments/service";
import type { AttachmentStorage } from "@open-doing/core/features/attachments/storage";
import type { ResolvedApiKey } from "@open-doing/core/features/mcp/api-keys";
import type { McpToolName } from "@open-doing/core/features/mcp/tool-scope";
import { resolveVisibleProject } from "@open-doing/core/features/projects/service";
import { getTeamTaskDetail, resolveVisibleTask } from "@open-doing/core/features/tasks/service";

import { respond } from "./errors";
import {
  assertProjectInScope,
  projectNotFound,
  requireTool,
  taskNotFound,
} from "./guard";
import { translatorForUser, type LocalizedUser } from "./i18n";

/** MCP 单次文件读取上限（工具契约固定 10MB；上传侧仍是 20MB）。 */
export const MCP_MAX_FILE_READ_BYTES = 10 * 1024 * 1024;

export function taskResourceUri(taskId: string, fileId: string): string {
  return `od://tasks/${taskId}/attachments/${fileId}`;
}

export function projectResourceUri(projectId: string, fileId: string): string {
  return `od://projects/${projectId}/attachments/${fileId}`;
}

export function isTextFileName(fileName: string): boolean {
  const dot = fileName.lastIndexOf(".");
  if (dot <= 0) return false;
  const extension = fileName.slice(dot + 1).toLowerCase();
  return extension === "txt" || extension === "md";
}

// WHY: token 强绑单一团队 + 项目白名单（spec D3）——出界与不存在一律同码
// notFound（任务文件 taskNotFound、项目文件 projectNotFound），个人空间任务 /
// 项目永远不匹配 apiKey.teamId，同样落 notFound（anti-oracle）。
async function assertVisibleTaskBound(
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
  taskId: string,
): Promise<void> {
  const context = await resolveVisibleTask(user.id, taskId);
  if (!context || context.kind !== "team" || context.teamId !== apiKey.teamId) {
    throw taskNotFound();
  }

  const detail = await getTeamTaskDetail({ teamId: context.teamId, taskId, actorId: user.id });
  if (!detail) throw taskNotFound();
  assertProjectInScope(apiKey, detail.projectId, taskNotFound);
}

async function assertVisibleProjectBound(
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
  projectId: string,
): Promise<void> {
  const context = await resolveVisibleProject(user.id, projectId);
  if (!context || context.kind !== "team" || context.teamId !== apiKey.teamId) {
    throw projectNotFound();
  }
  assertProjectInScope(apiKey, projectId, projectNotFound);
}

export async function getVisibleTaskFiles(
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
  taskId: string,
): Promise<Attachment[]> {
  await assertVisibleTaskBound(user, apiKey, taskId);
  return listTaskAttachments(taskId, user.id);
}

export async function getVisibleProjectFiles(
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
  projectId: string,
): Promise<Attachment[]> {
  await assertVisibleProjectBound(user, apiKey, projectId);
  return listProjectAttachments(projectId, user.id);
}

// WHY: 读单文件前先过与列表同一条 bounds 链，再校验文件确实挂在该任务 / 项目
// 上——跨任务 / 跨项目的 file_id 与不存在同码（anti-oracle）；核心 service 的
// attachments.notFound 是 UI 口径，这里统一改抛 MCP 口径的 notFound。
export async function getVisibleTaskFile(
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
  taskId: string,
  fileId: string,
): Promise<AttachmentDownload> {
  await assertVisibleTaskBound(user, apiKey, taskId);

  let download: AttachmentDownload;
  try {
    download = await getAttachmentForDownload(fileId, user.id);
  } catch (error) {
    if (error instanceof AttachmentError) throw taskNotFound();
    throw error;
  }
  if (download.meta.taskId !== taskId) throw taskNotFound();
  return download;
}

export async function getVisibleProjectFile(
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
  projectId: string,
  fileId: string,
): Promise<AttachmentDownload> {
  await assertVisibleProjectBound(user, apiKey, projectId);

  let download: AttachmentDownload;
  try {
    download = await getAttachmentForDownload(fileId, user.id);
  } catch (error) {
    if (error instanceof AttachmentError) throw projectNotFound();
    throw error;
  }
  if (download.meta.projectId !== projectId) throw projectNotFound();
  return download;
}

export interface FileContent {
  fileName: string;
  mimeType: string;
  /** txt/md 为解码文本；其余类型为 base64。 */
  content: string;
  encoding: "text" | "base64";
}

export async function readAttachmentContent(
  download: AttachmentDownload,
  storage: AttachmentStorage,
): Promise<FileContent> {
  if (download.sizeBytes > MCP_MAX_FILE_READ_BYTES) {
    throw new AttachmentError("附件超出 MCP 读取上限 10MB", "attachments.mcpFileTooLarge");
  }

  const { stream } = await storage.get(download.objectKey);
  const bytes = Buffer.from(await new Response(stream).arrayBuffer());
  if (isTextFileName(download.meta.fileName)) {
    return {
      fileName: download.meta.fileName,
      mimeType: download.meta.mimeType,
      content: bytes.toString("utf8"),
      encoding: "text",
    };
  }
  return {
    fileName: download.meta.fileName,
    mimeType: download.meta.mimeType,
    content: bytes.toString("base64"),
    encoding: "base64",
  };
}

function toFileItem(file: Attachment, resourceUri: string): Record<string, unknown> {
  return {
    id: file.id,
    file_name: file.fileName,
    mime_type: file.mimeType,
    size_bytes: file.sizeBytes,
    created_at: file.createdAt,
    resource_uri: resourceUri,
  };
}

export function registerFileTools(
  server: McpServer,
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
  createStorage: () => AttachmentStorage,
): void {
  const t = translatorForUser(user);

  const handle = (tool: McpToolName, run: () => Promise<unknown>) =>
    respond(t, async () => {
      requireTool(apiKey, tool);
      return run();
    });

  server.registerTool(
    "get_task_files",
    {
      description: "List a task's attachments with file name, mime type, size, and resource URI",
      inputSchema: { task_id: z.string().uuid() },
    },
    async ({ task_id }) =>
      handle("get_task_files", async () =>
        (await getVisibleTaskFiles(user, apiKey, task_id)).map((file) =>
          toFileItem(file, taskResourceUri(task_id, file.id)),
        ),
      ),
  );

  server.registerTool(
    "read_task_file",
    {
      description:
        "Read a task attachment's content: txt/md as text, anything else as base64; files over 10MB are rejected",
      inputSchema: { task_id: z.string().uuid(), file_id: z.string().uuid() },
    },
    async ({ task_id, file_id }) =>
      handle("read_task_file", async () => {
        const download = await getVisibleTaskFile(user, apiKey, task_id, file_id);
        const content = await readAttachmentContent(download, createStorage());
        return { file_name: content.fileName, mime_type: content.mimeType, content: content.content };
      }),
  );

  server.registerTool(
    "get_project_files",
    {
      description:
        "List a project's attachments with file name, mime type, size, and resource URI",
      inputSchema: { project_id: z.string().uuid() },
    },
    async ({ project_id }) =>
      handle("get_project_files", async () =>
        (await getVisibleProjectFiles(user, apiKey, project_id)).map((file) =>
          toFileItem(file, projectResourceUri(project_id, file.id)),
        ),
      ),
  );

  server.registerTool(
    "read_project_file",
    {
      description:
        "Read a project attachment's content: txt/md as text, anything else as base64; files over 10MB are rejected",
      inputSchema: { project_id: z.string().uuid(), file_id: z.string().uuid() },
    },
    async ({ project_id, file_id }) =>
      handle("read_project_file", async () => {
        const download = await getVisibleProjectFile(user, apiKey, project_id, file_id);
        const content = await readAttachmentContent(download, createStorage());
        return { file_name: content.fileName, mime_type: content.mimeType, content: content.content };
      }),
  );
}
