import type {
  Project,
  ProjectDependencies,
  ProjectDependencyDirection,
  ProjectMemberRef,
  ProjectMilestone,
  ProjectStats,
  ProjectStatus,
  TaskPriority,
  TaskStatus,
} from "@open-doing/types";
import {
  averageProjectProgress,
  getTaskProgress,
  isDueSoon,
  isOverdue,
  PROJECT_STATUSES,
  TASK_PRIORITIES,
} from "@open-doing/types";
import { and, asc, desc, eq, inArray, notInArray, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";

import { DomainError } from "../../lib/domain-error";
import { generateUniqueSlug } from "../../lib/slug";
import { isUuid, validateCommentContent } from "../../lib/task-fields";
import { todayInShanghai } from "../../lib/today";
import type { DbClient } from "../../server/db/client";
import { db } from "../../server/db/client";
import { documents, projectComments, projectMembers, projectMilestones, projectTags, projects, subtasks, tasks, users, workspaces } from "../../server/db/schema";
import { assertCan, canAccessProject, getGuestProjectIds, getMembership, WorkspacePermissionError, type WorkspaceRole } from "../workspaces/permissions";
import { assertTagsAreProjectTags, assertTagsBelongToSpace, getTagsByIds, tagsByProjectId } from "../tags/service";

import {
  recordProjectActivity,
  recordProjectScalarDiffActivity,
  recordRefsDiffActivity,
  resolveTagRefs,
  resolveUserRefs,
} from "./activities";
import {
  addProjectDependency as addDependencyEdge,
  removeProjectDependency as removeDependencyEdge,
  syncProjectDependencies,
} from "./dependencies";

// 限长常量唯一来源：features/projects/constants.ts（客户端安全）。
// 服务端校验器仍在本模块（server-only），常量经重导出兼容既有引用。
import {
  MILESTONE_DESCRIPTION_MAX_LENGTH,
  MILESTONE_NAME_MAX_LENGTH,
  PROJECT_DESCRIPTION_MAX_LENGTH,
  PROJECT_NAME_MAX_LENGTH,
  PROJECT_SUMMARY_MAX_LENGTH,
} from "./constants";

export {
  MILESTONE_DESCRIPTION_MAX_LENGTH,
  MILESTONE_NAME_MAX_LENGTH,
  PROJECT_DESCRIPTION_MAX_LENGTH,
  PROJECT_NAME_MAX_LENGTH,
  PROJECT_SUMMARY_MAX_LENGTH,
} from "./constants";

type ProjectRow = typeof projects.$inferSelect;
type MilestoneRow = typeof projectMilestones.$inferSelect;

// diff 落动态的共享助手（团队 / 个人 service 同用）见 ./activities.ts。

/** 数据库行 -> 可跨边界传递的领域 Project（时间统一为 ISO 字符串）。 */
function toProject(row: ProjectRow, tags?: Project["tags"]): Project {
  return {
    id: row.id,
    workspaceId: row.workspaceId,
    name: row.name,
    slug: row.slug,
    status: row.status,
    leadId: row.leadId,
    summary: row.summary ?? undefined,
    description: row.description ?? undefined,
    startDate: row.startDate ?? undefined,
    endDate: row.endDate ?? undefined,
    priority: row.priority,
    tags,
    createdAt: row.createdAt.toISOString(),
  };
}

/** 里程碑数据库行 -> 领域 ProjectMilestone（时间统一为 ISO 字符串）。 */
function toMilestone(row: MilestoneRow): ProjectMilestone {
  return {
    id: row.id,
    projectId: row.projectId,
    name: row.name,
    description: row.description ?? undefined,
    dueDate: row.dueDate ?? undefined,
    createdAt: row.createdAt.toISOString(),
  };
}

/**
 * 状态归一：undefined 回落 "backlog"；非法值抛 DomainError
 * （field "status"，key "statusInvalid"）。团队/个人服务共用。
 */
export function normalizeProjectStatus(value?: ProjectStatus): ProjectStatus {
  if (value === undefined) return "backlog";
  if (!PROJECT_STATUSES.includes(value)) {
    throw new DomainError("状态取值非法", "status", { key: "statusInvalid" });
  }
  return value;
}

/** 可担任项目成员 / 负责人的角色（guest 只读，不参与项目协作）。 */
function isAssignableProjectMember(role: WorkspaceRole): boolean {
  return role === "owner" || role === "admin" || role === "member";
}

/** 批量断言 user 均为工作空间成员（guest 除外）；首个非法抛 DomainError(field "members")。 */
async function assertWorkspaceMembers(
  workspaceId: string,
  userIds: readonly string[],
  client: DbClient,
): Promise<void> {
  for (const userId of userIds) {
    const membership = await getMembership(workspaceId, userId, client);
    if (!membership || !isAssignableProjectMember(membership.role)) {
      throw new DomainError("成员必须是工作空间成员", "members", { key: "memberNotInTeam" });
    }
  }
}

/** 断言单个负责人为工作空间成员（guest 除外）；非法抛 DomainError(field "leadId")。 */
async function assertWorkspaceLead(
  workspaceId: string,
  leadId: string,
  client: DbClient,
): Promise<void> {
  const membership = await getMembership(workspaceId, leadId, client);
  if (!membership || !isAssignableProjectMember(membership.role)) {
    throw new DomainError("负责人必须是工作空间成员", "leadId", { key: "leadNotMember" });
  }
}

/** 项目成员全量覆写（事务；空数组清空）。 */
async function applyProjectMembers(
  projectId: string,
  memberIds: string[],
  client: DbClient,
): Promise<void> {
  await client.transaction(async (tx) => {
    await tx.delete(projectMembers).where(eq(projectMembers.projectId, projectId));
    if (memberIds.length > 0) {
      await tx
        .insert(projectMembers)
        .values(memberIds.map((userId) => ({ projectId, userId })))
        .onConflictDoNothing();
    }
  });
}

/**
 * 优先级归一：undefined 回落 "medium"；非法值抛 DomainError
 * （field "priority"，key "priorityInvalid"）。团队/个人服务共用。
 */
export function normalizePriority(value?: TaskPriority): TaskPriority {
  if (value === undefined) return "medium";
  if (!TASK_PRIORITIES.includes(value)) {
    throw new DomainError("优先级取值非法", "priority", { key: "priorityInvalid" });
  }
  return value;
}

/** 里程碑表单入参（创建时随表单一次性提交）。 */
export interface ProjectMilestoneInput {
  name: string;
  description?: string;
  dueDate?: string | null;
}

/**
 * 里程碑入参校验（共享校验器，个人侧复用）：名称必填 ≤50 字，描述 ≤200 字，
 * dueDate 空串归 null；非法抛 DomainError（field "milestones"，projects ns）。
 */
export function normalizeMilestoneInputs(
  inputs?: ProjectMilestoneInput[],
): { name: string; description: string | null; dueDate: string | null }[] {
  if (!inputs?.length) return [];

  return inputs.map((input) => {
    const name = typeof input?.name === "string" ? input.name.trim() : "";
    if (!name) {
      throw new DomainError("请输入里程碑名称", "milestones", { key: "milestoneNameRequired" });
    }
    if (name.length > MILESTONE_NAME_MAX_LENGTH) {
      throw new DomainError(
        `里程碑名称不能超过 ${MILESTONE_NAME_MAX_LENGTH} 个字符`,
        "milestones",
        { key: "milestoneNameTooLong", params: { max: MILESTONE_NAME_MAX_LENGTH } },
      );
    }

    const description = typeof input?.description === "string" ? input.description.trim() : "";
    if (description.length > MILESTONE_DESCRIPTION_MAX_LENGTH) {
      throw new DomainError(
        `里程碑描述不能超过 ${MILESTONE_DESCRIPTION_MAX_LENGTH} 个字符`,
        "milestones",
        { key: "milestoneDescriptionTooLong", params: { max: MILESTONE_DESCRIPTION_MAX_LENGTH } },
      );
    }

    return {
      name,
      description: description || null,
      dueDate: input?.dueDate ? input.dueDate : null,
    };
  });
}

function validateName(value: unknown): string {
  const name = typeof value === "string" ? value.trim() : "";

  if (!name) {
    throw new DomainError("请输入项目名称", "name", { key: "nameRequired" });
  }
  if (name.length > PROJECT_NAME_MAX_LENGTH) {
    throw new DomainError(
      `项目名称不能超过 ${PROJECT_NAME_MAX_LENGTH} 个字符`,
      "name",
      { key: "nameTooLong", params: { max: PROJECT_NAME_MAX_LENGTH } },
    );
  }

  return name;
}

/** 描述清空统一存 null，读取时映射为 undefined。 */
function validateDescription(value: unknown): string | null {
  if (typeof value !== "string") return null;

  const description = value.trim();
  if (!description) return null;
  if (description.length > PROJECT_DESCRIPTION_MAX_LENGTH) {
    throw new DomainError(
      `描述不能超过 ${PROJECT_DESCRIPTION_MAX_LENGTH} 个字符`,
      "description",
      { key: "descriptionTooLong", params: { max: PROJECT_DESCRIPTION_MAX_LENGTH } },
    );
  }

  return description;
}

/** 一句话简述清空统一存 null；≤100 字符（Linear 式标题下一行）。 */
function validateSummary(value: unknown): string | null {
  if (typeof value !== "string") return null;

  const summary = value.trim();
  if (!summary) return null;
  if (summary.length > PROJECT_SUMMARY_MAX_LENGTH) {
    throw new DomainError(
      `简述不能超过 ${PROJECT_SUMMARY_MAX_LENGTH} 个字符`,
      "summary",
      { key: "summaryTooLong", params: { max: PROJECT_SUMMARY_MAX_LENGTH } },
    );
  }

  return summary;
}

/**
 * 断言操作者可在该工作空间管理项目（owner/admin）。
 *
 * 非成员、member 与 guest 统一抛 `WorkspacePermissionError`（可映射 403），
 * 不向调用方区分「工作空间不存在」与「无权限」。
 */
async function requireManageRole(
  workspaceId: string,
  actorId: string,
  client: DbClient,
): Promise<void> {
  const membership = await getMembership(workspaceId, actorId, client);
  assertCan(membership?.role ?? null, "workspace:manage_projects");
}

interface ViewerAccess {
  role: WorkspaceRole;
  guestProjectIds: string[];
}

/** 查询查看者的工作空间访问上下文；非成员返回 null。 */
async function getViewerAccess(
  workspaceId: string,
  viewerId: string,
  client: DbClient,
): Promise<ViewerAccess | null> {
  const membership = await getMembership(workspaceId, viewerId, client);
  if (!membership) return null;
  if (membership.role !== "guest") {
    return { role: membership.role, guestProjectIds: [] };
  }
  return {
    role: membership.role,
    guestProjectIds: await getGuestProjectIds(workspaceId, viewerId, client),
  };
}

/** 起止日期对校验：都非空时 end >= start；非法抛 DomainError（projects ns）。 */
function assertProjectDateRange(
  startDate: string | null,
  endDate: string | null,
): void {
  if (startDate && endDate && endDate < startDate) {
    throw new DomainError("结束日期不能早于开始日期", "endDate", {
      key: "projectDateRange",
    });
  }
}

/** 项目可见性谓词：owner/admin/member 全量，guest 仅白名单项目。 */
function visibleProjectPredicate(access: ViewerAccess) {
  return access.role === "guest"
    ? inArray(projects.id, access.guestProjectIds)
    : undefined;
}

/** 列出某工作空间内当前用户可见的项目，按创建时间升序。 */
export async function listWorkspaceProjects(
  workspaceId: string,
  viewerId: string,
  client: DbClient = db,
): Promise<Project[]> {
  const access = await getViewerAccess(workspaceId, viewerId, client);
  if (!access) return [];
  if (access.role === "guest" && access.guestProjectIds.length === 0) return [];

  const rows = await client
    .select()
    .from(projects)
    .where(and(eq(projects.workspaceId, workspaceId), visibleProjectPredicate(access)))
    .orderBy(asc(projects.createdAt));

  return rows.map((row) => toProject(row));
}

/**
 * 列出某工作空间内当前用户可见的项目，按最近活动时间降序。
 *
 * 活动时间 = 项目内任务的最大 `updated_at`；没有任务时回落到项目创建时间。
 * 活动时间相同再按创建时间降序（日历 / 任务表单 / 看板的历史口径）。
 */
export async function listWorkspaceProjectsByActivity(
  workspaceId: string,
  viewerId: string,
  client: DbClient = db,
): Promise<Project[]> {
  const access = await getViewerAccess(workspaceId, viewerId, client);
  if (!access) return [];
  if (access.role === "guest" && access.guestProjectIds.length === 0) return [];

  const lastActivityAt = sql<Date>`COALESCE(
    (SELECT max(${tasks.updatedAt}) FROM ${tasks} WHERE ${tasks.projectId} = ${projects.id}),
    ${projects.createdAt}
  )`;

  const rows = await client
    .select()
    .from(projects)
    .where(and(eq(projects.workspaceId, workspaceId), visibleProjectPredicate(access)))
    .orderBy(desc(lastActivityAt), desc(projects.createdAt));

  return rows.map((row) => toProject(row));
}

/**
 * 批量列出多个工作空间内当前用户可见的项目（侧栏 / 文档选择器一次取齐）。
 *
 * 可见性：每个工作空间按成员关系解析；owner/admin/member 可见全部项目，
 * guest 仅白名单项目，非成员不返回。传空数组直接返回空，避免无意义的 `IN ()`。
 */
export async function listProjectsForWorkspaces(
  workspaceIds: string[],
  viewerId: string,
  client: DbClient = db,
): Promise<Project[]> {
  if (workspaceIds.length === 0) return [];

  const memberWorkspaceIds: string[] = [];
  const guestProjectIds: string[] = [];
  for (const workspaceId of new Set(workspaceIds)) {
    const membership = await getMembership(workspaceId, viewerId, client);
    if (!membership) continue;
    if (membership.role === "guest") {
      guestProjectIds.push(...(await getGuestProjectIds(workspaceId, viewerId, client)));
    } else {
      memberWorkspaceIds.push(workspaceId);
    }
  }

  const predicates = [];
  if (memberWorkspaceIds.length > 0) {
    predicates.push(inArray(projects.workspaceId, memberWorkspaceIds));
  }
  if (guestProjectIds.length > 0) {
    predicates.push(inArray(projects.id, guestProjectIds));
  }
  if (predicates.length === 0) return [];

  const rows = await client
    .select()
    .from(projects)
    .where(or(...predicates))
    .orderBy(asc(projects.createdAt));

  return rows.map((row) => toProject(row));
}

/**
 * 按 slug 读取某工作空间内当前用户可见的项目。
 *
 * 工作空间不匹配、无成员关系、guest 非白名单或 slug 不存在均返回 null，
 * 避免泄露项目是否存在。
 */
export async function getWorkspaceProjectBySlug(
  workspaceId: string,
  slug: string,
  viewerId: string,
  client: DbClient = db,
): Promise<Project | null> {
  const access = await getViewerAccess(workspaceId, viewerId, client);
  if (!access) return null;

  const [row] = await client
    .select()
    .from(projects)
    .where(and(eq(projects.workspaceId, workspaceId), eq(projects.slug, slug)))
    .limit(1);

  if (!row) return null;
  if (!canAccessProject(access.role, access.guestProjectIds, row.id)) return null;
  // 详情页属性行依赖 tags；成员由页面层 listProjectMembers 装载。
  const tagsMap = await tagsByProjectId([row.id], client);
  return toProject(row, tagsMap.get(row.id) ?? []);
}

/**
 * 创建工作空间项目（仅 owner/admin）。
 *
 * slug 由名称 ASCII 化生成，查重范围限定为 `workspace_id`；
 * 纯中文名回退为 `project`，重名追加 `-2`…。
 */
export async function createProject(
  input: {
    workspaceId: string;
    actorId: string;
    name: string;
    /** 一句话简述（≤100 字符）。 */
    summary?: string;
    description?: string;
    /** 起止日期（`YYYY-MM-DD`，可空）；end >= start 由服务层校验。 */
    startDate?: string | null;
    endDate?: string | null;
    /** 项目优先级；缺省 medium。 */
    priority?: TaskPriority;
    /** 项目状态；缺省 backlog。 */
    status?: ProjectStatus;
    /** 负责人（工作空间成员）；缺省 null。设负责人自动并入成员。 */
    leadId?: string | null;
    /** 初始成员（工作空间成员，全量覆写语义）。 */
    memberIds?: string[];
    /** 初始项目标签（全量覆写语义；仅写 project_tags）。 */
    tagIds?: string[];
    /** 初始里程碑（创建弹窗随表单一次性提交）。 */
    milestones?: ProjectMilestoneInput[];
    /** 初始依赖（全量；校验失败回滚整个创建事务）。 */
    dependencies?: ProjectDependencies;
  },
  client: DbClient = db,
): Promise<Project> {
  const name = validateName(input?.name);
  const summary = validateSummary(input?.summary);
  const description = validateDescription(input?.description);
  const startDate = input?.startDate ?? null;
  const endDate = input?.endDate ?? null;
  assertProjectDateRange(startDate, endDate);
  const priority = normalizePriority(input?.priority);
  const status = normalizeProjectStatus(input?.status);
  const milestones = normalizeMilestoneInputs(input?.milestones);

  await requireManageRole(input.workspaceId, input.actorId, client);

  const leadId = input?.leadId ?? null;
  if (leadId) await assertWorkspaceLead(input.workspaceId, leadId, client);
  // lead 自动并入成员
  const memberIds = leadId
    ? Array.from(new Set([leadId, ...(input?.memberIds ?? [])]))
    : (input?.memberIds ?? []);
  await assertWorkspaceMembers(input.workspaceId, memberIds, client);

  const slug = await generateUniqueSlug(name, async (candidate) => {
    const [existing] = await client
      .select({ id: projects.id })
      .from(projects)
      .where(and(eq(projects.workspaceId, input.workspaceId), eq(projects.slug, candidate)))
      .limit(1);
    return Boolean(existing);
  });

  // 项目行、初始里程碑、初始标签收进同一事务：任一失败整体回滚。
  const row = await client.transaction(async (tx) => {
    const [inserted] = await tx
      .insert(projects)
      .values({ workspaceId: input.workspaceId, name, slug, summary, description, startDate, endDate, priority, status, leadId })
      .returning();

    if (milestones.length > 0) {
      await tx.insert(projectMilestones).values(
        milestones.map((milestone) => ({
          projectId: inserted!.id,
          name: milestone.name,
          description: milestone.description,
          dueDate: milestone.dueDate,
        })),
      );
    }

    if (input.tagIds?.length) {
      await applyProjectTags(
        { workspaceId: input.workspaceId, projectId: inserted!.id, actorId: input.actorId, tagIds: Array.from(new Set(input.tagIds)) },
        tx,
      );
    }

    if (memberIds.length > 0) {
      await tx
        .insert(projectMembers)
        .values(memberIds.map((userId) => ({ projectId: inserted!.id, userId })))
        .onConflictDoNothing();
    }

    await recordProjectActivity(
      { projectId: inserted!.id, actorId: input.actorId, type: "created" },
      tx,
    );

    if (input.dependencies) {
      await syncProjectDependencies(
        {
          scope: { workspaceId: input.workspaceId },
          projectId: inserted!.id,
          actorId: input.actorId,
          blocking: input.dependencies.blocking,
          blockedBy: input.dependencies.blockedBy,
        },
        tx,
      );
    }

    return inserted!;
  });

  const tagsMap = await tagsByProjectId([row.id], client);
  return toProject(row, tagsMap.get(row.id) ?? []);
}

/** 读取工作空间项目行（内部使用）；工作空间不匹配 / 不存在返回 undefined。 */
async function findWorkspaceProjectRow(
  workspaceId: string,
  projectId: string,
  client: DbClient,
): Promise<ProjectRow | undefined> {
  const [row] = await client
    .select()
    .from(projects)
    .where(and(eq(projects.id, projectId), eq(projects.workspaceId, workspaceId)))
    .limit(1);

  return row;
}

/**
 * 更新团队项目（仅 owner/admin）。
 *
 * 未传的字段保持不变，**slug 始终不随名称变化**；传入空描述会清空描述。
 */
export async function updateProject(
  input: {
    workspaceId: string;
    projectId: string;
    actorId: string;
    name?: string;
    /** 一句话简述；`null`/空串清空，未传保持不变。 */
    summary?: string;
    description?: string;
    /** 起止日期；`null` 清空，未传保持不变。 */
    startDate?: string | null;
    endDate?: string | null;
    /** 项目优先级；未传保持不变。 */
    priority?: TaskPriority;
    /** 项目状态；未传保持不变。 */
    status?: ProjectStatus;
    /** 负责人；`null` 显式清空，未传保持不变。 */
    leadId?: string | null;
    /** 项目成员全量覆写；未传保持不变。 */
    memberIds?: string[];
    /** 项目标签全量覆写；仅写 project_tags，不动 projects 行。 */
    tagIds?: string[];
    /** 依赖全量覆写；未传保持不变。 */
    dependencies?: ProjectDependencies;
  },
  client: DbClient = db,
): Promise<Project> {
  await requireManageRole(input.workspaceId, input.actorId, client);

  const existing = await findWorkspaceProjectRow(input.workspaceId, input.projectId, client);
  if (!existing) {
    throw new DomainError("项目不存在或无权访问", undefined, { key: "projectNotFound" });
  }

  // 活动 diff 的 before 快照：仅在对应字段被传入时读取（未传入即无 diff）。
  const beforeMemberIds =
    input?.memberIds !== undefined
      ? (
          await client
            .select({ userId: projectMembers.userId })
            .from(projectMembers)
            .where(eq(projectMembers.projectId, input.projectId))
        ).map((r) => r.userId)
      : null;
  const beforeTagIds =
    input?.tagIds !== undefined
      ? (await tagsByProjectId([input.projectId], client)).get(input.projectId)?.map((tag) => tag.id) ?? []
      : null;

  const changes: Partial<
    Pick<
      ProjectRow,
      | "name"
      | "summary"
      | "description"
      | "startDate"
      | "endDate"
      | "priority"
      | "status"
      | "leadId"
    >
  > = {};

  if (input?.name !== undefined) {
    changes.name = validateName(input.name);
  }
  if (input?.summary !== undefined) {
    changes.summary = validateSummary(input.summary);
  }
  if (input?.description !== undefined) {
    changes.description = validateDescription(input.description);
  }
  if (input?.startDate !== undefined) {
    changes.startDate = input.startDate;
  }
  if (input?.endDate !== undefined) {
    changes.endDate = input.endDate;
  }
  // 显式字段赋值（禁止整对象 spread 装载走私）：未传的 priority 不进 changes。
  if (input?.priority !== undefined) {
    changes.priority = normalizePriority(input.priority);
  }
  if (input?.status !== undefined) {
    changes.status = normalizeProjectStatus(input.status);
  }
  // 与新值组合出最终日期对再校验（允许先改一端；显式 null 是"清空"，
  // 必须按新值参与校验，否则清空一端会被旧值误判为区间倒挂）。
  assertProjectDateRange(
    changes.startDate !== undefined ? changes.startDate : (existing.startDate ?? null),
    changes.endDate !== undefined ? changes.endDate : (existing.endDate ?? null),
  );

  // lead / members 校验与计算（Review Focus #1/#2）
  if (input?.leadId !== undefined && input.leadId !== null) {
    await assertWorkspaceLead(input.workspaceId, input.leadId, client);
  }
  if (input?.memberIds !== undefined) {
    await assertWorkspaceMembers(input.workspaceId, input.memberIds, client);
  }
  // members 全量覆写（lead 自动并入）；随后覆写不含现 lead → leadId 置 null。
  // 显式 leadId: null 是清空负责人，不得被 memberIds 分支吞掉（此前 effectiveLead
  // 为 null 时 if 短路，leadId 列保持原值，UI 取消负责人静默失效）。
  if (input?.memberIds !== undefined) {
    const finalMembers = input.leadId
      ? Array.from(new Set([input.leadId, ...input.memberIds]))
      : Array.from(new Set(input.memberIds));
    await applyProjectMembers(input.projectId, finalMembers, client);
    if (input.leadId === null) {
      changes.leadId = null;
    } else if (input.leadId !== undefined) {
      // 显式指定新 lead（编辑弹窗全量提交 leadId + memberIds）：leadId 必须落库，
      // 否则弹窗改负责人被静默丢弃。
      changes.leadId = input.leadId;
    } else {
      const effectiveLead = existing.leadId;
      if (effectiveLead && !finalMembers.includes(effectiveLead)) {
        changes.leadId = null;
      }
    }
  } else if (input?.leadId !== undefined) {
    if (input.leadId === null) {
      changes.leadId = null;
    } else {
      changes.leadId = input.leadId;
      const current = await client
        .select({ userId: projectMembers.userId })
        .from(projectMembers)
        .where(eq(projectMembers.projectId, input.projectId));
      await applyProjectMembers(input.projectId, Array.from(new Set([input.leadId, ...current.map((r) => r.userId)])), client);
    }
  }

  if (Object.keys(changes).length === 0) {
    // 仅打标 / 仅改成员（无标量字段变更）：只写 project_tags，不触碰 projects 行。
    if (input.tagIds !== undefined) {
      await applyProjectTags(
        { workspaceId: input.workspaceId, projectId: input.projectId, actorId: input.actorId, tagIds: Array.from(new Set(input.tagIds)) },
        client,
      );
    }
    // 标量与 lead 未变；成员 / 标签集合仍可能变化，各落一条 refs 快照行。
    if (beforeMemberIds !== null && input.memberIds !== undefined) {
      await recordRefsDiffActivity(
        {
          projectId: input.projectId,
          actorId: input.actorId,
          type: "members",
          fromIds: beforeMemberIds,
          toIds: input.memberIds,
          resolve: resolveUserRefs,
        },
        client,
      );
    }
    if (beforeTagIds !== null && input.tagIds !== undefined) {
      await recordRefsDiffActivity(
        {
          projectId: input.projectId,
          actorId: input.actorId,
          type: "tags",
          fromIds: beforeTagIds,
          toIds: Array.from(new Set(input.tagIds)),
          resolve: resolveTagRefs,
        },
        client,
      );
    }
    if (input.dependencies !== undefined) {
      await syncProjectDependencies(
        {
          scope: { workspaceId: input.workspaceId },
          projectId: input.projectId,
          actorId: input.actorId,
          blocking: input.dependencies.blocking,
          blockedBy: input.dependencies.blockedBy,
        },
        client,
      );
    }
    const tagsMap = await tagsByProjectId([existing.id], client);
    return toProject(existing, tagsMap.get(existing.id) ?? []);
  }

  const [row] = await client
    .update(projects)
    .set(changes)
    .where(and(eq(projects.id, input.projectId), eq(projects.workspaceId, input.workspaceId)))
    .returning();

  if (!row) {
    throw new DomainError("项目不存在或无权访问", undefined, { key: "projectNotFound" });
  }

  if (input.tagIds !== undefined) {
    await applyProjectTags(
      { workspaceId: input.workspaceId, projectId: input.projectId, actorId: input.actorId, tagIds: Array.from(new Set(input.tagIds)) },
      client,
    );
  }

  // 字段级活动：标量 + lead 按 row diff；成员 / 标签按 before 快照集合 diff。
  await recordProjectScalarDiffActivity(
    { projectId: row.id, actorId: input.actorId, existing, row },
    client,
  );
  if (beforeMemberIds !== null && input.memberIds !== undefined) {
    await recordRefsDiffActivity(
      {
        projectId: row.id,
        actorId: input.actorId,
        type: "members",
        fromIds: beforeMemberIds,
        toIds: input.memberIds,
        resolve: resolveUserRefs,
      },
      client,
    );
  }
  if (beforeTagIds !== null && input.tagIds !== undefined) {
    await recordRefsDiffActivity(
      {
        projectId: row.id,
        actorId: input.actorId,
        type: "tags",
        fromIds: beforeTagIds,
        toIds: Array.from(new Set(input.tagIds)),
        resolve: resolveTagRefs,
      },
      client,
    );
  }
  if (input.dependencies !== undefined) {
    await syncProjectDependencies(
      {
        scope: { workspaceId: input.workspaceId },
        projectId: row.id,
        actorId: input.actorId,
        blocking: input.dependencies.blocking,
        blockedBy: input.dependencies.blockedBy,
      },
      client,
    );
  }

  const tagsMap = await tagsByProjectId([row.id], client);
  return toProject(row, tagsMap.get(row.id) ?? []);
}

/** 项目评论（跨边界的领域模型；时间统一为 ISO 字符串）。 */
export interface ProjectComment {
  id: string;
  projectId: string;
  authorId: string;
  authorName: string;
  content: string;
  createdAt: string;
}

/**
 * 项目可见性断言：工作空间成员可见；guest 仅白名单项目；
 * 失败一律 projectNotFound（与页面 404 同口径，不泄露存在性）。
 */
async function requireVisibleProject(
  projectId: string,
  actorId: string,
  client: DbClient,
): Promise<{ row: ProjectRow; role: WorkspaceRole }> {
  if (!isUuid(projectId)) {
    throw new DomainError("项目不存在或无权访问", undefined, { key: "projectNotFound" });
  }
  const [row] = await client
    .select()
    .from(projects)
    .where(eq(projects.id, projectId))
    .limit(1);
  if (!row) {
    throw new DomainError("项目不存在或无权访问", undefined, { key: "projectNotFound" });
  }
  const access = await getViewerAccess(row.workspaceId, actorId, client);
  if (!access || !canAccessProject(access.role, access.guestProjectIds, row.id)) {
    throw new DomainError("项目不存在或无权访问", undefined, { key: "projectNotFound" });
  }
  return { row, role: access.role };
}

/** guest 只读：项目评论等互动仅 owner/admin/member 可写。 */
function assertCanInteractWithProject(role: WorkspaceRole): void {
  if (role === "guest") {
    throw new WorkspacePermissionError("workspace:manage_projects");
  }
}

/** 新增项目评论：可见即可评（成员 / owner），内容复用任务评论校验器。 */
export async function addProjectComment(
  input: {
    projectId: string;
    actorId: string;
    content: string;
    /** 回复目标评论；必须属同一项目，回复的回复归并到其根（单层）。 */
    parentId?: string | null;
  },
  client: DbClient = db,
): Promise<ProjectComment> {
  const { row: project, role } = await requireVisibleProject(input.projectId, input.actorId, client);
  assertCanInteractWithProject(role);
  const content = validateCommentContent(input.content);

  let parentId: string | null = null;
  if (input.parentId) {
    if (!isUuid(input.parentId)) {
      throw new DomainError("评论不存在或无权删除", undefined, { key: "commentNotFound" });
    }
    const [parent] = await client
      .select()
      .from(projectComments)
      .where(
        and(
          eq(projectComments.id, input.parentId),
          eq(projectComments.projectId, project.id),
        ),
      )
      .limit(1);
    if (!parent) {
      throw new DomainError("评论不存在或无权删除", undefined, { key: "commentNotFound" });
    }
    parentId = parent.parentId ?? parent.id;
  }

  const [row] = await client
    .insert(projectComments)
    .values({ projectId: project.id, authorId: input.actorId, content, parentId })
    .returning();
  if (!row) {
    throw new DomainError("评论创建失败，请稍后重试", undefined, { key: "commentCreateFailed" });
  }

  const [author] = await resolveUserRefs([input.actorId], client);
  return {
    id: row.id,
    projectId: row.projectId,
    authorId: row.authorId,
    authorName: author?.name ?? "",
    content: row.content,
    createdAt: row.createdAt.toISOString(),
  };
}

/** 删除项目评论：仅作者本人（管理员也不行，与任务评论同口径）。 */
export async function deleteProjectComment(
  input: { projectId: string; actorId: string; commentId: string },
  client: DbClient = db,
): Promise<void> {
  const { role } = await requireVisibleProject(input.projectId, input.actorId, client);
  assertCanInteractWithProject(role);

  if (!isUuid(input.commentId)) {
    throw new DomainError("评论不存在或无权删除", undefined, { key: "commentNotFound" });
  }
  const [row] = await client
    .delete(projectComments)
    .where(
      and(
        eq(projectComments.id, input.commentId),
        eq(projectComments.projectId, input.projectId),
        eq(projectComments.authorId, input.actorId),
      ),
    )
    .returning({ id: projectComments.id });
  if (!row) {
    throw new DomainError("评论不存在或无权删除", undefined, { key: "commentNotFound" });
  }
}

/**
 * 删除项目前把 project-location 文档降级为 workspace location。
 *
 * WHY: `documents_location_project_check` 要求 location_type='project'
 * ⟺ location_project_id 非空，而外键 `ON DELETE SET NULL` 会在删除项目
 * 的级联 UPDATE 上触发 CHECK 校验直接让 DELETE 失败；先显式落回 workspace
 * location（行保留 workspace_id），项目才能删除且文档保持工作空间可见。
 */
async function demoteProjectLocatedDocuments(
  projectIds: string[],
  client: DbClient,
): Promise<void> {
  await client
    .update(documents)
    .set({ locationType: "workspace", locationProjectId: null })
    .where(inArray(documents.locationProjectId, projectIds));
}

/**
 * 删除团队项目（仅 owner/admin）。
 *
 * 硬删除；任务 / 子任务 / 评论 / 相关通知由数据库外键级联兜底。
 */
export async function deleteProject(
  input: { workspaceId: string; projectId: string; actorId: string },
  client: DbClient = db,
): Promise<void> {
  await requireManageRole(input.workspaceId, input.actorId, client);
  await requireWorkspaceProjectRow(input.workspaceId, input.projectId, client);

  await demoteProjectLocatedDocuments([input.projectId], client);

  const [row] = await client
    .delete(projects)
    .where(and(eq(projects.id, input.projectId), eq(projects.workspaceId, input.workspaceId)))
    .returning({ id: projects.id });

  if (!row) {
    throw new DomainError("项目不存在或无权访问", undefined, { key: "projectNotFound" });
  }
}

/**
 * 更新团队项目状态（仅 owner/admin）：状态专用写路径（就地改），
 * 不经过完整 update，避免字段走私；只写 status 列。
 */
export async function updateProjectStatus(
  input: { workspaceId: string; projectId: string; actorId: string; status: ProjectStatus },
  client: DbClient = db,
): Promise<Project> {
  await requireManageRole(input.workspaceId, input.actorId, client);
  const project = await requireWorkspaceProjectRow(input.workspaceId, input.projectId, client);
  const status = normalizeProjectStatus(input.status);

  const [row] = await client
    .update(projects)
    .set({ status })
    .where(and(eq(projects.id, project.id), eq(projects.workspaceId, input.workspaceId)))
    .returning();

  if (project.status !== status) {
    await recordProjectActivity(
      {
        projectId: project.id,
        actorId: input.actorId,
        type: "status",
        payload: { kind: "scalar", from: project.status, to: status },
      },
      client,
    );
  }

  return toProject(row!);
}

/**
 * 即时新增一条依赖边（owner/admin）：先 `requireManageRole` 与项目归属，
 * 再委托 `dependencies.ts` 核心（权限不进核心，避免与本文件循环依赖）。
 */
export async function addProjectDependency(
  input: {
    workspaceId: string;
    projectId: string;
    actorId: string;
    direction: ProjectDependencyDirection;
    targetId: string;
  },
  client: DbClient = db,
): Promise<void> {
  await requireManageRole(input.workspaceId, input.actorId, client);
  await requireWorkspaceProjectRow(input.workspaceId, input.projectId, client);

  await addDependencyEdge(
    {
      scope: { workspaceId: input.workspaceId },
      projectId: input.projectId,
      actorId: input.actorId,
      direction: input.direction,
      targetId: input.targetId,
    },
    client,
  );
}

/** 即时删除一条依赖边（owner/admin）；边不存在时幂等成功。 */
export async function removeProjectDependency(
  input: {
    workspaceId: string;
    projectId: string;
    actorId: string;
    direction: ProjectDependencyDirection;
    targetId: string;
  },
  client: DbClient = db,
): Promise<void> {
  await requireManageRole(input.workspaceId, input.actorId, client);
  await requireWorkspaceProjectRow(input.workspaceId, input.projectId, client);

  await removeDependencyEdge(
    {
      projectId: input.projectId,
      actorId: input.actorId,
      direction: input.direction,
      targetId: input.targetId,
    },
    client,
  );
}

/** 项目列表项:项目 + 聚合统计 + 里程碑计数(空间级「项目」列表页)。 */
export interface ProjectListItem {
  project: Project;
  stats: ProjectStats;
  milestoneCount: number;
}

/** 读取团队项目行（供里程碑函数复用）；团队不匹配 / 不存在抛 projectNotFound。 */
async function requireWorkspaceProjectRow(
  workspaceId: string,
  projectId: string,
  client: DbClient,
): Promise<ProjectRow> {
  const row = await findWorkspaceProjectRow(workspaceId, projectId, client);
  if (!row) {
    throw new DomainError("项目不存在或无权访问", undefined, { key: "projectNotFound" });
  }
  return row;
}

/**
 * 新增团队项目里程碑（owner/admin）。名称/描述校验复用共享校验器
 * （field "milestones"）；dueDate 可空（表单侧必填，服务层容错）。
 */
export async function addProjectMilestone(
  input: {
    workspaceId: string;
    projectId: string;
    actorId: string;
    name: string;
    description?: string;
    dueDate?: string | null;
  },
  client: DbClient = db,
): Promise<ProjectMilestone> {
  await requireManageRole(input.workspaceId, input.actorId, client);
  const project = await requireWorkspaceProjectRow(input.workspaceId, input.projectId, client);
  const [milestone] = normalizeMilestoneInputs([input]);

  const [row] = await client
    .insert(projectMilestones)
    .values({
      projectId: project.id,
      name: milestone!.name,
      description: milestone!.description,
      dueDate: milestone!.dueDate,
    })
    .returning();

  await recordProjectActivity(
    {
      projectId: project.id,
      actorId: input.actorId,
      type: "milestone_added",
      payload: { kind: "milestone_added", name: row!.name, dueDate: row!.dueDate },
    },
    client,
  );

  return toMilestone(row!);
}

/** 删除团队项目里程碑（owner/admin）；milestoneId 不属于该项目 → milestoneNotFound。 */
export async function deleteProjectMilestone(
  input: { workspaceId: string; projectId: string; milestoneId: string; actorId: string },
  client: DbClient = db,
): Promise<void> {
  await requireManageRole(input.workspaceId, input.actorId, client);
  await requireWorkspaceProjectRow(input.workspaceId, input.projectId, client);

  const [row] = await client
    .delete(projectMilestones)
    .where(
      and(
        eq(projectMilestones.id, input.milestoneId),
        eq(projectMilestones.projectId, input.projectId),
      ),
    )
    .returning();

  if (!row) {
    throw new DomainError("里程碑不存在或无权访问", "milestones", { key: "milestoneNotFound" });
  }

  await recordProjectActivity(
    {
      projectId: input.projectId,
      actorId: input.actorId,
      type: "milestone_removed",
      payload: { kind: "milestone_removed", name: row.name },
    },
    client,
  );
}

/**
 * 里程碑单字段校验（部分更新用：仅校验传入字段，name 不强制）。
 * 团队/个人服务共用；返回值仅含传入字段。
 */
export function validateMilestoneFields(input: {
  name?: string;
  description?: string;
  dueDate?: string | null;
}): { name?: string; description?: string | null; dueDate?: string | null } {
  const changes: { name?: string; description?: string | null; dueDate?: string | null } = {};

  if (input?.name !== undefined) {
    const name = typeof input.name === "string" ? input.name.trim() : "";
    if (!name) {
      throw new DomainError("请输入里程碑名称", "milestones", { key: "milestoneNameRequired" });
    }
    if (name.length > MILESTONE_NAME_MAX_LENGTH) {
      throw new DomainError(
        `里程碑名称不能超过 ${MILESTONE_NAME_MAX_LENGTH} 个字符`,
        "milestones",
        { key: "milestoneNameTooLong", params: { max: MILESTONE_NAME_MAX_LENGTH } },
      );
    }
    changes.name = name;
  }
  if (input?.description !== undefined) {
    const description = typeof input.description === "string" ? input.description.trim() : "";
    if (description.length > MILESTONE_DESCRIPTION_MAX_LENGTH) {
      throw new DomainError(
        `里程碑描述不能超过 ${MILESTONE_DESCRIPTION_MAX_LENGTH} 个字符`,
        "milestones",
        { key: "milestoneDescriptionTooLong", params: { max: MILESTONE_DESCRIPTION_MAX_LENGTH } },
      );
    }
    changes.description = description || null;
  }
  if (input?.dueDate !== undefined) {
    changes.dueDate = input.dueDate ? input.dueDate : null;
  }
  return changes;
}

/** 更新团队项目里程碑（owner/admin）；仅写传入字段，空串日期归 null。 */
export async function updateProjectMilestone(
  input: {
    workspaceId: string;
    projectId: string;
    milestoneId: string;
    actorId: string;
    name?: string;
    description?: string;
    dueDate?: string | null;
  },
  client: DbClient = db,
): Promise<ProjectMilestone> {
  await requireManageRole(input.workspaceId, input.actorId, client);
  await requireWorkspaceProjectRow(input.workspaceId, input.projectId, client);

  const changes = validateMilestoneFields(input);

  const [before] = await client
    .select()
    .from(projectMilestones)
    .where(
      and(
        eq(projectMilestones.id, input.milestoneId),
        eq(projectMilestones.projectId, input.projectId),
      ),
    )
    .limit(1);

  if (!before) {
    throw new DomainError("里程碑不存在或无权访问", "milestones", { key: "milestoneNotFound" });
  }

  const [row] = await client
    .update(projectMilestones)
    .set(changes)
    .where(
      and(
        eq(projectMilestones.id, input.milestoneId),
        eq(projectMilestones.projectId, input.projectId),
      ),
    )
    .returning();

  if (!row) {
    throw new DomainError("里程碑不存在或无权访问", "milestones", { key: "milestoneNotFound" });
  }

  // 字段级 diff：name / dueDate / description 各落一行（值未变不记）。
  const milestoneFieldDiffs: Array<{
    field: "name" | "dueDate" | "description";
    from: string | null;
    to: string | null;
  }> = [
    { field: "name", from: before.name, to: row.name },
    { field: "dueDate", from: before.dueDate, to: row.dueDate },
    { field: "description", from: before.description, to: row.description },
  ];
  for (const diff of milestoneFieldDiffs) {
    if (diff.from === diff.to) continue;
    await recordProjectActivity(
      {
        projectId: input.projectId,
        actorId: input.actorId,
        type: "milestone_updated",
        payload: {
          kind: "milestone_updated",
          name: row.name,
          field: diff.field,
          from: diff.from,
          to: diff.to,
        },
      },
      client,
    );
  }

  return toMilestone(row);
}

/** 工作空间内按 id 定位项目并校验查看者可见性（guest 仅白名单）。 */
async function requireVisibleWorkspaceProjectRow(
  workspaceId: string,
  projectId: string,
  viewerId: string,
  client: DbClient,
): Promise<ProjectRow> {
  const row = await requireWorkspaceProjectRow(workspaceId, projectId, client);
  const access = await getViewerAccess(workspaceId, viewerId, client);
  if (!access || !canAccessProject(access.role, access.guestProjectIds, row.id)) {
    throw new DomainError("项目不存在或无权访问", undefined, { key: "projectNotFound" });
  }
  return row;
}

/** 列出工作空间项目的里程碑：dueDate 升序（PG ASC 默认 NULLS LAST），同日按创建序。 */
export async function listProjectMilestones(
  workspaceId: string,
  projectId: string,
  viewerId: string,
  client: DbClient = db,
): Promise<ProjectMilestone[]> {
  await requireVisibleWorkspaceProjectRow(workspaceId, projectId, viewerId, client);

  const rows = await client
    .select()
    .from(projectMilestones)
    .where(eq(projectMilestones.projectId, projectId))
    .orderBy(asc(projectMilestones.dueDate), asc(projectMilestones.createdAt));

  return rows.map(toMilestone);
}

/** 列出项目成员视图（编辑弹窗池/详情页展示用；按项目可见性校验）。 */
export async function listProjectMembers(
  workspaceId: string,
  projectId: string,
  viewerId: string,
  client: DbClient = db,
): Promise<ProjectMemberRef[]> {
  await requireVisibleWorkspaceProjectRow(workspaceId, projectId, viewerId, client);

  const rows = await client
    .select({ userId: projectMembers.userId, name: users.name, image: users.image })
    .from(projectMembers)
    .innerJoin(users, eq(projectMembers.userId, users.id))
    .where(eq(projectMembers.projectId, projectId))
    .orderBy(asc(projectMembers.userId));

  return rows.map((row) => ({ id: row.userId, name: row.name, image: row.image }));
}

export interface MilestoneProgress {
  milestone: ProjectMilestone;
  /** 关联任务总数 */
  taskCount: number;
  /** 关联任务 status='done' 数 */
  doneCount: number;
  /** taskCount === 0 ? 0 : round(done/task*100) */
  percent: number;
}

/** 单空间里程碑进度聚合（tasks join 一次查询）；排序同里程碑列表。个人服务复用。 */
export async function milestoneProgressRows(
  projectId: string,
  client: DbClient,
): Promise<Map<string, { taskCount: number; doneCount: number }>> {
  const rows = await client
    .select({
      milestoneId: tasks.milestoneId,
      taskCount: sql<number>`count(*)::int`.as("task_count"),
      doneCount: sql<number>`(count(*) filter (where ${tasks.status} = 'done'))::int`.as("done_count"),
    })
    .from(tasks)
    .where(eq(tasks.projectId, projectId))
    .groupBy(tasks.milestoneId);
  const map = new Map<string, { taskCount: number; doneCount: number }>();
  for (const row of rows) {
    if (row.milestoneId) {
      map.set(row.milestoneId, { taskCount: row.taskCount, doneCount: row.doneCount });
    }
  }
  return map;
}

function toMilestoneProgress(
  milestone: ProjectMilestone,
  counts: { taskCount: number; doneCount: number } | undefined,
): MilestoneProgress {
  const taskCount = counts?.taskCount ?? 0;
  const doneCount = counts?.doneCount ?? 0;
  return {
    milestone,
    taskCount,
    doneCount,
    percent: taskCount === 0 ? 0 : Math.round((doneCount / taskCount) * 100),
  };
}

/** 工作空间里程碑进度（概览/侧栏展示）。 */
export async function listProjectMilestonesWithProgress(
  workspaceId: string,
  projectId: string,
  viewerId: string,
  client: DbClient = db,
): Promise<MilestoneProgress[]> {
  const milestones = await listProjectMilestones(workspaceId, projectId, viewerId, client);
  const counts = await milestoneProgressRows(projectId, client);
  return milestones.map((milestone) => toMilestoneProgress(milestone, counts.get(milestone.id)));
}

/** 批量统计项目里程碑数（group by 一次查询，防 N+1）；空集合返回空 Map。 */
export async function milestoneCountsByProjectId(
  projectIds: string[],
  client: DbClient,
): Promise<Map<string, number>> {
  if (projectIds.length === 0) return new Map();

  const rows = await client
    .select({
      projectId: projectMilestones.projectId,
      count: sql<number>`count(*)::int`.as("milestone_count"),
    })
    .from(projectMilestones)
    .where(inArray(projectMilestones.projectId, projectIds))
    .groupBy(projectMilestones.projectId);

  return new Map(rows.map((row) => [row.projectId, row.count]));
}

/** 任务聚合输入行:项目维度统计所需的最小字段集。 */
export interface ProjectTaskStatRow {
  projectId: string;
  status: TaskStatus;
  dueDate: string | null;
  subtaskCount: number;
  completedSubtaskCount: number;
}

/** 零值聚合(空项目)。 */
export function emptyProjectStats(): ProjectStats {
  return {
    progress: 0,
    taskCount: 0,
    doneCount: 0,
    overdueCount: 0,
    dueSoonCount: 0,
  };
}

/**
 * 把单个项目的任务行聚合为 `ProjectStats`。
 *
 * 进度 = 各任务进度等权平均(空项目 0);逾期/临期只统计未完成任务,
 * 判定走 types 的 `isOverdue` / `isDueSoon`(与 team-overview 同源)。
 */
export function buildProjectStats(
  rows: ProjectTaskStatRow[],
  today: string,
): ProjectStats {
  const stats = emptyProjectStats();
  if (rows.length === 0) return stats;

  const progresses: number[] = [];
  for (const row of rows) {
    progresses.push(
      getTaskProgress({
        status: row.status,
        subtasks: Array.from({ length: row.subtaskCount }, (_, i) => ({
          completed: i < row.completedSubtaskCount,
        })),
      }),
    );
    stats.taskCount += 1;
    if (row.status === "done") stats.doneCount += 1;
    if (row.dueDate && isOverdue(row.dueDate, row.status, today)) {
      stats.overdueCount += 1;
    }
    if (row.dueDate && isDueSoon(row.dueDate, row.status, today)) {
      stats.dueSoonCount += 1;
    }
  }
  stats.progress = averageProjectProgress(progresses);
  return stats;
}

/**
 * 详情页进度卡口径（0–100 整数）：与列表/分析共用 buildProjectStats
 * 的子任务感知任务进度均值。此前详情页手写 done/total，与列表口径漂移
 * （列表 43% vs 详情 22%），统一后所有表面的项目进度一致。
 */
export function buildProjectProgressPercent(
  tasks: {
    status: TaskStatus;
    dueDate?: string | null;
    subtasks: { completed: boolean }[];
  }[],
  today: string,
): number {
  const stats = buildProjectStats(
    tasks.map((task) => ({
      projectId: "",
      status: task.status,
      dueDate: task.dueDate ?? null,
      subtaskCount: task.subtasks.length,
      completedSubtaskCount: task.subtasks.filter((subtask) => subtask.completed).length,
    })),
    today,
  );
  return Math.round(stats.progress * 100);
}

/**
 * 查询给定项目集合的任务统计行(子任务计数用派生表一次 group by,防 N+1;
 * 与 team-overview 的任务快照同一模式)。空集合直接返回空,避免无谓 `IN ()`。
 */
export async function listProjectTaskStatRows(
  projectIds: string[],
  client: DbClient,
): Promise<ProjectTaskStatRow[]> {
  if (projectIds.length === 0) return [];

  const subtaskStats = client
    .select({
      taskId: subtasks.taskId,
      subtaskCount: sql<number>`count(*)::int`.as("subtask_count"),
      completedSubtaskCount:
        sql<number>`(count(*) filter (where ${subtasks.completed}))::int`.as(
          "completed_subtask_count",
        ),
    })
    .from(subtasks)
    .groupBy(subtasks.taskId)
    .as("subtask_stats");

  const rows = await client
    .select({
      projectId: tasks.projectId,
      status: tasks.status,
      dueDate: tasks.dueDate,
      subtaskCount: sql<number>`coalesce(${subtaskStats.subtaskCount}, 0)::int`,
      completedSubtaskCount: sql<number>`coalesce(${subtaskStats.completedSubtaskCount}, 0)::int`,
    })
    .from(tasks)
    .leftJoin(subtaskStats, eq(subtaskStats.taskId, tasks.id))
    .where(inArray(tasks.projectId, projectIds));

  return rows.flatMap((row) =>
    row.projectId === null
      ? []
      : [
          {
            projectId: row.projectId,
            status: row.status,
            dueDate: row.dueDate ?? null,
            subtaskCount: row.subtaskCount,
            completedSubtaskCount: row.completedSubtaskCount,
          },
        ],
  );
}

/**
 * 工作空间项目列表(创建时间升序),附每项目聚合统计。
 *
 * 可见性：非成员返回空数组；guest 仅返回白名单项目。
 * `today` 由调用方注入(Asia/Shanghai 的 `YYYY-MM-DD`)。
 */
export async function getWorkspaceProjectListWithStats(
  workspaceId: string,
  viewerId: string,
  today: string,
  client: DbClient = db,
): Promise<ProjectListItem[]> {
  const access = await getViewerAccess(workspaceId, viewerId, client);
  if (!access) return [];
  if (access.role === "guest" && access.guestProjectIds.length === 0) return [];

  const leadUser = alias(users, "lead_user");
  const projectRows = await client
    .select({
      row: projects,
      leadId: projects.leadId,
      leadName: leadUser.name,
      leadImage: leadUser.image,
    })
    .from(projects)
    .leftJoin(leadUser, eq(projects.leadId, leadUser.id))
    .where(and(eq(projects.workspaceId, workspaceId), visibleProjectPredicate(access)))
    .orderBy(asc(projects.createdAt));

  if (projectRows.length === 0) return [];

  const projectIds = projectRows.map((item) => item.row.id);
  const statRows = await listProjectTaskStatRows(projectIds, client);
  const rowsByProject = new Map<string, ProjectTaskStatRow[]>(
    projectIds.map((id) => [id, []]),
  );
  for (const row of statRows) {
    rowsByProject.get(row.projectId)?.push(row);
  }

  const projectTagsMap = await tagsByProjectId(projectIds, client);
  const milestoneCounts = await milestoneCountsByProjectId(projectIds, client);

  // 成员组装：project_members join users 一次查询（防 N+1）。
  const memberRows = await client
    .select({
      projectId: projectMembers.projectId,
      userId: projectMembers.userId,
      name: users.name,
      image: users.image,
    })
    .from(projectMembers)
    .innerJoin(users, eq(projectMembers.userId, users.id))
    .where(inArray(projectMembers.projectId, projectIds))
    .orderBy(asc(projectMembers.userId));
  const membersByProject = new Map<string, ProjectMemberRef[]>(
    projectIds.map((id) => [id, []]),
  );
  for (const row of memberRows) {
    membersByProject.get(row.projectId)?.push({
      id: row.userId,
      // users.name 即展示名（better-auth user 模型口径）
      name: row.name,
      image: row.image,
    });
  }

  return projectRows.map((item) => {
    const lead = item.leadId
      ? { id: item.leadId, name: item.leadName ?? "", image: item.leadImage }
      : null;
    return {
      project: {
        ...toProject(item.row, projectTagsMap.get(item.row.id) ?? []),
        lead,
        members: membersByProject.get(item.row.id) ?? [],
      },
      stats: buildProjectStats(rowsByProject.get(item.row.id) ?? [], today),
      milestoneCount: milestoneCounts.get(item.row.id) ?? 0,
    };
  });
}

/** 项目 id 的可见工作空间上下文（slug 供跳转构造）。 */
export interface ProjectSpaceContext {
  kind: "workspace";
  workspaceId: string;
  workspaceSlug: string;
  projectSlug: string;
}

/**
 * 按 id 定位项目并判定可见性。
 *
 * WHY: 不存在、无权限、非法 id、guest 非白名单一律返回同一个 null —— 响应
 * 不可区分，否则可用差异探测项目是否存在（与 `getWorkspaceProjectBySlug` 同口径）。
 */
export async function resolveVisibleProject(
  actorId: string,
  projectId: string,
  client: DbClient = db,
): Promise<ProjectSpaceContext | null> {
  if (!isUuid(projectId)) return null;

  const [row] = await client
    .select({
      workspaceId: projects.workspaceId,
      slug: projects.slug,
      workspaceSlug: workspaces.slug,
    })
    .from(projects)
    .innerJoin(workspaces, eq(projects.workspaceId, workspaces.id))
    .where(eq(projects.id, projectId))
    .limit(1);

  if (!row) return null;

  const access = await getViewerAccess(row.workspaceId, actorId, client);
  if (!access || !canAccessProject(access.role, access.guestProjectIds, projectId)) {
    return null;
  }
  return {
    kind: "workspace",
    workspaceId: row.workspaceId,
    workspaceSlug: row.workspaceSlug,
    projectSlug: row.slug,
  };
}

/**
 * 项目进度（0–100 整数）。
 *
 * WHY: 聚合口径复用 `buildProjectStats`（子任务感知的任务进度均值），与列表
 * `stats.progress` 同源；`today` 只参与逾期/临期计数、不参与进度，取上海
 * 当日仅因该函数签名需要一个基准日。
 */
export async function getProjectProgress(
  projectId: string,
  client: DbClient = db,
): Promise<number> {
  const rows = await listProjectTaskStatRows([projectId], client);
  return Math.round(buildProjectStats(rows, todayInShanghai()).progress * 100);
}

/**
 * 项目打标：`tagIds` 全量覆写为项目最终标签集（要求 workspace:manage_projects）。
 * **只写 project_tags，绝不触碰 projects 行**；tagIds 必须全部属于该工作空间
 * 标签池且为 project 类型，越界/错配抛 DomainError（tags ns）。
 */
export async function applyProjectTags(
  input: {
    workspaceId: string;
    projectId: string;
    actorId: string;
    tagIds: string[];
  },
  client: DbClient = db,
): Promise<void> {
  await requireManageRole(input.workspaceId, input.actorId, client);
  await requireWorkspaceProjectRow(input.workspaceId, input.projectId, client);

  const tagIds = Array.from(new Set(input.tagIds));
  const pool = await getTagsByIds(tagIds, client);
  if (pool.length !== tagIds.length) {
    throw new DomainError("标签不存在或无权访问", "tags", { key: "tagInvalidForSpace" });
  }
  assertTagsBelongToSpace(pool, { workspaceId: input.workspaceId });
  assertTagsAreProjectTags(pool);

  await client.transaction(async (tx) => {
    await tx.delete(projectTags).where(
      tagIds.length === 0
        ? eq(projectTags.projectId, input.projectId)
        : and(eq(projectTags.projectId, input.projectId), notInArray(projectTags.tagId, tagIds)),
    );
    if (tagIds.length > 0) {
      await tx
        .insert(projectTags)
        .values(tagIds.map((tagId) => ({ projectId: input.projectId, tagId })))
        .onConflictDoNothing();
    }
  });
}


/** 批量更新工作空间项目状态（仅 owner/admin；事务内逐项目记 activity）。 */
export async function updateProjectsStatus(
  input: { workspaceId: string; actorId: string; ids: string[]; status: ProjectStatus },
  client: DbClient = db,
): Promise<number> {
  const { workspaceId, actorId, ids } = input;
  if (ids.length === 0) return 0;
  const normalized = normalizeProjectStatus(input.status);

  return await client.transaction(async (tx) => {
    await requireManageRole(workspaceId, actorId, tx);

    const rows = await tx
      .select({ id: projects.id, status: projects.status })
      .from(projects)
      .where(and(inArray(projects.id, ids), eq(projects.workspaceId, workspaceId)));

    if (rows.length !== ids.length) {
      throw new DomainError("项目不存在或无权访问", undefined, { key: "projectNotFound" });
    }

    for (const row of rows) {
      await tx.update(projects).set({ status: normalized }).where(eq(projects.id, row.id));
      if (row.status !== normalized) {
        await recordProjectActivity(
          {
            projectId: row.id,
            actorId,
            type: "status",
            payload: { kind: "scalar", from: row.status, to: normalized },
          },
          tx,
        );
      }
    }

    return rows.length;
  });
}

/** 批量删除工作空间项目（仅 owner/admin；级联由 FK 承担）。 */
export async function deleteProjects(
  input: { workspaceId: string; actorId: string; ids: string[] },
  client: DbClient = db,
): Promise<number> {
  const { workspaceId, actorId, ids } = input;
  if (ids.length === 0) return 0;

  return await client.transaction(async (tx) => {
    await requireManageRole(workspaceId, actorId, tx);

    const scoped = await tx
      .select({ id: projects.id })
      .from(projects)
      .where(and(inArray(projects.id, ids), eq(projects.workspaceId, workspaceId)));
    if (scoped.length !== ids.length) {
      throw new DomainError("项目不存在或无权访问", undefined, { key: "projectNotFound" });
    }

    await demoteProjectLocatedDocuments(ids, tx);
    await tx
      .delete(projects)
      .where(and(inArray(projects.id, ids), eq(projects.workspaceId, workspaceId)));

    return scoped.length;
  });
}