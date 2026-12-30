import { createHmac, randomBytes } from "node:crypto";
import type { User, WorkspaceRole } from "@open-doing/types";
import { and, desc, eq } from "drizzle-orm";

import { DomainError } from "../../lib/domain-error";
import { isUuid } from "../../lib/task-fields";
import { db, type DbClient } from "../../server/db/client";
import { apiKeys, users, workspaces } from "../../server/db/schema";
import { toUser } from "../users/service";
import { getGuestProjectIds, getMembership } from "../workspaces/permissions";
import { effectiveToolsForRole, MCP_TOOL_NAMES, type McpToolName } from "./tool-scope";

export interface ApiKeyView {
  id: string;
  name: string | null;
  keyPrefix: string;
  workspaceId: string;
  workspaceName: string;
  tools: McpToolName[];
  expiresAt: Date | null;
  projectIds: string[] | null;
  createdAt: Date;
  lastUsedAt: Date | null;
}

export interface ResolvedApiKey {
  id: string;
  workspaceId: string;
  /** 密钥所有者在绑定工作空间中的当前角色（guest 仅只读）。 */
  role: WorkspaceRole;
  tools: McpToolName[];
  projectIds: string[] | null;
}

export type ResolveApiKeyResult =
  | { status: "ok"; user: User; apiKey: ResolvedApiKey }
  | { status: "disabled" }
  | { status: "invalid" };

/** WHY: persisted tools are free-form text — unknown bits are ignored on read so stale values cannot leak past the whitelist. */
function sanitizeTools(values: readonly string[]): McpToolName[] {
  return values.filter((value): value is McpToolName =>
    (MCP_TOOL_NAMES as readonly string[]).includes(value),
  );
}

/** WHY: 展示前缀取 `od_` + 11 位 base64url（共 14 字符）——足以在列表中区分各 key，又不泄露可认证的熵。 */
const KEY_PREFIX_LENGTH = 14;
/** WHY: last_used_at 审计字段按 spec §11 节流，>60s 才回写，避免每请求写放大。 */
const LAST_USED_REFRESH_MS = 60_000;
/** 与 apps/web auth/server.ts getSessionSecret 同口径（该文件依赖 better-auth，不能跨包引入）。 */
const DEV_SESSION_SECRET = "open-doing-dev-only-session-secret";

function forbiddenKeyCreationError(): DomainError {
  return new DomainError("没有权限创建 API 密钥", undefined, {
    key: "errors.forbidden",
  });
}

function apiKeyHmacSecret(): string {
  const secret = process.env.BETTER_AUTH_SECRET;
  if (secret) return secret;

  if (process.env.NODE_ENV === "production") {
    throw new Error("缺少 BETTER_AUTH_SECRET 环境变量");
  }

  return DEV_SESSION_SECRET;
}

function hmacHex(rawKey: string): string {
  return createHmac("sha256", apiKeyHmacSecret()).update(rawKey).digest("hex");
}

export function generateApiKeyRaw(): string {
  return `od_${randomBytes(32).toString("base64url")}`;
}

/**
 * 创建绑定工作空间的 API Key；仅 owner / admin / member 可创建（guest 只读）。
 */
export async function createApiKey(
  userId: string,
  input: {
    workspaceId: string;
    name?: string | null;
    tools: McpToolName[];
    projectIds?: string[] | null;
    expiresAt?: Date | null;
  },
  client: DbClient = db,
): Promise<{ id: string; key: string; keyPrefix: string }> {
  const tools = [...new Set(input.tools)];
  if (
    tools.length === 0 ||
    !tools.every((tool) => (MCP_TOOL_NAMES as readonly string[]).includes(tool))
  ) {
    throw new DomainError("Token 的方法列表无效", undefined, {
      key: "errors.mcpInvalidTools",
    });
  }

  if (!isUuid(input.workspaceId)) {
    throw forbiddenKeyCreationError();
  }
  const membership = await getMembership(input.workspaceId, userId, client);
  if (!membership || membership.role === "guest") {
    throw forbiddenKeyCreationError();
  }

  const key = generateApiKeyRaw();
  const keyPrefix = key.slice(0, KEY_PREFIX_LENGTH);
  const [row] = await client
    .insert(apiKeys)
    .values({
      userId,
      workspaceId: input.workspaceId,
      name: input.name ?? null,
      keyPrefix,
      keyHash: hmacHex(key),
      tools,
      projectIds: input.projectIds ?? null,
      expiresAt: input.expiresAt,
    })
    .returning({ id: apiKeys.id });
  return { id: row.id, key, keyPrefix };
}

export async function listApiKeys(
  userId: string,
  client: DbClient = db,
): Promise<ApiKeyView[]> {
  const rows = await client
    .select({
      id: apiKeys.id,
      name: apiKeys.name,
      keyPrefix: apiKeys.keyPrefix,
      workspaceId: apiKeys.workspaceId,
      workspaceName: workspaces.name,
      tools: apiKeys.tools,
      expiresAt: apiKeys.expiresAt,
      projectIds: apiKeys.projectIds,
      createdAt: apiKeys.createdAt,
      lastUsedAt: apiKeys.lastUsedAt,
    })
    .from(apiKeys)
    .innerJoin(workspaces, eq(apiKeys.workspaceId, workspaces.id))
    .where(eq(apiKeys.userId, userId))
    .orderBy(desc(apiKeys.createdAt));
  return rows.map((row) => ({ ...row, tools: sanitizeTools(row.tools) }));
}

/** 吊销 = 硬 DELETE；非本人 / 不存在抛同一 DomainError，不泄露 key 是否存在。 */
export async function revokeApiKey(
  userId: string,
  keyId: string,
  client: DbClient = db,
): Promise<void> {
  const deleted = await client
    .delete(apiKeys)
    .where(and(eq(apiKeys.id, keyId), eq(apiKeys.userId, userId)))
    .returning({ id: apiKeys.id });
  if (deleted.length === 0) {
    throw new DomainError("API 密钥不存在或无权访问", undefined, {
      key: "apiKeyNotFound",
    });
  }
}

/**
 * Bearer key → 三态。HMAC 匹配后按固定顺序分流：账号缺失/禁用、已过期、
 * 工作空间成员关系缺失 → invalid（无存在性 oracle，格式错误/未知/已吊销同态）；
 * 熔断关闭 → disabled；通过 → ok 并携带 key 范围与当前角色。
 *
 * 角色为 guest 时：工具列表收窄为只读工具，项目范围与 guest 白名单取交集
 * （未绑定项目则回落到白名单），保证 guest 的 key 也只能读白名单项目。
 * 成功路径异步节流刷新 last_used_at，写失败不影响返回。
 */
export async function resolveApiKey(
  rawKey: string,
  client: DbClient = db,
): Promise<ResolveApiKeyResult> {
  const keyHash = hmacHex(rawKey);
  const [row] = await client
    .select({
      id: apiKeys.id,
      userId: apiKeys.userId,
      workspaceId: apiKeys.workspaceId,
      tools: apiKeys.tools,
      expiresAt: apiKeys.expiresAt,
      projectIds: apiKeys.projectIds,
      lastUsedAt: apiKeys.lastUsedAt,
    })
    .from(apiKeys)
    .where(eq(apiKeys.keyHash, keyHash))
    .limit(1);
  if (!row) return { status: "invalid" };

  const [userRow] = await client
    .select()
    .from(users)
    .where(eq(users.id, row.userId))
    .limit(1);
  if (!userRow || userRow.isDisabled) return { status: "invalid" };

  const now = Date.now();
  if (row.expiresAt && row.expiresAt.getTime() <= now) return { status: "invalid" };

  const membership = await getMembership(row.workspaceId, row.userId, client);
  if (!membership) return { status: "invalid" };

  if (!userRow.mcpEnabled) return { status: "disabled" };

  const sanitizedTools = sanitizeTools(row.tools);
  const tools = effectiveToolsForRole(sanitizedTools, membership.role);
  let projectIds = row.projectIds;
  if (membership.role === "guest") {
    const guestProjectIds = await getGuestProjectIds(row.workspaceId, row.userId, client);
    projectIds =
      row.projectIds === null
        ? guestProjectIds
        : row.projectIds.filter((projectId) => guestProjectIds.includes(projectId));
  }

  if (!row.lastUsedAt || now - row.lastUsedAt.getTime() > LAST_USED_REFRESH_MS) {
    void client
      .update(apiKeys)
      .set({ lastUsedAt: new Date(now) })
      .where(eq(apiKeys.id, row.id))
      .catch(() => {});
  }

  return {
    status: "ok",
    user: toUser(userRow),
    apiKey: {
      id: row.id,
      workspaceId: row.workspaceId,
      role: membership.role,
      tools,
      projectIds,
    },
  };
}
