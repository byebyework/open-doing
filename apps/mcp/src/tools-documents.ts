import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";

import {
  DocumentError,
  getDocument,
  listProjectDocuments,
  listTaskDocuments,
  type Document,
} from "@open-doing/core/features/documents/service";
import type { ResolvedApiKey } from "@open-doing/core/features/mcp/api-keys";
import type { McpToolName } from "@open-doing/core/features/mcp/tool-scope";
import { resolveVisibleProject } from "@open-doing/core/features/projects/service";
import { getTaskDetail, resolveVisibleTask } from "@open-doing/core/features/tasks/service";
import { DomainError } from "@open-doing/core/lib/domain-error";

import { respond } from "./errors";
import {
  assertProjectInScope,
  projectNotFound,
  requireTool,
  resolveKeyScope,
  taskNotFound,
  type KeyScope,
} from "./guard";
import { translatorForUser, type LocalizedUser } from "./i18n";

/** MCP 单次文档读取上限（spec 已定决策表 MCP 行：200KB）。 */
export const MCP_MAX_DOCUMENT_BYTES = 200 * 1024;

export const DOCUMENT_URI_TEMPLATE = "od://documents/{documentId}";

export function documentResourceUri(documentId: string): string {
  return `od://documents/${documentId}`;
}

// WHY: MCP 侧文档拒绝（私有 / 白名单外 / 不存在）与 core 的 documents.notFound
// 同码同文（anti-oracle）——key 无身份含义，作者本人的私有文档同样按不存在处理。
function documentNotFound(): DomainError {
  return new DomainError("文档不存在或无权访问", undefined, { key: "documents.notFound" });
}

// WHY: 密钥强绑单一工作空间 + 项目白名单——出界与不存在一律同码 notFound
// （任务 taskNotFound、项目 projectNotFound），其他工作空间的任务 / 项目
// 永远不匹配 apiKey.workspaceId，同样落 notFound（anti-oracle）。
async function assertVisibleTaskBound(
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
  taskId: string,
): Promise<void> {
  const context = await resolveVisibleTask(taskId, user.id);
  if (!context || context.workspace.id !== apiKey.workspaceId) {
    throw taskNotFound();
  }

  const detail = await getTaskDetail({
    workspaceId: context.workspace.id,
    taskId,
    actorId: user.id,
  });
  if (!detail) throw taskNotFound();
  const scope = await resolveKeyScope(user.id, apiKey);
  assertProjectInScope(scope, detail.projectId, taskNotFound);
}

async function assertVisibleProjectBound(
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
  projectId: string,
): Promise<void> {
  const context = await resolveVisibleProject(user.id, projectId);
  if (!context || context.workspaceId !== apiKey.workspaceId) {
    throw projectNotFound();
  }
  const scope = await resolveKeyScope(user.id, apiKey);
  assertProjectInScope(scope, projectId, projectNotFound);
}

/**
 * MCP bounds（spec 已定决策表 MCP 行）：private 一律不可读；project location
 * 走 assertProjectInScope（白名单 null = 全工作空间可读）；workspace location
 * 不属于任何白名单项目，仅在白名单未设时可读（guest 的白名单恒非空，故
 * 永远读不到 workspace location 文档）。
 */
export function documentInBounds(scope: KeyScope, doc: Document): boolean {
  if (doc.locationType === "private") return false;
  // WHY: 密钥强绑单一工作空间——多工作空间成员持 A 的 key 不能借成员可见性
  // 读到 B 的文档。workspace/project location 的文档 `workspace_id` 均为
  // 归属工作空间（project location 的 workspace_id 即项目所属工作空间，
  // createDocument / CHECK 约束保证），跨工作空间一律按不存在处理。
  if (doc.workspaceId !== scope.workspaceId) return false;
  if (doc.locationType === "project") {
    return (
      scope.projectIds === null ||
      (doc.locationProjectId !== null && scope.projectIds.includes(doc.locationProjectId))
    );
  }
  return scope.projectIds === null;
}

export interface ReadableDocument {
  title: string;
  content: string;
}

// WHY: 编辑器只内嵌根相对图片 URL；MCP 客户端没有站点会话，按
// MCP_PUBLIC_ORIGIN ?? request host 绝对化后至少可寻址。已是绝对 URL 的
// （外部粘贴）不满足「行首 / 空白 / 括号后紧跟相对路径」的形态，保持原样。
const RELATIVE_IMAGE_URL = /(^|[\s(])\/api\/documents\/images\//g;

function absolutizeImageUrls(content: string, origin: string): string {
  return content.replace(RELATIVE_IMAGE_URL, `$1${origin}/api/documents/images/`);
}

export async function readVisibleDocument(
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
  documentId: string,
  origin?: string,
): Promise<ReadableDocument> {
  let doc: Document;
  try {
    doc = await getDocument(documentId, user.id);
  } catch (error) {
    if (error instanceof DocumentError) throw documentNotFound();
    throw error;
  }
  const scope = await resolveKeyScope(user.id, apiKey);
  if (!documentInBounds(scope, doc)) throw documentNotFound();

  if (Buffer.byteLength(doc.content, "utf8") > MCP_MAX_DOCUMENT_BYTES) {
    throw new DomainError("文档内容超出 MCP 读取上限 200KB", undefined, {
      key: "documents.mcpContentTooLarge",
    });
  }

  return {
    title: doc.title,
    content: origin ? absolutizeImageUrls(doc.content, origin) : doc.content,
  };
}

export async function listVisibleTaskDocuments(
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
  taskId: string,
): Promise<Document[]> {
  await assertVisibleTaskBound(user, apiKey, taskId);
  // WHY: 列表与 read 共用同一条 bounds 谓词——挂靠虽强制同空间 + 私有升级，
  // 异常行（跨工作空间 / 白名单外项目 / 私有）也不得经列表泄露标题元数据。
  const scope = await resolveKeyScope(user.id, apiKey);
  return (await listTaskDocuments(taskId, user.id)).filter((doc) => documentInBounds(scope, doc));
}

export async function listVisibleProjectDocuments(
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
  projectId: string,
): Promise<Document[]> {
  await assertVisibleProjectBound(user, apiKey, projectId);
  const scope = await resolveKeyScope(user.id, apiKey);
  return (await listProjectDocuments(projectId, user.id)).filter((doc) =>
    documentInBounds(scope, doc),
  );
}

function toDocumentItem(doc: Document): Record<string, unknown> {
  return {
    id: doc.id,
    title: doc.title,
    location: doc.locationType,
    updated_at: doc.updatedAt,
    resource_uri: documentResourceUri(doc.id),
  };
}

export function registerDocumentTools(
  server: McpServer,
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
  origin?: string,
): void {
  const t = translatorForUser(user);

  const handle = (tool: McpToolName, run: () => Promise<unknown>) =>
    respond(t, async () => {
      requireTool(apiKey, tool);
      return run();
    });

  server.registerTool(
    "get_task_documents",
    {
      description: "List the documents linked to a task with title, location, and resource URI",
      inputSchema: { task_id: z.string().uuid() },
    },
    async ({ task_id }) =>
      handle("get_task_documents", async () =>
        (await listVisibleTaskDocuments(user, apiKey, task_id)).map(toDocumentItem),
      ),
  );

  server.registerTool(
    "get_project_documents",
    {
      description: "List the documents linked to a project with title, location, and resource URI",
      inputSchema: { project_id: z.string().uuid() },
    },
    async ({ project_id }) =>
      handle("get_project_documents", async () =>
        (await listVisibleProjectDocuments(user, apiKey, project_id)).map(toDocumentItem),
      ),
  );

  server.registerTool(
    "read_document",
    {
      description:
        "Read a shared document's markdown content; private and out-of-scope documents answer not-found",
      inputSchema: { document_id: z.string().uuid() },
    },
    async ({ document_id }) =>
      handle("read_document", () => readVisibleDocument(user, apiKey, document_id, origin)),
  );
}
