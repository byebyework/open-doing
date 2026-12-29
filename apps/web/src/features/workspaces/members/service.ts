import { and, eq } from "drizzle-orm";

import type { DomainErrorI18n } from "@open-doing/core/lib/domain-error";
import { db, type DbClient } from "@open-doing/core/server/db/client";
import { workspaceMemberships } from "@open-doing/core/server/db/schema";

import { clearWorkspaceMemberProjectState } from "@open-doing/core/features/workspaces/members";
import {
  WorkspacePermissionError,
  assertCan,
  getMembership,
  type WorkspaceAction,
} from "@open-doing/core/features/workspaces/permissions";
import { isTransactionClient } from "@open-doing/core/features/workspaces/service";

export type MemberErrorCode = "NOT_FOUND";

/**
 * 成员领域错误。
 *
 * `field` 供 Server Action 映射为表单字段错误；
 * `NOT_FOUND` 统一表示「成员不存在或已退出」，覆盖重复移除与已退出场景。
 */
export class MemberError extends Error {
  readonly code: MemberErrorCode;
  readonly field = "form" as const;
  readonly i18n?: DomainErrorI18n;

  constructor(code: MemberErrorCode, message: string, i18n?: DomainErrorI18n) {
    super(message);
    this.name = "MemberError";
    this.code = code;
    this.i18n = i18n;
  }
}

/**
 * 工作空间策略性拒绝（须先转让等），仍是权限错误的一种，调用方按 403 处理；
 * 但覆盖默认文案，便于 UI 展示可操作提示。
 */
export class WorkspacePolicyError extends WorkspacePermissionError {
  readonly i18n?: DomainErrorI18n;

  constructor(action: WorkspaceAction, message: string, i18n?: DomainErrorI18n) {
    super(action);
    this.message = message;
    this.i18n = i18n;
  }
}

async function deleteMembership(tx: DbClient, workspaceId: string, userId: string): Promise<void> {
  await tx
    .delete(workspaceMemberships)
    .where(
      and(
        eq(workspaceMemberships.workspaceId, workspaceId),
        eq(workspaceMemberships.userId, userId),
      ),
    );
}

export interface RemoveMemberInput {
  workspaceId: string;
  targetUserId: string;
  actorId: string;
}

/**
 * 移除成员：owner/admin 可操作。
 *
 * - 目标须仍是成员，否则抛「成员不存在或已退出」；
 * - owner 不可被直接移除（须先转让）；
 * - admin 不能移除其他 admin（只有 owner 能撤销 admin；自移除等同于退出）；
 * - 删除成员关系（级联清除游客白名单）与清空任务责任人 / 项目成员 / 负责人在同一事务内完成。
 */
export async function removeMember(
  input: RemoveMemberInput,
  client: DbClient = db,
): Promise<void> {
  const run = async (tx: DbClient): Promise<void> => {
    const actorMembership = await getMembership(input.workspaceId, input.actorId, tx);
    const actorRole = actorMembership?.role ?? null;
    assertCan(actorRole, "workspace:remove_member");

    const targetMembership = await getMembership(input.workspaceId, input.targetUserId, tx);
    if (!targetMembership) {
      throw new MemberError("NOT_FOUND", "成员不存在或已退出", { key: "memberNotFound" });
    }
    if (targetMembership.role === "owner") {
      throw new WorkspacePolicyError(
        "workspace:transfer",
        "请先转让工作空间后再移除成员",
        { key: "removeOwnerFirst" },
      );
    }
    if (
      actorRole === "admin" &&
      targetMembership.role === "admin" &&
      input.targetUserId !== input.actorId
    ) {
      throw new WorkspacePermissionError("workspace:remove_member");
    }

    await clearWorkspaceMemberProjectState(tx, {
      workspaceId: input.workspaceId,
      userId: input.targetUserId,
      actorId: input.actorId,
    });
    await deleteMembership(tx, input.workspaceId, input.targetUserId);
  };

  return isTransactionClient(client) ? run(client) : client.transaction(run);
}

export interface LeaveWorkspaceInput {
  workspaceId: string;
  actorId: string;
}

/**
 * 主动退出工作空间：admin/member/guest 可操作，owner 须先转让或解散。
 *
 * 语义与 removeMember 一致：删除本人成员关系（级联清除游客白名单）并在同一事务内
 * 清空本工作空间内其任务责任人、项目成员关系与项目负责人（任务本身保留）。
 */
export async function leaveWorkspace(
  input: LeaveWorkspaceInput,
  client: DbClient = db,
): Promise<void> {
  const run = async (tx: DbClient): Promise<void> => {
    const actorMembership = await getMembership(input.workspaceId, input.actorId, tx);

    if (actorMembership?.role === "owner") {
      throw new WorkspacePolicyError(
        "workspace:leave",
        "请先转让工作空间或解散工作空间",
        { key: "leaveOwnerFirst" },
      );
    }
    assertCan(actorMembership?.role ?? null, "workspace:leave");

    await clearWorkspaceMemberProjectState(tx, {
      workspaceId: input.workspaceId,
      userId: input.actorId,
      actorId: input.actorId,
    });
    await deleteMembership(tx, input.workspaceId, input.actorId);
  };

  return isTransactionClient(client) ? run(client) : client.transaction(run);
}
