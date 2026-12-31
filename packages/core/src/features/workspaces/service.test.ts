import { displayName, type Gender } from "@open-doing/types";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { generateUid } from "../../lib/uid";
import type { DbClient } from "../../server/db/client";
import {
  projects,
  tasks,
  users,
  workspaceGuestProjects,
  workspaceMemberships,
  workspaces,
} from "../../server/db/schema";
import { closeTestDb, setupTestDb } from "../../server/db/testing";

import { WorkspacePermissionError, getMembership } from "./permissions";
import {
  WorkspaceError,
  createDefaultWorkspaceForUser,
  createWorkspace,
  dissolveWorkspace,
  getDefaultWorkspaceForUser,
  getWorkspaceBySlug,
  listGuestProjects,
  listMembers,
  listWorkspacesForUser,
  listWorkspacesWithRoleForUser,
  renameWorkspace,
  transferWorkspace,
  updateWorkspacePrefix,
} from "./service";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[workspaces/service.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL 执行 `pnpm test`。",
  );
}

interface TestUser {
  id: string;
  username: string;
  /** 传给 createDefaultWorkspaceForUser 的展示名（null 表示未设置）。 */
  name: string | null;
}

/** 直插用户，避免每个用例都走 better-auth 密码哈希。可选资料默认留空（null）。 */
async function createUser(
  db: DbClient,
  username: string,
  nickname: string | null = null,
  profile: { gender?: Gender; email?: string; phone?: string } = {},
): Promise<TestUser> {
  const id = crypto.randomUUID();
  await db.insert(users).values({
    id,
    uid: generateUid(),
    username,
    name: nickname ?? username,
    email: profile.email ?? `${id}@test.local`,
    displayUsername: username,
    gender: profile.gender ?? null,
    phone: profile.phone ?? null,
  });
  return { id, username, name: nickname };
}

async function createProject(db: DbClient, workspaceId: string, slug: string): Promise<string> {
  const id = crypto.randomUUID();
  await db.insert(projects).values({ id, workspaceId, name: slug, slug });
  return id;
}

describe("WorkspaceError i18n channel", () => {
  it("名称校验错误携带 i18n key 与插值参数（先于数据库访问抛出）", async () => {
    await expect(createWorkspace({ prefix: nextTestPrefix(), name: "" }, "actor")).rejects.toMatchObject({
      field: "name",
      i18n: { key: "nameRequired" },
    });

    await expect(createWorkspace({ prefix: nextTestPrefix(), name: "a" }, "actor")).rejects.toMatchObject({
      i18n: { key: "nameLength", params: { min: 2, max: 30 } },
    });
  });
});

describe.skipIf(!hasTestDatabase)("工作空间 service", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  describe("createWorkspace", () => {
    it("创建成功：返回 Workspace 并自动建立 owner 成员关系", async () => {
      const owner = await createUser(db, "alice");

      const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: "Growth Squad" }, owner.id, db);

      expect(workspace.name).toBe("Growth Squad");
      expect(workspace.ownerId).toBe(owner.id);
      expect(workspace.slug).toBe("growth-squad");
      expect(Number.isNaN(Date.parse(workspace.createdAt))).toBe(false);

      const memberships = await db
        .select()
        .from(workspaceMemberships)
        .where(eq(workspaceMemberships.workspaceId, workspace.id));
      expect(memberships).toHaveLength(1);
      expect(memberships[0]).toMatchObject({ userId: owner.id, role: "owner" });
    });

    it("新建工作空间的 joinCode 非空、8 位", async () => {
      const owner = await createUser(db, "alice");

      const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: "Growth Squad" }, owner.id, db);

      // Workspace 领域模型暂不暴露 joinCode，直接查库校验。
      const [row] = await db.select().from(workspaces).where(eq(workspaces.id, workspace.id));
      expect(row!.joinCode).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/);
    });

    it("名称校验：trim 后需为 2–30 字符", async () => {
      const owner = await createUser(db, "alice");

      await expect(createWorkspace({ prefix: nextTestPrefix(), name: "  " }, owner.id, db)).rejects.toMatchObject({
        code: "VALIDATION",
        field: "name",
      });
      await expect(createWorkspace({ prefix: nextTestPrefix(), name: "团" }, owner.id, db)).rejects.toBeInstanceOf(
        WorkspaceError,
      );
      await expect(createWorkspace({ prefix: nextTestPrefix(), name: "团".repeat(31) }, owner.id, db)).rejects.toMatchObject({
        code: "VALIDATION",
        field: "name",
      });
      await expect(createWorkspace({ prefix: nextTestPrefix(), name: " 突击队 " }, owner.id, db)).resolves.toMatchObject({
        name: "突击队",
      });
    });

    it("同名工作空间：slug 追加计数后缀不冲突", async () => {
      const owner = await createUser(db, "alice");

      const first = await createWorkspace({ prefix: nextTestPrefix(), name: "Growth Squad" }, owner.id, db);
      const second = await createWorkspace({ prefix: nextTestPrefix(), name: "Growth Squad" }, owner.id, db);

      expect(first.slug).toBe("growth-squad");
      expect(second.slug).toBe("growth-squad-2");
    });

    it("personal 不再保留：名称 Personal 直接落到 personal", async () => {
      const owner = await createUser(db, "alice");

      const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: "Personal" }, owner.id, db);

      expect(workspace.slug).toBe("personal");
    });

    it("纯中文名称：slug 回退为 team 并处理重名", async () => {
      const owner = await createUser(db, "alice");

      const first = await createWorkspace({ prefix: nextTestPrefix(), name: "增长突击队" }, owner.id, db);
      const second = await createWorkspace({ prefix: nextTestPrefix(), name: "效率工程部" }, owner.id, db);

      expect(first.slug).toBe("team");
      expect(second.slug).toBe("team-2");
    });

    it("前缀：小写输入规范为大写，非法格式被拒", async () => {
      const owner = await createUser(db, "alice");

      const workspace = await createWorkspace({ prefix: "eng", name: "Growth Squad" }, owner.id, db);
      expect(workspace.prefix).toBe("ENG");

      for (const prefix of ["", "E", "ABCDEF", "1ENG", "E-G"]) {
        await expect(
          createWorkspace({ prefix, name: "Bad Prefix" }, owner.id, db),
        ).rejects.toMatchObject({
          code: "VALIDATION",
          field: "prefix",
          i18n: { key: "prefixInvalid" },
        });
      }
    });

    it("前缀唯一性：同 owner 重复被拒，不同 owner 同前缀均可创建", async () => {
      const ownerA = await createUser(db, "alice");
      const ownerB = await createUser(db, "bob");

      const first = await createWorkspace({ prefix: "ENG", name: "Growth Squad" }, ownerA.id, db);
      expect(first.prefix).toBe("ENG");

      await expect(
        createWorkspace({ prefix: "ENG", name: "Another" }, ownerA.id, db),
      ).rejects.toMatchObject({
        code: "VALIDATION",
        field: "prefix",
        i18n: { key: "prefixTaken" },
      });

      const other = await createWorkspace({ prefix: "ENG", name: "Growth Squad" }, ownerB.id, db);
      expect(other.prefix).toBe("ENG");
    });
  });

  describe("updateWorkspacePrefix", () => {
    it("owner/admin 可改前缀且不改 name/slug；小写规范为大写", async () => {
      const owner = await createUser(db, "owner");
      const admin = await createUser(db, "admin");
      const workspace = await createWorkspace({ prefix: "ENG", name: "Growth Squad" }, owner.id, db);
      await db
        .insert(workspaceMemberships)
        .values({ workspaceId: workspace.id, userId: admin.id, role: "admin" });

      const updated = await updateWorkspacePrefix(
        { workspaceId: workspace.id, actorId: owner.id, prefix: "ops" },
        db,
      );
      expect(updated.prefix).toBe("OPS");
      expect(updated.name).toBe("Growth Squad");
      expect(updated.slug).toBe("growth-squad");

      const updatedByAdmin = await updateWorkspacePrefix(
        { workspaceId: workspace.id, actorId: admin.id, prefix: "OPS2" },
        db,
      );
      expect(updatedByAdmin.prefix).toBe("OPS2");
    });

    it("member 与非成员被拒（WorkspacePermissionError）", async () => {
      const owner = await createUser(db, "owner");
      const member = await createUser(db, "member");
      const outsider = await createUser(db, "outsider");
      const workspace = await createWorkspace({ prefix: "ENG", name: "Growth Squad" }, owner.id, db);
      await db
        .insert(workspaceMemberships)
        .values({ workspaceId: workspace.id, userId: member.id, role: "member" });

      await expect(
        updateWorkspacePrefix({ workspaceId: workspace.id, actorId: member.id, prefix: "NEW" }, db),
      ).rejects.toBeInstanceOf(WorkspacePermissionError);
      await expect(
        updateWorkspacePrefix({ workspaceId: workspace.id, actorId: outsider.id, prefix: "NEW" }, db),
      ).rejects.toBeInstanceOf(WorkspacePermissionError);
    });

    it("非法格式与同 owner 冲突被拒；不同 owner 可同前缀", async () => {
      const owner = await createUser(db, "owner");
      const other = await createUser(db, "other");
      const workspace = await createWorkspace({ prefix: "ENG", name: "Growth Squad" }, owner.id, db);
      await createWorkspace({ prefix: "OPS", name: "Operations" }, owner.id, db);

      await expect(
        updateWorkspacePrefix({ workspaceId: workspace.id, actorId: owner.id, prefix: "e" }, db),
      ).rejects.toMatchObject({ field: "prefix", i18n: { key: "prefixInvalid" } });
      await expect(
        updateWorkspacePrefix({ workspaceId: workspace.id, actorId: owner.id, prefix: "OPS" }, db),
      ).rejects.toMatchObject({ field: "prefix", i18n: { key: "prefixTaken" } });

      await createWorkspace({ prefix: "NEW", name: "Other New" }, other.id, db);
      const updated = await updateWorkspacePrefix(
        { workspaceId: workspace.id, actorId: owner.id, prefix: "NEW" },
        db,
      );
      expect(updated.prefix).toBe("NEW");
    });

    it("工作空间不存在返回 NOT_FOUND", async () => {
      const owner = await createUser(db, "owner");
      await expect(
        updateWorkspacePrefix(
          { workspaceId: crypto.randomUUID(), actorId: owner.id, prefix: "NEW" },
          db,
        ),
      ).rejects.toMatchObject({ code: "NOT_FOUND" });
    });
  });

  describe("getWorkspaceBySlug / listWorkspacesForUser", () => {
    it("getWorkspaceBySlug：命中返回 Workspace，未命中返回 null", async () => {
      const owner = await createUser(db, "alice");
      const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: "Growth Squad" }, owner.id, db);

      expect(await getWorkspaceBySlug(workspace.slug, db)).toEqual(workspace);
      expect(await getWorkspaceBySlug("no-such-workspace", db)).toBeNull();
    });

    it("listWorkspacesForUser：只含所在工作空间，按创建时间升序", async () => {
      const member = await createUser(db, "member");
      const outsider = await createUser(db, "outsider");

      const first = await createWorkspace({ prefix: nextTestPrefix(), name: "First Workspace" }, member.id, db);
      const second = await createWorkspace({ prefix: nextTestPrefix(), name: "Second Workspace" }, member.id, db);
      // 显式错开创建时间，固定列表排序语义（避免同一时刻创建导致顺序不确定）。
      await db
        .update(workspaces)
        .set({ createdAt: new Date("2026-01-01T00:00:00Z") })
        .where(eq(workspaces.id, first.id));
      await db
        .update(workspaces)
        .set({ createdAt: new Date("2026-01-01T00:00:01Z") })
        .where(eq(workspaces.id, second.id));

      const mine = await listWorkspacesForUser(member.id, db);
      expect(mine.map((workspace) => workspace.id)).toEqual([first.id, second.id]);
      expect(await listWorkspacesForUser(outsider.id, db)).toEqual([]);
    });

    it("listWorkspacesWithRoleForUser：返回本人角色，非成员为空", async () => {
      const owner = await createUser(db, "owner");
      const admin = await createUser(db, "admin");
      const outsider = await createUser(db, "outsider");

      const first = await createWorkspace({ prefix: nextTestPrefix(), name: "First Workspace" }, owner.id, db);
      const second = await createWorkspace({ prefix: nextTestPrefix(), name: "Second Workspace" }, owner.id, db);
      await db
        .insert(workspaceMemberships)
        .values({ workspaceId: first.id, userId: admin.id, role: "admin" });

      const owned = await listWorkspacesWithRoleForUser(owner.id, db);
      expect(owned).toHaveLength(2);
      expect(owned.map(({ workspace }) => workspace.id)).toEqual([first.id, second.id]);
      expect(owned.every(({ role }) => role === "owner")).toBe(true);

      const joined = await listWorkspacesWithRoleForUser(admin.id, db);
      expect(joined).toHaveLength(1);
      expect(joined[0]).toMatchObject({ role: "admin", workspace: { id: first.id } });

      expect(await listWorkspacesWithRoleForUser(outsider.id, db)).toEqual([]);
    });
  });

  describe("renameWorkspace", () => {
    it("owner/admin 可改名且 slug 不变，member 与非成员被拒", async () => {
      const owner = await createUser(db, "owner");
      const admin = await createUser(db, "admin");
      const member = await createUser(db, "member");
      const outsider = await createUser(db, "outsider");
      const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: "Growth Squad" }, owner.id, db);
      await db.insert(workspaceMemberships).values([
        { workspaceId: workspace.id, userId: admin.id, role: "admin" },
        { workspaceId: workspace.id, userId: member.id, role: "member" },
      ]);

      const renamed = await renameWorkspace(
        { workspaceId: workspace.id, actorId: owner.id, name: "增长突击队" },
        db,
      );
      expect(renamed.name).toBe("增长突击队");
      expect(renamed.slug).toBe(workspace.slug);

      const renamedByAdmin = await renameWorkspace(
        { workspaceId: workspace.id, actorId: admin.id, name: "再次改名" },
        db,
      );
      expect(renamedByAdmin.name).toBe("再次改名");

      await expect(
        renameWorkspace({ workspaceId: workspace.id, actorId: member.id, name: "Again" }, db),
      ).rejects.toBeInstanceOf(WorkspacePermissionError);
      await expect(
        renameWorkspace({ workspaceId: workspace.id, actorId: outsider.id, name: "Again" }, db),
      ).rejects.toBeInstanceOf(WorkspacePermissionError);
    });

    it("改名沿用名称校验", async () => {
      const owner = await createUser(db, "owner");
      const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: "Growth Squad" }, owner.id, db);

      await expect(
        renameWorkspace({ workspaceId: workspace.id, actorId: owner.id, name: "团" }, db),
      ).rejects.toMatchObject({ code: "VALIDATION", field: "name" });
    });
  });

  describe("默认 workspace", () => {
    it("createDefaultWorkspaceForUser：名称、slug、owner membership 与 default_workspace_id", async () => {
      const user = await createUser(db, "alice", "林夏");

      const workspace = await createDefaultWorkspaceForUser(user, db);

      expect(workspace.name).toBe("林夏的工作空间");
      expect(workspace.slug).toBe("alice");
      expect(workspace.ownerId).toBe(user.id);
      expect(Number.isNaN(Date.parse(workspace.createdAt))).toBe(false);

      const membership = await getMembership(workspace.id, user.id, db);
      expect(membership).toMatchObject({ workspaceId: workspace.id, userId: user.id, role: "owner" });

      const [userRow] = await db
        .select({ defaultWorkspaceId: users.defaultWorkspaceId })
        .from(users)
        .where(eq(users.id, user.id));
      expect(userRow!.defaultWorkspaceId).toBe(workspace.id);

      const [workspaceRow] = await db
        .select()
        .from(workspaces)
        .where(eq(workspaces.id, workspace.id));
      expect(workspaceRow!.joinCode).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/);
      expect(workspaceRow!.joinCodeEnabled).toBe(false);

      expect(await getDefaultWorkspaceForUser(user.id, db)).toEqual(workspace);
    });

    it("name 为空回退 username；纯中文 username 的 slug 回退为 ws 并处理重名", async () => {
      const first = await createUser(db, "王小明");
      const second = await createUser(db, "李华");

      const firstWorkspace = await createDefaultWorkspaceForUser(first, db);
      const secondWorkspace = await createDefaultWorkspaceForUser(second, db);

      expect(firstWorkspace.name).toBe("王小明的工作空间");
      expect(firstWorkspace.slug).toBe("ws");
      expect(secondWorkspace.slug).toBe("ws-2");
    });

    it("slug 与已有工作空间冲突时追加计数后缀", async () => {
      const alice = await createUser(db, "alice");
      const other = await createUser(db, "bob");
      await createWorkspace({ prefix: nextTestPrefix(), name: "Alice" }, other.id, db);

      const workspace = await createDefaultWorkspaceForUser(alice, db);

      expect(workspace.slug).toBe("alice-2");
    });

    it("幂等：重复调用返回同一默认 workspace，不重复建空间或成员关系", async () => {
      const user = await createUser(db, "alice", "林夏");

      const first = await createDefaultWorkspaceForUser(user, db);
      const second = await createDefaultWorkspaceForUser(user, db);

      expect(second).toEqual(first);

      const owned = await db
        .select()
        .from(workspaces)
        .where(eq(workspaces.ownerId, user.id));
      expect(owned).toHaveLength(1);

      const memberships = await db
        .select()
        .from(workspaceMemberships)
        .where(eq(workspaceMemberships.userId, user.id));
      expect(memberships).toHaveLength(1);
    });

    it("默认 workspace 自动生成合法前缀：由 username 派生，数字开头与冲突时仍合法且唯一", async () => {
      const alice = await createUser(db, "alice");
      const digits = await createUser(db, "2026abc");
      const chinese = await createUser(db, "王小明");

      const aliceWorkspace = await createDefaultWorkspaceForUser(alice, db);
      const digitsWorkspace = await createDefaultWorkspaceForUser(digits, db);
      const chineseWorkspace = await createDefaultWorkspaceForUser(chinese, db);

      expect(aliceWorkspace.prefix).toBe("ALICE");
      for (const workspace of [aliceWorkspace, digitsWorkspace, chineseWorkspace]) {
        expect(workspace.prefix).toMatch(/^[A-Z][A-Z0-9]{1,4}$/);
      }
      expect(chineseWorkspace.prefix).toBe("WS");
    });

    it("getDefaultWorkspaceForUser：未设置默认 workspace 返回 null", async () => {
      const user = await createUser(db, "alice");

      expect(await getDefaultWorkspaceForUser(user.id, db)).toBeNull();
    });
  });

  describe("dissolveWorkspace", () => {
    it("默认 workspace 不可解散", async () => {
      const user = await createUser(db, "alice");
      const workspace = await createDefaultWorkspaceForUser(user, db);

      await expect(
        dissolveWorkspace({ workspaceId: workspace.id, actorId: user.id }, db),
      ).rejects.toMatchObject({
        code: "VALIDATION",
        field: "form",
        i18n: { key: "defaultWorkspaceProtected" },
      });

      expect(await getWorkspaceBySlug(workspace.slug, db)).not.toBeNull();
    });

    it("普通 workspace 解散级联清理成员、项目、任务与游客白名单", async () => {
      const owner = await createUser(db, "owner");
      const guest = await createUser(db, "guest");
      const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: "Growth Squad" }, owner.id, db);
      const projectId = await createProject(db, workspace.id, "alpha");
      await db.insert(tasks).values({
        workspaceId: workspace.id,
        number: nextTaskNumber(),
        title: "Cascade task",
        createdById: owner.id,
      });
      const [guestMembership] = await db
        .insert(workspaceMemberships)
        .values({ workspaceId: workspace.id, userId: guest.id, role: "guest" })
        .returning();
      await db.insert(workspaceGuestProjects).values({
        membershipId: guestMembership!.id,
        projectId,
      });

      await dissolveWorkspace({ workspaceId: workspace.id, actorId: owner.id }, db);

      expect(await getWorkspaceBySlug(workspace.slug, db)).toBeNull();
      expect(
        await db
          .select()
          .from(workspaceMemberships)
          .where(eq(workspaceMemberships.workspaceId, workspace.id)),
      ).toEqual([]);
      expect(await db.select().from(projects).where(eq(projects.workspaceId, workspace.id))).toEqual(
        [],
      );
      expect(await db.select().from(tasks).where(eq(tasks.workspaceId, workspace.id))).toEqual([]);
      expect(await db.select().from(workspaceGuestProjects)).toEqual([]);
    });

    it("非 owner 解散被拒（WorkspacePermissionError）", async () => {
      const owner = await createUser(db, "owner");
      const admin = await createUser(db, "admin");
      const outsider = await createUser(db, "outsider");
      const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: "Growth Squad" }, owner.id, db);
      await db
        .insert(workspaceMemberships)
        .values({ workspaceId: workspace.id, userId: admin.id, role: "admin" });

      await expect(
        dissolveWorkspace({ workspaceId: workspace.id, actorId: admin.id }, db),
      ).rejects.toMatchObject({ action: "workspace:dissolve" });
      await expect(
        dissolveWorkspace({ workspaceId: workspace.id, actorId: outsider.id }, db),
      ).rejects.toBeInstanceOf(WorkspacePermissionError);

      expect(await getWorkspaceBySlug(workspace.slug, db)).not.toBeNull();
    });
  });

  describe("transferWorkspace", () => {
    it.each(["admin", "member"] as const)("转让成功：受让人为 %s", async (targetRole) => {
      const owner = await createUser(db, "owner");
      const target = await createUser(db, "target");
      const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: "Growth Squad" }, owner.id, db);
      await db
        .insert(workspaceMemberships)
        .values({ workspaceId: workspace.id, userId: target.id, role: targetRole });

      const transferred = await transferWorkspace(
        { workspaceId: workspace.id, actorId: owner.id, targetUserId: target.id },
        db,
      );

      expect(transferred.ownerId).toBe(target.id);
      expect(transferred.id).toBe(workspace.id);
      expect(transferred.name).toBe(workspace.name);
      expect(transferred.slug).toBe(workspace.slug);

      const [row] = await db.select().from(workspaces).where(eq(workspaces.id, workspace.id));
      expect(row!.ownerId).toBe(target.id);

      const ownerMembership = await getMembership(workspace.id, target.id, db);
      expect(ownerMembership?.role).toBe("owner");
      const formerOwnerMembership = await getMembership(workspace.id, owner.id, db);
      expect(formerOwnerMembership?.role).toBe("admin");

      const allMemberships = await db
        .select()
        .from(workspaceMemberships)
        .where(eq(workspaceMemberships.workspaceId, workspace.id));
      expect(allMemberships.filter((m) => m.role === "owner")).toHaveLength(1);
    });

    it("受让人已拥有同前缀的工作空间：转让被拒（transferPrefixConflict）", async () => {
      const owner = await createUser(db, "owner");
      const target = await createUser(db, "target");
      const workspace = await createWorkspace({ prefix: "ENG", name: "Growth Squad" }, owner.id, db);
      await createWorkspace({ prefix: "ENG", name: "Target Own" }, target.id, db);
      await db
        .insert(workspaceMemberships)
        .values({ workspaceId: workspace.id, userId: target.id, role: "member" });

      await expect(
        transferWorkspace(
          { workspaceId: workspace.id, actorId: owner.id, targetUserId: target.id },
          db,
        ),
      ).rejects.toMatchObject({
        code: "VALIDATION",
        field: "form",
        i18n: { key: "transferPrefixConflict" },
      });

      const [row] = await db.select().from(workspaces).where(eq(workspaces.id, workspace.id));
      expect(row!.ownerId).toBe(owner.id);
    });

    it("默认 workspace 不可转让", async () => {
      const owner = await createUser(db, "owner");
      const target = await createUser(db, "target");
      const workspace = await createDefaultWorkspaceForUser(owner, db);
      await db
        .insert(workspaceMemberships)
        .values({ workspaceId: workspace.id, userId: target.id, role: "member" });

      await expect(
        transferWorkspace(
          { workspaceId: workspace.id, actorId: owner.id, targetUserId: target.id },
          db,
        ),
      ).rejects.toMatchObject({
        code: "VALIDATION",
        field: "form",
        i18n: { key: "defaultWorkspaceTransferProtected" },
      });

      const [row] = await db.select().from(workspaces).where(eq(workspaces.id, workspace.id));
      expect(row!.ownerId).toBe(owner.id);
    });

    it("目标为 guest 被拒", async () => {
      const owner = await createUser(db, "owner");
      const guest = await createUser(db, "guest");
      const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: "Growth Squad" }, owner.id, db);
      await db
        .insert(workspaceMemberships)
        .values({ workspaceId: workspace.id, userId: guest.id, role: "guest" });

      await expect(
        transferWorkspace(
          { workspaceId: workspace.id, actorId: owner.id, targetUserId: guest.id },
          db,
        ),
      ).rejects.toBeInstanceOf(WorkspaceError);

      expect((await getMembership(workspace.id, owner.id, db))?.role).toBe("owner");
      expect((await getMembership(workspace.id, guest.id, db))?.role).toBe("guest");
    });

    it("目标不在 workspace 被拒", async () => {
      const owner = await createUser(db, "owner");
      const outsider = await createUser(db, "outsider");
      const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: "Growth Squad" }, owner.id, db);

      await expect(
        transferWorkspace(
          { workspaceId: workspace.id, actorId: owner.id, targetUserId: outsider.id },
          db,
        ),
      ).rejects.toMatchObject({
        code: "VALIDATION",
        field: "form",
        i18n: { key: "targetNotMember" },
      });

      const [row] = await db.select().from(workspaces).where(eq(workspaces.id, workspace.id));
      expect(row!.ownerId).toBe(owner.id);
    });

    it("不能转让给自己", async () => {
      const owner = await createUser(db, "owner");
      const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: "Growth Squad" }, owner.id, db);

      await expect(
        transferWorkspace(
          { workspaceId: workspace.id, actorId: owner.id, targetUserId: owner.id },
          db,
        ),
      ).rejects.toMatchObject({ code: "VALIDATION", field: "form" });
    });

    it("非 owner 发起转让被拒（WorkspacePermissionError）", async () => {
      const owner = await createUser(db, "owner");
      const admin = await createUser(db, "admin");
      const member = await createUser(db, "member");
      const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: "Growth Squad" }, owner.id, db);
      await db.insert(workspaceMemberships).values([
        { workspaceId: workspace.id, userId: admin.id, role: "admin" },
        { workspaceId: workspace.id, userId: member.id, role: "member" },
      ]);

      await expect(
        transferWorkspace(
          { workspaceId: workspace.id, actorId: admin.id, targetUserId: member.id },
          db,
        ),
      ).rejects.toMatchObject({ action: "workspace:transfer" });
    });

    it("并发转让：行锁保证仅一个请求成功，工作空间内恰一个 owner", async () => {
      const owner = await createUser(db, "owner");
      const firstTarget = await createUser(db, "target1");
      const secondTarget = await createUser(db, "target2");
      const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: "Growth Squad" }, owner.id, db);
      await db.insert(workspaceMemberships).values([
        { workspaceId: workspace.id, userId: firstTarget.id, role: "member" },
        { workspaceId: workspace.id, userId: secondTarget.id, role: "member" },
      ]);

      const results = await Promise.allSettled([
        transferWorkspace(
          { workspaceId: workspace.id, actorId: owner.id, targetUserId: firstTarget.id },
          db,
        ),
        transferWorkspace(
          { workspaceId: workspace.id, actorId: owner.id, targetUserId: secondTarget.id },
          db,
        ),
      ]);

      expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
      const rejected = results.filter((result) => result.status === "rejected");
      expect(rejected).toHaveLength(1);
      expect(rejected[0]!.reason).toBeInstanceOf(WorkspacePermissionError);

      const memberships = await db
        .select()
        .from(workspaceMemberships)
        .where(eq(workspaceMemberships.workspaceId, workspace.id));
      const owners = memberships.filter((membership) => membership.role === "owner");
      expect(owners).toHaveLength(1);

      const [row] = await db.select().from(workspaces).where(eq(workspaces.id, workspace.id));
      expect(row!.ownerId).toBe(owners[0]!.userId);
    });
  });

  describe("listMembers / listGuestProjects", () => {
    it("listMembers：返回成员视图（含角色与展示名）并按加入时间升序", async () => {
      const owner = await createUser(db, "owner", "林夏", {
        gender: "female",
        email: "linxia@example.com",
        phone: "13800138000",
      });
      const member = await createUser(db, "member", "阿周", {
        gender: "male",
        email: "azhou@example.com",
        phone: "13900139000",
      });
      const blank = await createUser(db, "blank");
      const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: "Growth Squad" }, owner.id, db);
      const ownerMembership = await getMembership(workspace.id, owner.id, db);
      const ownerJoinedAt = new Date(ownerMembership!.joinedAt).getTime();
      await db.insert(workspaceMemberships).values([
        {
          workspaceId: workspace.id,
          userId: member.id,
          role: "guest",
          joinedAt: new Date(ownerJoinedAt + 1000),
        },
        {
          workspaceId: workspace.id,
          userId: blank.id,
          role: "member",
          joinedAt: new Date(ownerJoinedAt + 2000),
        },
      ]);

      const members = await listMembers(workspace.id, db);

      expect(members.map((view) => view.user.username)).toEqual(["owner", "member", "blank"]);
      expect(members.map((view) => view.membership.role)).toEqual(["owner", "guest", "member"]);
      expect(members.map((view) => view.user.nickname)).toEqual(["林夏", "阿周", "blank"]);
      expect(members.map((view) => displayName(view.user))).toEqual(["林夏", "阿周", "blank"]);
      expect(members.map((view) => view.user.gender)).toEqual(["female", "male", null]);
      expect(members.map((view) => view.user.email)).toEqual([
        "linxia@example.com",
        "azhou@example.com",
        `${blank.id}@test.local`,
      ]);
      expect(members.map((view) => view.user.phone)).toEqual([
        "13800138000",
        "13900139000",
        null,
      ]);
      expect(members[0]).toMatchObject({
        membership: { role: "owner", workspaceId: workspace.id },
        user: {
          id: owner.id,
          username: "owner",
          nickname: "林夏",
          uid: expect.stringMatching(/^doing_/),
          gender: "female",
          email: "linxia@example.com",
          phone: "13800138000",
        },
      });
    });

    it("listGuestProjects：按 userId 聚合游客项目白名单", async () => {
      const owner = await createUser(db, "owner");
      const guest = await createUser(db, "guest");
      const member = await createUser(db, "member");
      const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: "Growth Squad" }, owner.id, db);
      const firstProject = await createProject(db, workspace.id, "alpha");
      const secondProject = await createProject(db, workspace.id, "beta");
      const [guestMembership] = await db
        .insert(workspaceMemberships)
        .values({ workspaceId: workspace.id, userId: guest.id, role: "guest" })
        .returning();
      await db
        .insert(workspaceMemberships)
        .values({ workspaceId: workspace.id, userId: member.id, role: "member" });
      await db.insert(workspaceGuestProjects).values([
        { membershipId: guestMembership!.id, projectId: firstProject },
        { membershipId: guestMembership!.id, projectId: secondProject },
      ]);

      const guestProjects = await listGuestProjects(workspace.id, db);

      expect(guestProjects).toEqual({
        [guest.id]: [firstProject, secondProject].sort(),
      });
      expect(guestProjects[member.id]).toBeUndefined();
    });

    it("listGuestProjects：无游客白名单时返回空对象", async () => {
      const owner = await createUser(db, "owner");
      const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: "Growth Squad" }, owner.id, db);

      expect(await listGuestProjects(workspace.id, db)).toEqual({});
    });
  });
});

let testPrefixSeq = 0;
function nextTestPrefix(): string {
  testPrefixSeq += 1;
  return `T${testPrefixSeq.toString(36).toUpperCase().padStart(2, "0")}`;
}

let testTaskNumberSeq = 1000;
function nextTaskNumber(): number {
  testTaskNumberSeq += 1;
  return testTaskNumberSeq;
}
