/**
 * Open Doing 共享领域模型
 *
 * 本包只包含可序列化类型 + 纯函数：无 IO、无 React。
 * 所有时间戳字段均为 string（可序列化 ISO 字符串）；
 * 截止日期（dueDate）为 `YYYY-MM-DD` 字符串。
 *
 * 空间层级：用户（默认拥有工作空间） -> 工作空间 -> 项目 -> 任务 -> 子任务 / 评论
 */

/** 任务状态：手动切换 */
export type TaskStatus = "todo" | "in_progress" | "done";

import type { Tag } from "./tags";

/** 任务优先级：三档，默认 medium */
export type TaskPriority = "low" | "medium" | "high";

/** 优先级全集（low → medium → high；排序即索引序，高在前取反） */
export const TASK_PRIORITIES: readonly TaskPriority[] = ["low", "medium", "high"];

/** 排序语义别名：与 TASK_PRIORITIES 相同（索引越大优先级越高） */
export const TASK_PRIORITY_ORDER = TASK_PRIORITIES;

/** 性别：可选资料，未填写为 null */
export type Gender = "male" | "female" | "secret";

/** 通知类型 */
export type NotificationType =
  | "team_invite"
  | "team_join_requested"
  | "team_join_approved"
  | "team_join_declined"
  | "task_assigned"
  | "task_due_soon"
  | "task_overdue"
  | "task_commented"
  | "task_changed_by_admin";

/** 用户：用户名 + 密码登录；昵称 / 性别 / 邮箱 / 电话为可选资料，uid 仅用于邀请 */
export interface User {
  id: string;
  /** 展示用 UID，格式 `doing_xxxx`，仅用于邀请 */
  uid: string;
  /** 用户名：仅用于登录与唯一标识，不再作为展示名 */
  username: string;
  /** 昵称：展示名，可重复；未填写时为 null，展示时回退到 username */
  nickname: string | null;
  /** 性别：可选资料，未填写为 null */
  gender: Gender | null;
  /** 邮箱：可选资料，全库唯一，未填写为 null */
  email: string | null;
  /** 电话：可选资料，全库唯一，未填写为 null */
  phone: string | null;
  /** 系统管理员标记：可访问管理员工作台（管理台权限判定以此为准） */
  isAdmin: boolean;
  /** 禁用标记：禁用即拒绝登录，已有会话在登录校验时被清除 */
  isDisabled: boolean;
  createdAt: string;
}

/** 展示名：昵称优先；昵称为空时回退到用户名（用户名仅用于登录）。 */
export function displayName(user: {
  nickname: string | null;
  username: string;
}): string {
  return user.nickname ?? user.username;
}

/** 工作空间角色：四档；owner 仅经转让获得，guest 受项目白名单约束 */
export type WorkspaceRole = "owner" | "admin" | "member" | "guest";

/** 工作空间：个人与团队空间统一后的唯一空间实体 */
export interface Workspace {
  id: string;
  name: string;
  slug: string;
  /** 空间前缀（2–5 位大写字母/数字，首字符字母）；任务编号的展示前缀。 */
  prefix: string;
  ownerId: string;
  createdAt: string;
}

/** 工作空间成员关系 */
export interface WorkspaceMembership {
  id: string;
  workspaceId: string;
  userId: string;
  role: WorkspaceRole;
  joinedAt: string;
}

/** 工作空间邀请：guest 邀请携带项目白名单 */
export interface WorkspaceInvite {
  id: string;
  workspaceId: string;
  inviteeId: string;
  invitedById: string;
  status: "pending" | "accepted" | "declined" | "rescinded";
  role: WorkspaceRole;
  projectIds: string[];
  createdAt: string;
  respondedAt: string | null;
}

/**
 * 凭码加入申请状态机：
 * pending（待审批）→ approved / declined（owner/admin 审批）或 cancelled（申请人撤回）。
 * 终态不可再流转；同一用户对同一工作空间同时只允许一条 pending。
 */
export type TeamJoinStatus = "pending" | "approved" | "declined" | "cancelled";

/** 工作空间加入申请：用户凭加入码发起，由 owner/admin 审批 */
export interface WorkspaceJoinRequest {
  id: string;
  workspaceId: string;
  userId: string;
  status: TeamJoinStatus;
  role: WorkspaceRole;
  projectIds: string[];
  createdAt: string;
  /** 审批响应时间；未处理时为空 */
  respondedAt: string | null;
  /** 审批人（owner/admin）；未处理时为空 */
  respondedById: string | null;
}

/** 项目状态：Linear 五态（存储口径，2026-11-21 起替换进度推导）。 */
export type ProjectStatus = "backlog" | "planned" | "in_progress" | "completed" | "canceled";

/** 项目动态事件类型：append-only 项目活动流（`project_activities.type`）。 */
export type ProjectActivityType =
  | "created"
  | "name"
  | "summary"
  | "description"
  | "status"
  | "priority"
  | "start_date"
  | "end_date"
  | "lead"
  | "members"
  | "tags"
  | "milestone_added"
  | "milestone_removed"
  | "milestone_updated"
  | "dependency_added"
  | "dependency_removed"
  | "attachment_added"
  | "attachment_removed"
  | "document_linked"
  | "document_unlinked";

export const PROJECT_STATUSES: readonly ProjectStatus[] = [
  "backlog",
  "planned",
  "in_progress",
  "completed",
  "canceled",
];

/** 负责人/成员视图（读路径按需组装；展示名由服务层解析好）。 */
export interface ProjectMemberRef {
  id: string;
  name: string;
  image: string | null;
}

/** 项目：归属唯一工作空间 */
export interface Project {
  id: string;
  /** 项目所属工作空间 */
  workspaceId: string;
  name: string;
  slug: string;
  /** Linear 五态存储状态（2026-11-21 起替换进度推导口径） */
  status: ProjectStatus;
  /** 工作空间项目负责人 */
  leadId: string | null;
  /** 负责人视图（读路径按需组装） */
  lead?: ProjectMemberRef | null;
  /** 项目成员视图（读路径按需组装；不含顺序语义） */
  members?: ProjectMemberRef[];
  /** 一句话简述（标题下一行；≤100 字符，服务层校验） */
  summary?: string;
  /** 详细描述（可长文；≤500 字符，服务层校验） */
  description?: string;
  /** 开始日期（`YYYY-MM-DD`，可选扩展；end >= start 由服务层校验） */
  startDate?: string;
  /** 结束日期（`YYYY-MM-DD`，可选扩展） */
  endDate?: string;
  /** 项目优先级：三档，默认 medium（列表/详情展示与筛选用） */
  priority: TaskPriority;
  /** 项目标签（可选扩展；读路径按需组装，type='project'） */
  tags?: Tag[];
  createdAt: string;
}

/** 依赖方向：blocking = 本项目阻塞对方；blockedBy = 本项目被对方阻塞。 */
export type ProjectDependencyDirection = "blocking" | "blockedBy";

/** 项目依赖视图（读路径按依赖方向分组的对方项目 id 列表）。 */
export interface ProjectDependencies {
  blocking: string[];
  blockedBy: string[];
}

/** 依赖关系中的对方项目 chip（跳转详情需要 slug）。 */
export interface ProjectDependencyRef {
  id: string;
  name: string;
  slug: string;
}

/**
 * 依赖候选（选择器选项）。`mine` 由 RSC 预计算：团队项目
 * `leadId === 当前用户`，个人项目恒 true——服务层据此限定可建依赖的范围。
 */
export interface ProjectDependencyCandidate {
  id: string;
  name: string;
  slug: string;
  mine: boolean;
}

/** 项目里程碑：名称 + 描述（可空）+ 时间节点（可空）；项目删除级联。 */
export interface ProjectMilestone {
  id: string;
  projectId: string;
  name: string;
  description?: string;
  /** 时间节点，`YYYY-MM-DD`，可空 */
  dueDate?: string;
  createdAt: string;
}

/** 任务 */
export interface Task {
  id: string;
  /** 任务所属工作空间 */
  workspaceId: string;
  /** 工作空间内单调递增的任务编号（从 1 起，删除不回收） */
  number: number;
  /** 任务归属项目；工作空间内零散任务为 null */
  projectId: string | null;
  title: string;
  description?: string;
  status: TaskStatus;
  /** 优先级：三档，默认 medium */
  priority: TaskPriority;
  /** 责任人；个人任务恒为本人，未指派时为 null */
  assigneeId: string | null;
  /** 截止日期，`YYYY-MM-DD` */
  dueDate?: string;
  /** 开始日期，`YYYY-MM-DD`；可空（按天排程，不早于校验在服务层） */
  startDate?: string;
  /** 所属里程碑（项目内节点；读路径按需组装）；里程碑删除时脱钩 */
  milestoneId?: string;
  createdAt: string;
  updatedAt: string;
  /** 状态翻 done 的事实完成时刻（spec §8 不变量）；未完成时为 null */
  completedAt: string | null;
  /**
   * 任务标签（可选扩展）：读路径按需组装（@open-doing/core/features/tags
   * service 的 tagsByTaskId）；未组装或未打标时缺省。写路径走全量覆写的
   * setTeamTaskTags / setPersonalTaskTags（仅标签变更不推进 updated_at）。
   */
  tags?: Tag[];
}

/** 子任务：只有已完成 / 未完成两种状态，无责任人、无截止日期 */
export interface Subtask {
  id: string;
  taskId: string;
  title: string;
  completed: boolean;
  createdAt: string;
  completedAt?: string;
}

/** 任务评论 */
export interface Comment {
  id: string;
  taskId: string;
  authorId: string;
  content: string;
  createdAt: string;
}

/** 通知 */
export interface Notification {
  id: string;
  userId: string;
  type: NotificationType;
  read: boolean;
  workspaceId?: string;
  projectId?: string;
  taskId?: string;
  actorId?: string;
  createdAt: string;
}

export * from "./task-identifier";
export * from "./progress";
export * from "./project-health";
export * from "./date";
export * from "./tags";
export * from "./task-detail";
