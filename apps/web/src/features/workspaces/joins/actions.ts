"use server";

import type { WorkspaceJoinRequest, WorkspaceRole } from "@open-doing/types";
import { revalidatePath } from "next/cache";

import type { ActionResult } from "@/features/auth/actions";
import { getCurrentUser } from "@/features/auth/session";
import { WorkspacePermissionError } from "@open-doing/core/features/workspaces/permissions";
import { WorkspaceError } from "@open-doing/core/features/workspaces/service";

import {
  JoinError,
  approveJoinRequest,
  cancelJoinRequest,
  createJoinRequest,
  declineJoinRequest,
  resetJoinCode,
  setJoinCodeEnabled,
} from "./service";
import { standardFailuresForRequest } from "@/lib/action-failure";

/**
 * 领域错误 -> 字段错误；未知错误只返回通用提示，避免泄露内部信息。
 *
 * JoinError / WorkspaceError 携带 i18n 通道时按请求语言翻译（field 为 "code"
 * 时落入群码字段，其余落对应字段 / 表单顶部）；否则回退 message（zh 兜底）。
 */
async function toFailure(
  error: unknown,
  fallbackKey:
    | "joinSubmitFailed"
    | "joinRespondFailed"
    | "joinCancelFailed"
    | "joinCodeResetFailed"
    | "joinCodeSaveFailed",
): Promise<{ ok: false; errors: Record<string, string> }> {
  if (error instanceof JoinError || error instanceof WorkspaceError) {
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

  console.error("[workspaces/joins] Server Action 执行失败", error);
  return (await standardFailuresForRequest()).custom(`teams.${fallbackKey}`);
}

/** 凭入群码发起加入申请（任何已登录用户）。 */
export async function createJoinRequestAction(input: {
  code: string;
}): Promise<ActionResult<WorkspaceJoinRequest>> {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return (await standardFailuresForRequest()).notLoggedIn();
    }

    const request = await createJoinRequest({ code: input.code, actorId: user.id });

    revalidatePath("/", "layout");
    return { ok: true, data: request };
  } catch (error) {
    return toFailure(error, "joinSubmitFailed");
  }
}

/** 审批通过加入申请（owner/admin；可指定角色与游客项目）。 */
export async function approveJoinRequestAction(input: {
  requestId: string;
  role?: WorkspaceRole;
  projectIds?: string[];
}): Promise<ActionResult<WorkspaceJoinRequest>> {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return (await standardFailuresForRequest()).notLoggedIn();
    }

    const request = await approveJoinRequest({
      requestId: input.requestId,
      actorId: user.id,
      role: input.role,
      projectIds: input.projectIds,
    });

    revalidatePath("/", "layout");
    return { ok: true, data: request };
  } catch (error) {
    return toFailure(error, "joinRespondFailed");
  }
}

/** 拒绝加入申请（owner/admin）。 */
export async function declineJoinRequestAction(input: {
  requestId: string;
}): Promise<ActionResult<WorkspaceJoinRequest>> {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return (await standardFailuresForRequest()).notLoggedIn();
    }

    const request = await declineJoinRequest({ requestId: input.requestId, actorId: user.id });

    revalidatePath("/", "layout");
    return { ok: true, data: request };
  } catch (error) {
    return toFailure(error, "joinRespondFailed");
  }
}

/** 申请人撤回自己的待处理申请。 */
export async function cancelJoinRequestAction(input: {
  requestId: string;
}): Promise<ActionResult<WorkspaceJoinRequest>> {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return (await standardFailuresForRequest()).notLoggedIn();
    }

    const request = await cancelJoinRequest({ requestId: input.requestId, actorId: user.id });

    revalidatePath("/", "layout");
    return { ok: true, data: request };
  } catch (error) {
    return toFailure(error, "joinCancelFailed");
  }
}

/** 重置入群码（owner/admin）；旧码立即失效。 */
export async function resetJoinCodeAction(input: {
  workspaceId: string;
}): Promise<ActionResult<{ joinCode: string }>> {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return (await standardFailuresForRequest()).notLoggedIn();
    }

    const joinCode = await resetJoinCode({ workspaceId: input.workspaceId, actorId: user.id });

    revalidatePath("/", "layout");
    return { ok: true, data: { joinCode } };
  } catch (error) {
    return toFailure(error, "joinCodeResetFailed");
  }
}

/** 开关凭码加入（owner/admin）。 */
export async function setJoinCodeEnabledAction(input: {
  workspaceId: string;
  enabled: boolean;
}): Promise<ActionResult<{ joinCodeEnabled: boolean }>> {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return (await standardFailuresForRequest()).notLoggedIn();
    }

    await setJoinCodeEnabled({
      workspaceId: input.workspaceId,
      actorId: user.id,
      enabled: input.enabled,
    });

    revalidatePath("/", "layout");
    return { ok: true, data: { joinCodeEnabled: input.enabled } };
  } catch (error) {
    return toFailure(error, "joinCodeSaveFailed");
  }
}
