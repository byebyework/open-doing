import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { generateUid } from "@open-doing/core/lib/uid";
import type { DbClient } from "@open-doing/core/server/db/client";
import {
  projects,
  users,
  workspaceGuestProjects,
  workspaceMemberships,
} from "@open-doing/core/server/db/schema";
import { closeTestDb, setupTestDb } from "@open-doing/core/server/db/testing";
import { createWorkspace } from "@open-doing/core/features/workspaces/service";

const { notFoundMock, requireUserMock } = vi.hoisted(() => ({
  notFoundMock: vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
  requireUserMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  notFound: notFoundMock,
}));

vi.mock("@/features/auth/session", () => ({
  requireUser: requireUserMock,
}));

import {
  getWorkspaceAccessForUser,
  requireWorkspaceAccess,
  requireWorkspaceAccessForUser,
} from "./access";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[workspaces/access.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL 执行 `pnpm test`。",
  );
}

async function createUser(db: DbClient, username: string) {
  const id = crypto.randomUUID();
  const uid = generateUid();
  await db.insert(users).values({
    id,
    uid,
    username,
    name: username,
    email: `${id}@test.local`,
    displayUsername: username,
  });
  return { id, uid, username };
}

async function createProject(db: DbClient, workspaceId: string, slug: string) {
  const id = crypto.randomUUID();
  await db
    .insert(projects)
    .values({ id, workspaceId, name: slug, slug });
  return id;
}

describe.skipIf(!hasTestDatabase)("workspace access", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
    vi.clearAllMocks();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  async function seed() {
    const owner = await createUser(db, "owner");
    const member = await createUser(db, "member");
    const guest = await createUser(db, "guest");
    const outsider = await createUser(db, "outsider");

    const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: "增长突击队" }, owner.id, db);
    await db.insert(workspaceMemberships).values([
      { workspaceId: workspace.id, userId: member.id, role: "member" },
      { workspaceId: workspace.id, userId: guest.id, role: "guest" },
    ]);

    const projectA = await createProject(db, workspace.id, "project-a");
    const projectB = await createProject(db, workspace.id, "project-b");

    const memberships = await db
      .select({ id: workspaceMemberships.id, userId: workspaceMemberships.userId })
      .from(workspaceMemberships);
    const guestMembershipId = memberships.find((row) => row.userId === guest.id)!.id;
    await db.insert(workspaceGuestProjects).values({
      membershipId: guestMembershipId,
      projectId: projectA,
    });

    return { owner, member, guest, outsider, workspace, projectA, projectB };
  }

  it("owner / member 返回全部工作空间访问且无 guest 白名单", async () => {
    const { owner, member, workspace } = await seed();

    for (const user of [owner, member]) {
      const access = await getWorkspaceAccessForUser(workspace.slug, user.id, db);
      expect(access).not.toBeNull();
      expect(access!.workspace.id).toBe(workspace.id);
      expect(access!.membership.userId).toBe(user.id);
      expect(access!.guestProjectIds).toEqual([]);
    }
  });

  it("guest 返回角色与白名单项目 id", async () => {
    const { guest, workspace, projectA } = await seed();

    const access = await getWorkspaceAccessForUser(workspace.slug, guest.id, db);

    expect(access).not.toBeNull();
    expect(access!.membership.role).toBe("guest");
    expect(access!.guestProjectIds).toEqual([projectA]);
  });

  it("非成员与不存在的工作空间返回 null", async () => {
    const { outsider, workspace } = await seed();

    await expect(
      getWorkspaceAccessForUser(workspace.slug, outsider.id, db),
    ).resolves.toBeNull();
    await expect(
      getWorkspaceAccessForUser("no-such-workspace", outsider.id, db),
    ).resolves.toBeNull();
  });

  it("requireWorkspaceAccessForUser：成员通过，非成员 notFound", async () => {
    const { member, outsider, workspace } = await seed();

    const access = await requireWorkspaceAccessForUser(workspace.slug, member.id, db);
    expect(access.workspace.id).toBe(workspace.id);

    await expect(
      requireWorkspaceAccessForUser(workspace.slug, outsider.id, db),
    ).rejects.toThrow("NEXT_NOT_FOUND");
    expect(notFoundMock).toHaveBeenCalledTimes(1);
  });

  it("requireWorkspaceAccess 读取会话用户并提供完整 user", async () => {
    const { owner, workspace } = await seed();
    requireUserMock.mockResolvedValue({ ...owner, uid: owner.uid });

    const access = await requireWorkspaceAccess(workspace.slug, db);

    expect(access.user.username).toBe("owner");
    expect(access.membership.role).toBe("owner");
  });
});

let testPrefixSeq = 0;
function nextTestPrefix(): string {
  testPrefixSeq += 1;
  return `P${testPrefixSeq.toString(36).toUpperCase().padStart(2, "0")}`;
}
