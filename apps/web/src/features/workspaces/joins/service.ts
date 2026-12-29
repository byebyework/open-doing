import { and, asc, eq, inArray } from "drizzle-orm";
import type { WorkspaceJoinRequest, WorkspaceRole } from "@open-doing/types";

import { markTeamJoinNotificationsRead } from "@open-doing/core/features/notifications/queries";
import { createNotification } from "@open-doing/core/features/notifications/service";
import { generateJoinCode } from "@open-doing/core/lib/join-code";
import type { DomainErrorI18n } from "@open-doing/core/lib/domain-error";
import { isUuid } from "@open-doing/core/lib/task-fields";
import { db, type DbClient } from "@open-doing/core/server/db/client";
import { isUniqueViolation } from "@open-doing/core/server/db/errors";
import {
  users,
  workspaceJoinRequests,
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
  replaceGuestProjects,
  validateGuestProjectIds,
} from "@open-doing/core/features/workspaces/members";
import { WorkspaceError } from "@open-doing/core/features/workspaces/service";

export type JoinErrorCode =
  | "VALIDATION"
  | "CODE_INVALID"
  | "JOIN_DISABLED"
  | "ALREADY_MEMBER"
  | "PENDING_EXISTS"
  | "INVALID";

export type JoinErrorField = "code" | "role" | "projectIds" | "form";

/**
 * 凭码加入领域错误。
 *
 * `field` 供 Server Action 映射为表单字段错误；入群码相关错误统一落 `code`。
 * `CODE_INVALID` 的文案不得包含工作空间名——凭码是可能被猜错的公开入口，
 * 报错不应泄露某个码对应哪个工作空间。
 */
export class JoinError extends Error {
  readonly code: JoinErrorCode;
  readonly field: JoinErrorField;
  readonly i18n?: DomainErrorI18n;

  constructor(
    code: JoinErrorCode,
    message: string,
    field: JoinErrorField = "form",
    i18n?: DomainErrorI18n,
  ) {
    super(message);
    this.name = "JoinError";
    this.code = code;
    this.field = field;
    this.i18n = i18n;
  }
}

/** 入群码格式：8 位、剔除易混淆字符（与 generateJoinCode 的字符集一致）。 */
const JOIN_CODE_PATTERN = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{8}$/;

/** 入群码唯一冲突重试上限（镜像 nextFreeSlug 的重试风格）。 */
const MAX_JOIN_CODE_ATTEMPTS = 5;

/** 行 -> 领域对象（时间转 ISO 字符串；未处理时 respondedAt/respondedById 为 null）。 */
function toJoinRequest(row: typeof workspaceJoinRequests.$inferSelect): WorkspaceJoinRequest {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    userId: row.userId,
    status: row.status,
    role: row.role,
    projectIds: row.projectIds,
    createdAt: row.createdAt.toISOString(),
    respondedAt: row.respondedAt ? row.respondedAt.toISOString() : null,
    respondedById: row.respondedById ?? null,
  };
}

/** 工作空间加入设置（设置页「凭码加入」区块数据源）。 */
export interface WorkspaceJoinSettings {
  joinCode: string;
  joinCodeEnabled: boolean;
}

/** 审批队列项：申请 + 申请人展示信息。 */
export interface WorkspaceJoinRequestView {
  request: WorkspaceJoinRequest;
  user: {
    id: string;
    username: string;
    uid: string;
    /** 展示名候选：UI 侧用 `displayName(user)` 解析（username 仅用于登录）。 */
    nickname: string | null;
  };
}

/** 「我的加入申请」项：申请 + 工作空间展示信息。 */
export interface MyJoinRequestView {
  request: WorkspaceJoinRequest;
  workspace: { id: string; name: string; slug: string };
}

/** 读取工作空间入群码与开关；工作空间不存在时统一抛 INVALID。 */
export async function getWorkspaceJoinSettings(
  workspaceId: string,
  client: DbClient = db,
): Promise<WorkspaceJoinSettings> {
  const [row] = await client
    .select({ joinCode: workspaces.joinCode, joinCodeEnabled: workspaces.joinCodeEnabled })
    .from(workspaces)
    .where(eq(workspaces.id, workspaceId))
    .limit(1);

  if (!row) {
    throw new JoinError("INVALID", "工作空间不存在或已失效", "form", { key: "workspaceMissing" });
  }

  return row;
}

export interface JoinCodeActorInput {
  workspaceId: string;
  actorId: string;
}

/**
 * 重置入群码：owner/admin 可操作，旧码立即失效。
 *
 * 每次尝试单独开事务（嵌套调用时即 savepoint）：唯一索引冲突只回滚本次
 * UPDATE，随后换一个随机码重试。
 */
export async function resetJoinCode(
  input: JoinCodeActorInput,
  client: DbClient = db,
): Promise<string> {
  const membership = await getMembership(input.workspaceId, input.actorId, client);
  assertCan(membership?.role ?? null, "workspace:invite");

  const attempt = async (tx: DbClient): Promise<string> => {
    const code = generateJoinCode();
    const [row] = await tx
      .update(workspaces)
      .set({ joinCode: code })
      .where(eq(workspaces.id, input.workspaceId))
      .returning({ joinCode: workspaces.joinCode });

    if (!row) {
      throw new JoinError("INVALID", "工作空间不存在或已失效", "form", {
        key: "workspaceMissing",
      });
    }
    return row.joinCode;
  };

  for (let index = 1; index <= MAX_JOIN_CODE_ATTEMPTS; index += 1) {
    try {
      return await client.transaction(attempt);
    } catch (error) {
      // 并发重置撞上全局唯一索引：重新生成后重试。
      if (!isUniqueViolation(error)) throw error;
    }
  }

  throw new JoinError("VALIDATION", "入群码生成失败，请稍后重试", "form", {
    key: "joinCodeGenerateFailed",
  });
}

/** 开关凭码加入：owner/admin 可操作；关闭后仍保留当前码，重新开启即复用。 */
export async function setJoinCodeEnabled(
  input: JoinCodeActorInput & { enabled: boolean },
  client: DbClient = db,
): Promise<void> {
  const membership = await getMembership(input.workspaceId, input.actorId, client);
  assertCan(membership?.role ?? null, "workspace:invite");

  const [row] = await client
    .update(workspaces)
    .set({ joinCodeEnabled: input.enabled })
    .where(eq(workspaces.id, input.workspaceId))
    .returning({ id: workspaces.id });

  if (!row) {
    throw new JoinError("INVALID", "工作空间不存在或已失效", "form", {
      key: "workspaceMissing",
    });
  }
}

export interface CreateJoinRequestInput {
  code: string;
  actorId: string;
}

/**
 * 凭码发起加入申请：码归一化后校验格式与存在性，重复/已是成员/工作空间关闭均拒绝。
 *
 * 申请与「待审批」通知（每个 owner/admin 一条）同事务写入；并发重复提交由
 * pending 部分唯一索引兜底，统一映射为 PENDING_EXISTS。
 */
export async function createJoinRequest(
  input: CreateJoinRequestInput,
  client: DbClient = db,
): Promise<WorkspaceJoinRequest> {
  // 粘贴的码可能带前后或中间空白（如 " k7m2 9xq4 "），先剔除全部空白再大写。
  const code =
    typeof input?.code === "string"
      ? input.code.replace(/\s+/g, "").toUpperCase()
      : "";

  // 格式不合法与码不存在共用同一文案，避免泄露工作空间信息。
  if (!JOIN_CODE_PATTERN.test(code)) {
    throw new JoinError("CODE_INVALID", "入群码无效", "code", { key: "joinCodeInvalid" });
  }

  const [workspaceRow] = await client
    .select()
    .from(workspaces)
    .where(eq(workspaces.joinCode, code))
    .limit(1);

  if (!workspaceRow) {
    throw new JoinError("CODE_INVALID", "入群码无效", "code", { key: "joinCodeInvalid" });
  }
  if (!workspaceRow.joinCodeEnabled) {
    throw new JoinError("JOIN_DISABLED", "该工作空间已关闭凭码加入", "code", {
      key: "joinCodeDisabled",
    });
  }
  if (await getMembership(workspaceRow.id, input.actorId, client)) {
    throw new JoinError("ALREADY_MEMBER", "你已是该工作空间成员", "code", {
      key: "joinAlreadyMember",
    });
  }

  const pending = await client
    .select({ id: workspaceJoinRequests.id })
    .from(workspaceJoinRequests)
    .where(
      and(
        eq(workspaceJoinRequests.workspaceId, workspaceRow.id),
        eq(workspaceJoinRequests.userId, input.actorId),
        eq(workspaceJoinRequests.status, "pending"),
      ),
    )
    .limit(1);
  if (pending.length > 0) {
    throw new JoinError("PENDING_EXISTS", "你已提交过加入申请，请等待审批", "code", {
      key: "joinPendingExists",
    });
  }

  const attemptInsert = async (tx: DbClient): Promise<WorkspaceJoinRequest> => {
    const [row] = await tx
      .insert(workspaceJoinRequests)
      .values({
        workspaceId: workspaceRow.id,
        userId: input.actorId,
        status: "pending",
        role: "member",
        projectIds: [],
      })
      .returning();

    // 审批人 = 工作空间全部 owner/admin（member 不参与审批），申请与通知同事务。
    const reviewers = await tx
      .select({ userId: workspaceMemberships.userId })
      .from(workspaceMemberships)
      .where(
        and(
          eq(workspaceMemberships.workspaceId, workspaceRow.id),
          inArray(workspaceMemberships.role, ["owner", "admin"]),
        ),
      );
    for (const reviewer of reviewers) {
      await createNotification(
        {
          userId: reviewer.userId,
          type: "team_join_requested",
          workspaceId: workspaceRow.id,
          actorId: input.actorId,
        },
        tx,
      );
    }

    return toJoinRequest(row!);
  };

  try {
    // 统一用 client.transaction：传入事务 client 时退化为 savepoint，
    // 保证测试用测试库 client 调用时同样具备原子性。
    return await client.transaction(attemptInsert);
  } catch (error) {
    // 并发竞态：pending 部分唯一索引兜底。
    if (isUniqueViolation(error)) {
      throw new JoinError("PENDING_EXISTS", "你已提交过加入申请，请等待审批", "code", {
        key: "joinPendingExists",
      });
    }
    throw error;
  }
}

export interface ApproveJoinRequestInput {
  requestId: string;
  actorId: string;
  role?: WorkspaceRole;
  projectIds?: string[];
}

async function resolveGuestProjectsForJoin(
  workspaceId: string,
  projectIds: unknown,
  client: DbClient,
): Promise<string[]> {
  try {
    return await validateGuestProjectIds(workspaceId, projectIds, client);
  } catch (error) {
    if (error instanceof WorkspaceError) {
      throw new JoinError("VALIDATION", error.message, "projectIds", error.i18n);
    }
    throw error;
  }
}

/**
 * 审批通过加入申请：owner/admin 可操作，仅 pending 可审批。
 *
 * - `role` 默认 `member`；角色只能为 admin / member / guest（owner 不可任命），
 *   且受角色任命边界约束（只有 owner 可任命 admin）；
 * - `role === "guest"` 时必须选择至少一个属于本工作空间的项目，写入申请与白名单；
 * - 批准时同一事务内写入成员关系并通知申请人；若申请人在此期间已通过邀请
 *   成为成员（唯一约束冲突），整事务回滚、申请保持 pending，统一抛 ALREADY_MEMBER。
 */
export async function approveJoinRequest(
  input: ApproveJoinRequestInput,
  client: DbClient = db,
): Promise<WorkspaceJoinRequest> {
  if (!input?.requestId || !isUuid(input.requestId)) {
    throw new JoinError("INVALID", "加入申请不存在或已失效", "form", {
      key: "joinRequestInvalid",
    });
  }

  const role = input.role ?? "member";
  if (!isAssignableWorkspaceRole(role)) {
    throw new JoinError("VALIDATION", "无效的角色", "role", { key: "roleInvalid" });
  }

  const run = async (tx: DbClient): Promise<WorkspaceJoinRequest> => {
    const [row] = await tx
      .select()
      .from(workspaceJoinRequests)
      .where(eq(workspaceJoinRequests.id, input.requestId))
      .limit(1);

    if (!row) {
      throw new JoinError("INVALID", "加入申请不存在或已失效", "form", {
        key: "joinRequestInvalid",
      });
    }

    const actorMembership = await getMembership(row.workspaceId, input.actorId, tx);
    const actorRole = actorMembership?.role ?? null;
    assertCan(actorRole, "workspace:invite");

    if (row.status !== "pending") {
      throw new JoinError("INVALID", "加入申请不存在或已失效", "form", {
        key: "joinRequestInvalid",
      });
    }

    if (!canManageRoleChange(actorRole, "member", role)) {
      throw new WorkspacePermissionError("workspace:invite");
    }

    const projectIds =
      role === "guest"
        ? await resolveGuestProjectsForJoin(row.workspaceId, input.projectIds, tx)
        : [];

    const [updated] = await tx
      .update(workspaceJoinRequests)
      .set({
        status: "approved",
        role,
        projectIds,
        respondedAt: new Date(),
        respondedById: input.actorId,
      })
      // 条件更新：并发第二次审批匹配不到行，整事务回滚。
      .where(
        and(
          eq(workspaceJoinRequests.id, row.id),
          eq(workspaceJoinRequests.status, "pending"),
        ),
      )
      .returning();

    if (!updated) {
      throw new JoinError("INVALID", "加入申请不存在或已失效", "form", {
        key: "joinRequestInvalid",
      });
    }

    let membershipId = "";
    try {
      const [inserted] = await tx
        .insert(workspaceMemberships)
        .values({ workspaceId: row.workspaceId, userId: row.userId, role })
        .returning({ id: workspaceMemberships.id });
      membershipId = inserted!.id;
    } catch (error) {
      if (isUniqueViolation(error)) {
        // 邀请接受竞态：申请人已是成员。抛出后整事务回滚，申请保持 pending。
        throw new JoinError("ALREADY_MEMBER", "该用户已是工作空间成员", "form", {
          key: "uidAlreadyMember",
        });
      }
      throw error;
    }

    if (role === "guest") {
      await replaceGuestProjects(tx, membershipId, projectIds);
    }

    // 审批完成：同一事务内清理审批人针对该申请人的「凭码申请」通知。
    await markTeamJoinNotificationsRead(
      { workspaceId: row.workspaceId, applicantId: row.userId },
      tx,
    );

    await createNotification(
      {
        userId: row.userId,
        type: "team_join_approved",
        workspaceId: row.workspaceId,
        actorId: input.actorId,
      },
      tx,
    );

    return toJoinRequest(updated);
  };

  return client.transaction(run);
}

export interface DeclineJoinRequestInput {
  requestId: string;
  actorId: string;
}

/** 拒绝加入申请：owner/admin 可操作，仅 pending 可拒绝；只落状态并通知申请人。 */
export async function declineJoinRequest(
  input: DeclineJoinRequestInput,
  client: DbClient = db,
): Promise<WorkspaceJoinRequest> {
  if (!input?.requestId || !isUuid(input.requestId)) {
    throw new JoinError("INVALID", "加入申请不存在或已失效", "form", {
      key: "joinRequestInvalid",
    });
  }

  const run = async (tx: DbClient): Promise<WorkspaceJoinRequest> => {
    const [row] = await tx
      .select()
      .from(workspaceJoinRequests)
      .where(eq(workspaceJoinRequests.id, input.requestId))
      .limit(1);

    if (!row) {
      throw new JoinError("INVALID", "加入申请不存在或已失效", "form", {
        key: "joinRequestInvalid",
      });
    }

    const membership = await getMembership(row.workspaceId, input.actorId, tx);
    assertCan(membership?.role ?? null, "workspace:invite");

    if (row.status !== "pending") {
      throw new JoinError("INVALID", "加入申请不存在或已失效", "form", {
        key: "joinRequestInvalid",
      });
    }

    const [updated] = await tx
      .update(workspaceJoinRequests)
      .set({
        status: "declined",
        respondedAt: new Date(),
        respondedById: input.actorId,
      })
      .where(
        and(
          eq(workspaceJoinRequests.id, row.id),
          eq(workspaceJoinRequests.status, "pending"),
        ),
      )
      .returning();

    if (!updated) {
      throw new JoinError("INVALID", "加入申请不存在或已失效", "form", {
        key: "joinRequestInvalid",
      });
    }

    await markTeamJoinNotificationsRead(
      { workspaceId: row.workspaceId, applicantId: row.userId },
      tx,
    );

    await createNotification(
      {
        userId: row.userId,
        type: "team_join_declined",
        workspaceId: row.workspaceId,
        actorId: input.actorId,
      },
      tx,
    );

    return toJoinRequest(updated);
  };

  return client.transaction(run);
}

export interface CancelJoinRequestInput {
  requestId: string;
  actorId: string;
}

/**
 * 申请人撤回自己的待处理申请：仅本人 + pending 可取消，不产生任何通知。
 */
export async function cancelJoinRequest(
  input: CancelJoinRequestInput,
  client: DbClient = db,
): Promise<WorkspaceJoinRequest> {
  if (!input?.requestId || !isUuid(input.requestId)) {
    throw new JoinError("INVALID", "加入申请不存在或已失效", "form", {
      key: "joinRequestInvalid",
    });
  }

  const run = async (tx: DbClient): Promise<WorkspaceJoinRequest> => {
    const [row] = await tx
      .select()
      .from(workspaceJoinRequests)
      .where(eq(workspaceJoinRequests.id, input.requestId))
      .limit(1);

    if (!row || row.userId !== input.actorId || row.status !== "pending") {
      throw new JoinError("INVALID", "加入申请不存在或已失效", "form", {
        key: "joinRequestInvalid",
      });
    }

    const [updated] = await tx
      .update(workspaceJoinRequests)
      .set({ status: "cancelled" })
      .where(
        and(
          eq(workspaceJoinRequests.id, row.id),
          eq(workspaceJoinRequests.userId, input.actorId),
          eq(workspaceJoinRequests.status, "pending"),
        ),
      )
      .returning();

    if (!updated) {
      throw new JoinError("INVALID", "加入申请不存在或已失效", "form", {
        key: "joinRequestInvalid",
      });
    }

    // 撤回不通知审批人（设计：静默取消），但同一事务内清掉此前投递的审批通知。
    await markTeamJoinNotificationsRead(
      { workspaceId: row.workspaceId, applicantId: row.userId },
      tx,
    );

    return toJoinRequest(updated);
  };

  return client.transaction(run);
}

/** 工作空间全部加入申请（全状态，UI 自行区分待处理/已处理），createdAt 升序。 */
export async function listWorkspaceJoinRequests(
  workspaceId: string,
  client: DbClient = db,
): Promise<WorkspaceJoinRequestView[]> {
  const rows = await client
    .select({
      request: workspaceJoinRequests,
      user: {
        id: users.id,
        username: users.username,
        uid: users.uid,
        nickname: users.name,
      },
    })
    .from(workspaceJoinRequests)
    .innerJoin(users, eq(users.id, workspaceJoinRequests.userId))
    .where(eq(workspaceJoinRequests.workspaceId, workspaceId))
    .orderBy(asc(workspaceJoinRequests.createdAt));

  return rows.map((row) => ({ request: toJoinRequest(row.request), user: row.user }));
}

/** 用户发出的全部加入申请（全状态），createdAt 升序。 */
export async function listMyJoinRequests(
  userId: string,
  client: DbClient = db,
): Promise<MyJoinRequestView[]> {
  const rows = await client
    .select({
      request: workspaceJoinRequests,
      workspace: { id: workspaces.id, name: workspaces.name, slug: workspaces.slug },
    })
    .from(workspaceJoinRequests)
    .innerJoin(workspaces, eq(workspaces.id, workspaceJoinRequests.workspaceId))
    .where(eq(workspaceJoinRequests.userId, userId))
    .orderBy(asc(workspaceJoinRequests.createdAt));

  return rows.map((row) => ({ request: toJoinRequest(row.request), workspace: row.workspace }));
}
