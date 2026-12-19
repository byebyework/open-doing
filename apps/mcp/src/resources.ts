import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { ResourceTemplate } from "@modelcontextprotocol/sdk/server/mcp.js";
import {
  ErrorCode,
  McpError,
  type ListResourcesResult,
  type ReadResourceResult,
  type Resource,
} from "@modelcontextprotocol/sdk/types.js";

import {
  listChildDocuments,
  listSpaceDocuments,
  type Document,
} from "@open-doing/core/features/documents/service";
import type { ResolvedApiKey } from "@open-doing/core/features/mcp/api-keys";
import { listTeamsForUser } from "@open-doing/core/features/teams/service";
import type { TranslateFn } from "@open-doing/core/i18n/translate";
import { DomainError } from "@open-doing/core/lib/domain-error";

import { translatorForUser, type LocalizedUser } from "./i18n";
import {
  DOCUMENT_URI_TEMPLATE,
  documentInBounds,
  documentResourceUri,
  readVisibleDocument,
} from "./tools-documents";

// WHY: resources/read 没有 tools 的 keyed error 通道，SDK 对未注册 URI 也抛
// InvalidParams「Resource … not found」——权限未含、私有、白名单外、不存在
// 四种拒绝全落同一 McpError（与 SDK 同码同文，防能力探测）。
function resourceNotFound(uri: URL): McpError {
  return new McpError(ErrorCode.InvalidParams, `Resource ${uri} not found`);
}

function toVariable(variables: Record<string, string | string[]>, name: string): string {
  const value = variables[name];
  return typeof value === "string" ? value : "";
}

/** 绑定团队内、且通过 MCP bounds（private / 白名单口径）过滤的根文档列表。 */
async function listInBoundsRootDocuments(
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
): Promise<Document[]> {
  const isMember = (await listTeamsForUser(user.id)).some((team) => team.id === apiKey.teamId);
  if (!isMember) return [];

  const roots = await listSpaceDocuments({
    viewerId: user.id,
    space: { kind: "team", teamId: apiKey.teamId },
  });
  return roots.filter((doc) => documentInBounds(apiKey, doc));
}

async function collectSubtree(
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
  doc: Document,
): Promise<Document[]> {
  const children = await listChildDocuments(doc.id, user.id);
  const visible = children.filter((child) => documentInBounds(apiKey, child));
  const nested = await Promise.all(visible.map((child) => collectSubtree(user, apiKey, child)));
  return [...visible, ...nested.flat()];
}

// WHY: resources/list 与 resources/read 同过授权门（它们不是 tool，不走
// requireTool）：key 的 tools 未含 read_document 时按「无资源」处理——返回
// 空列表而非独立错误，避免泄露能力差异。
async function listDocumentResources(
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
  t: TranslateFn,
): Promise<ListResourcesResult> {
  if (!apiKey.tools.includes("read_document")) return { resources: [] };

  const resources: Resource[] = [];
  for (const root of await listInBoundsRootDocuments(user, apiKey)) {
    const docs = [root, ...(await collectSubtree(user, apiKey, root))];
    for (const doc of docs) {
      resources.push(toResource(doc, t));
    }
  }
  return { resources };
}

function toResource(doc: Document, t: TranslateFn): Resource {
  return {
    uri: documentResourceUri(doc.id),
    name: doc.title || t("documents.noTitle"),
    mimeType: "text/markdown",
  };
}

async function readDocumentResource(
  uri: URL,
  variables: Record<string, string | string[]>,
  input: {
    user: LocalizedUser;
    apiKey: ResolvedApiKey;
    origin?: string;
    t: TranslateFn;
  },
): Promise<ReadResourceResult> {
  const { user, apiKey, origin, t } = input;
  try {
    if (!apiKey.tools.includes("read_document")) throw resourceNotFound(uri);
    const documentId = toVariable(variables, "documentId");
    const { content } = await readVisibleDocument(user, apiKey, documentId, origin);

    return {
      contents: [{ uri: uri.toString(), mimeType: "text/markdown", text: content }],
    };
  } catch (error) {
    if (error instanceof McpError) throw error;
    // WHY: 拒绝类失败（未授权 / 私有 / 出界 / 不存在）统一落 resourceNotFound；
    // MCP 侧 200KB 限额走 documents.mcpContentTooLarge——资源通道没有 keyed
    // error 结构，翻译成可读 message 后按 InvalidRequest 上抛；其余错误原样
    // 上抛给协议层转 InternalError，不冒充「资源不存在」。
    if (error instanceof DomainError) {
      if (error.i18n?.key === "documents.mcpContentTooLarge") {
        throw new McpError(ErrorCode.InvalidRequest, t("documents.mcpContentTooLarge"));
      }
      throw resourceNotFound(uri);
    }
    throw error;
  }
}

export function registerDocumentResources(
  server: McpServer,
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
  origin?: string,
): void {
  const t = translatorForUser(user);

  server.registerResource(
    "documents",
    new ResourceTemplate(DOCUMENT_URI_TEMPLATE, {
      list: () => listDocumentResources(user, apiKey, t),
    }),
    {
      description:
        "Documents shared within the token's bound team, addressable as od://documents/{documentId}",
    },
    (uri, variables) => readDocumentResource(uri, variables, { user, apiKey, origin, t }),
  );
}
