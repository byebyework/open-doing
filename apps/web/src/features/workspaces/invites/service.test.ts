import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { generateUid } from "@open-doing/core/lib/uid";
import type { DbClient } from "@open-doing/core/server/db/client";
import {
  notifications,
  projects,
  users,
  workspaceGuestProjects,
  workspaceInvites,
  workspaceMemberships,
} from "@open-doing/core/server/db/schema";
import { closeTestDb, setupTestDb } from "@open-doing/core/server/db/testing";

import {
  WorkspacePermissionError,
  getGuestProjectIds,
  getMembership,
} from "@open-doing/core/features/workspaces/permissions";
import { createWorkspace } from "@open-doing/core/features/workspaces/service";

import {
  InviteError,
  inviteMember,
  listPendingSentInvites,
  listReceivedInvites,
  rescindInvite,
  respondToInvite,
} from "./service";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[workspaces/invites/service.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL 执行 `pnpm test`。",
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

/** 上下文：owner + admin + member + 外部待邀请人；两个项目 + 外部 workspace 项目。 */
async function seedWorkspace(db: DbClient) {
  const owner = await createUser(db, "owner");
  const admin = await createUser(db, "admin");
  const member = await createUser(db, "member");
  const outsider = await createUser(db, "outsider", "外部人");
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

describe.skipIf(!hasTestDatabase)("邀请 service", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("owner/admin 可邀请 member（默认角色 member），member 被拒", async () => {
    const { owner, admin, member, outsider, workspace } = await seedWorkspace(db);

    const invite = await inviteMember(
      { workspaceId: workspace.id, actorId: owner.id, uid: outsider.uid, role: "member" },
      db,
    );
    expect(invite).toMatchObject({
      workspaceId: workspace.id,
      inviteeId: outsider.id,
      status: "pending",
      role: "member",
      projectIds: [],
      respondedAt: null,
    });

    await expect(
      inviteMember(
        { workspaceId: workspace.id, actorId: admin.id, uid: outsider.uid, role: "member" },
        db,
      ),
    ).rejects.toMatchObject({ code: "PENDING_EXISTS" });

    await expect(
      inviteMember(
        { workspaceId: workspace.id, actorId: member.id, uid: outsider.uid, role: "member" },
        db,
      ),
    ).rejects.toBeInstanceOf(WorkspacePermissionError);
  });

  it("邀请 guest 未选项目：projectIds 字段错误", async () => {
    const { owner, outsider, workspace } = await seedWorkspace(db);

    await expect(
      inviteMember(
        { workspaceId: workspace.id, actorId: owner.id, uid: outsider.uid, role: "guest" },
        db,
      ),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      field: "projectIds",
      i18n: { key: "guestProjectsRequired" },
    });

    await expect(
      inviteMember(
        {
          workspaceId: workspace.id,
          actorId: owner.id,
          uid: outsider.uid,
          role: "guest",
          projectIds: [],
        },
        db,
      ),
    ).rejects.toMatchObject({ field: "projectIds", i18n: { key: "guestProjectsRequired" } });
  });

  it("邀请 guest 选了不属于该 workspace 的项目：projectIds 字段错误", async () => {
    const { owner, outsider, workspace, otherProject } = await seedWorkspace(db);

    await expect(
      inviteMember(
        {
          workspaceId: workspace.id,
          actorId: owner.id,
          uid: outsider.uid,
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

    await expect(
      inviteMember(
        {
          workspaceId: workspace.id,
          actorId: owner.id,
          uid: outsider.uid,
          role: "guest",
          projectIds: ["not-a-uuid"],
        },
        db,
      ),
    ).rejects.toMatchObject({ field: "projectIds", i18n: { key: "guestProjectsInvalid" } });

    const rows = await db.select().from(workspaceInvites);
    expect(rows).toHaveLength(0);
  });

  it("邀请 guest 选项目成功：落库 role/projectIds，接受后写 membership 与白名单", async () => {
    const { owner, outsider, workspace, projectA, projectB } = await seedWorkspace(db);

    const invite = await inviteMember(
      {
        workspaceId: workspace.id,
        actorId: owner.id,
        uid: outsider.uid,
        role: "guest",
        projectIds: [projectA, projectB],
      },
      db,
    );
    expect(invite).toMatchObject({
      role: "guest",
      projectIds: [projectA, projectB],
    });

    await respondToInvite({ inviteId: invite.id, actorId: outsider.id, accept: true }, db);

    expect(await getMembership(workspace.id, outsider.id, db)).toMatchObject({ role: "guest" });
    expect((await getGuestProjectIds(workspace.id, outsider.id, db)).sort()).toEqual(
      [projectA, projectB].sort(),
    );

    const whitelist = await db
      .select({ projectId: workspaceGuestProjects.projectId })
      .from(workspaceGuestProjects);
    expect(whitelist.map((row) => row.projectId).sort()).toEqual([projectA, projectB].sort());
  });

  it("admin 邀请 owner 角色被拒；admin 邀请 admin 被拒；owner 可邀请 admin", async () => {
    const { owner, admin, outsider, workspace } = await seedWorkspace(db);

    await expect(
      inviteMember(
        { workspaceId: workspace.id, actorId: admin.id, uid: outsider.uid, role: "owner" },
        db,
      ),
    ).rejects.toMatchObject({
      code: "VALIDATION",
      field: "role",
      i18n: { key: "inviteOwnerRoleForbidden" },
    });

    await expect(
      inviteMember(
        { workspaceId: workspace.id, actorId: admin.id, uid: outsider.uid, role: "admin" },
        db,
      ),
    ).rejects.toBeInstanceOf(WorkspacePermissionError);

    await expect(
      inviteMember(
        { workspaceId: workspace.id, actorId: owner.id, uid: outsider.uid, role: "admin" },
        db,
      ),
    ).resolves.toMatchObject({ role: "admin", projectIds: [] });

    const rows = await db.select().from(workspaceInvites);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.role).toBe("admin");
  });

  it("admin 可邀请 member 与 guest（guest 必须带项目）", async () => {
    const { admin, workspace, projectA } = await seedWorkspace(db);
    const memberInvitee = await createUser(db, "member-invitee");
    const guestInvitee = await createUser(db, "guest-invitee");

    await expect(
      inviteMember(
        { workspaceId: workspace.id, actorId: admin.id, uid: memberInvitee.uid, role: "member" },
        db,
      ),
    ).resolves.toMatchObject({ role: "member", projectIds: [] });

    await expect(
      inviteMember(
        {
          workspaceId: workspace.id,
          actorId: admin.id,
          uid: guestInvitee.uid,
          role: "guest",
          projectIds: [projectA],
        },
        db,
      ),
    ).resolves.toMatchObject({ role: "guest", projectIds: [projectA] });
  });

  it("UID 无效：空 / 非 doing_ 前缀 / 不存在 均抛 uid 字段错误「UID 无效」", async () => {
    const { owner, workspace } = await seedWorkspace(db);

    for (const uid of ["", "not-doing", "doing_zzzzzz"]) {
      const error = await inviteMember(
        { workspaceId: workspace.id, actorId: owner.id, uid, role: "member" },
        db,
      ).catch((caught: unknown) => caught);
      expect(error).toBeInstanceOf(InviteError);
      expect(error).toMatchObject({
        code: "UID_NOT_FOUND",
        field: "uid",
        message: "UID 无效",
      });
    }
  });

  it("不能邀请自己，已是成员拒绝并给出友好错误", async () => {
    const { owner, admin, workspace } = await seedWorkspace(db);

    await expect(
      inviteMember(
        { workspaceId: workspace.id, actorId: owner.id, uid: owner.uid, role: "member" },
        db,
      ),
    ).rejects.toMatchObject({ code: "SELF" });

    await expect(
      inviteMember(
        { workspaceId: workspace.id, actorId: owner.id, uid: admin.uid, role: "member" },
        db,
      ),
    ).rejects.toMatchObject({ code: "ALREADY_MEMBER" });
  });

  it("重复 pending 邀请：service 拒绝；绕过 service 直插第二条被部分唯一索引拒绝", async () => {
    const { owner, outsider, workspace } = await seedWorkspace(db);
    await inviteMember(
      { workspaceId: workspace.id, actorId: owner.id, uid: outsider.uid, role: "member" },
      db,
    );

    await expect(
      inviteMember(
        { workspaceId: workspace.id, actorId: owner.id, uid: outsider.uid, role: "member" },
        db,
      ),
    ).rejects.toMatchObject({ code: "PENDING_EXISTS" });

    await expect(
      db.insert(workspaceInvites).values({
        workspaceId: workspace.id,
        inviteeId: outsider.id,
        invitedById: owner.id,
        status: "pending",
        role: "member",
      }),
    ).rejects.toThrow();
  });

  it("邀请落库后同事务写入 team_invite 通知（workspaceId）", async () => {
    const { owner, outsider, workspace } = await seedWorkspace(db);

    await inviteMember(
      { workspaceId: workspace.id, actorId: owner.id, uid: outsider.uid, role: "member" },
      db,
    );

    const rows = await db
      .select()
      .from(notifications)
      .where(and(eq(notifications.userId, outsider.id), eq(notifications.type, "team_invite")));
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ workspaceId: workspace.id, actorId: owner.id, read: false });
  });

  it("撤销：pending -> rescinded 并通知被邀请人，respondedAt 保持 null", async () => {
    const { owner, outsider, workspace } = await seedWorkspace(db);
    const invite = await inviteMember(
      { workspaceId: workspace.id, actorId: owner.id, uid: outsider.uid, role: "member" },
      db,
    );

    const rescinded = await rescindInvite(
      { inviteId: invite.id, workspaceId: workspace.id, actorId: owner.id },
      db,
    );

    expect(rescinded).toMatchObject({ status: "rescinded", respondedAt: null });

    const rows = await db
      .select()
      .from(notifications)
      .where(and(eq(notifications.userId, outsider.id), eq(notifications.type, "team_invite")));
    expect(rows.length).toBeGreaterThanOrEqual(2);
  });

  it("撤销约束：非 pending 不可撤销，member 撤销被拒", async () => {
    const { owner, member, outsider, workspace } = await seedWorkspace(db);
    const invite = await inviteMember(
      { workspaceId: workspace.id, actorId: owner.id, uid: outsider.uid, role: "member" },
      db,
    );

    await expect(
      rescindInvite({ inviteId: invite.id, workspaceId: workspace.id, actorId: member.id }, db),
    ).rejects.toBeInstanceOf(WorkspacePermissionError);

    await rescindInvite({ inviteId: invite.id, workspaceId: workspace.id, actorId: owner.id }, db);
    await expect(
      rescindInvite({ inviteId: invite.id, workspaceId: workspace.id, actorId: owner.id }, db),
    ).rejects.toMatchObject({ code: "INVALID" });
  });

  it("接受邀请：写入 invite.role 对应角色并清理邀请通知已读", async () => {
    const { owner, outsider, workspace } = await seedWorkspace(db);
    const invite = await inviteMember(
      { workspaceId: workspace.id, actorId: owner.id, uid: outsider.uid, role: "admin" },
      db,
    );

    await respondToInvite({ inviteId: invite.id, actorId: outsider.id, accept: true }, db);

    expect(await getMembership(workspace.id, outsider.id, db)).toMatchObject({ role: "admin" });
    const inviteRows = await db
      .select()
      .from(workspaceInvites)
      .where(eq(workspaceInvites.id, invite.id));
    expect(inviteRows[0]?.status).toBe("accepted");
    expect(inviteRows[0]?.respondedAt).not.toBeNull();

    const readRows = await db
      .select()
      .from(notifications)
      .where(
        and(
          eq(notifications.userId, outsider.id),
          eq(notifications.workspaceId, workspace.id),
          eq(notifications.type, "team_invite"),
        ),
      );
    expect(readRows.every((row) => row.read)).toBe(true);
  });

  it("拒绝邀请：仅落状态不建成员关系", async () => {
    const { owner, outsider, workspace } = await seedWorkspace(db);
    const invite = await inviteMember(
      { workspaceId: workspace.id, actorId: owner.id, uid: outsider.uid, role: "member" },
      db,
    );

    await respondToInvite({ inviteId: invite.id, actorId: outsider.id, accept: false }, db);

    expect(await getMembership(workspace.id, outsider.id, db)).toBeNull();
    const [row] = await db
      .select()
      .from(workspaceInvites)
      .where(eq(workspaceInvites.id, invite.id));
    expect(row?.status).toBe("declined");
    expect(row?.respondedAt).not.toBeNull();
  });

  it("响应约束：非本人 / 已撤销 / 已响应统一 INVALID", async () => {
    const { owner, member, outsider, workspace } = await seedWorkspace(db);
    const invite = await inviteMember(
      { workspaceId: workspace.id, actorId: owner.id, uid: outsider.uid, role: "member" },
      db,
    );

    await expect(
      respondToInvite({ inviteId: invite.id, actorId: member.id, accept: true }, db),
    ).rejects.toMatchObject({ code: "INVALID" });

    await respondToInvite({ inviteId: invite.id, actorId: outsider.id, accept: true }, db);
    await expect(
      respondToInvite({ inviteId: invite.id, actorId: outsider.id, accept: true }, db),
    ).rejects.toMatchObject({ code: "INVALID" });
  });

  it("listPendingSentInvites：返回待处理邀请与被邀请人信息", async () => {
    const { owner, outsider, workspace } = await seedWorkspace(db);
    const invite = await inviteMember(
      { workspaceId: workspace.id, actorId: owner.id, uid: outsider.uid, role: "member" },
      db,
    );

    const sent = await listPendingSentInvites(workspace.id, db);

    expect(sent).toHaveLength(1);
    expect(sent[0]).toMatchObject({
      invite: { id: invite.id, role: "member", projectIds: [] },
      invitee: { id: outsider.id, username: "outsider", nickname: "外部人" },
    });
  });

  it("listReceivedInvites：pending 在前，带 workspace 展示信息与成员统计", async () => {
    const { owner, outsider, workspace } = await seedWorkspace(db);
    await inviteMember(
      { workspaceId: workspace.id, actorId: owner.id, uid: outsider.uid, role: "member" },
      db,
    );

    const received = await listReceivedInvites(outsider.id, db);

    expect(received).toHaveLength(1);
    expect(received[0]).toMatchObject({
      invite: { workspaceId: workspace.id, role: "member" },
      workspace: { id: workspace.id, name: workspace.name, slug: workspace.slug },
      memberCount: 3,
      invitedBy: { id: owner.id, username: "owner" },
    });
    expect(received[0]!.memberAvatars).toHaveLength(3);
  });
});

let testPrefixSeq = 0;
function nextTestPrefix(): string {
  testPrefixSeq += 1;
  return `P${testPrefixSeq.toString(36).toUpperCase().padStart(2, "0")}`;
}
