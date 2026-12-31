import { eq } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  // better-auth instance / app db singleton read DATABASE_URL before modules
  // load; point it at the test database so hooks never touch the dev db.
  if (process.env.TEST_DATABASE_URL) {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  }
});

import type { DbClient } from "@open-doing/core/server/db/client";
import { closeTestDb, setupTestDb } from "@open-doing/core/server/db/testing";
import {
  registrationCodes,
  users,
  workspaceMemberships,
  workspaces,
} from "@open-doing/core/server/db/schema";

import { generateRegistrationCodes } from "./registration-codes";
import { auth } from "./server";

/**
 * better-auth 的 nextCookies 插件在 Server Action 之外也会调用 next/headers；
 * 测试里提供一个无状态 mock（与 session.test.ts 的 request mock 同构）。
 */
vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
  cookies: vi.fn(async () => ({
    get: () => undefined,
    set: () => {},
    delete: () => {},
  })),
}));

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[auth/hooks.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL 执行 `pnpm test`。",
  );
}

const PASSWORD = "password123";

describe.skipIf(!hasTestDatabase)("disabled account sign-in", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("rejects login for a disabled user via the sign-in/username hook", async () => {
    // 直接库内造一个 is_disabled 用户（不经 UI）。
    await db.insert(users).values({
      id: randomUUID(),
      uid: "doing_t1e2s3t4",
      username: "disabled_user",
      displayUsername: "disabled_user",
      name: "D",
      email: "disabled@test.local",
      isDisabled: true,
    });

    await expect(
      auth.api.signInUsername({
        body: { username: "disabled_user", password: "x" },
        headers: new Headers(),
      }),
    ).rejects.toMatchObject({ body: { code: "ACCOUNT_DISABLED" } });
  });

  it("persists registration_code_id at sign-up", async () => {
    const code = (await generateRegistrationCodes(1, db))[0]!;

    const body = {
      email: "hookuser@example.com",
      password: PASSWORD,
      name: "钩子用户",
      username: "hookuser",
      registrationCode: code,
    };
    await auth.api.signUpEmail({ body });

    const [codeRow] = await db
      .select({ id: registrationCodes.id })
      .from(registrationCodes)
      .where(eq(registrationCodes.code, code));
    const [row] = await db
      .select()
      .from(users)
      .where(eq(users.username, "hookuser"));
    expect(row!.registrationCodeId).toBe(codeRow!.id);
  });

  it("creates the user's default workspace at sign-up", async () => {
    const code = (await generateRegistrationCodes(1, db))[0]!;
    const body = {
      email: "defaultws@example.com",
      password: PASSWORD,
      name: "林夏",
      username: "defaultws",
      registrationCode: code,
    };

    await auth.api.signUpEmail({ body });

    const [userRow] = await db
      .select()
      .from(users)
      .where(eq(users.username, "defaultws"));
    expect(userRow!.defaultWorkspaceId).toBeTruthy();

    const [workspace] = await db
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, userRow!.defaultWorkspaceId!));
    expect(workspace).toMatchObject({
      name: "林夏的工作空间",
      slug: "defaultws",
      ownerId: userRow!.id,
      joinCodeEnabled: false,
    });

    const memberships = await db
      .select()
      .from(workspaceMemberships)
      .where(eq(workspaceMemberships.workspaceId, workspace!.id));
    expect(memberships).toHaveLength(1);
    expect(memberships[0]).toMatchObject({ userId: userRow!.id, role: "owner" });
  });

  it("rolls back registration when default workspace creation fails", async () => {
    const ownerId = randomUUID();
    await db.insert(users).values({
      id: ownerId,
      uid: "doing_seed0001",
      username: "seed_owner",
      displayUsername: "seed_owner",
      name: "Seed",
      email: "seed@test.local",
    });
    const base = "defaultws";
    await db.insert(workspaces).values(
      Array.from({ length: 50 }, (_, index) => {
        const n = index + 1;
        return {
          name: `blocker-${n}`,
          slug: n === 1 ? base : `${base}-${n}`,
          prefix: `B${String(n).padStart(2, "0")}`,
          joinCode: `block-${String(n).padStart(3, "0")}`,
          ownerId,
        };
      }),
    );

    const code = (await generateRegistrationCodes(1, db))[0]!;
    const body = {
      email: "rollback@example.com",
      password: PASSWORD,
      name: "回滚用户",
      username: base,
      registrationCode: code,
    };
    let caught: unknown;
    try {
      await auth.api.signUpEmail({ body });
    } catch (error) {
      caught = error;
    }

    expect(caught).toMatchObject({ code: "SLUG_FAILED" });

    expect(await db.select().from(users).where(eq(users.username, base))).toEqual([]);
    expect(
      await db.select().from(workspaces).where(eq(workspaces.name, "回滚用户的工作空间")),
    ).toEqual([]);

    const [codeRow] = await db
      .select({ usedCount: registrationCodes.usedCount })
      .from(registrationCodes)
      .where(eq(registrationCodes.code, code));
    expect(codeRow!.usedCount).toBe(0);
  });
});
