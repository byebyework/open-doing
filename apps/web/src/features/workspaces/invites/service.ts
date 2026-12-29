import { asc, and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Workspace, WorkspaceInvite, WorkspaceRole } from "@open-doing/types";

import { findByUid } from "@open-doing/core/features/users/service";
import type { DomainErrorI18n } from "@open-doing/core/lib/domain-error";
import { db, type DbClient } from "@open-doing/core/server/db/client";
import { isUniqueViolation } from "@open-doing/core/server/db/errors";
import {
  projects,
  users,
  workspaceInvites,
  workspaceMemberships,
  workspaces,
} from "@open-doing/core/server/db/schema";

import {
  assertCan,
  canManageRoleChange,
  getMembership,
  WorkspacePermissionError,
} from "@open-doing/core/features/workspaces/permissions";
import {
  isAssignableWorkspaceRole,
  normalizeProjectIds,
  replaceGuestProjects,
  validateGuestProjectIds,
} from "@open-doing/core/features/workspaces/members";
import { WorkspaceError, toWorkspace } from "@open-doing/core/features/workspaces/service";
import { markTeamInviteNotificationsRead } from "@open-doing/core/features/notifications/queries";
import { createNotification } from "@open-doing/core/features/notifications/service";

export type InviteErrorCode =
  | "VALIDATION"
  | "UID_NOT_FOUND"
  | "SELF"
  | "ALREADY_MEMBER"
  | "PENDING_EXISTS"
  | "INVALID";

export type InviteErrorField = "uid" | "role" | "projectIds" | "form";

/**
 * 邀请领域错误。
 *
 * `field` 供 Server Action 映射为表单字段错误；`INVALID` 统一表示
 * 「邀请不存在或已失效」（已撤销 / 已响应 / 工作空间已解散），避免泄露存在性。
 */
export class InviteError extends Error {
  readonly code: InviteErrorCode;
  readonly field: InviteErrorField;
  readonly i18n?: DomainErrorI18n;

  constructor(
    code: InviteErrorCode,
    message: string,
    field: InviteErrorField = "form",
    i18n?: DomainErrorI18n,
  ) {
    super(message);
    this.name = "InviteError";
    this.code = code;
    this.field = field;
    this.i18n = i18n;
  }
}

/** 行 -> 领域对象（时间转 ISO 字符串；respondedAt 未响应时为 null）。 */
function toInvite(row: typeof workspaceInvites.$inferSelect): WorkspaceInvite {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    inviteeId: row.inviteeId,
    invitedById: row.invitedById,
    status: row.status,
    role: row.role,
    projectIds: row.projectIds,
    createdAt: row.createdAt.toISOString(),
    respondedAt: row.respondedAt ? row.respondedAt.toISOString() : null,
  };
}

export interface InviteMemberInput {
  workspaceId: string;
  actorId: string;
  uid: string;
  role?: WorkspaceRole;
  projectIds?: string[];
}

/**
 * 按 UID 发起邀请：owner/admin 可操作，邀请与通知同事务写入。
 *
 * - 角色只能为 admin / member / guest（owner 只能经转让获得）；
 *   只有 owner 可以邀请 admin（角色任命边界）；
 * - guest 必须选择至少一个属于本工作空间的项目，写入邀请的 projectIds；
 * - UID 必须属于已注册用户；不能邀请自己 / 已是成员 / 已有 pending 邀请。
 */
export async function inviteMember(
  input: InviteMemberInput,
  client: DbClient = db,
): Promise<WorkspaceInvite> {
  const uid = typeof input?.uid === "string" ? input.uid.trim() : "";
  if (!uid) {
    throw new InviteError("UID_NOT_FOUND", "UID 无效", "uid", { key: "uidInvalid" });
  }

  const membership = await getMembership(input.workspaceId, input.actorId, client);
  const actorRole = membership?.role ?? null;
  assertCan(actorRole, "workspace:invite");

  const role = input.role ?? "member";
  if (!isAssignableWorkspaceRole(role)) {
    if (role === "owner") {
      throw new InviteError("VALIDATION", "不能邀请所有者角色", "role", {
        key: "inviteOwnerRoleForbidden",
      });
    }
    throw new InviteError("VALIDATION", "无效的角色", "role", { key: "roleInvalid" });
  }
  if (!canManageRoleChange(actorRole, "member", role)) {
    throw new WorkspacePermissionError("workspace:invite");
  }

  let projectIds: string[] = [];
  if (role === "guest") {
    try {
      projectIds = await validateGuestProjectIds(input.workspaceId, input.projectIds, client);
    } catch (error) {
      if (error instanceof WorkspaceError) {
        throw new InviteError("VALIDATION", error.message, "projectIds", error.i18n);
      }
      throw error;
    }
  }

  const invitee = await findByUid(uid, client);
  if (!invitee) {
    throw new InviteError("UID_NOT_FOUND", "UID 无效", "uid", { key: "uidInvalid" });
  }
  if (invitee.id === input.actorId) {
    throw new InviteError("SELF", "不能邀请自己", "uid", { key: "uidSelf" });
  }
  if (await getMembership(input.workspaceId, invitee.id, client)) {
    throw new InviteError("ALREADY_MEMBER", "该用户已是工作空间成员", "uid", {
      key: "uidAlreadyMember",
    });
  }

  const pending = await client
    .select({ id: workspaceInvites.id })
    .from(workspaceInvites)
    .where(
      and(
        eq(workspaceInvites.workspaceId, input.workspaceId),
        eq(workspaceInvites.inviteeId, invitee.id),
        eq(workspaceInvites.status, "pending"),
      ),
    )
    .limit(1);
  if (pending.length > 0) {
    throw new InviteError("PENDING_EXISTS", "已向该用户发出待处理邀请", "uid", {
      key: "invitePendingExists",
    });
  }

  const attemptInsert = async (tx: DbClient): Promise<WorkspaceInvite> => {
    const [row] = await tx
      .insert(workspaceInvites)
      .values({
        workspaceId: input.workspaceId,
        inviteeId: invitee.id,
        invitedById: input.actorId,
        status: "pending",
        role,
        projectIds,
      })
      .returning();

    // 邀请与通知同事务提交/回滚（INT-1 核验点）。
    await createNotification(
      {
        userId: invitee.id,
        type: "team_invite",
        workspaceId: input.workspaceId,
        actorId: input.actorId,
      },
      tx,
    );

    return toInvite(row!);
  };

  try {
    return client.transaction(attemptInsert);
  } catch (error) {
    // 并发竞态：pending 部分唯一索引兜底。
    if (isUniqueViolation(error)) {
      throw new InviteError("PENDING_EXISTS", "已向该用户发出待处理邀请", "uid", {
        key: "invitePendingExists",
      });
    }
    throw error;
  }
}

export interface RescindInviteInput {
  inviteId: string;
  workspaceId: string;
  actorId: string;
}

/**
 * 撤销待处理邀请：owner/admin 可操作；仅 pending 可撤销。
 * 撤销不是被邀请人的「响应」，respondedAt 保持为空。
 */
export async function rescindInvite(
  input: RescindInviteInput,
  client: DbClient = db,
): Promise<WorkspaceInvite> {
  const membership = await getMembership(input.workspaceId, input.actorId, client);
  assertCan(membership?.role ?? null, "workspace:invite");

  const run = async (tx: DbClient): Promise<WorkspaceInvite> => {
    const [row] = await tx
      .select()
      .from(workspaceInvites)
      .where(
        and(
          eq(workspaceInvites.id, input.inviteId),
          eq(workspaceInvites.workspaceId, input.workspaceId),
        ),
      )
      .limit(1);

    if (!row || row.status !== "pending") {
      throw new InviteError("INVALID", "邀请不存在或已失效", "form", { key: "inviteInvalid" });
    }

    const [updated] = await tx
      .update(workspaceInvites)
      .set({ status: "rescinded" })
      .where(eq(workspaceInvites.id, row.id))
      .returning();

    await createNotification(
      {
        userId: row.inviteeId,
        type: "team_invite",
        workspaceId: input.workspaceId,
        actorId: input.actorId,
      },
      tx,
    );

    return toInvite(updated!);
  };

  return client.transaction(run);
}

export interface RespondInviteInput {
  inviteId: string;
  actorId: string;
  accept: boolean;
}

/**
 * 被邀请人响应邀请：接受写入 invite.role 对应的成员关系（guest 同时写
 * workspace_guest_projects 白名单），拒绝仅落状态。
 *
 * 邀请必须属于本人且仍为 pending，否则统一抛 `INVALID`
 * （覆盖已撤销 / 已响应 / 工作空间已解散级联删除等失效场景）。
 */
export async function respondToInvite(
  input: RespondInviteInput,
  client: DbClient = db,
): Promise<Workspace> {
  if (!input?.inviteId) {
    throw new InviteError("INVALID", "邀请不存在或已失效", "form", { key: "inviteInvalid" });
  }

  const run = async (tx: DbClient): Promise<Workspace> => {
    const [row] = await tx
      .select()
      .from(workspaceInvites)
      .where(eq(workspaceInvites.id, input.inviteId))
      .limit(1);

    if (
      !row ||
      row.status !== "pending" ||
      row.inviteeId !== input.actorId ||
      !isAssignableWorkspaceRole(row.role)
    ) {
      throw new InviteError("INVALID", "邀请不存在或已失效", "form", { key: "inviteInvalid" });
    }

    const respondedAt = new Date();
    await tx
      .update(workspaceInvites)
      .set({ status: input.accept ? "accepted" : "declined", respondedAt })
      .where(eq(workspaceInvites.id, row.id));

    if (input.accept) {
      let validProjectIds: string[] = [];
      if (row.role === "guest") {
        const requestedIds = normalizeProjectIds(row.projectIds);
        const existing = requestedIds.length
          ? await tx
              .select({ id: projects.id })
              .from(projects)
              .where(
                and(eq(projects.workspaceId, row.workspaceId), inArray(projects.id, requestedIds)),
              )
          : [];
        const existingIds = new Set(existing.map((project) => project.id));
        validProjectIds = requestedIds.filter((id) => existingIds.has(id));
        if (validProjectIds.length === 0) {
          throw new InviteError("INVALID", "邀请不存在或已失效", "form", {
            key: "inviteInvalid",
          });
        }
      }

      let membershipId = "";
      try {
        const [inserted] = await tx
          .insert(workspaceMemberships)
          .values({ workspaceId: row.workspaceId, userId: row.inviteeId, role: row.role })
          .returning({ id: workspaceMemberships.id });
        membershipId = inserted!.id;
      } catch (error) {
        if (isUniqueViolation(error)) {
          throw new InviteError("ALREADY_MEMBER", "该用户已是工作空间成员", "form", {
            key: "uidAlreadyMember",
          });
        }
        throw error;
      }

      if (row.role === "guest") {
        await replaceGuestProjects(tx, membershipId, validProjectIds);
      }
    }

    const [workspaceRow] = await tx
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, row.workspaceId))
      .limit(1);
    if (!workspaceRow) {
      throw new InviteError("INVALID", "邀请不存在或已失效", "form", { key: "inviteInvalid" });
    }

    // 响应邀请后把被邀请人本人的 team_invite 通知置为已读（接受/拒绝同事务生效）。
    await markTeamInviteNotificationsRead(
      { userId: row.inviteeId, workspaceId: row.workspaceId },
      tx,
    );

    // 通知邀请人（发出/接受/拒绝/撤销统一走 team_invite 类型）。
    await createNotification(
      {
        userId: row.invitedById,
        type: "team_invite",
        workspaceId: row.workspaceId,
        actorId: input.actorId,
      },
      tx,
    );

    return toWorkspace(workspaceRow);
  };

  return client.transaction(run);
}

export interface SentInviteView {
  invite: WorkspaceInvite;
  invitee: {
    id: string;
    uid: string;
    username: string;
    /** 展示名候选：UI 侧用 `displayName(invitee)` 解析（username 仅用于登录）。 */
    nickname: string | null;
  };
}

/** 工作空间已发出且待处理的邀请列表，按发出时间倒序。 */
export async function listPendingSentInvites(
  workspaceId: string,
  client: DbClient = db,
): Promise<SentInviteView[]> {
  const rows = await client
    .select({
      invite: workspaceInvites,
      invitee: {
        id: users.id,
        uid: users.uid,
        username: users.username,
        nickname: users.name,
      },
    })
    .from(workspaceInvites)
    .innerJoin(users, eq(users.id, workspaceInvites.inviteeId))
    .where(
      and(eq(workspaceInvites.workspaceId, workspaceId), eq(workspaceInvites.status, "pending")),
    )
    .orderBy(desc(workspaceInvites.createdAt));

  return rows.map((row) => ({ invite: toInvite(row.invite), invitee: row.invitee }));
}

export interface ReceivedInviteView {
  invite: WorkspaceInvite;
  workspace: { id: string; name: string; slug: string };
  invitedBy: {
    id: string;
    username: string;
    uid: string;
    /** 展示名候选：UI 侧用 `displayName(invitedBy)` 解析（username 仅用于登录）。 */
    nickname: string | null;
  };
  /** 邀请工作空间当前成员数（原型「团队 N 人」）。 */
  memberCount: number;
  /** 成员头像栈（最多 4 个，按加入时间升序；与 memberCount 同源）。 */
  memberAvatars: { userId: string; name: string }[];
}

/** 用户收到的全部邀请（全状态），pending 在前，其余按响应/发出时间倒序。 */
export async function listReceivedInvites(
  userId: string,
  client: DbClient = db,
): Promise<ReceivedInviteView[]> {
  const rows = await client
    .select({
      invite: workspaceInvites,
      workspace: { id: workspaces.id, name: workspaces.name, slug: workspaces.slug },
      invitedBy: {
        id: users.id,
        username: users.username,
        uid: users.uid,
        nickname: users.name,
      },
      memberCount: sql<number>`(select count(*)::int from ${workspaceMemberships} where ${workspaceMemberships.workspaceId} = ${workspaces.id})`,
    })
    .from(workspaceInvites)
    .innerJoin(workspaces, eq(workspaces.id, workspaceInvites.workspaceId))
    .innerJoin(users, eq(users.id, workspaceInvites.invitedById))
    .where(eq(workspaceInvites.inviteeId, userId))
    .orderBy(
      // pending 在前；其余按响应时间（未响应按发出时间）倒序。
      sql`case when ${workspaceInvites.status} = 'pending' then 0 else 1 end`,
      desc(workspaceInvites.respondedAt),
      desc(workspaceInvites.createdAt),
    );

  // 头像栈数据：一次取回涉及工作空间的成员（按加入时间升序），按工作空间分组截前 4 个。
  const workspaceIds = [...new Set(rows.map((row) => row.workspace.id))];
  const memberRows = workspaceIds.length
    ? await client
        .select({
          workspaceId: workspaceMemberships.workspaceId,
          userId: users.id,
          name: users.name,
        })
        .from(workspaceMemberships)
        .innerJoin(users, eq(users.id, workspaceMemberships.userId))
        .where(inArray(workspaceMemberships.workspaceId, workspaceIds))
        .orderBy(asc(workspaceMemberships.joinedAt))
    : [];
  const membersByWorkspace = new Map<string, { userId: string; name: string }[]>();
  for (const member of memberRows) {
    const list = membersByWorkspace.get(member.workspaceId) ?? [];
    if (list.length < 4) list.push({ userId: member.userId, name: member.name });
    membersByWorkspace.set(member.workspaceId, list);
  }

  return rows.map((row) => ({
    invite: toInvite(row.invite),
    workspace: row.workspace,
    invitedBy: row.invitedBy,
    memberCount: row.memberCount,
    memberAvatars: membersByWorkspace.get(row.workspace.id) ?? [],
  }));
}
