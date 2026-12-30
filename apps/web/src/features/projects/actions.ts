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
import { getCurrentUser } from "@/features/auth/session";
import { WorkspacePermissionError } from "@open-doing/core/features/workspaces/permissions";
import { DomainError } from "@open-doing/core/lib/domain-error";

import type { ProjectComment, ProjectMilestoneInput } from "@open-doing/core/features/projects/service";
import {
  addProjectComment,
  addProjectDependency,
  addProjectMilestone,
  createProject,
  deleteProject,
  deleteProjectComment,
  deleteProjects,
  deleteProjectMilestone,
  listProjectMilestones,
  removeProjectDependency,
  updateProject,
  updateProjectMilestone,
  updateProjectStatus,
  updateProjectsStatus,
} from "@open-doing/core/features/projects/service";
import { standardFailuresForRequest } from "@/lib/action-failure";

type Failure = Extract<ActionResult<never>, { ok: false }>;

/** 领域错误 -> 字段错误；未知错误只返回通用提示，避免泄露内部信息。 */
async function toFailure(error: unknown): Promise<Failure> {
  if (error instanceof DomainError) {
    // 项目领域文案在 projects 命名空间；无 i18n 通道时回退 message（zh 兜底）。
    if (error.i18n) {
      const failures = await standardFailuresForRequest();
      return {
        ok: false,
        errors: {
          [error.field ?? "form"]: failures
            .custom(`projects.${error.i18n.key}`, error.i18n.params).errors.form!,
        },
      };
    }
    return { ok: false, errors: { [error.field ?? "form"]: error.message } };
  }
  if (error instanceof WorkspacePermissionError) {
    return (await standardFailuresForRequest()).forbidden();
  }

  console.error("[projects] Server Action 执行失败", error);
  return (await standardFailuresForRequest()).unexpected();
}

/** 创建工作空间项目（仅 owner/admin，服务层再次校验）。 */
export async function createWorkspaceProjectAction(input: {
  workspaceId: string;
  name: string;
  /** 一句话简述（≤100 字符）。 */
  summary?: string;
  description?: string;
  /** 项目状态；缺省 backlog。 */
  status?: ProjectStatus;
  /** 负责人（工作空间成员）；缺省 null。 */
  leadId?: string | null;
  /** 初始成员（工作空间成员）。 */
  memberIds?: string[];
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
  const user = await getCurrentUser();
  if (!user) {
    return (await standardFailuresForRequest()).notLoggedIn();
  }

  try {
    const project = await createProject({ ...input, actorId: user.id });
    return { ok: true, data: project };
  } catch (error) {
    return toFailure(error);
  }
}

/** 修改工作空间项目（仅 owner/admin）；slug 不变。 */
export async function updateWorkspaceProjectAction(input: {
  workspaceId: string;
  projectId: string;
  name?: string;
  /** 一句话简述；`null`/空串清空。 */
  summary?: string;
  description?: string;
  /** 项目状态；未传保持不变。 */
  status?: ProjectStatus;
  /** 负责人；`null` 清空。 */
  leadId?: string | null;
  /** 项目成员全量覆写。 */
  memberIds?: string[];
  /** 起止日期；`null` 清空。 */
  startDate?: string | null;
  endDate?: string | null;
  /** 项目优先级；未传保持不变。 */
  priority?: TaskPriority;
  /** 项目标签全量覆写；仅写 project_tags。 */
  tagIds?: string[];
  /** 依赖全量覆写；未传保持不变。 */
  dependencies?: ProjectDependencies;
}): Promise<ActionResult<Project>> {
  const user = await getCurrentUser();
  if (!user) {
    return (await standardFailuresForRequest()).notLoggedIn();
  }

  try {
    const project = await updateProject({ ...input, actorId: user.id });
    return { ok: true, data: project };
  } catch (error) {
    return toFailure(error);
  }
}

/** 新增工作空间项目里程碑（仅 owner/admin，服务层再次校验）。 */
export async function addWorkspaceProjectMilestoneAction(input: {
  workspaceId: string;
  projectId: string;
  name: string;
  description?: string;
  /** 时间节点（`YYYY-MM-DD`，可空）。 */
  dueDate?: string | null;
}): Promise<ActionResult<ProjectMilestone>> {
  const user = await getCurrentUser();
  if (!user) {
    return (await standardFailuresForRequest()).notLoggedIn();
  }

  try {
    const milestone = await addProjectMilestone({ ...input, actorId: user.id });
    return { ok: true, data: milestone };
  } catch (error) {
    return toFailure(error);
  }
}

/** 删除工作空间项目里程碑（仅 owner/admin，服务层再次校验）。 */
export async function deleteWorkspaceProjectMilestoneAction(input: {
  workspaceId: string;
  projectId: string;
  milestoneId: string;
}): Promise<ActionResult<true>> {
  const user = await getCurrentUser();
  if (!user) {
    return (await standardFailuresForRequest()).notLoggedIn();
  }

  try {
    await deleteProjectMilestone({ ...input, actorId: user.id });
    return { ok: true, data: true };
  } catch (error) {
    return toFailure(error);
  }
}

/** 数据表批量更新工作空间项目状态（requireManageRole 在 service 事务内断言）。 */
export async function updateWorkspaceProjectsStatusAction(input: {
  workspaceId: string;
  ids: string[];
  status: ProjectStatus;
}): Promise<ActionResult<{ count: number }>> {
  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  try {
    const count = await updateProjectsStatus({
      workspaceId: input.workspaceId,
      actorId: user.id,
      ids: input.ids,
      status: input.status,
    });
    return { ok: true, data: { count } };
  } catch (error) {
    return toFailure(error);
  }
}

/** 数据表批量删除工作空间项目（级联任务/里程碑由 FK 承担）。 */
export async function deleteWorkspaceProjectsAction(input: {
  workspaceId: string;
  ids: string[];
}): Promise<ActionResult<{ count: number }>> {
  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  try {
    const count = await deleteProjects({
      workspaceId: input.workspaceId,
      actorId: user.id,
      ids: input.ids,
    });
    return { ok: true, data: { count } };
  } catch (error) {
    return toFailure(error);
  }
}

/** 删除工作空间项目（仅 owner/admin）；任务 / 子任务 / 评论 / 通知级联删除。 */
export async function deleteWorkspaceProjectAction(input: {
  workspaceId: string;
  projectId: string;
}): Promise<ActionResult<true>> {
  const user = await getCurrentUser();
  if (!user) {
    return (await standardFailuresForRequest()).notLoggedIn();
  }

  try {
    await deleteProject({ ...input, actorId: user.id });
    return { ok: true, data: true };
  } catch (error) {
    return toFailure(error);
  }
}

/** 新增项目评论（可见即可评：工作空间成员；服务层再次校验）。 */
export async function addProjectCommentAction(input: {
  projectId: string;
  content: string;
  /** 回复目标评论 id（单层楼中楼，服务层归并到根）。 */
  parentId?: string;
}): Promise<ActionResult<ProjectComment>> {
  const user = await getCurrentUser();
  if (!user) {
    return (await standardFailuresForRequest()).notLoggedIn();
  }

  try {
    const comment = await addProjectComment({ ...input, actorId: user.id });
    return { ok: true, data: comment };
  } catch (error) {
    return toFailure(error);
  }
}

/** 删除项目评论：仅作者本人；错 id / 非作者 → commentNotFound。 */
export async function deleteProjectCommentAction(input: {
  projectId: string;
  commentId: string;
}): Promise<ActionResult<true>> {
  const user = await getCurrentUser();
  if (!user) {
    return (await standardFailuresForRequest()).notLoggedIn();
  }

  try {
    await deleteProjectComment({ ...input, actorId: user.id });
    return { ok: true, data: true };
  } catch (error) {
    return toFailure(error);
  }
}

/** 列出工作空间项目里程碑（成员可见；drawer 打开时按需取数）。 */
export async function listWorkspaceProjectMilestonesAction(input: {
  workspaceId: string;
  projectId: string;
}): Promise<ActionResult<ProjectMilestone[]>> {
  const user = await getCurrentUser();
  if (!user) {
    return (await standardFailuresForRequest()).notLoggedIn();
  }

  try {
    const milestones = await listProjectMilestones(
      input.workspaceId,
      input.projectId,
      user.id,
    );
    return { ok: true, data: milestones };
  } catch (error) {
    return toFailure(error);
  }
}

/** 更新工作空间项目里程碑（仅 owner/admin，服务层再次校验）。 */
export async function updateWorkspaceProjectMilestoneAction(input: {
  workspaceId: string;
  projectId: string;
  milestoneId: string;
  name?: string;
  description?: string;
  /** 时间节点；空串清空。 */
  dueDate?: string | null;
}): Promise<ActionResult<ProjectMilestone>> {
  const user = await getCurrentUser();
  if (!user) {
    return (await standardFailuresForRequest()).notLoggedIn();
  }

  try {
    const milestone = await updateProjectMilestone({ ...input, actorId: user.id });
    return { ok: true, data: milestone };
  } catch (error) {
    return toFailure(error);
  }
}

/** 更新工作空间项目状态（owner/admin）：就地改状态的专用写路径。 */
export async function updateWorkspaceProjectStatusAction(input: {
  workspaceId: string;
  projectId: string;
  status: ProjectStatus;
}): Promise<ActionResult<Project>> {
  const user = await getCurrentUser();
  if (!user) {
    return (await standardFailuresForRequest()).notLoggedIn();
  }

  try {
    const project = await updateProjectStatus({ ...input, actorId: user.id });
    return { ok: true, data: project };
  } catch (error) {
    return toFailure(error);
  }
}

/** 即时新增一条依赖边（owner/admin，服务层再次校验）；已存在则幂等成功。 */
export async function addProjectDependencyAction(input: {
  workspaceId: string;
  projectId: string;
  direction: ProjectDependencyDirection;
  targetId: string;
}): Promise<ActionResult<null>> {
  const user = await getCurrentUser();
  if (!user) {
    return (await standardFailuresForRequest()).notLoggedIn();
  }

  try {
    await addProjectDependency({ ...input, actorId: user.id });
    return { ok: true, data: null };
  } catch (error) {
    return toFailure(error);
  }
}

/** 即时删除一条依赖边（owner/admin）；边不存在则幂等成功。 */
export async function removeProjectDependencyAction(input: {
  workspaceId: string;
  projectId: string;
  direction: ProjectDependencyDirection;
  targetId: string;
}): Promise<ActionResult<null>> {
  const user = await getCurrentUser();
  if (!user) {
    return (await standardFailuresForRequest()).notLoggedIn();
  }

  try {
    await removeProjectDependency({ ...input, actorId: user.id });
    return { ok: true, data: null };
  } catch (error) {
    return toFailure(error);
  }
}
