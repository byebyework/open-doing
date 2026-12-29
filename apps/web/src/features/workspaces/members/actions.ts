"use server";

import { revalidatePath } from "next/cache";
import type { WorkspaceRole } from "@open-doing/types";

import type { ActionResult } from "@/features/auth/actions";
import { getCurrentUser } from "@/features/auth/session";
import {
  WorkspacePermissionError,
  getMembership,
} from "@open-doing/core/features/workspaces/permissions";
import {
  WorkspaceError,
  dissolveWorkspace,
  getWorkspaceBySlug,
  transferWorkspace,
} from "@open-doing/core/features/workspaces/service";
import { changeMemberRole } from "@open-doing/core/features/workspaces/members";

import { MemberError, WorkspacePolicyError, leaveWorkspace, removeMember } from "./service";
import { standardFailuresForRequest } from "@/lib/action-failure";

/**
 * 领域错误 -> 字段错误；未知错误只返回通用提示，避免泄露内部信息。
 *
 * MemberError / WorkspacePolicyError / WorkspaceError 携带 i18n 通道时按请求
 * 语言翻译（落对应字段）；否则回退 message（zh 兜底）。
 * `fallbackKey` 是 `teams` 命名空间的兜底文案 key。
 */
async function toFailure(
  error: unknown,
  fallbackKey:
    | "removeFailed"
    | "leaveFailed"
    | "transferFailed"
    | "dissolveFailed"
    | "roleChangeFailed",
): Promise<{ ok: false; errors: Record<string, string> }> {
  if (error instanceof MemberError) {
    if (error.i18n) {
      const failures = await standardFailuresForRequest();
      return {
        ok: false,
        errors: {
          [error.field]: failures.custom(`teams.${error.i18n.key}`, error.i18n.params)
            .errors.form!,
        },
      };
    }
    return { ok: false, errors: { [error.field]: error.message } };
  }
  // WorkspacePolicyError 先于 WorkspacePermissionError 判定：策略文案走 i18n 通道。
  if (error instanceof WorkspacePolicyError) {
    if (error.i18n) {
      const failures = await standardFailuresForRequest();
      return {
        ok: false,
        errors: {
          form: failures.custom(`teams.${error.i18n.key}`, error.i18n.params).errors.form!,
        },
      };
    }
    return { ok: false, errors: { form: error.message } };
  }
  if (error instanceof WorkspaceError) {
    if (error.i18n) {
      const failures = await standardFailuresForRequest();
      return {
        ok: false,
        errors: {
          [error.field]: failures.custom(`teams.${error.i18n.key}`, error.i18n.params)
            .errors.form!,
        },
      };
    }
    return { ok: false, errors: { [error.field]: error.message } };
  }
  if (error instanceof WorkspacePermissionError) {
    return (await standardFailuresForRequest()).forbidden();
  }

  console.error("[workspaces/members] Server Action 执行失败", error);
  return (await standardFailuresForRequest()).custom(`teams.${fallbackKey}`);
}

/**
 * slug -> 工作空间；不存在或调用者不是成员统一返回同一文案，
 * 不泄露工作空间是否存在。
 */
async function resolveWorkspaceForActor(workspaceSlug: string, actorId: string) {
  const workspace = await getWorkspaceBySlug(workspaceSlug);
  if (!workspace) return null;

  const membership = await getMembership(workspace.id, actorId);
  if (!membership) return null;

  return workspace;
}

/** 移除工作空间成员（owner/admin）。 */
export async function removeMemberAction(input: {
  workspaceSlug: string;
  targetUserId: string;
}): Promise<ActionResult<null>> {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return (await standardFailuresForRequest()).notLoggedIn();
    }

    const workspace = await resolveWorkspaceForActor(input.workspaceSlug, user.id);
    if (!workspace) {
      return (await standardFailuresForRequest()).custom("teams.teamNotFoundOrForbidden");
    }

    await removeMember({
      workspaceId: workspace.id,
      targetUserId: input.targetUserId,
      actorId: user.id,
    });

    revalidatePath("/", "layout");
    return { ok: true, data: null };
  } catch (error) {
    return toFailure(error, "removeFailed");
  }
}

/** 主动退出工作空间（admin/member/guest；owner 须先转让或解散）。 */
export async function leaveWorkspaceAction(input: {
  workspaceSlug: string;
}): Promise<ActionResult<null>> {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return (await standardFailuresForRequest()).notLoggedIn();
    }

    const workspace = await resolveWorkspaceForActor(input.workspaceSlug, user.id);
    if (!workspace) {
      return (await standardFailuresForRequest()).custom("teams.teamNotFoundOrForbidden");
    }

    await leaveWorkspace({ workspaceId: workspace.id, actorId: user.id });

    revalidatePath("/", "layout");
    return { ok: true, data: null };
  } catch (error) {
    return toFailure(error, "leaveFailed");
  }
}

/** 转让工作空间所有权（仅 owner）。 */
export async function transferWorkspaceAction(input: {
  workspaceSlug: string;
  targetUserId: string;
}): Promise<ActionResult<null>> {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return (await standardFailuresForRequest()).notLoggedIn();
    }

    const workspace = await resolveWorkspaceForActor(input.workspaceSlug, user.id);
    if (!workspace) {
      return (await standardFailuresForRequest()).custom("teams.teamNotFoundOrForbidden");
    }

    await transferWorkspace({
      workspaceId: workspace.id,
      targetUserId: input.targetUserId,
      actorId: user.id,
    });

    revalidatePath("/", "layout");
    return { ok: true, data: null };
  } catch (error) {
    return toFailure(error, "transferFailed");
  }
}

/** 解散工作空间（仅 owner）；成功后由 UI 负责跳转，本 action 只返回 ok。 */
export async function dissolveWorkspaceAction(input: {
  workspaceSlug: string;
}): Promise<ActionResult<null>> {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return (await standardFailuresForRequest()).notLoggedIn();
    }

    const workspace = await resolveWorkspaceForActor(input.workspaceSlug, user.id);
    if (!workspace) {
      return (await standardFailuresForRequest()).custom("teams.teamNotFoundOrForbidden");
    }

    await dissolveWorkspace({ workspaceId: workspace.id, actorId: user.id });

    revalidatePath("/", "layout");
    return { ok: true, data: null };
  } catch (error) {
    return toFailure(error, "dissolveFailed");
  }
}

/** 修改成员角色（owner/admin；受角色任命边界约束）。 */
export async function changeMemberRoleAction(input: {
  workspaceSlug: string;
  userId: string;
  role: WorkspaceRole;
  projectIds?: string[];
}): Promise<ActionResult<null>> {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return (await standardFailuresForRequest()).notLoggedIn();
    }

    const workspace = await resolveWorkspaceForActor(input.workspaceSlug, user.id);
    if (!workspace) {
      return (await standardFailuresForRequest()).custom("teams.teamNotFoundOrForbidden");
    }

    await changeMemberRole({
      workspaceId: workspace.id,
      actorId: user.id,
      userId: input.userId,
      role: input.role,
      projectIds: input.projectIds,
    });

    revalidatePath("/", "layout");
    return { ok: true, data: null };
  } catch (error) {
    return toFailure(error, "roleChangeFailed");
  }
}
