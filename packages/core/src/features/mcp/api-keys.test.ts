import { eq } from "drizzle-orm";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DomainError } from "../../lib/domain-error";
import { generateJoinCode } from "../../lib/join-code";
import { generateUid } from "../../lib/uid";
import type { DbClient } from "../../server/db/client";
import { apiKeys, teams, users } from "../../server/db/schema";
import { closeTestDb, setupTestDb } from "../../server/db/testing";

import {
  createApiKey,
  generateApiKeyRaw,
  listApiKeys,
  resolveApiKey,
  revokeApiKey,
} from "./api-keys";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[mcp/api-keys.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL 执行 `pnpm test`。",
  );
}

/** 直插用户行，绕过 better-auth 注册流程（与 tasks/service.test 同 harness）。 */
async function createUser(db: DbClient, username: string): Promise<{ id: string }> {
  const id = crypto.randomUUID();
  await db.insert(users).values({
    id,
    uid: generateUid(),
    username,
    name: `nick-${username}`,
    email: `${id}@test.local`,
    displayUsername: username,
  });
  return { id };
}

async function createTeam(db: DbClient, ownerId: string): Promise<{ id: string }> {
  const id = crypto.randomUUID();
  await db.insert(teams).values({
    id,
    name: `team-${ownerId.slice(0, 8)}`,
    slug: `team-${id.slice(0, 8)}`,
    joinCode: generateJoinCode(),
    ownerId,
  });
  return { id };
}

async function readLastUsed(db: DbClient, keyId: string): Promise<Date | null> {
  const [row] = await db
    .select({ lastUsedAt: apiKeys.lastUsedAt })
    .from(apiKeys)
    .where(eq(apiKeys.id, keyId));
  return row?.lastUsedAt ?? null;
}

/**
 * 轮询等待 fire-and-forget 的 last_used_at 刷新落库
 * （resolve 不阻塞返回，断言侧必须给异步写入留窗口）。
 */
async function waitForRefresh(
  db: DbClient,
  keyId: string,
  previous: Date | null,
  timeoutMs = 3000,
): Promise<Date> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const current = await readLastUsed(db, keyId);
    if (
      current &&
      current.getTime() !== (previous?.getTime() ?? Number.NaN) &&
      Date.now() - current.getTime() < 5000
    ) {
      return current;
    }
    await new Promise((resolve) => setTimeout(resolve, 25));
  }
  throw new Error("last_used_at 未被刷新");
}

describe.skipIf(!hasTestDatabase)("api_keys service", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("生成返回 od_ 前缀明文，库内存 key_hash 与 key_prefix，明文不在任何查询结果中", async () => {
    const owner = await createUser(db, "key-owner");
    const team = await createTeam(db, owner.id);
    const created = await createApiKey(owner.id, { teamId: team.id, name: "work-laptop" }, db);

    expect(created.key.startsWith("od_")).toBe(true);
    expect(created.key).toHaveLength(46);
    expect(created.keyPrefix).toBe(created.key.slice(0, 14));
    expect(created.keyPrefix).not.toBe(created.key);

    const rows = await db.select().from(apiKeys);
    expect(rows).toHaveLength(1);
    expect(rows[0].id).toBe(created.id);
    expect(rows[0].name).toBe("work-laptop");
    expect(rows[0].keyPrefix).toBe(created.keyPrefix);
    expect(rows[0].keyHash).toMatch(/^[0-9a-f]{64}$/);
    expect(rows[0].keyHash).not.toBe(created.key);
    expect(JSON.stringify(rows)).not.toContain(created.key);

    const listed = await listApiKeys(owner.id, db);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      id: created.id,
      name: "work-laptop",
      keyPrefix: created.keyPrefix,
      lastUsedAt: null,
    });
    expect(JSON.stringify(listed)).not.toContain(created.key);
  });

  it("resolve：正确 key → 用户；改一位 → null", async () => {
    const owner = await createUser(db, "key-resolver");
    const team = await createTeam(db, owner.id);
    const { key } = await createApiKey(owner.id, { teamId: team.id }, db);

    const resolved = await resolveApiKey(key, db);
    expect(resolved?.user.id).toBe(owner.id);
    expect(resolved?.user.isDisabled).toBe(false);

    const flippedLastChar = key.slice(0, -1) + (key.endsWith("A") ? "B" : "A");
    expect(await resolveApiKey(flippedLastChar, db)).toBeNull();
    expect(await resolveApiKey("od_not-a-real-key", db)).toBeNull();
    expect(await resolveApiKey("", db)).toBeNull();
  });

  it("吊销后 resolve → null；revoke 他人 key 与随机 uuid 抛同一 DomainError", async () => {
    const owner = await createUser(db, "key-revoke-owner");
    const stranger = await createUser(db, "key-revoke-stranger");
    const team = await createTeam(db, owner.id);
    const { id, key } = await createApiKey(owner.id, { teamId: team.id }, db);

    const strangerError = await revokeApiKey(stranger.id, id, db).catch((error) => error);
    const missingError = await revokeApiKey(owner.id, crypto.randomUUID(), db).catch((error) => error);
    expect(strangerError).toBeInstanceOf(DomainError);
    expect(missingError).toBeInstanceOf(DomainError);
    expect(missingError.message).toBe(strangerError.message);
    expect(missingError.i18n).toEqual(strangerError.i18n);

    expect(await resolveApiKey(key, db)).not.toBeNull();

    await revokeApiKey(owner.id, id, db);
    expect(await resolveApiKey(key, db)).toBeNull();
    expect(await listApiKeys(owner.id, db)).toHaveLength(0);
  });

  it("禁用用户（isDisabled）的 key resolve → null", async () => {
    const owner = await createUser(db, "key-disabled-owner");
    const team = await createTeam(db, owner.id);
    const { key } = await createApiKey(owner.id, { teamId: team.id }, db);
    expect(await resolveApiKey(key, db)).not.toBeNull();

    await db.update(users).set({ isDisabled: true }).where(eq(users.id, owner.id));
    expect(await resolveApiKey(key, db)).toBeNull();
  });

  it("HMAC 用 BETTER_AUTH_SECRET；secret 变更后旧 key 失效", async () => {
    const owner = await createUser(db, "key-rotation");

    vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-one");
    const team = await createTeam(db, owner.id);
    const { key } = await createApiKey(owner.id, { teamId: team.id }, db);
    expect(await resolveApiKey(key, db)).not.toBeNull();

    vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-two");
    expect(await resolveApiKey(key, db)).toBeNull();

    vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-one");
    expect(await resolveApiKey(key, db)).not.toBeNull();
  });

  it("resolve 成功后节流刷新 last_used_at：NULL/过期才写，60s 内不重写", async () => {
    const owner = await createUser(db, "key-throttle");
    const team = await createTeam(db, owner.id);
    const { id, key } = await createApiKey(owner.id, { teamId: team.id }, db);

    expect(await readLastUsed(db, id)).toBeNull();
    expect(await resolveApiKey(key, db)).not.toBeNull();
    const afterFirst = await waitForRefresh(db, id, null);
    expect(Date.now() - afterFirst.getTime()).toBeLessThan(5000);

    const fresh = new Date();
    await db.update(apiKeys).set({ lastUsedAt: fresh }).where(eq(apiKeys.id, id));
    expect(await resolveApiKey(key, db)).not.toBeNull();
    await new Promise((resolve) => setTimeout(resolve, 300));
    const afterFresh = await readLastUsed(db, id);
    expect(afterFresh?.getTime()).toBe(fresh.getTime());

    const stale = new Date(Date.now() - 3 * 60 * 60 * 1000);
    await db.update(apiKeys).set({ lastUsedAt: stale }).where(eq(apiKeys.id, id));
    expect(await resolveApiKey(key, db)).not.toBeNull();
    const afterStale = await waitForRefresh(db, id, stale);
    expect(Date.now() - afterStale.getTime()).toBeLessThan(5000);
  });
});
