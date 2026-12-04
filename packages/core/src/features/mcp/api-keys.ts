import { createHmac, randomBytes } from "node:crypto";
import type { User } from "@open-doing/types";
import { and, desc, eq } from "drizzle-orm";

import { DomainError } from "../../lib/domain-error";
import { db, type DbClient } from "../../server/db/client";
import { apiKeys, users } from "../../server/db/schema";
import { toUser } from "../users/service";

export interface ApiKeyView {
  id: string;
  name: string | null;
  keyPrefix: string;
  createdAt: Date;
  lastUsedAt: Date | null;
}

/** WHY: 展示前缀取 `od_` + 11 位 base64url（共 14 字符）——足以在列表中区分各 key，又不泄露可认证的熵。 */
const KEY_PREFIX_LENGTH = 14;
/** WHY: last_used_at 审计字段按 spec §11 节流，>60s 才回写，避免每请求写放大。 */
const LAST_USED_REFRESH_MS = 60_000;
/** 与 apps/web auth/server.ts getSessionSecret 同口径（该文件依赖 better-auth，不能跨包引入）。 */
const DEV_SESSION_SECRET = "open-doing-dev-only-session-secret";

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

export async function createApiKey(
  userId: string,
  input: {
    teamId: string;
    name?: string | null;
    scopes?: string[];
    projectIds?: string[] | null;
    expiresAt?: Date | null;
  },
  client: DbClient = db,
): Promise<{ id: string; key: string; keyPrefix: string }> {
  const key = generateApiKeyRaw();
  const keyPrefix = key.slice(0, KEY_PREFIX_LENGTH);
  const [row] = await client
    .insert(apiKeys)
    .values({
      userId,
      teamId: input.teamId,
      name: input.name ?? null,
      keyPrefix,
      keyHash: hmacHex(key),
      scopes: input.scopes,
      projectIds: input.projectIds,
      expiresAt: input.expiresAt,
    })
    .returning({ id: apiKeys.id });
  return { id: row.id, key, keyPrefix };
}

export async function listApiKeys(
  userId: string,
  client: DbClient = db,
): Promise<ApiKeyView[]> {
  return client
    .select({
      id: apiKeys.id,
      name: apiKeys.name,
      keyPrefix: apiKeys.keyPrefix,
      createdAt: apiKeys.createdAt,
      lastUsedAt: apiKeys.lastUsedAt,
    })
    .from(apiKeys)
    .where(eq(apiKeys.userId, userId))
    .orderBy(desc(apiKeys.createdAt));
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
 * Bearer key → 用户。HMAC 匹配 + 账号未禁用；任何失败一律 null
 * （不区分格式错误 / 未知 / 已吊销 / 已禁用，无存在性 oracle）。
 * 成功路径异步节流刷新 last_used_at，写失败不影响返回。
 */
export async function resolveApiKey(
  rawKey: string,
  client: DbClient = db,
): Promise<{ user: User } | null> {
  const keyHash = hmacHex(rawKey);
  const [row] = await client
    .select({ id: apiKeys.id, userId: apiKeys.userId, lastUsedAt: apiKeys.lastUsedAt })
    .from(apiKeys)
    .where(eq(apiKeys.keyHash, keyHash))
    .limit(1);
  if (!row) return null;

  const [userRow] = await client
    .select()
    .from(users)
    .where(eq(users.id, row.userId))
    .limit(1);
  if (!userRow || userRow.isDisabled) return null;

  const now = Date.now();
  if (!row.lastUsedAt || now - row.lastUsedAt.getTime() > LAST_USED_REFRESH_MS) {
    void client
      .update(apiKeys)
      .set({ lastUsedAt: new Date(now) })
      .where(eq(apiKeys.id, row.id))
      .catch(() => {});
  }

  return { user: toUser(userRow) };
}
