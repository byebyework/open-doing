import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  // app db 单例在模块加载时读取 DATABASE_URL；把默认 client 也指向测试库，
  // 避免任何遗漏的默认参数调用落到开发库。
  if (process.env.TEST_DATABASE_URL) {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  }
});

import type { DbClient } from "@open-doing/core/server/db/client";
import {
  users,
  workspaceMemberships,
  workspaces,
} from "@open-doing/core/server/db/schema";
import { closeTestDb, setupTestDb } from "@open-doing/core/server/db/testing";

import { resolveHomeHref } from "./home";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[workspaces/home.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL 执行 `pnpm test`。",
  );
}

async function insertUser(
  client: DbClient,
  input: { username: string; uid: string },
): Promise<string> {
  const id = crypto.randomUUID();
  await client.insert(users).values({
    id,
    uid: input.uid,
    username: input.username,
    name: input.username,
    email: `${input.username.toLowerCase()}@test.local`,
    displayUsername: input.username,
  });
  return id;
}

/** 直插工作空间 + owner 成员关系，可选写入 users.default_workspace_id。 */
async function insertDefaultWorkspace(
  client: DbClient,
  input: { userId: string; name: string; slug: string; makeDefault: boolean },
): Promise<string> {
  const id = crypto.randomUUID();
  await client.insert(workspaces).values({
    id,
    name: input.name,
    slug: input.slug,
    prefix: `W${id.replaceAll("-", "").slice(0, 4).toUpperCase()}`,
    joinCode: id.replaceAll("-", "").slice(0, 8).toUpperCase(),
    ownerId: input.userId,
  });
  await client.insert(workspaceMemberships).values({
    workspaceId: id,
    userId: input.userId,
    role: "owner",
  });
  if (input.makeDefault) {
    await client
      .update(users)
      .set({ defaultWorkspaceId: id })
      .where(eq(users.id, input.userId));
  }
  return id;
}

describe.skipIf(!hasTestDatabase)("resolveHomeHref", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("returns /space/{slug}/dashboard for the default workspace", async () => {
    const userId = await insertUser(db, { username: "alice", uid: "doing_alpha01" });
    await insertDefaultWorkspace(db, {
      userId,
      name: "阿岚的工作空间",
      slug: "alice",
      makeDefault: false,
    });
    await insertDefaultWorkspace(db, {
      userId,
      name: "共享工作空间",
      slug: "shared",
      makeDefault: true,
    });

    await expect(resolveHomeHref(userId, db)).resolves.toBe("/space/shared/dashboard");
  });

  it("returns /workspaces/new when the user has no default workspace", async () => {
    const userId = await insertUser(db, { username: "bob", uid: "doing_bravo02" });
    await insertDefaultWorkspace(db, {
      userId,
      name: "鲍勃的工作空间",
      slug: "bob",
      makeDefault: false,
    });

    await expect(resolveHomeHref(userId, db)).resolves.toBe("/workspaces/new");
  });
});
