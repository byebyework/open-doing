import type { Subtask, Tag, TaskPriority, TaskStatus } from "./index";

/** 任务详情里的评论：额外带上作者用户名。 */
export interface TaskDetailComment {
  id: string;
  taskId: string;
  authorId: string;
  authorName: string;
  content: string;
  createdAt: string;
}

/**
 * 任务详情聚合模型（P-4 定稿，J-5 原样复用）。
 *
 * 字段与 V1_TASKS P-4 冻结契约逐字一致；`creatorName` 是控制器批准的
 * 可选扩展：原型详情页的「创建人」行需要展示用户名，零散任务恒为本人，
 * 项目任务由调用方按需填充（缺省时该行不渲染）。
 */
/** 任务附件元数据（二进制对象存放在 S3/MinIO，数据库只存对象键）。 */
export interface TaskAttachmentItem {
  id: string;
  taskId: string;
  uploaderId: string;
  uploaderName: string;
  fileName: string;
  mimeType: string;
  sizeBytes: number;
  createdAt: string;
  /** 当前查看者是否可删除：上传者本人或工作空间 owner/admin。 */
  canDelete: boolean;
}

export interface TaskDetailModel {
  id: string;
  /** 展示编号 `PREFIX-NUMBER`（由 workspace.prefix 与 task.number 现算） */
  identifier: string;
  projectId: string | null;
  workspaceId: string;
  workspaceSlug: string;
  title: string;
  description?: string;
  status: TaskStatus;
  /** 所属里程碑（可空）；页面组装选项列表后供详情内联选择 */
  milestoneId?: string;
  /** 优先级三档（与领域 Task 同源，恒有值） */
  priority: TaskPriority;
  assigneeId: string | null;
  assigneeName: string | null;
  /**
   * 责任人邮箱（可选扩展）：团队详情由调用方填充，用于「负责人信息处」展示；
   * 未填写或已移除成员时为 null / undefined，不渲染该行。
   */
  assigneeEmail?: string | null;
  dueDate?: string;
  /** 开始日期（按天，`YYYY-MM-DD`）；可选扩展，缺省不渲染该行。 */
  startDate?: string;
  createdAt: string;
  updatedAt: string;
  projectName: string | null;
  progress: number;
  subtasks: Subtask[];
  comments: TaskDetailComment[];
  /** 创建人用户名；可选扩展，缺省时不渲染「创建人」行。 */
  creatorName?: string;
  /**
   * 任务标签（可选扩展）：读路径按需组装；详情页包装件渲染标签编辑区。
   * 未组装时缺省，不渲染该区。
   */
  tags?: Tag[];
}

/** 任务详情页的权限位（按工作空间角色计算）。 */
export interface TaskDetailPermissions {
  canEdit: boolean;
  canDelete: boolean;
  canAssign: boolean;
}

/**
 * 任务详情交互回调（J-5 消费）。
 *
 * `addSubtask` / `removeSubtask` 是 P 轨道对 V1_TASKS 契约的可选扩展：
 * 可选成员不破坏 J-5 的消费，补齐「子任务增删有 UI 入口」的功能要求；
 * INT-1 时与 J 轨道确认。
 */
export interface TaskDetailViewActions {
  toggleSubtask: (subtaskId: string, completed: boolean) => Promise<void>;
  updateStatus: (status: TaskStatus) => Promise<void>;
  updateTask: (input: {
    title?: string;
    description?: string;
    /** 所属项目（同团队内换项目 / 个人可传 null 挪出项目）。 */
    projectId?: string | null;
    milestoneId?: string | null;
    priority?: TaskPriority;
    dueDate?: string | null;
    startDate?: string | null;
  }) => Promise<void>;
  deleteTask: () => Promise<void>;
  addComment: (content: string) => Promise<void>;
  deleteComment: (commentId: string) => Promise<void>;
  addSubtask?: (title: string) => Promise<void>;
  removeSubtask?: (subtaskId: string) => Promise<void>;
}
