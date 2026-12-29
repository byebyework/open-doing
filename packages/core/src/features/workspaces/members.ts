import { and, eq, inArray } from "drizzle-orm";
import type { WorkspaceRole } from "@open-doing/types";

import { isUuid } from "../../lib/task-fields";
import { db, type DbClient } from "../../server/db/client";
import {
  projectMembers,
  projects,
  tasks,
  workspaceGuestProjects,
  workspaceMemberships,
  workspaces,
} from "../../server/db/schema";
import {
  recordProjectActivity,
  recordRefsDiffActivity,
  resolveUserRefs,
} from "../projects/activities";

import { assertCan, canManageRoleChange, getMembership, WorkspacePermissionError } from "./permissions";
import { WorkspaceError, isTransactionClient } from "./service";

/** 可被邀请 / 审批 / 改角色任命的角色（owner 只能经转让获得）。 */
export function isAssignableWorkspaceRole(
  role: unknown,
): role is Exclude<WorkspaceRole, "owner"> {
  return role === "admin" || role === "member" || role === "guest";
}

/** 归一化项目 id 列表：剔除空值/非字符串并去重（保留输入顺序）。 */
export function normalizeProjectIds(projectIds: unknown): string[] {
  if (!Array.isArray(projectIds)) return [];
  const seen = new Set<string>();
  const result: string[] = [];
  for (const value of projectIds) {
    if (typeof value !== "string") continue;
    const id = value.trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  return result;
}

/**
 * 校验游客项目白名单：非空、合法 uuid、全部属于该工作空间。
 * 返回归一化后的项目 id（去重、保留输入顺序）。
 */
export async function validateGuestProjectIds(
  workspaceId: string,
  projectIds: unknown,
  client: DbClient,
): Promise<string[]> {
  const ids = normalizeProjectIds(projectIds);
  if (ids.length === 0) {
    throw new WorkspaceError("VALIDATION", "游客必须选择至少一个项目", "projectIds", {
      key: "guestProjectsRequired",
    });
  }
  if (!ids.every(isUuid)) {
    throw new WorkspaceError("VALIDATION", "所选项目不属于该工作空间", "projectIds", {
      key: "guestProjectsInvalid",
    });
  }

  const rows = await client
    .select({ id: projects.id })
    .from(projects)
    .where(and(eq(projects.workspaceId, workspaceId), inArray(projects.id, ids)));
  if (rows.length !== ids.length) {
    throw new WorkspaceError("VALIDATION", "所选项目不属于该工作空间", "projectIds", {
      key: "guestProjectsInvalid",
    });
  }

  return ids;
}

/** 用给定项目 id 整体替换某条成员关系的游客项目白名单。 */
export async function replaceGuestProjects(
  tx: DbClient,
  membershipId: string,
  projectIds: readonly string[],
): Promise<void> {
  await tx
    .delete(workspaceGuestProjects)
    .where(eq(workspaceGuestProjects.membershipId, membershipId));
  if (projectIds.length === 0) return;

  await tx.insert(workspaceGuestProjects).values(
    projectIds.map((projectId) => ({ membershipId, projectId })),
  );
}

/**
 * 清空成员在本工作空间的项目参与状态（移除 / 退出 / 降级为 guest 共用）：
 * - 置空其在本工作空间所有任务（含零散任务）的 `assignee_id`；
 * - 删除其在本工作空间项目中的 `project_members` 行；
 * - 置空其担任负责人的本工作空间项目 `lead_id`；
 * - 对受影响项目补写 members / lead 活动（快照在清理前读取）。
 *
 * 调用方负责事务边界；工作空间外的项目与任务不受影响。
 */
export async function clearWorkspaceMemberProjectState(
  tx: DbClient,
  input: { workspaceId: string; userId: string; actorId: string },
): Promise<void> {
  const workspaceProjectIds = tx
    .select({ id: projects.id })
    .from(projects)
    .where(eq(projects.workspaceId, input.workspaceId));

  const memberProjectRows = await tx
    .select({ projectId: projectMembers.projectId })
    .from(projectMembers)
    .where(
      and(
        eq(projectMembers.userId, input.userId),
        inArray(projectMembers.projectId, workspaceProjectIds),
      ),
    );
  const leadProjectRows = await tx
    .select({ projectId: projects.id })
    .from(projects)
    .where(and(eq(projects.workspaceId, input.workspaceId), eq(projects.leadId, input.userId)));

  const affectedIds = [
    ...new Set([
      ...memberProjectRows.map((row) => row.projectId),
      ...leadProjectRows.map((row) => row.projectId),
    ]),
  ];
  const leadProjectIdSet = new Set(leadProjectRows.map((row) => row.projectId));

  const beforeMemberIdsByProject = new Map<string, string[]>();
  if (affectedIds.length > 0) {
    const memberRows = await tx
      .select()
      .from(projectMembers)
      .where(inArray(projectMembers.projectId, affectedIds));
    for (const row of memberRows) {
      const list = beforeMemberIdsByProject.get(row.projectId) ?? [];
      list.push(row.userId);
      beforeMemberIdsByProject.set(row.projectId, list);
    }
  }

  await tx
    .update(tasks)
    .set({ assigneeId: null })
    .where(
      and(eq(tasks.workspaceId, input.workspaceId), eq(tasks.assigneeId, input.userId)),
    );

  await tx
    .delete(projectMembers)
    .where(
      and(
        eq(projectMembers.userId, input.userId),
        inArray(projectMembers.projectId, workspaceProjectIds),
      ),
    );

  await tx
    .update(projects)
    .set({ leadId: null })
    .where(and(eq(projects.workspaceId, input.workspaceId), eq(projects.leadId, input.userId)));

  for (const projectId of affectedIds) {
    const beforeIds = beforeMemberIdsByProject.get(projectId) ?? [];
    await recordRefsDiffActivity(
      {
        projectId,
        actorId: input.actorId,
        type: "members",
        fromIds: beforeIds,
        toIds: beforeIds.filter((id) => id !== input.userId),
        resolve: resolveUserRefs,
      },
      tx,
    );
    if (leadProjectIdSet.has(projectId)) {
      const [ref] = await resolveUserRefs([input.userId], tx);
      await recordProjectActivity(
        {
          projectId,
          actorId: input.actorId,
          type: "lead",
          payload: { kind: "scalar", from: ref?.name ?? null, to: null },
        },
        tx,
      );
    }
  }
}

export interface ChangeMemberRoleInput {
  workspaceId: string;
  actorId: string;
  userId: string;
  role: WorkspaceRole;
  projectIds?: string[];
}

/**
 * 修改成员角色（设计 §2.1 角色任命边界）。
 *
 * - 用 `canManageRoleChange` 判定：owner 仅可经转让任命；admin 只能调整
 *   member / guest，不能改 owner / 其他 admin；
 * - 目标为 guest 时必须选择属于本工作空间的项目，并清空其任务指派、
 *   项目成员关系与项目负责人；
 * - 从 guest 升级为 member/admin 时删除其游客项目白名单；
 * - 事务内对工作空间行加 `FOR UPDATE` 锁（与 transferWorkspace 一致），
 *   避免并发角色变更 / 转让交错。
 */
export async function changeMemberRole(
  input: ChangeMemberRoleInput,
  client: DbClient = db,
): Promise<void> {
  const role = input?.role;
  if (role !== "owner" && role !== "admin" && role !== "member" && role !== "guest") {
    throw new WorkspaceError("VALIDATION", "无效的角色", "role", { key: "roleInvalid" });
  }

  const run = async (tx: DbClient): Promise<void> => {
    const [workspace] = await tx
      .select()
      .from(workspaces)
      .where(eq(workspaces.id, input.workspaceId))
      .limit(1)
      .for("update");
    if (!workspace) {
      throw new WorkspaceError("NOT_FOUND", "工作空间不存在", "form", {
        key: "workspaceMissing",
      });
    }

    const actorMembership = await getMembership(input.workspaceId, input.actorId, tx);
    assertCan(actorMembership?.role ?? null, "workspace:change_role");

    const targetMembership = await getMembership(input.workspaceId, input.userId, tx);
    if (!targetMembership) {
      throw new WorkspaceError("NOT_FOUND", "成员不存在或已退出", "form", {
        key: "memberNotFound",
      });
    }

    if (!canManageRoleChange(actorMembership!.role, targetMembership.role, role)) {
      throw new WorkspacePermissionError("workspace:change_role");
    }

    const nextProjectIds =
      role === "guest"
        ? await validateGuestProjectIds(input.workspaceId, input.projectIds, tx)
        : [];

    await tx
      .update(workspaceMemberships)
      .set({ role })
      .where(
        and(
          eq(workspaceMemberships.workspaceId, input.workspaceId),
          eq(workspaceMemberships.userId, input.userId),
        ),
      );

    if (role === "guest") {
      if (targetMembership.role !== "guest") {
        await clearWorkspaceMemberProjectState(tx, {
          workspaceId: input.workspaceId,
          userId: input.userId,
          actorId: input.actorId,
        });
      }
      await replaceGuestProjects(tx, targetMembership.id, nextProjectIds);
    } else {
      await tx
        .delete(workspaceGuestProjects)
        .where(eq(workspaceGuestProjects.membershipId, targetMembership.id));
    }
  };

  return isTransactionClient(client) ? run(client) : client.transaction(run);
}
