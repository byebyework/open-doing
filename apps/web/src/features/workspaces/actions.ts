"use server";

import type { Workspace } from "@open-doing/types";

import { getCurrentUser } from "@/features/auth/session";
import type { ActionResult } from "@/features/auth/actions";
import { WorkspacePermissionError } from "@open-doing/core/features/workspaces/permissions";

import {
  WorkspaceError,
  createWorkspace,
  renameWorkspace,
  updateWorkspacePrefix,
  type CreateWorkspaceInput,
} from "@open-doing/core/features/workspaces/service";
import { standardFailuresForRequest } from "@/lib/action-failure";

export type { CreateWorkspaceInput } from "@open-doing/core/features/workspaces/service";

/**
 * 领域错误 -> 字段错误；未知错误只返回通用提示，避免泄露内部信息。
 *
 * WorkspaceError 携带 i18n 通道时按请求语言翻译（落对应字段）；否则回退
 * message（zh 兜底）。`fallbackKey` 是 `teams` 命名空间的兜底文案 key。
 */
async function toFailure(
  error: unknown,
  fallbackKey: "createFailed" | "renameFailed" | "prefixUpdateFailed",
): Promise<{ ok: false; errors: Record<string, string> }> {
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

  console.error("[workspaces] Server Action 执行失败", error);
  return (await standardFailuresForRequest()).custom(`teams.${fallbackKey}`);
}

/** 创建工作空间：成功后创建者即为 owner。 */
export async function createWorkspaceAction(
  input: CreateWorkspaceInput,
): Promise<ActionResult<Workspace>> {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return (await standardFailuresForRequest()).notLoggedIn();
    }

    const workspace = await createWorkspace(input, user.id);
    return { ok: true, data: workspace };
  } catch (error) {
    return toFailure(error, "createFailed");
  }
}

/** 修改工作空间名称（owner/admin）；slug 保持不变。 */
export async function renameWorkspaceAction(input: {
  workspaceId: string;
  name: string;
}): Promise<ActionResult<Workspace>> {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return (await standardFailuresForRequest()).notLoggedIn();
    }

    const workspace = await renameWorkspace({
      workspaceId: input.workspaceId,
      actorId: user.id,
      name: input.name,
    });
    return { ok: true, data: workspace };
  } catch (error) {
    return toFailure(error, "renameFailed");
  }
}

/** 修改工作空间前缀（owner/admin）；任务编号展示随之变化。 */
export async function updateWorkspacePrefixAction(input: {
  workspaceId: string;
  prefix: string;
}): Promise<ActionResult<Workspace>> {
  try {
    const user = await getCurrentUser();
    if (!user) {
      return (await standardFailuresForRequest()).notLoggedIn();
    }

    const workspace = await updateWorkspacePrefix({
      workspaceId: input.workspaceId,
      actorId: user.id,
      prefix: input.prefix,
    });
    return { ok: true, data: workspace };
  } catch (error) {
    return toFailure(error, "prefixUpdateFailed");
  }
}
