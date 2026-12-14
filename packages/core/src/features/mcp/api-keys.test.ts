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
import { READ_TOOLS, type McpToolName } from "./tool-scope";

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
    const created = await createApiKey(owner.id, { teamId: team.id, name: "work-laptop", tools: [...READ_TOOLS] }, db);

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

  it("resolve：正确 key → 用户；改一位 → invalid", async () => {
    const owner = await createUser(db, "key-resolver");
    const team = await createTeam(db, owner.id);
    const { key } = await createApiKey(owner.id, { teamId: team.id, tools: [...READ_TOOLS] }, db);

    const resolved = await resolveApiKey(key, db);
    expect(resolved).toMatchObject({
      status: "ok",
      user: { id: owner.id, isDisabled: false },
    });

    const flippedLastChar = key.slice(0, -1) + (key.endsWith("A") ? "B" : "A");
    expect(await resolveApiKey(flippedLastChar, db)).toEqual({ status: "invalid" });
    expect(await resolveApiKey("od_not-a-real-key", db)).toEqual({ status: "invalid" });
    expect(await resolveApiKey("", db)).toEqual({ status: "invalid" });
  });

  it("吊销后 resolve → invalid；revoke 他人 key 与随机 uuid 抛同一 DomainError", async () => {
    const owner = await createUser(db, "key-revoke-owner");
    const stranger = await createUser(db, "key-revoke-stranger");
    const team = await createTeam(db, owner.id);
    const { id, key } = await createApiKey(owner.id, { teamId: team.id, tools: [...READ_TOOLS] }, db);

    const strangerError = await revokeApiKey(stranger.id, id, db).catch((error) => error);
    const missingError = await revokeApiKey(owner.id, crypto.randomUUID(), db).catch((error) => error);
    expect(strangerError).toBeInstanceOf(DomainError);
    expect(missingError).toBeInstanceOf(DomainError);
    expect(missingError.message).toBe(strangerError.message);
    expect(missingError.i18n).toEqual(strangerError.i18n);

    expect(await resolveApiKey(key, db)).toMatchObject({ status: "ok" });

    await revokeApiKey(owner.id, id, db);
    expect(await resolveApiKey(key, db)).toEqual({ status: "invalid" });
    expect(await listApiKeys(owner.id, db)).toHaveLength(0);
  });

  it("禁用用户（isDisabled）的 key resolve → invalid", async () => {
    const owner = await createUser(db, "key-disabled-owner");
    const team = await createTeam(db, owner.id);
    const { key } = await createApiKey(owner.id, { teamId: team.id, tools: [...READ_TOOLS] }, db);
    expect(await resolveApiKey(key, db)).toMatchObject({ status: "ok" });

    await db.update(users).set({ isDisabled: true }).where(eq(users.id, owner.id));
    expect(await resolveApiKey(key, db)).toEqual({ status: "invalid" });
  });

  it("HMAC 用 BETTER_AUTH_SECRET；secret 变更后旧 key 失效", async () => {
    const owner = await createUser(db, "key-rotation");

    vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-one");
    const team = await createTeam(db, owner.id);
    const { key } = await createApiKey(owner.id, { teamId: team.id, tools: [...READ_TOOLS] }, db);
    expect(await resolveApiKey(key, db)).toMatchObject({ status: "ok" });

    vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-two");
    expect(await resolveApiKey(key, db)).toEqual({ status: "invalid" });

    vi.stubEnv("BETTER_AUTH_SECRET", "test-secret-one");
    expect(await resolveApiKey(key, db)).toMatchObject({ status: "ok" });
  });

  it("resolve 成功后节流刷新 last_used_at：NULL/过期才写，60s 内不重写", async () => {
    const owner = await createUser(db, "key-throttle");
    const team = await createTeam(db, owner.id);
    const { id, key } = await createApiKey(owner.id, { teamId: team.id, tools: [...READ_TOOLS] }, db);

    expect(await readLastUsed(db, id)).toBeNull();
    expect(await resolveApiKey(key, db)).toMatchObject({ status: "ok" });
    const afterFirst = await waitForRefresh(db, id, null);
    expect(Date.now() - afterFirst.getTime()).toBeLessThan(5000);

    const fresh = new Date();
    await db.update(apiKeys).set({ lastUsedAt: fresh }).where(eq(apiKeys.id, id));
    expect(await resolveApiKey(key, db)).toMatchObject({ status: "ok" });
    await new Promise((resolve) => setTimeout(resolve, 300));
    const afterFresh = await readLastUsed(db, id);
    expect(afterFresh?.getTime()).toBe(fresh.getTime());

    const stale = new Date(Date.now() - 3 * 60 * 60 * 1000);
    await db.update(apiKeys).set({ lastUsedAt: stale }).where(eq(apiKeys.id, id));
    expect(await resolveApiKey(key, db)).toMatchObject({ status: "ok" });
    const afterStale = await waitForRefresh(db, id, stale);
    expect(Date.now() - afterStale.getTime()).toBeLessThan(5000);
  });

  it("create 带 team/tools/expiry 落库；list 返回 teamName 与过滤后的 tools", async () => {
    const owner = await createUser(db, "key-tools-list");
    const team = await createTeam(db, owner.id);
    const projectId = crypto.randomUUID();
    const expiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);
    const created = await createApiKey(
      owner.id,
      {
        teamId: team.id,
        name: "tooled-key",
        tools: [...READ_TOOLS],
        projectIds: [projectId],
        expiresAt,
      },
      db,
    );

    const [row] = await db.select().from(apiKeys).where(eq(apiKeys.id, created.id));
    expect(row.tools).toEqual([...READ_TOOLS]);
    expect(row.expiresAt?.getTime()).toBe(expiresAt.getTime());
    expect(row.projectIds).toEqual([projectId]);

    await db
      .update(apiKeys)
      .set({ tools: [...READ_TOOLS, "update_task", "unknown_tool"] })
      .where(eq(apiKeys.id, created.id));

    const listed = await listApiKeys(owner.id, db);
    expect(listed).toHaveLength(1);
    expect(listed[0]).toMatchObject({
      id: created.id,
      name: "tooled-key",
      teamId: team.id,
      teamName: `team-${owner.id.slice(0, 8)}`,
      tools: [...READ_TOOLS, "update_task"],
      projectIds: [projectId],
    });
    expect(listed[0]!.expiresAt?.getTime()).toBe(expiresAt.getTime());
  });

  it("resolve：过期 key → invalid（即使 mcp_enabled=false 也先过期——顺序断言）", async () => {
    const owner = await createUser(db, "key-expired-order");
    const team = await createTeam(db, owner.id);
    const { key } = await createApiKey(
      owner.id,
      { teamId: team.id, tools: [...READ_TOOLS], expiresAt: new Date(Date.now() - 60_000) },
      db,
    );
    await db.update(users).set({ mcpEnabled: false }).where(eq(users.id, owner.id));

    expect(await resolveApiKey(key, db)).toEqual({ status: "invalid" });
  });

  it("resolve：未过期 + mcp_enabled=false → disabled；mcp_enabled 恢复 → ok", async () => {
    const owner = await createUser(db, "key-killswitch");
    const team = await createTeam(db, owner.id);
    const { key } = await createApiKey(
      owner.id,
      { teamId: team.id, tools: [...READ_TOOLS], expiresAt: new Date(Date.now() + 60 * 60 * 1000) },
      db,
    );

    await db.update(users).set({ mcpEnabled: false }).where(eq(users.id, owner.id));
    expect(await resolveApiKey(key, db)).toEqual({ status: "disabled" });

    await db.update(users).set({ mcpEnabled: true }).where(eq(users.id, owner.id));
    expect(await resolveApiKey(key, db)).toMatchObject({
      status: "ok",
      user: { id: owner.id },
    });
  });

  it("resolve：ok 携带 teamId/tools/projectIds；读出侧未知工具位被忽略", async () => {
    const owner = await createUser(db, "key-resolve-tools");
    const team = await createTeam(db, owner.id);
    const projectId = crypto.randomUUID();
    const created = await createApiKey(
      owner.id,
      { teamId: team.id, tools: ["get_task", "update_task"], projectIds: [projectId] },
      db,
    );
    await db
      .update(apiKeys)
      .set({ tools: ["get_task", "bogus_tool"] })
      .where(eq(apiKeys.id, created.id));

    const resolved = await resolveApiKey(created.key, db);
    expect(resolved).toMatchObject({
      status: "ok",
      user: { id: owner.id },
      apiKey: {
        id: created.id,
        teamId: team.id,
        tools: ["get_task"],
        projectIds: [projectId],
      },
    });
  });

  it("create 拒绝空 tools 与白名单外工具名", async () => {
    const owner = await createUser(db, "key-invalid-tools");
    const team = await createTeam(db, owner.id);
    await expect(
      createApiKey(owner.id, { teamId: team.id, tools: [] }, db),
    ).rejects.toThrow();
    await expect(
      createApiKey(
        owner.id,
        { teamId: team.id, tools: ["not_a_tool" as McpToolName] },
        db,
      ),
    ).rejects.toThrow();
  });

  it("resolve：改一位 → invalid（既有行为保持）", async () => {
    const owner = await createUser(db, "key-flip");
    const team = await createTeam(db, owner.id);
    const { key } = await createApiKey(owner.id, { teamId: team.id, tools: [...READ_TOOLS] }, db);

    const flippedLastChar = key.slice(0, -1) + (key.endsWith("A") ? "B" : "A");
    expect(await resolveApiKey(flippedLastChar, db)).toEqual({ status: "invalid" });
    expect(await resolveApiKey("od_not-a-real-key", db)).toEqual({ status: "invalid" });
    expect(await resolveApiKey("", db)).toEqual({ status: "invalid" });
  });
});
