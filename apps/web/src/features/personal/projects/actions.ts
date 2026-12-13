"use server";

import type {
  Project,
  ProjectDependencies,
  ProjectDependencyDirection,
  ProjectMilestone,
  ProjectStatus,
  TaskPriority,
} from "@open-doing/types";

import type { ActionResult } from "@/features/auth/actions";
import { getCurrentUser, requireUser } from "@/features/auth/session";
import { DomainError } from "@open-doing/core/lib/domain-error";

import type { ProjectMilestoneInput } from "@open-doing/core/features/projects/service";
import {
  addPersonalProjectDependency,
  addPersonalProjectMilestone,
  createPersonalProject,
  deletePersonalProject,
  deletePersonalProjects,
  deletePersonalProjectMilestone,
  listPersonalProjectMilestones,
  removePersonalProjectDependency,
  updatePersonalProject,
  updatePersonalProjectMilestone,
  updatePersonalProjectStatus,
  updatePersonalProjectsStatus,
} from "@open-doing/core/features/personal/projects/service";
import { standardFailuresForRequest } from "@/lib/action-failure";

type Failure = Extract<ActionResult<never>, { ok: false }>;

// WHY: 依赖校验由 @open-doing/core/features/projects/dependencies 抛出，文案键登记在
// projects 命名空间；其余个人项目领域键在 personal 命名空间。
const crossDomainKeys = new Set(["dependencyTargetInvalid", "dependencySelf", "dependencyCycle"]);

/**
 * 领域错误 -> 字段错误；未知错误只返回通用提示，避免泄露内部信息。
 *
 * 复用 auth 的 `ActionResult` 契约，个人空间所有 Server Action 返回值一致。
 */
async function toFailure(error: unknown): Promise<Failure> {
  if (error instanceof DomainError) {
    // 无 i18n 通道时回退 message（zh 兜底）。
    if (error.i18n) {
      const namespace = crossDomainKeys.has(error.i18n.key) ? "projects" : "personal";
      const failures = await standardFailuresForRequest();
      return {
        ok: false,
        errors: {
          [error.field ?? "form"]: failures
            .custom(`${namespace}.${error.i18n.key}`, error.i18n.params).errors.form!,
        },
      };
    }
    return { ok: false, errors: { [error.field ?? "form"]: error.message } };
  }

  console.error("[personal/projects] Server Action 执行失败", error);
  return (await standardFailuresForRequest()).unexpected();
}

/**
 * 创建个人项目。
 *
 * `requireUser()` 在 try 之外调用：未登录时 `redirect()` 抛出的
 * NEXT_REDIRECT 必须继续向上冒泡，不能被错误映射吞掉。
 */
export async function createPersonalProjectAction(input: {
  name: string;
  /** 一句话简述（≤100 字符）。 */
  summary?: string;
  description?: string;
  /** 项目状态；缺省 backlog。 */
  status?: ProjectStatus;
  /** 起止日期（`YYYY-MM-DD`，可空）。 */
  startDate?: string | null;
  endDate?: string | null;
  /** 项目优先级；缺省 medium。 */
  priority?: TaskPriority;
  /** 初始项目标签（全量覆写）。 */
  tagIds?: string[];
  /** 初始里程碑（随表单一次性提交）。 */
  milestones?: ProjectMilestoneInput[];
  /** 初始依赖（全量）。 */
  dependencies?: ProjectDependencies;
}): Promise<ActionResult<Project>> {
  const user = await requireUser();

  try {
    const project = await createPersonalProject(user.id, input);
    return { ok: true, data: project };
  } catch (error) {
    return toFailure(error);
  }
}

/** 更新个人项目（仅本人；slug 保持不变）。 */
export async function updatePersonalProjectAction(
  projectId: string,
  input: {
    name?: string;
    /** 一句话简述；`null`/空串清空。 */
    summary?: string;
    description?: string;
    /** 起止日期；`null` 清空。 */
    startDate?: string | null;
    endDate?: string | null;
    /** 项目优先级；未传保持不变。 */
    priority?: TaskPriority;
    /** 项目状态；未传保持不变。 */
    status?: ProjectStatus;
    /** 项目标签全量覆写；仅写 project_tags。 */
    tagIds?: string[];
    /** 依赖全量覆写；未传保持不变。 */
    dependencies?: ProjectDependencies;
  },
): Promise<ActionResult<Project>> {
  const user = await requireUser();

  try {
    const project = await updatePersonalProject(user.id, projectId, input);
    return { ok: true, data: project };
  } catch (error) {
    return toFailure(error);
  }
}

/** 删除个人项目（仅本人；项目内任务由数据库级联删除）。 */
/** 数据表批量更新个人项目状态（owner-only）。 */
export async function updatePersonalProjectsStatusAction(
  ids: string[],
  status: ProjectStatus,
): Promise<ActionResult<{ count: number }>> {
  const user = await requireUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  try {
    const count = await updatePersonalProjectsStatus(user.id, ids, status);
    return { ok: true, data: { count } };
  } catch (error) {
    return toFailure(error);
  }
}

/** 数据表批量删除个人项目。 */
export async function deletePersonalProjectsAction(
  ids: string[],
): Promise<ActionResult<{ count: number }>> {
  const user = await requireUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  try {
    const count = await deletePersonalProjects(user.id, ids);
    return { ok: true, data: { count } };
  } catch (error) {
    return toFailure(error);
  }
}

export async function deletePersonalProjectAction(
  projectId: string,
): Promise<ActionResult<true>> {
  const user = await requireUser();

  try {
    await deletePersonalProject(user.id, projectId);
    return { ok: true, data: true };
  } catch (error) {
    return toFailure(error);
  }
}

/** 新增个人项目里程碑（owner-only，服务层断言归属）。 */
export async function addPersonalProjectMilestoneAction(
  projectId: string,
  input: {
    name: string;
    description?: string;
    /** 时间节点（`YYYY-MM-DD`，可空）。 */
    dueDate?: string | null;
  },
): Promise<ActionResult<ProjectMilestone>> {
  const user = await requireUser();

  try {
    const milestone = await addPersonalProjectMilestone(user.id, projectId, input);
    return { ok: true, data: milestone };
  } catch (error) {
    return toFailure(error);
  }
}

/** 删除个人项目里程碑（owner-only，服务层断言归属）。 */
export async function deletePersonalProjectMilestoneAction(
  projectId: string,
  milestoneId: string,
): Promise<ActionResult<true>> {
  const user = await requireUser();

  try {
    await deletePersonalProjectMilestone(user.id, projectId, milestoneId);
    return { ok: true, data: true };
  } catch (error) {
    return toFailure(error);
  }
}

/** 列出个人项目里程碑（owner-only；drawer 打开时按需取数）。 */
export async function listPersonalProjectMilestonesAction(
  projectId: string,
): Promise<ActionResult<ProjectMilestone[]>> {
  const user = await requireUser();

  try {
    const milestones = await listPersonalProjectMilestones(user.id, projectId);
    return { ok: true, data: milestones };
  } catch (error) {
    return toFailure(error);
  }
}

/** 更新个人项目里程碑（owner-only，服务层断言归属）。 */
export async function updatePersonalProjectMilestoneAction(
  projectId: string,
  milestoneId: string,
  input: { name?: string; description?: string; dueDate?: string | null },
): Promise<ActionResult<ProjectMilestone>> {
  const user = await requireUser();

  try {
    const milestone = await updatePersonalProjectMilestone(user.id, projectId, milestoneId, input);
    return { ok: true, data: milestone };
  } catch (error) {
    return toFailure(error);
  }
}

/** 更新个人项目状态（owner-only）：就地改状态的专用写路径。 */
export async function updatePersonalProjectStatusAction(
  projectId: string,
  status: ProjectStatus,
): Promise<ActionResult<Project>> {
  const user = await requireUser();

  try {
    const project = await updatePersonalProjectStatus(user.id, projectId, status);
    return { ok: true, data: project };
  } catch (error) {
    return toFailure(error);
  }
}

/**
 * 即时新增一条依赖边（owner-only）。
 *
 * 即时保存路径用 `getCurrentUser` 返回 `notLoggedIn` 失败（调用方 toast 展示），
 * 不走 `requireUser` 的整页重定向。
 */
export async function addProjectDependencyAction(
  projectId: string,
  input: { direction: ProjectDependencyDirection; targetId: string },
): Promise<ActionResult<null>> {
  const user = await getCurrentUser();
  if (!user) {
    return (await standardFailuresForRequest()).notLoggedIn();
  }

  try {
    await addPersonalProjectDependency(user.id, projectId, input);
    return { ok: true, data: null };
  } catch (error) {
    return toFailure(error);
  }
}

/** 即时删除一条依赖边（owner-only）；边不存在则幂等成功。 */
export async function removeProjectDependencyAction(
  projectId: string,
  input: { direction: ProjectDependencyDirection; targetId: string },
): Promise<ActionResult<null>> {
  const user = await getCurrentUser();
  if (!user) {
    return (await standardFailuresForRequest()).notLoggedIn();
  }

  try {
    await removePersonalProjectDependency(user.id, projectId, input);
    return { ok: true, data: null };
  } catch (error) {
    return toFailure(error);
  }
}
