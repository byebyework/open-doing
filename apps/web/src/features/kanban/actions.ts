"use server";

import type { ActionResult } from "@/features/auth/actions";
import { getCurrentUser } from "@/features/auth/session";
import {
  getOlderDoneWorkspaceTasks,
  type KanbanCardItem,
} from "@open-doing/core/features/kanban/service";
import { getWorkspaceProjectBySlug } from "@open-doing/core/features/projects/service";
import { getMembership } from "@open-doing/core/features/workspaces/permissions";
import { getWorkspaceBySlug } from "@open-doing/core/features/workspaces/service";
import { todayInShanghai } from "@open-doing/core/lib/today";
import { standardFailuresForRequest } from "@/lib/action-failure";

/** 展开取数入参；筛选字段均可选，未知 / 他人的 slug 忽略（回退全部）。 */
type OlderDoneTasksInput = {
  workspaceSlug: string;
  projectSlug?: string;
  unassignedOnly?: boolean;
};

type Failure = Extract<ActionResult<never>, { ok: false }>;

/**
 * 工作空间不存在与非成员共用同一文案：不区分「无此工作空间」与「无权查看」，
 * 避免通过错误信息探测工作空间 slug 是否存在。
 */
/** 未知错误只返回通用提示，避免泄露内部信息（与其它 feature 的 action 一致）。 */
async function toFailure(error: unknown): Promise<Failure> {
  console.error("[kanban] Server Action 执行失败", error);
  return (await standardFailuresForRequest()).unexpected();
}

/**
 * 看板「查看更早的已完成」展开取数：返回 7 天窗口外、按 completed_at 降序的 done 卡。
 *
 * - 未登录 / 工作空间不存在 / 非成员一律返回
 *   `{ ok:false, errors:{ form: errors.workspaceForbidden } }`——Server Action 里
 *   `notFound()` 不可用，也不泄露工作空间是否存在；
 * - `today` 在 action 内由 `todayInShanghai()` 计算，日期口径单一来源；
 * - `projectSlug` 在此解析为 projectId：走 `getWorkspaceProjectBySlug`
 *   （非成员 / 不存在 → null）。解析失败一律忽略筛选（与页面回退语义一致），不报错。
 */
export async function getOlderDoneTasksAction(
  input: OlderDoneTasksInput,
): Promise<ActionResult<KanbanCardItem[]>> {
  // Server Action 入参在传输层可被篡改（null / 缺字段），先做窄化守卫，
  // 避免下方解引用抛出未捕获 TypeError；文案与授权失败区分开。
  if (!input || typeof input.workspaceSlug !== "string" || !input.workspaceSlug) {
    return (await standardFailuresForRequest()).unexpected();
  }

  const user = await getCurrentUser();
  if (!user) {
    return (await standardFailuresForRequest()).custom("errors.workspaceForbidden");
  }

  try {
    const workspace = await getWorkspaceBySlug(input.workspaceSlug);
    if (!workspace) {
      return (await standardFailuresForRequest()).custom("errors.workspaceForbidden");
    }

    const membership = await getMembership(workspace.id, user.id);
    if (!membership) {
      return (await standardFailuresForRequest()).custom("errors.workspaceForbidden");
    }

    const project =
      typeof input.projectSlug === "string" && input.projectSlug
        ? await getWorkspaceProjectBySlug(workspace.id, input.projectSlug, user.id)
        : null;

    return {
      ok: true,
      data: await getOlderDoneWorkspaceTasks(workspace.id, user.id, todayInShanghai(), {
        projectId: project?.id,
        unassignedOnly: input.unassignedOnly === true,
      }),
    };
  } catch (error) {
    return toFailure(error);
  }
}
