import { afterAll, afterEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  // WHY: better-auth / db 单例在模块加载时读 DATABASE_URL；必须在 import 前指向
  // 测试库，action 里的真实 service 调用才绝不触达开发库。
  if (process.env.TEST_DATABASE_URL) {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  }
});

import type { User } from "@open-doing/types";
import { eq } from "drizzle-orm";

import { getCurrentUser } from "@/features/auth/session";
import zh from "@/i18n/messages/zh.json";
import {
  createApiKey,
  listApiKeys,
} from "@open-doing/core/features/mcp/api-keys";
import { generateJoinCode } from "@open-doing/core/lib/join-code";
import { generateUid } from "@open-doing/core/lib/uid";
import type { DbClient } from "@open-doing/core/server/db/client";
import { teamMemberships, teams, users } from "@open-doing/core/server/db/schema";
import { closeTestDb, setupTestDb } from "@open-doing/core/server/db/testing";

import {
  generateApiKeyAction,
  revokeApiKeyAction,
  toggleMcpEnabledAction,
} from "./actions";

// WHY: actions 层只负责 session -> core service 的衔接与错误映射——用 session mock +
// 真实测试库：ownership 语义必须真实可达，mock service 无法证明「非本人 key 仍在 owner 列表里」。
vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
  cookies: vi.fn(async () => ({
    get: vi.fn(),
    set: vi.fn(),
    delete: vi.fn(),
  })),
}));

vi.mock("@/features/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/auth/session")>();
  return { ...actual, getCurrentUser: vi.fn() };
});

const mockGetCurrentUser = vi.mocked(getCurrentUser);

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[mcp/actions.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL 执行 `pnpm test`。",
  );
}

async function createUser(db: DbClient, username: string): Promise<User> {
  const id = crypto.randomUUID();
  const uid = generateUid();
  await db.insert(users).values({
    id,
    uid,
    username,
    name: `nick-${username}`,
    email: `${id}@test.local`,
    displayUsername: username,
  });
  return {
    id,
    uid,
    username,
    nickname: `nick-${username}`,
    gender: null,
    email: null,
    phone: null,
    isAdmin: false,
    isDisabled: false,
    createdAt: "2026-10-01T00:00:00.000Z",
  };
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
  await db.insert(teamMemberships).values({ teamId: id, userId: ownerId, role: "owner" });
  return { id };
}

describe.skipIf(!hasTestDatabase)("mcp api key actions", () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  describe("generateApiKeyAction", () => {
    it("未登录：返回「请先登录」，不创建任何 key", async () => {
      const db = await setupTestDb();
      const owner = await createUser(db, "owner");
      mockGetCurrentUser.mockResolvedValue(null);

      expect(await generateApiKeyAction()).toEqual({
        ok: false,
        errors: { form: zh.errors.notLoggedIn },
      });
      expect(await listApiKeys(owner.id)).toEqual([]);
    });

    it("已登录：创建 key 并返回明文，owner 列表出现该前缀", async () => {
      const db = await setupTestDb();
      const owner = await createUser(db, "owner");
      await createTeam(db, owner.id);
      mockGetCurrentUser.mockResolvedValue(owner);

      const result = await generateApiKeyAction("work");
      expect(result.ok).toBe(true);
      if (!result.ok) return;

      expect(result.data.key).toMatch(/^od_/);
      expect(result.data.key.startsWith(result.data.keyPrefix)).toBe(true);

      const list = await listApiKeys(owner.id);
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({
        id: result.data.id,
        keyPrefix: result.data.keyPrefix,
        name: "work",
      });
    });
  });

  describe("revokeApiKeyAction", () => {
    it("非本人 key：返回失败文案，owner 列表中该 key 仍在", async () => {
      const db = await setupTestDb();
      const owner = await createUser(db, "owner");
      const attacker = await createUser(db, "attacker");
      const team = await createTeam(db, owner.id);
      const key = await createApiKey(owner.id, { teamId: team.id, name: "owner-key" });
      mockGetCurrentUser.mockResolvedValue(attacker);

      expect(await revokeApiKeyAction(key.id)).toEqual({
        ok: false,
        errors: { form: zh.mcpPage.revokeFailed },
      });
      expect((await listApiKeys(owner.id)).map((k) => k.id)).toContain(key.id);
    });

    it("本人 key：吊销成功并从列表消失", async () => {
      const db = await setupTestDb();
      const owner = await createUser(db, "owner");
      const team = await createTeam(db, owner.id);
      const key = await createApiKey(owner.id, { teamId: team.id, name: "owner-key" });
      mockGetCurrentUser.mockResolvedValue(owner);

      expect(await revokeApiKeyAction(key.id)).toEqual({
        ok: true,
        data: undefined,
      });
      expect((await listApiKeys(owner.id)).map((k) => k.id)).not.toContain(key.id);
    });
  });

  describe("toggleMcpEnabledAction", () => {
    async function readMcpEnabled(db: DbClient, userId: string): Promise<boolean> {
      const [row] = await db
        .select({ mcpEnabled: users.mcpEnabled })
        .from(users)
        .where(eq(users.id, userId))
        .limit(1);
      return row!.mcpEnabled;
    }

    it("未登录：返回「请先登录」，库值不变", async () => {
      const db = await setupTestDb();
      const owner = await createUser(db, "owner");
      mockGetCurrentUser.mockResolvedValue(null);

      expect(await toggleMcpEnabledAction()).toEqual({
        ok: false,
        errors: { form: zh.errors.notLoggedIn },
      });
      expect(await readMcpEnabled(db, owner.id)).toBe(true);
    });

    it("已登录：本人 mcpEnabled 两次调用翻转，他人不受影响", async () => {
      const db = await setupTestDb();
      const owner = await createUser(db, "owner");
      const other = await createUser(db, "other");
      mockGetCurrentUser.mockResolvedValue(owner);

      expect(await toggleMcpEnabledAction()).toEqual({
        ok: true,
        data: { enabled: false },
      });
      expect(await readMcpEnabled(db, owner.id)).toBe(false);
      expect(await readMcpEnabled(db, other.id)).toBe(true);

      expect(await toggleMcpEnabledAction()).toEqual({
        ok: true,
        data: { enabled: true },
      });
      expect(await readMcpEnabled(db, owner.id)).toBe(true);
      expect(await readMcpEnabled(db, other.id)).toBe(true);
    });
  });
});
