import { sql } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { generateUid } from "../../lib/uid";
import type { DbClient } from "../../server/db/client";
import {
  documents,
  projects,
  tasks,
  users,
  workspaceGuestProjects,
  workspaceMemberships,
  workspaces,
} from "../../server/db/schema";
import { closeTestDb, setupTestDb } from "../../server/db/testing";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[workspaces/schema.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL 执行 `pnpm test`。",
  );
}

let db: DbClient;

beforeEach(async () => {
  db = await setupTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

async function createUser(username = `u-${crypto.randomUUID().slice(0, 8)}`): Promise<string> {
  const id = crypto.randomUUID();
  await db.insert(users).values({
    id,
    uid: generateUid(),
    username,
    name: username,
    email: `${id}@test.local`,
    displayUsername: username,
  });
  return id;
}

async function createWorkspace(ownerId: string, prefix = "TST"): Promise<string> {
  const id = crypto.randomUUID();
  await db.insert(workspaces).values({
    id,
    name: "测试工作空间",
    slug: `ws-${id.slice(0, 8)}`,
    joinCode: `jc-${id.slice(0, 8)}`,
    ownerId,
    prefix,
  });
  return id;
}

async function tableExists(name: string): Promise<boolean> {
  const result = await db.execute<{ reg: string | null }>(
    sql`SELECT to_regclass(${`public.${name}`})::text AS reg`,
  );
  return result[0]?.reg !== null;
}

describe.skipIf(!hasTestDatabase)("workspaces schema", () => {
  it("workspaces 表存在，旧 teams 表已移除", async () => {
    expect(await tableExists("workspaces")).toBe(true);
    expect(await tableExists("teams")).toBe(false);
    expect(await tableExists("workspace_memberships")).toBe(true);
    expect(await tableExists("workspace_invites")).toBe(true);
    expect(await tableExists("workspace_join_requests")).toBe(true);
    expect(await tableExists("workspace_guest_projects")).toBe(true);
  });

  it("user + workspace + membership 插入成功；task 缺 workspace_id 失败", async () => {
    const ownerId = await createUser();
    const workspaceId = await createWorkspace(ownerId);
    const membershipId = crypto.randomUUID();
    await db.insert(workspaceMemberships).values({
      id: membershipId,
      workspaceId,
      userId: ownerId,
      role: "owner",
    });

    const rows = await db.select().from(workspaceMemberships);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.workspaceId).toBe(workspaceId);

    await expect(
      db.insert(tasks).values({
        title: "缺 workspace",
        createdById: ownerId,
      } as typeof tasks.$inferInsert),
    ).rejects.toThrow();
  });

  it("project 缺 workspace_id 失败", async () => {
    await expect(
      db.insert(projects).values({
        name: "缺 workspace",
        slug: `p-${crypto.randomUUID().slice(0, 8)}`,
      } as typeof projects.$inferInsert),
    ).rejects.toThrow();
  });

  it("guest membership + workspace_guest_projects 成功；重复主键失败", async () => {
    const ownerId = await createUser();
    const guestId = await createUser();
    const workspaceId = await createWorkspace(ownerId);
    const projectId = crypto.randomUUID();
    await db.insert(projects).values({
      id: projectId,
      workspaceId,
      name: "游客项目",
      slug: `p-${projectId.slice(0, 8)}`,
    });
    const membershipId = crypto.randomUUID();
    await db.insert(workspaceMemberships).values({
      id: membershipId,
      workspaceId,
      userId: guestId,
      role: "guest",
    });

    await db.insert(workspaceGuestProjects).values({ membershipId, projectId });
    expect(await db.select().from(workspaceGuestProjects)).toHaveLength(1);

    await expect(
      db.insert(workspaceGuestProjects).values({ membershipId, projectId }),
    ).rejects.toThrow();
  });

  it("workspaces.prefix CHECK 拒绝非法格式（小写 / 首字符数字 / 过短过长）", async () => {
    const ownerId = await createUser();
    for (const prefix of ["eng", "1ENG", "E", "ABCDEF"]) {
      const id = crypto.randomUUID();
      await expect(
        db.insert(workspaces).values({
          id,
          name: "非法前缀",
          slug: `ws-${id.slice(0, 8)}`,
          joinCode: `jc-${id.slice(0, 8)}`,
          ownerId,
          prefix,
        }),
      ).rejects.toThrow();
    }
  });

  it("workspaces (owner_id, prefix) 唯一：同 owner 重复被拒，不同 owner 可同前缀", async () => {
    const ownerA = await createUser();
    const ownerB = await createUser();
    await createWorkspace(ownerA, "ENG");

    const dup = crypto.randomUUID();
    await expect(
      db.insert(workspaces).values({
        id: dup,
        name: "同 owner 同前缀",
        slug: `ws-${dup.slice(0, 8)}`,
        joinCode: `jc-${dup.slice(0, 8)}`,
        ownerId: ownerA,
        prefix: "ENG",
      }),
    ).rejects.toThrow();

    await createWorkspace(ownerB, "ENG");
    const rows = await db.select().from(workspaces);
    expect(rows.filter((row) => row.prefix === "ENG")).toHaveLength(2);
  });

  it("tasks (workspace_id, number) 唯一：同 workspace 撞号被拒，不同 workspace 可同号", async () => {
    const ownerId = await createUser();
    const workspaceA = await createWorkspace(ownerId, "WSA");
    const workspaceB = await createWorkspace(ownerId, "WSB");
    const taskId = crypto.randomUUID();
    await db.insert(tasks).values({
      id: taskId,
      workspaceId: workspaceA,
      title: "一号任务",
      createdById: ownerId,
      number: 1,
    });

    await expect(
      db.insert(tasks).values({
        workspaceId: workspaceA,
        title: "撞号任务",
        createdById: ownerId,
        number: 1,
      }),
    ).rejects.toThrow();

    await expect(
      db.insert(tasks).values({
        workspaceId: workspaceB,
        title: "另一空间一号任务",
        createdById: ownerId,
        number: 1,
      }),
    ).resolves.toBeDefined();
  });

  it("documents(location_type='workspace', owner_id 非空) 触发 CHECK 失败", async () => {
    const authorId = await createUser();
    const workspaceId = await createWorkspace(authorId);

    await expect(
      db.insert(documents).values({
        workspaceId,
        ownerId: authorId,
        locationType: "workspace",
        title: "非法工作空间文档",
        content: "",
        createdById: authorId,
      }),
    ).rejects.toThrow();
  });
});
