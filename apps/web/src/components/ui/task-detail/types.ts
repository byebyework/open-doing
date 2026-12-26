import type { ReactNode } from "react";

import type { BreadcrumbItem } from "@/components/ui/Breadcrumb";

import type {
  Tag,
  TaskAttachmentItem,
  TaskDetailModel,
  TaskDetailPermissions,
  TaskDetailViewActions,
} from "@open-doing/types";
import type { ActionResult } from "@/features/auth/actions";
import type { TaskFormSubmitValues } from "@/features/tasks/components/TaskFormDialog";

/** TaskDetailView 入参。 */
export interface TaskDetailViewProps {
  task: TaskDetailModel;
  /** 项目里程碑选项（页面注入；非空才渲染里程碑行）。 */
  milestoneOptions?: { id: string; name: string }[];
  /**
   * 项目选择器选项（编辑弹窗用；RSC 注入，含 slug 供换项目导航）。
   * 缺省时编辑弹窗的项目 pill 无可选项。
   */
  projectOptions?: { id: string; name: string; slug: string }[];
  /** personal 时隐藏责任人选择器与管理员类控件。 */
  space: "personal" | "team";
  permissions: TaskDetailPermissions;
  onAction: TaskDetailViewActions;
  /**
   * 编辑弹窗保存回调：返回原始 ActionResult，字段错误由弹窗内联呈现且不 toast。
   * 缺省时回退为沿用 `onAction.updateTask` 抛错语义。
   */
  onSaveTask?: (values: TaskFormSubmitValues) => Promise<ActionResult<unknown>>;
  /** 团队空间 ID（编辑弹窗内标签选择器定位团队标签池）。 */
  teamId?: string;
  /** 标签池（编辑弹窗多选标签）。 */
  tagPool?: Tag[];
  /** 各项目里程碑选项（编辑弹窗按当前项目展示里程碑）。 */
  milestoneOptionsByProject?: Record<string, { id: string; name: string }[]>;
  /**
   * 「← 返回项目」链接地址：页面按任务归属传入（所属项目页，无项目任务传个人空间首页）。
   *
   * 冻结契约本身未包含该字段，但控制器裁决要求页面传入返回地址；
   * 作为**可选**成员追加，不影响 J-5 原样消费（缺省回退到个人空间首页）。
   */
  backHref?: string;
  /**
   * 返回链接文案：默认「← 返回项目」；个人任务不属于项目时传
   * 「← 返回我的任务」，避免指向个人空间首页却仍写「项目」造成误导。
   */
  backLabel?: string;
  /**
   * 顶部面包屑层级（加法扩展）。由 RSC 页面按空间、来源参数和项目信息组装；
   * 缺省时保留旧的单一返回链接，兼容既有独立渲染与测试。
   */
  breadcrumbItems?: BreadcrumbItem[];
  /** 面包屑导航的可访问名称（页面传 `common.breadcrumb`）。 */
  breadcrumbAriaLabel?: string;
  /**
   * 当前登录用户 ID：用于判断评论是否显示「删除」入口。
   *
   * 冻结契约本身未包含当前用户；作为**可选**成员追加，不影响 J-5 原样
   * 消费。缺省时回退为任务责任人（个人任务恒为本人）；团队态应由 J-5
   * 显式传入，避免非责任人看不到自己评论的删除入口。
   */
  currentUserId?: string;
  /**
   * 可指派成员选项（J-5 加法扩展）：仅在团队态、`permissions.canAssign`
   * 为 true 且同时提供 `onAssign` 时渲染责任人选择器；个人页不传，
   * 行为零变化。
   */
  assigneeOptions?: { id: string; name: string; email?: string | null }[];
  /**
   * 改派回调（J-5 加法扩展）。失败时应抛出，组件据此回滚选中值；
   * 提示文案由调用方负责。
   */
  onAssign?: (assigneeId: string) => Promise<void>;
  /**
   * 元信息区附加行内容（加法扩展）：渲染为「优先级」行之后的一行
   * MetaRow（label = tasks.tagsLabel），调用方（标签功能）传入标签单元。
   * 缺省不渲染该行，零行为变化。
   */
  metaExtra?: ReactNode;
  /** RSC 预取的任务附件；缺省不渲染详情附件区，保持旧调用方兼容。 */
  attachments?: TaskAttachmentItem[];
  /** 详情附件删除回调；应由 client 包装件接到 server action 并刷新 RSC。 */
  onDeleteAttachment?: (attachmentId: string) => Promise<ActionResult<unknown>>;
}
