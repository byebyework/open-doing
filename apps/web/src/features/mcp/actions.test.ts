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
import type { McpToolName } from "@open-doing/core/features/mcp/tool-scope";
import { generateJoinCode } from "@open-doing/core/lib/join-code";
import { generateUid } from "@open-doing/core/lib/uid";
import type { DbClient } from "@open-doing/core/server/db/client";
import {
  apiKeys,
  projects,
  users,
  workspaceMemberships,
  workspaces,
} from "@open-doing/core/server/db/schema";
import { closeTestDb, setupTestDb } from "@open-doing/core/server/db/testing";

import {
  generateApiKeyAction,
  listWorkspaceProjectOptionsAction,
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

async function createWorkspace(
  db: DbClient,
  ownerId: string,
): Promise<{ id: string }> {
  const id = crypto.randomUUID();
  await db.insert(workspaces).values({
    id,
    name: `workspace-${ownerId.slice(0, 8)}`,
    slug: `workspace-${id.slice(0, 8)}`,
    prefix: `W${id.replaceAll("-", "").slice(0, 4).toUpperCase()}`,
    joinCode: generateJoinCode(),
    ownerId,
  });
  await db.insert(workspaceMemberships).values({
    workspaceId: id,
    userId: ownerId,
    role: "owner",
  });
  return { id };
}

async function addMembership(
  db: DbClient,
  workspaceId: string,
  userId: string,
  role: "owner" | "admin" | "member" | "guest",
): Promise<void> {
  await db.insert(workspaceMemberships).values({ workspaceId, userId, role });
}

async function createWorkspaceProject(
  db: DbClient,
  workspaceId: string,
  name: string,
): Promise<{ id: string }> {
  const id = crypto.randomUUID();
  await db.insert(projects).values({
    id,
    workspaceId,
    name,
    slug: `${name}-${id.slice(0, 8)}`,
  });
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

      expect(
        await generateApiKeyAction({
          workspaceId: crypto.randomUUID(),
          tools: ["get_task"],
          expiresDays: null,
        }),
      ).toEqual({
        ok: false,
        errors: { form: zh.errors.notLoggedIn },
      });
      expect(await listApiKeys(owner.id)).toEqual([]);
    });

    it("已登录：创建 key 并返回明文，owner 列表出现该前缀", async () => {
      const db = await setupTestDb();
      const owner = await createUser(db, "owner");
      const workspace = await createWorkspace(db, owner.id);
      mockGetCurrentUser.mockResolvedValue(owner);

      const result = await generateApiKeyAction({
        workspaceId: workspace.id,
        name: "work",
        tools: ["get_task"],
        expiresDays: null,
      });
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

    it("generate：非成员工作空间 / 不存在工作空间 → { ok:false }", async () => {
      const db = await setupTestDb();
      const owner = await createUser(db, "owner");
      const stranger = await createUser(db, "stranger");
      const ownerWorkspace = await createWorkspace(db, owner.id);
      const strangerWorkspace = await createWorkspace(db, stranger.id);
      mockGetCurrentUser.mockResolvedValue(owner);

      expect(
        await generateApiKeyAction({
          workspaceId: strangerWorkspace.id,
          tools: ["get_task"],
          expiresDays: null,
        }),
      ).toEqual({ ok: false, errors: { form: zh.mcpPage.createFailed } });
      expect(
        await generateApiKeyAction({
          workspaceId: crypto.randomUUID(),
          tools: ["get_task"],
          expiresDays: null,
        }),
      ).toEqual({ ok: false, errors: { form: zh.mcpPage.createFailed } });
      expect(await listApiKeys(owner.id)).toEqual([]);

      // WHY: 本人工作空间对照通过——隔离拒绝原因为「非成员 workspaceId」而非入参
      // 形状误拒，否则任何对入参形状的误拒也会撞出同样的 ok:false。
      expect(
        (
          await generateApiKeyAction({
            workspaceId: ownerWorkspace.id,
            tools: ["get_task"],
            expiresDays: null,
          })
        ).ok,
      ).toBe(true);
    });

    it("generate：guest 成员 → { ok:false }，不创建任何 key", async () => {
      const db = await setupTestDb();
      const owner = await createUser(db, "owner");
      const guest = await createUser(db, "guest");
      const workspace = await createWorkspace(db, owner.id);
      await addMembership(db, workspace.id, guest.id, "guest");
      mockGetCurrentUser.mockResolvedValue(guest);

      // WHY: guest 是成员（通过 action 的成员复核），拒绝发生在 core createApiKey
      // 的角色判定；action 把它统一映射为 createFailed。
      const errorSpy = vi
        .spyOn(console, "error")
        .mockImplementation(() => undefined);
      expect(
        await generateApiKeyAction({
          workspaceId: workspace.id,
          tools: ["get_task"],
          expiresDays: null,
        }),
      ).toEqual({ ok: false, errors: { form: zh.mcpPage.createFailed } });
      errorSpy.mockRestore();

      expect(await listApiKeys(guest.id)).toEqual([]);
    });

    it("generate：tools 含未知值 → { ok:false }", async () => {
      const db = await setupTestDb();
      const owner = await createUser(db, "owner");
      const workspace = await createWorkspace(db, owner.id);
      mockGetCurrentUser.mockResolvedValue(owner);

      expect(
        await generateApiKeyAction({
          workspaceId: workspace.id,
          tools: ["get_task", "bogus"] as McpToolName[],
          expiresDays: null,
        }),
      ).toEqual({ ok: false, errors: { form: zh.mcpPage.createFailed } });
      expect(await listApiKeys(owner.id)).toEqual([]);

      // WHY: 合法 tools 对照通过——隔离拒绝原因为未知工具位。
      expect(
        (
          await generateApiKeyAction({
            workspaceId: workspace.id,
            tools: ["get_task"],
            expiresDays: null,
          })
        ).ok,
      ).toBe(true);
    });

    it("generate：projectIds 含非绑定工作空间项目 → { ok:false }", async () => {
      const db = await setupTestDb();
      const owner = await createUser(db, "owner");
      const workspaceA = await createWorkspace(db, owner.id);
      const workspaceB = await createWorkspace(db, owner.id);
      const foreignProject = await createWorkspaceProject(
        db,
        workspaceB.id,
        "foreign",
      );
      const ownProject = await createWorkspaceProject(db, workspaceA.id, "own");
      mockGetCurrentUser.mockResolvedValue(owner);

      expect(
        await generateApiKeyAction({
          workspaceId: workspaceA.id,
          tools: ["get_task"],
          projectIds: [foreignProject.id],
          expiresDays: null,
        }),
      ).toEqual({ ok: false, errors: { form: zh.mcpPage.createFailed } });
      expect(await listApiKeys(owner.id)).toEqual([]);

      // WHY: 绑定工作空间自己的项目对照通过——隔离拒绝原因为「项目不属绑定工作空间」。
      expect(
        (
          await generateApiKeyAction({
            workspaceId: workspaceA.id,
            tools: ["get_task"],
            projectIds: [ownProject.id],
            expiresDays: null,
          })
        ).ok,
      ).toBe(true);
    });

    it("generate：expiresDays=90 → 落库 expiresAt ≈ now+90d；null → null", async () => {
      const db = await setupTestDb();
      const owner = await createUser(db, "owner");
      const workspace = await createWorkspace(db, owner.id);
      mockGetCurrentUser.mockResolvedValue(owner);

      const before = Date.now();
      const ninety = await generateApiKeyAction({
        workspaceId: workspace.id,
        tools: ["get_task"],
        expiresDays: 90,
      });
      const after = Date.now();
      expect(ninety.ok).toBe(true);
      if (!ninety.ok) return;

      const [rowNinety] = await db
        .select()
        .from(apiKeys)
        .where(eq(apiKeys.id, ninety.data.id));
      const ninetyMs = 90 * 24 * 60 * 60 * 1000;
      expect(rowNinety!.expiresAt).not.toBeNull();
      expect(rowNinety!.expiresAt!.getTime()).toBeGreaterThanOrEqual(
        before + ninetyMs,
      );
      expect(rowNinety!.expiresAt!.getTime()).toBeLessThanOrEqual(
        after + ninetyMs,
      );

      const permanent = await generateApiKeyAction({
        workspaceId: workspace.id,
        tools: ["get_task"],
        expiresDays: null,
      });
      expect(permanent.ok).toBe(true);
      if (!permanent.ok) return;

      const [rowPermanent] = await db
        .select()
        .from(apiKeys)
        .where(eq(apiKeys.id, permanent.data.id));
      expect(rowPermanent!.expiresAt).toBeNull();
    });

    it("生成成功 → 返回一次性明文 key（且 list 结果不含明文）", async () => {
      const db = await setupTestDb();
      const owner = await createUser(db, "owner");
      const workspace = await createWorkspace(db, owner.id);
      mockGetCurrentUser.mockResolvedValue(owner);

      const result = await generateApiKeyAction({
        workspaceId: workspace.id,
        name: "claude-desktop",
        tools: ["get_task", "update_task"],
        projectIds: null,
        expiresDays: 30,
      });
      expect(result.ok).toBe(true);
      if (!result.ok) return;

      expect(result.data.key).toMatch(/^od_/);

      const list = await listApiKeys(owner.id);
      expect(list).toHaveLength(1);
      expect(list[0]).toMatchObject({
        id: result.data.id,
        keyPrefix: result.data.keyPrefix,
        name: "claude-desktop",
        tools: ["get_task", "update_task"],
      });
      expect(JSON.stringify(list)).not.toContain(result.data.key);
    });
  });

  describe("revokeApiKeyAction", () => {
    it("非本人 key：返回失败文案，owner 列表中该 key 仍在", async () => {
      const db = await setupTestDb();
      const owner = await createUser(db, "owner");
      const attacker = await createUser(db, "attacker");
      const workspace = await createWorkspace(db, owner.id);
      const key = await createApiKey(owner.id, {
        workspaceId: workspace.id,
        name: "owner-key",
        tools: ["get_task"],
      });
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
      const workspace = await createWorkspace(db, owner.id);
      const key = await createApiKey(owner.id, {
        workspaceId: workspace.id,
        name: "owner-key",
        tools: ["get_task"],
      });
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

  describe("listWorkspaceProjectOptionsAction", () => {
    it("未登录：返回「请先登录」", async () => {
      const db = await setupTestDb();
      mockGetCurrentUser.mockResolvedValue(null);

      expect(
        await listWorkspaceProjectOptionsAction(crypto.randomUUID()),
      ).toEqual({
        ok: false,
        errors: { form: zh.errors.notLoggedIn },
      });
      expect(db).toBeDefined();
    });

    it("非成员工作空间：forbidden 文案，不返回任何项目", async () => {
      const db = await setupTestDb();
      const owner = await createUser(db, "owner");
      const stranger = await createUser(db, "stranger");
      const workspace = await createWorkspace(db, owner.id);
      await createWorkspaceProject(db, workspace.id, "secret-proj");
      mockGetCurrentUser.mockResolvedValue(stranger);

      expect(await listWorkspaceProjectOptionsAction(workspace.id)).toEqual({
        ok: false,
        errors: { form: zh.errors.forbidden },
      });
    });

    it("成员工作空间：返回该项目 id/name 列表", async () => {
      const db = await setupTestDb();
      const owner = await createUser(db, "owner");
      const workspace = await createWorkspace(db, owner.id);
      const project = await createWorkspaceProject(db, workspace.id, "alpha");
      mockGetCurrentUser.mockResolvedValue(owner);

      const result = await listWorkspaceProjectOptionsAction(workspace.id);
      expect(result.ok).toBe(true);
      if (!result.ok) return;
      expect(result.data).toEqual([{ id: project.id, name: "alpha" }]);
    });
  });
});
