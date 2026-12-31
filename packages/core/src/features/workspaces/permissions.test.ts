import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { generateUid } from "../../lib/uid";
import type { DbClient } from "../../server/db/client";
import {
  projects,
  users,
  workspaceGuestProjects,
  workspaceMemberships,
  workspaces,
} from "../../server/db/schema";
import { closeTestDb, setupTestDb } from "../../server/db/testing";

import {
  WorkspacePermissionError,
  assertCan,
  can,
  canAccessProject,
  canManageRoleChange,
  canTransferTo,
  getGuestProjectIds,
  getMembership,
  type WorkspaceAction,
  type WorkspaceRole,
} from "./permissions";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

const ALL_ROLES: WorkspaceRole[] = ["owner", "admin", "member", "guest"];

describe("can：工作空间四档角色矩阵（表驱动）", () => {
  const allActions: WorkspaceAction[] = [
    "workspace:view",
    "workspace:rename",
    "workspace:settings",
    "workspace:invite",
    "workspace:remove_member",
    "workspace:change_role",
    "workspace:manage_projects",
    "workspace:manage_tags",
    "workspace:dissolve",
    "workspace:transfer",
    "workspace:leave",
  ];

  /** 每个动作对 [owner, admin, member, guest] 的期望（null 角色一律 false）。 */
  const matrix: Record<WorkspaceAction, [boolean, boolean, boolean, boolean]> = {
    "workspace:view": [true, true, true, true],
    "workspace:rename": [true, true, false, false],
    "workspace:settings": [true, true, false, false],
    "workspace:invite": [true, true, false, false],
    "workspace:remove_member": [true, true, false, false],
    "workspace:change_role": [true, true, false, false],
    "workspace:manage_projects": [true, true, false, false],
    "workspace:manage_tags": [true, true, false, false],
    "workspace:dissolve": [true, false, false, false],
    "workspace:transfer": [true, false, false, false],
    // owner 不能直接退出，必须先转让或解散。
    "workspace:leave": [false, true, true, true],
  };

  it.each(allActions)("%s", (action) => {
    const expected = matrix[action];

    ALL_ROLES.forEach((role, index) => {
      expect(can(role, action), `${role} x ${action}`).toBe(expected[index]);
    });
    expect(can(null, action), `非成员 x ${action}`).toBe(false);
  });

  it("assertCan：允许时不抛错，拒绝时抛出带 action 的 WorkspacePermissionError", () => {
    expect(() => assertCan("owner", "workspace:dissolve")).not.toThrow();

    try {
      assertCan("member", "workspace:invite");
      throw new Error("应抛出 WorkspacePermissionError");
    } catch (error) {
      expect(error).toBeInstanceOf(WorkspacePermissionError);
      expect(error).toMatchObject({ action: "workspace:invite" });
    }

    expect(() => assertCan(null, "workspace:view")).toThrow(WorkspacePermissionError);
  });
});

describe("canManageRoleChange：角色任命边界", () => {
  const actorRoles: (WorkspaceRole | null)[] = [...ALL_ROLES, null];

  function expected(
    actorRole: WorkspaceRole | null,
    targetRole: WorkspaceRole,
    nextRole: WorkspaceRole,
  ): boolean {
    if (nextRole === "owner" || targetRole === "owner") return false;
    if (actorRole === "owner") return true;
    if (actorRole === "admin") {
      return (
        (targetRole === "member" || targetRole === "guest") &&
        (nextRole === "member" || nextRole === "guest")
      );
    }
    return false;
  }

  it("覆盖 actor/target/next 全组合", () => {
    for (const actorRole of actorRoles) {
      for (const targetRole of ALL_ROLES) {
        for (const nextRole of ALL_ROLES) {
          expect(
            canManageRoleChange(actorRole, targetRole, nextRole),
            `actor=${actorRole} target=${targetRole} next=${nextRole}`,
          ).toBe(expected(actorRole, targetRole, nextRole));
        }
      }
    }
  });

  it("nextRole 为 owner 时恒拒绝（含 owner 自己）", () => {
    for (const actorRole of actorRoles) {
      for (const targetRole of ALL_ROLES) {
        expect(canManageRoleChange(actorRole, targetRole, "owner")).toBe(false);
      }
    }
  });

  it("targetRole 为 owner 时恒拒绝", () => {
    for (const actorRole of actorRoles) {
      for (const nextRole of ALL_ROLES) {
        expect(canManageRoleChange(actorRole, "owner", nextRole)).toBe(false);
      }
    }
  });

  it("admin 不能改其他 admin，也不能改 member/guest 为 admin", () => {
    expect(canManageRoleChange("admin", "admin", "member")).toBe(false);
    expect(canManageRoleChange("admin", "admin", "guest")).toBe(false);
    expect(canManageRoleChange("admin", "member", "admin")).toBe(false);
    expect(canManageRoleChange("admin", "guest", "admin")).toBe(false);
    expect(canManageRoleChange("admin", "member", "guest")).toBe(true);
    expect(canManageRoleChange("admin", "guest", "member")).toBe(true);
  });

  it("owner 可在 admin/member/guest 之间调整，但不能任命或降级 owner", () => {
    for (const targetRole of ["admin", "member", "guest"] as const) {
      for (const nextRole of ["admin", "member", "guest"] as const) {
        expect(canManageRoleChange("owner", targetRole, nextRole)).toBe(true);
      }
    }
  });

  it("member / guest / 非成员一律拒绝", () => {
    for (const actorRole of ["member", "guest", null] as const) {
      for (const targetRole of ALL_ROLES) {
        for (const nextRole of ALL_ROLES) {
          expect(canManageRoleChange(actorRole, targetRole, nextRole)).toBe(false);
        }
      }
    }
  });
});

describe("canTransferTo：转让目标只能是 admin 或 member", () => {
  it.each([
    ["owner", false],
    ["admin", true],
    ["member", true],
    ["guest", false],
    [null, false],
  ] as const)("%s -> %s", (role, allowed) => {
    expect(canTransferTo(role)).toBe(allowed);
  });
});

describe("canAccessProject：guest 项目白名单", () => {
  it("owner / admin / member 可访问任意项目，不受白名单影响", () => {
    for (const role of ["owner", "admin", "member"] as const) {
      expect(canAccessProject(role, [], "p1")).toBe(true);
      expect(canAccessProject(role, ["p2"], "p1")).toBe(true);
    }
  });

  it("guest 仅可访问白名单内项目", () => {
    expect(canAccessProject("guest", ["p1", "p2"], "p1")).toBe(true);
    expect(canAccessProject("guest", ["p1", "p2"], "p2")).toBe(true);
    expect(canAccessProject("guest", ["p1", "p2"], "p3")).toBe(false);
    expect(canAccessProject("guest", [], "p1")).toBe(false);
  });

  it("非成员恒拒绝，即使项目 id 出现在白名单数组里", () => {
    expect(canAccessProject(null, ["p1"], "p1")).toBe(false);
  });
});

async function createUser(db: DbClient, username = `u-${crypto.randomUUID().slice(0, 8)}`): Promise<string> {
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

async function createWorkspace(db: DbClient, ownerId: string): Promise<string> {
  const id = crypto.randomUUID();
  await db.insert(workspaces).values({
    id,
    name: "测试工作空间",
    slug: `ws-${id.slice(0, 8)}`,
    prefix: `W${id.replaceAll("-", "").slice(0, 4).toUpperCase()}`,
    joinCode: `jc-${id.slice(0, 8)}`,
    ownerId,
  });
  return id;
}

async function createProject(db: DbClient, workspaceId: string): Promise<string> {
  const id = crypto.randomUUID();
  await db.insert(projects).values({
    id,
    workspaceId,
    name: "项目",
    slug: `p-${id.slice(0, 8)}`,
  });
  return id;
}

describe.skipIf(!hasTestDatabase)("getMembership / getGuestProjectIds", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("getMembership：命中返回成员关系，未加入返回 null", async () => {
    const ownerId = await createUser(db);
    const outsiderId = await createUser(db);
    const workspaceId = await createWorkspace(db, ownerId);
    const membershipId = crypto.randomUUID();
    await db.insert(workspaceMemberships).values({
      id: membershipId,
      workspaceId,
      userId: ownerId,
      role: "owner",
    });

    const membership = await getMembership(workspaceId, ownerId, db);
    expect(membership).toMatchObject({
      id: membershipId,
      workspaceId,
      userId: ownerId,
      role: "owner",
    });
    expect(typeof membership?.joinedAt).toBe("string");
    expect(await getMembership(workspaceId, outsiderId, db)).toBeNull();
  });

  it("getGuestProjectIds：返回 guest 的白名单项目，未加入或非 guest 返回空", async () => {
    const ownerId = await createUser(db);
    const guestId = await createUser(db);
    const memberId = await createUser(db);
    const outsiderId = await createUser(db);
    const workspaceId = await createWorkspace(db, ownerId);
    const otherWorkspaceId = await createWorkspace(db, ownerId);

    const projectA = await createProject(db, workspaceId);
    const projectB = await createProject(db, workspaceId);
    const foreignProject = await createProject(db, otherWorkspaceId);

    const ownerMembershipId = crypto.randomUUID();
    const guestMembershipId = crypto.randomUUID();
    const memberMembershipId = crypto.randomUUID();
    await db.insert(workspaceMemberships).values([
      { id: ownerMembershipId, workspaceId, userId: ownerId, role: "owner" },
      { id: guestMembershipId, workspaceId, userId: guestId, role: "guest" },
      { id: memberMembershipId, workspaceId, userId: memberId, role: "member" },
    ]);
    await db.insert(workspaceGuestProjects).values([
      { membershipId: guestMembershipId, projectId: projectA },
      { membershipId: guestMembershipId, projectId: projectB },
    ]);

    const guestProjects = await getGuestProjectIds(workspaceId, guestId, db);
    expect(guestProjects.sort()).toEqual([projectA, projectB].sort());
    expect(guestProjects).not.toContain(foreignProject);

    expect(await getGuestProjectIds(workspaceId, memberId, db)).toEqual([]);
    expect(await getGuestProjectIds(workspaceId, outsiderId, db)).toEqual([]);
    expect(await getGuestProjectIds(otherWorkspaceId, guestId, db)).toEqual([]);
  });
});
