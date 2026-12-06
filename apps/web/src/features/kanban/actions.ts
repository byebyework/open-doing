"use server";

import type { ActionResult } from "@/features/auth/actions";
import { getCurrentUser, requireUser } from "@/features/auth/session";
import { getPersonalProjectBySlug } from "@open-doing/core/features/personal/projects/service";
import { listTeamProjects } from "@open-doing/core/features/projects/service";
import { getMembership } from "@open-doing/core/features/teams/permissions";
import { getTeamBySlug } from "@open-doing/core/features/teams/service";
import { todayInShanghai } from "@open-doing/core/lib/today";

import {
  getOlderDonePersonalTasks,
  getOlderDoneTeamTasks,
  type KanbanCardItem,
} from "@open-doing/core/features/kanban/service";
import { standardFailuresForRequest } from "@/lib/action-failure";

/** 展开取数入参；筛选字段均可选，未知 / 他人的 slug 忽略（回退全部）。 */
type OlderDoneTasksInput =
  | { spaceType: "personal"; projectSlug?: string }
  | {
      spaceType: "team";
      teamSlug: string;
      projectSlug?: string;
      unassignedOnly?: boolean;
    };

type Failure = Extract<ActionResult<never>, { ok: false }>;

/**
 * 团队不存在与非成员共用同一文案：不区分「无此团队」与「无权查看」，
 * 避免通过错误信息探测团队 slug 是否存在。
 */
/** 未知错误只返回通用提示，避免泄露内部信息（与其它 feature 的 action 一致）。 */
async function toFailure(error: unknown): Promise<Failure> {
  console.error("[kanban] Server Action 执行失败", error);
  return (await standardFailuresForRequest()).unexpected();
}

/**
 * 看板「查看更早的已完成」展开取数：返回 7 天窗口外、按 completed_at 降序的 done 卡。
 *
 * - personal 分支走 `requireUser()`（未登录重定向到 /login，与受保护页面同语义）；
 * - team 分支走 `getCurrentUser()`，未登录 / 团队不存在 / 非成员一律返回
 *   `{ ok:false, errors:{ form:"没有权限查看该团队" } }`——Server Action 里
 *   `notFound()` 不可用，也不泄露团队是否存在；
 * - `today` 在 action 内由 `todayInShanghai()` 计算，日期口径单一来源；
 * - `projectSlug` 在此解析为 projectId：个人项目走 `getPersonalProjectBySlug`
 *   （非本人 / 不存在 → null）；团队项目在 `listTeamProjects()` 中按 slug 匹配。
 *   解析失败一律忽略筛选（与页面回退语义一致），不报错。
 */
export async function getOlderDoneTasksAction(
  input: OlderDoneTasksInput,
): Promise<ActionResult<KanbanCardItem[]>> {
  // Server Action 入参在传输层可被篡改（null / 缺字段），先做窄化守卫，
  // 避免下方解引用抛出未捕获 TypeError；文案与授权失败区分开。
  if (!input || (input.spaceType !== "personal" && input.spaceType !== "team")) {
    return (await standardFailuresForRequest()).unexpected();
  }

  if (input.spaceType === "personal") {
    // requireUser() 在 try 之外：未登录时 redirect() 抛出的 NEXT_REDIRECT
    // 必须继续冒泡，不能被错误映射吞掉。
    const user = await requireUser();

    try {
      const project =
        typeof input.projectSlug === "string" && input.projectSlug
          ? await getPersonalProjectBySlug(user.id, input.projectSlug)
          : null;

      return {
        ok: true,
        data: await getOlderDonePersonalTasks(
          user.id,
          todayInShanghai(),
          project ? { projectId: project.id } : undefined,
        ),
      };
    } catch (error) {
      return toFailure(error);
    }
  }

  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).custom("errors.teamForbidden");

  try {
    const team = await getTeamBySlug(input.teamSlug);
    if (!team) return (await standardFailuresForRequest()).custom("errors.teamForbidden");

    const membership = await getMembership(team.id, user.id);
    if (!membership) return (await standardFailuresForRequest()).custom("errors.teamForbidden");

    const project =
      typeof input.projectSlug === "string" && input.projectSlug
        ? (await listTeamProjects(team.id)).find(
            (item) => item.slug === input.projectSlug,
          )
        : undefined;

    return {
      ok: true,
      data: await getOlderDoneTeamTasks(team.id, todayInShanghai(), {
        projectId: project?.id,
        unassignedOnly: input.unassignedOnly === true,
      }),
    };
  } catch (error) {
    return toFailure(error);
  }
}
