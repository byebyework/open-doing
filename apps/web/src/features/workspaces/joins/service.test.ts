import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { generateUid } from "@open-doing/core/lib/uid";
import type { DbClient } from "@open-doing/core/server/db/client";
import {
  notifications,
  projects,
  users,
  workspaceGuestProjects,
  workspaceJoinRequests,
  workspaceMemberships,
  workspaces,
} from "@open-doing/core/server/db/schema";
import { closeTestDb, setupTestDb } from "@open-doing/core/server/db/testing";

import {
  WorkspacePermissionError,
  getGuestProjectIds,
  getMembership,
} from "@open-doing/core/features/workspaces/permissions";
import { createWorkspace } from "@open-doing/core/features/workspaces/service";

import {
  JoinError,
  approveJoinRequest,
  cancelJoinRequest,
  createJoinRequest,
  declineJoinRequest,
  getWorkspaceJoinSettings,
  listMyJoinRequests,
  listWorkspaceJoinRequests,
  resetJoinCode,
  setJoinCodeEnabled,
} from "./service";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[workspaces/joins/service.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL 执行 `pnpm test`。",
  );
}

async function createUser(
  db: DbClient,
  username: string,
  nickname: string | null = null,
): Promise<{ id: string; uid: string }> {
  const id = crypto.randomUUID();
  const uid = generateUid();
  await db.insert(users).values({
    id,
    uid,
    username,
    name: nickname ?? username,
    email: `${id}@test.local`,
    displayUsername: username,
  });
  return { id, uid };
}

async function createProject(db: DbClient, workspaceId: string, slug: string): Promise<string> {
  const id = crypto.randomUUID();
  await db.insert(projects).values({ id, workspaceId, name: slug, slug });
  return id;
}

async function seedWorkspace(db: DbClient) {
  const owner = await createUser(db, "owner");
  const admin = await createUser(db, "admin");
  const member = await createUser(db, "member");
  const outsider = await createUser(db, "outsider");
  const otherOwner = await createUser(db, "other-owner");

  const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: "增长突击队" }, owner.id, db);
  await db.insert(workspaceMemberships).values([
    { workspaceId: workspace.id, userId: admin.id, role: "admin" },
    { workspaceId: workspace.id, userId: member.id, role: "member" },
  ]);

  const projectA = await createProject(db, workspace.id, "alpha");
  const projectB = await createProject(db, workspace.id, "beta");

  const otherWorkspace = await createWorkspace({ prefix: nextTestPrefix(), name: "外部工作空间" }, otherOwner.id, db);
  const otherProject = await createProject(db, otherWorkspace.id, "other");

  return { owner, admin, member, outsider, workspace, projectA, projectB, otherWorkspace, otherProject };
}

async function joinCodeOf(db: DbClient, workspaceId: string): Promise<string> {
  const [row] = await db
    .select({ joinCode: workspaces.joinCode })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId));
  return row!.joinCode;
}

async function countNotifications(
  db: DbClient,
  type?: "team_join_requested" | "team_join_approved" | "team_join_declined",
): Promise<number> {
  const rows = await db
    .select({ id: notifications.id })
    .from(notifications)
    .where(type ? eq(notifications.type, type) : undefined);
  return rows.length;
}

async function joinRequestedNotifications(
  db: DbClient,
  workspaceId: string,
  applicantId: string,
) {
  return db
    .select()
    .from(notifications)
    .where(
      and(
        eq(notifications.type, "team_join_requested"),
        eq(notifications.workspaceId, workspaceId),
        eq(notifications.actorId, applicantId),
      ),
    );
}

describe.skipIf(!hasTestDatabase)("凭码加入 service", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("无效入群码：格式非法 / 不存在均抛 code 字段错误，且不泄露工作空间名", async () => {
    const { outsider, workspace } = await seedWorkspace(db);

    for (const code of ["", "ABC", "ZZZZZZZZ"]) {
      const error = await createJoinRequest({ code, actorId: outsider.id }, db).catch(
        (caught: unknown) => caught,
      );
      expect(error).toBeInstanceOf(JoinError);
      expect(error).toMatchObject({ code: "CODE_INVALID", field: "code" });
      expect((error as Error).message).not.toContain(workspace.name);
    }
  });

  it("入群码归一化：前后空白 / 中间空白 + 转大写后合法", async () => {
    const { outsider, workspace } = await seedWorkspace(db);
    await db.update(workspaces).set({ joinCode: "K7M29XQ4" }).where(eq(workspaces.id, workspace.id));

    const request = await createJoinRequest({ code: " k7m29xq4 ", actorId: outsider.id }, db);
    expect(request).toMatchObject({
      workspaceId: workspace.id,
      userId: outsider.id,
      status: "pending",
      role: "member",
      projectIds: [],
    });

    await db.delete(workspaceJoinRequests);
    const request2 = await createJoinRequest({ code: "k7m2 9xq4", actorId: outsider.id }, db);
    expect(request2).toMatchObject({ workspaceId: workspace.id, status: "pending" });
  });

  it("工作空间关闭凭码加入后申请报 JOIN_DISABLED", async () => {
    const { owner, outsider, workspace } = await seedWorkspace(db);
    const code = await joinCodeOf(db, workspace.id);

    await setJoinCodeEnabled({ workspaceId: workspace.id, actorId: owner.id, enabled: false }, db);

    await expect(
      createJoinRequest({ code, actorId: outsider.id }, db),
    ).rejects.toMatchObject({ code: "JOIN_DISABLED", field: "code" });
  });

  it("已是成员（含创建者本人）报 ALREADY_MEMBER", async () => {
    const { owner, member, workspace } = await seedWorkspace(db);
    const code = await joinCodeOf(db, workspace.id);

    await expect(
      createJoinRequest({ code, actorId: member.id }, db),
    ).rejects.toMatchObject({ code: "ALREADY_MEMBER" });
    await expect(
      createJoinRequest({ code, actorId: owner.id }, db),
    ).rejects.toMatchObject({ code: "ALREADY_MEMBER" });
  });

  it("重复 pending 申请：service 拒绝；绕过 service 直插第二条被部分唯一索引拒绝", async () => {
    const { outsider, workspace } = await seedWorkspace(db);
    const code = await joinCodeOf(db, workspace.id);
    await createJoinRequest({ code, actorId: outsider.id }, db);

    await expect(
      createJoinRequest({ code, actorId: outsider.id }, db),
    ).rejects.toMatchObject({ code: "PENDING_EXISTS" });

    await expect(
      db.insert(workspaceJoinRequests).values({
        workspaceId: workspace.id,
        userId: outsider.id,
        status: "pending",
      }),
    ).rejects.toThrow();
  });

  it("申请落库后向全部 owner/admin 投递 team_join_requested 通知", async () => {
    const { owner, admin, outsider, workspace } = await seedWorkspace(db);
    const code = await joinCodeOf(db, workspace.id);

    await createJoinRequest({ code, actorId: outsider.id }, db);

    const rows = await joinRequestedNotifications(db, workspace.id, outsider.id);
    expect(rows.map((row) => row.userId).sort()).toEqual([owner.id, admin.id].sort());
  });

  it("审批通过默认角色 member：写成员关系、通知申请人并清理审批通知", async () => {
    const { owner, outsider, workspace } = await seedWorkspace(db);
    const code = await joinCodeOf(db, workspace.id);
    const request = await createJoinRequest({ code, actorId: outsider.id }, db);

    const approved = await approveJoinRequest({ requestId: request.id, actorId: owner.id }, db);

    expect(approved).toMatchObject({
      status: "approved",
      role: "member",
      projectIds: [],
      respondedById: owner.id,
    });
    expect(approved.respondedAt).not.toBeNull();
    expect(await getMembership(workspace.id, outsider.id, db)).toMatchObject({ role: "member" });

    const notified = await db
      .select()
      .from(notifications)
      .where(and(eq(notifications.userId, outsider.id), eq(notifications.type, "team_join_approved")));
    expect(notified).toHaveLength(1);
    expect(notified[0]).toMatchObject({ workspaceId: workspace.id, actorId: owner.id });

    const requested = await joinRequestedNotifications(db, workspace.id, outsider.id);
    expect(requested.every((row) => row.read)).toBe(true);
  });

  it("审批为 guest 未选项目：projectIds 字段错误，申请保持 pending", async () => {
    const { owner, outsider, workspace } = await seedWorkspace(db);
    const code = await joinCodeOf(db, workspace.id);
    const request = await createJoinRequest({ code, actorId: outsider.id }, db);

    await expect(
      approveJoinRequest({ requestId: request.id, actorId: owner.id, role: "guest" }, db),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      field: "projectIds",
      i18n: { key: "guestProjectsRequired" },
    });

    const [row] = await db
      .select()
      .from(workspaceJoinRequests)
      .where(eq(workspaceJoinRequests.id, request.id));
    expect(row?.status).toBe("pending");
    expect(await getMembership(workspace.id, outsider.id, db)).toBeNull();
  });

  it("审批为 guest 选了外部项目：projectIds 字段错误", async () => {
    const { owner, outsider, workspace, otherProject } = await seedWorkspace(db);
    const code = await joinCodeOf(db, workspace.id);
    const request = await createJoinRequest({ code, actorId: outsider.id }, db);

    await expect(
      approveJoinRequest(
        {
          requestId: request.id,
          actorId: owner.id,
          role: "guest",
          projectIds: [otherProject],
        },
        db,
      ),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      field: "projectIds",
      i18n: { key: "guestProjectsInvalid" },
    });

    expect(await getMembership(workspace.id, outsider.id, db)).toBeNull();
  });

  it("审批为 guest 并选项目：写 guest membership 与项目白名单", async () => {
    const { owner, outsider, workspace, projectA } = await seedWorkspace(db);
    const code = await joinCodeOf(db, workspace.id);
    const request = await createJoinRequest({ code, actorId: outsider.id }, db);

    const approved = await approveJoinRequest(
      {
        requestId: request.id,
        actorId: owner.id,
        role: "guest",
        projectIds: [projectA],
      },
      db,
    );

    expect(approved).toMatchObject({ status: "approved", role: "guest", projectIds: [projectA] });
    expect(await getMembership(workspace.id, outsider.id, db)).toMatchObject({ role: "guest" });
    expect(await getGuestProjectIds(workspace.id, outsider.id, db)).toEqual([projectA]);

    const whitelist = await db.select().from(workspaceGuestProjects);
    expect(whitelist.map((row) => row.projectId)).toEqual([projectA]);
  });

  it("角色任命边界：admin 不能审批为 admin，owner 可以；owner 角色不可任命", async () => {
    const { owner, admin, outsider, workspace } = await seedWorkspace(db);
    const code = await joinCodeOf(db, workspace.id);
    const request = await createJoinRequest({ code, actorId: outsider.id }, db);

    await expect(
      approveJoinRequest(
        { requestId: request.id, actorId: admin.id, role: "admin" },
        db,
      ),
    ).rejects.toBeInstanceOf(WorkspacePermissionError);

    await expect(
      approveJoinRequest(
        { requestId: request.id, actorId: owner.id, role: "owner" },
        db,
      ),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      field: "role",
      i18n: { key: "roleInvalid" },
    });

    const approved = await approveJoinRequest(
      { requestId: request.id, actorId: owner.id, role: "admin" },
      db,
    );
    expect(approved.role).toBe("admin");
    expect(await getMembership(workspace.id, outsider.id, db)).toMatchObject({ role: "admin" });
  });

  it("审批拒绝：只落 declined 状态并通知申请人，不建成员关系", async () => {
    const { owner, outsider, workspace } = await seedWorkspace(db);
    const code = await joinCodeOf(db, workspace.id);
    const request = await createJoinRequest({ code, actorId: outsider.id }, db);

    const declined = await declineJoinRequest({ requestId: request.id, actorId: owner.id }, db);

    expect(declined).toMatchObject({
      status: "declined",
      respondedById: owner.id,
    });
    expect(declined.respondedAt).not.toBeNull();
    expect(await getMembership(workspace.id, outsider.id, db)).toBeNull();

    const notified = await db
      .select()
      .from(notifications)
      .where(and(eq(notifications.userId, outsider.id), eq(notifications.type, "team_join_declined")));
    expect(notified).toHaveLength(1);
  });

  it("审批权限：member 不能审批；非 pending 申请统一 INVALID", async () => {
    const { owner, member, outsider, workspace } = await seedWorkspace(db);
    const code = await joinCodeOf(db, workspace.id);
    const request = await createJoinRequest({ code, actorId: outsider.id }, db);

    await expect(
      approveJoinRequest({ requestId: request.id, actorId: member.id }, db),
    ).rejects.toBeInstanceOf(WorkspacePermissionError);

    await approveJoinRequest({ requestId: request.id, actorId: owner.id }, db);
    await expect(
      approveJoinRequest({ requestId: request.id, actorId: owner.id }, db),
    ).rejects.toMatchObject({ code: "INVALID" });
    await expect(
      declineJoinRequest({ requestId: request.id, actorId: owner.id }, db),
    ).rejects.toMatchObject({ code: "INVALID" });
  });

  it("审批并发竞态：第二次审批失败且只建一条成员关系", async () => {
    const { owner, admin, outsider, workspace } = await seedWorkspace(db);
    const code = await joinCodeOf(db, workspace.id);
    const request = await createJoinRequest({ code, actorId: outsider.id }, db);

    const results = await Promise.allSettled([
      approveJoinRequest({ requestId: request.id, actorId: owner.id }, db),
      approveJoinRequest({ requestId: request.id, actorId: admin.id }, db),
    ]);

    expect(results.filter((result) => result.status === "fulfilled")).toHaveLength(1);
    const memberships = await db
      .select()
      .from(workspaceMemberships)
      .where(
        and(
          eq(workspaceMemberships.workspaceId, workspace.id),
          eq(workspaceMemberships.userId, outsider.id),
        ),
      );
    expect(memberships).toHaveLength(1);
  });

  it("审批时申请人已是成员（邀请接受竞态）：ALREADY_MEMBER 且申请保持 pending", async () => {
    const { owner, outsider, workspace } = await seedWorkspace(db);
    const code = await joinCodeOf(db, workspace.id);
    const request = await createJoinRequest({ code, actorId: outsider.id }, db);
    await db
      .insert(workspaceMemberships)
      .values({ workspaceId: workspace.id, userId: outsider.id, role: "member" });

    await expect(
      approveJoinRequest({ requestId: request.id, actorId: owner.id }, db),
    ).rejects.toMatchObject({ code: "ALREADY_MEMBER" });

    const [row] = await db
      .select()
      .from(workspaceJoinRequests)
      .where(eq(workspaceJoinRequests.id, request.id));
    expect(row?.status).toBe("pending");
  });

  it("取消申请：仅本人 + pending 可取消，不产生通知并清理审批通知", async () => {
    const { outsider, member, workspace } = await seedWorkspace(db);
    const code = await joinCodeOf(db, workspace.id);
    const request = await createJoinRequest({ code, actorId: outsider.id }, db);
    const before = await countNotifications(db);

    await expect(
      cancelJoinRequest({ requestId: request.id, actorId: member.id }, db),
    ).rejects.toMatchObject({ code: "INVALID" });

    const cancelled = await cancelJoinRequest({ requestId: request.id, actorId: outsider.id }, db);
    expect(cancelled.status).toBe("cancelled");
    expect(await countNotifications(db)).toBe(before);

    const requested = await joinRequestedNotifications(db, workspace.id, outsider.id);
    expect(requested.every((row) => row.read)).toBe(true);
  });

  it("getWorkspaceJoinSettings / resetJoinCode / setJoinCodeEnabled 权限与行为", async () => {
    const { owner, member, workspace } = await seedWorkspace(db);

    expect(await getWorkspaceJoinSettings(workspace.id, db)).toMatchObject({
      joinCode: await joinCodeOf(db, workspace.id),
      joinCodeEnabled: true,
    });

    await expect(
      resetJoinCode({ workspaceId: workspace.id, actorId: member.id }, db),
    ).rejects.toBeInstanceOf(WorkspacePermissionError);

    const newCode = await resetJoinCode({ workspaceId: workspace.id, actorId: owner.id }, db);
    expect(newCode).toMatch(/^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/);
    expect(await joinCodeOf(db, workspace.id)).toBe(newCode);

    await setJoinCodeEnabled({ workspaceId: workspace.id, actorId: owner.id, enabled: false }, db);
    expect((await getWorkspaceJoinSettings(workspace.id, db)).joinCodeEnabled).toBe(false);

    await expect(
      resetJoinCode({ workspaceId: crypto.randomUUID(), actorId: owner.id }, db),
    ).rejects.toBeInstanceOf(WorkspacePermissionError);
  });

  it("listWorkspaceJoinRequests / listMyJoinRequests 带 workspace 展示信息", async () => {
    const { outsider, workspace } = await seedWorkspace(db);
    const code = await joinCodeOf(db, workspace.id);
    const request = await createJoinRequest({ code, actorId: outsider.id }, db);

    const list = await listWorkspaceJoinRequests(workspace.id, db);
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      request: { id: request.id, workspaceId: workspace.id, role: "member", projectIds: [] },
      user: { id: outsider.id, username: "outsider" },
    });

    const mine = await listMyJoinRequests(outsider.id, db);
    expect(mine).toHaveLength(1);
    expect(mine[0]).toMatchObject({
      request: { id: request.id },
      workspace: { id: workspace.id, name: workspace.name, slug: workspace.slug },
    });

    expect(await listWorkspaceJoinRequests(crypto.randomUUID(), db)).toEqual([]);
  });
});

let testPrefixSeq = 0;
function nextTestPrefix(): string {
  testPrefixSeq += 1;
  return `P${testPrefixSeq.toString(36).toUpperCase().padStart(2, "0")}`;
}
