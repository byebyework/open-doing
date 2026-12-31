"use client";

import { PageContainer } from "@/components/ui/PageContainer";
import { SectionHeading } from "@/components/ui/SectionHeading";
import type {
  Subtask,
  TaskPriority,
  TaskStatus,
} from "@open-doing/types";
import {
  getTaskProgress,
  isDueSoon,
  isOverdue,
  TASK_PRIORITIES,
} from "@open-doing/types";
import {
  CalendarDaysIcon,
  CheckCircle2Icon,
  ChevronDownIcon,
  Clock3Icon,
  DiamondIcon,
  FlagIcon,
  FolderIcon,
  Loader2Icon,
  MoreHorizontal,
  Pencil,
  Trash2,
  UserIcon,
} from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useTranslations } from "next-intl";
import { useState, useSyncExternalStore, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { Breadcrumb } from "@/components/ui/Breadcrumb";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { DatePicker } from "@/components/ui/date-picker";
import { PriorityChip, priorityLabelKey } from "@/components/ui/PriorityChip";
import { ProgressBar } from "@/components/ui/ProgressBar";
import { StatusTag } from "@/components/ui/StatusTag";
import { UserAvatar } from "@/components/ui/UserAvatar";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/shadcn/dropdown-menu";
import { Button } from "@/components/ui/shadcn/button";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/shadcn/select";
import type { ActionResult } from "@/features/auth/actions";
import { TaskAttachmentList } from "@/features/task-attachments/components/TaskAttachmentList";
import { CommentBox } from "@/features/tasks/components/CommentBox";
import { SubtaskList } from "@/features/tasks/components/SubtaskList";
import {
  TaskFormDialog,
  type TaskFormSubmitValues,
} from "@/features/tasks/components/TaskFormDialog";
import { formatTaskDate } from "@/lib/date-display";
import { moduleHref } from "@open-doing/core/lib/routes";
import { TASK_DESCRIPTION_MAX_LENGTH, TASK_TITLE_MAX_LENGTH } from "@open-doing/core/lib/task-fields";
import { todayInShanghai } from "@open-doing/core/lib/today";

import { assigneeCalloutKey, shouldShowAssigneeCallout } from "./callout";
import { TaskIdentifier } from "@/components/ui/TaskIdentifier";
import { InlineEditable } from "./InlineEditable";
import {
  PROPERTY_VALUE_BADGE_CLASS,
  PROPERTY_VALUE_CONTROL_CLASS,
  PropertyList,
  PropertyRow,
} from "./PropertyList";
import type { TaskDetailViewProps } from "./types";

/** 状态展示顺序（与项目页 / 看板一致）。 */
const TOPBAR_CONTEXT_SELECTOR = "[data-app-topbar-context]";

function subscribeTopbarContext(): () => void {
  return () => {};
}

function getTopbarContextSnapshot(): HTMLElement | null {
  return document.querySelector<HTMLElement>(TOPBAR_CONTEXT_SELECTOR);
}

function getServerTopbarContextSnapshot(): HTMLElement | null {
  return null;
}

const STATUS_ORDER: readonly TaskStatus[] = ["todo", "in_progress", "done"];

/** 状态 → `status` 命名空间文案 key。 */
const STATUS_LABEL_KEY: Record<TaskStatus, "notStarted" | "inProgress" | "completed"> = {
  todo: "notStarted",
  in_progress: "inProgress",
  done: "completed",
};

/**
 * ISO 时间戳 -> Asia/Shanghai 时区的 `YYYY-MM-DD`。
 *
 * 与评论时间一样显式指定时区，避免服务端 / 客户端本地时区不同导致
 * 水合文本不一致。
 */
function formatShanghaiDate(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value.slice(0, 10);

  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
}

/** 临期 / 逾期小标签（颜色取自设计令牌的语义色）。 */
function DueTag({
  tone,
  children,
}: {
  tone: "soon" | "overdue";
  children: ReactNode;
}) {
  return (
    <span
      className="inline-flex items-center whitespace-nowrap rounded-full px-2 py-0.5 text-[11px] font-semibold leading-[1.5]"
      style={
        tone === "overdue"
          ? { background: "var(--status-overdue-bg)", color: "var(--status-overdue)" }
          : { background: "var(--status-due-soon-bg)", color: "var(--warning-600)" }
      }
    >
      {children}
    </span>
  );
}

function PropertyDateField({
  value,
  label,
  testId,
  disabled,
  className,
  onCommit,
}: {
  value: string;
  label: string;
  testId: string;
  disabled?: boolean;
  className?: string;
  onCommit: (value: string) => void | Promise<void>;
}) {
  const t = useTranslations("tasks");
  const [editing, setEditing] = useState(Boolean(value));

  if (!editing && !value) {
    return (
      <Button
        variant="quiet"
        size="sm"
        className={`${PROPERTY_VALUE_CONTROL_CLASS} text-[var(--color-text-faint)]`}
        onClick={() => setEditing(true)}
        disabled={disabled}
      >
        {t("setDate")}
      </Button>
    );
  }

  return (
    <DatePicker
      value={value}
      onChange={(next) => {
        onCommit(next);
        if (!next) setEditing(false);
      }}
      disabled={disabled}
      ariaLabel={label}
      testid={testId}
      className={className}
    />
  );
}

/**
 * 任务详情共享件（P-4 创建，J-5 原样复用）。
 *
 * 两栏布局对照 `docs/archive/prototypes/task-detail.html`：
 * - 「你是责任人」info callout 按身份（assigneeId === currentUserId）渲染；
 * - `permissions.canAssign` 且提供 `assigneeOptions` / `onAssign` 时渲染
 *   责任人选择器；
 * - 无子任务时进度按任务状态计算；backHref 缺省回退工作空间任务模块。
 *
 * 所有交互都通过 `onAction` 回调上抛，本组件不直接依赖 Server Actions。
 */
export function TaskDetailView({
  task,
  workspaceId,
  permissions,
  onAction,
  onSaveTask,
  tagPool,
  milestoneOptionsByProject,
  backHref = moduleHref(task.workspaceSlug, "tasks"),
  backLabel,
  breadcrumbItems,
  breadcrumbAriaLabel,
  currentUserId,
  assigneeOptions,
  onAssign,
  metaExtra,
  milestoneOptions,
  projectOptions,
  attachments,
  onDeleteAttachment,
}: TaskDetailViewProps) {
  const router = useRouter();
  const t = useTranslations("tasks");
  const tStatus = useTranslations("status");
  const tDate = useTranslations("date");
  const tCommon = useTranslations("common");
  const today = todayInShanghai();
  const resolvedBackLabel = backLabel ?? t("backToProject");

  // 服务端刷新（router.refresh）后以最新 props 为准；渲染期同步 props →
  // state 是 React 推荐的「props 变化时调整 state」写法。
  // Topbar 是冻结 AppShell 内的稳定外壳节点；水合后读取一次即可。
  // 使用 useSyncExternalStore 的 server snapshot，避免 SSR/水合结构不一致。
  const topbarContext = useSyncExternalStore(
    subscribeTopbarContext,
    getTopbarContextSnapshot,
    getServerTopbarContextSnapshot,
  );

  const [status, setStatus] = useState<TaskStatus>(task.status);
  const [syncedStatus, setSyncedStatus] = useState<TaskStatus>(task.status);
  if (task.status !== syncedStatus) {
    setSyncedStatus(task.status);
    setStatus(task.status);
  }

  const [subtasks, setSubtasks] = useState<Subtask[]>(task.subtasks);
  const [syncedSubtasks, setSyncedSubtasks] = useState<Subtask[]>(
    task.subtasks,
  );
  if (task.subtasks !== syncedSubtasks) {
    setSyncedSubtasks(task.subtasks);
    setSubtasks(task.subtasks);
  }

  // 责任人选择器（J-5）：乐观选中，失败回滚；服务端刷新后以 props 为准。
  const [assigneeId, setAssigneeId] = useState<string | null>(task.assigneeId);
  const [syncedAssigneeId, setSyncedAssigneeId] = useState<string | null>(
    task.assigneeId,
  );
  if (task.assigneeId !== syncedAssigneeId) {
    setSyncedAssigneeId(task.assigneeId);
    setAssigneeId(task.assigneeId);
  }
  const [assigneePending, setAssigneePending] = useState(false);

  // 优先级（spec D8）：乐观选中，失败回滚；服务端刷新后以 props 为准。
  const [priority, setPriority] = useState<TaskPriority>(task.priority);
  const [syncedPriority, setSyncedPriority] = useState<TaskPriority>(task.priority);
  if (task.priority !== syncedPriority) {
    setSyncedPriority(task.priority);
    setPriority(task.priority);
  }
  const [priorityPending, setPriorityPending] = useState(false);

  // 标题 / 描述 / 日期在详情画布内即时提交；本地值承担保存成功后的即时反馈，
  // 失败时回滚到服务端 props，并由 onAction 包装件负责 toast。
  const [titleValue, setTitleValue] = useState(task.title);
  const [syncedTitle, setSyncedTitle] = useState(task.title);
  if (task.title !== syncedTitle) {
    setSyncedTitle(task.title);
    setTitleValue(task.title);
  }

  const [descriptionValue, setDescriptionValue] = useState(task.description ?? "");
  const [syncedDescription, setSyncedDescription] = useState(task.description ?? "");
  if ((task.description ?? "") !== syncedDescription) {
    setSyncedDescription(task.description ?? "");
    setDescriptionValue(task.description ?? "");
  }

  const [startDateValue, setStartDateValue] = useState(task.startDate ?? "");
  const [syncedStartDate, setSyncedStartDate] = useState(task.startDate ?? "");
  if ((task.startDate ?? "") !== syncedStartDate) {
    setSyncedStartDate(task.startDate ?? "");
    setStartDateValue(task.startDate ?? "");
  }

  const [dueDateValue, setDueDateValue] = useState(task.dueDate ?? "");
  const [syncedDueDate, setSyncedDueDate] = useState(task.dueDate ?? "");
  if ((task.dueDate ?? "") !== syncedDueDate) {
    setSyncedDueDate(task.dueDate ?? "");
    setDueDateValue(task.dueDate ?? "");
  }
  const [datePending, setDatePending] = useState<"start" | "due" | null>(null);

  const [statusPending, setStatusPending] = useState<TaskStatus | null>(null);
  const [editOpen, setEditOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);

  const progress = getTaskProgress({ status, subtasks });
  const percent = Math.round(progress * 100);
  const total = subtasks.length;
  const completed = subtasks.filter((subtask) => subtask.completed).length;
  const hasSubtasks = total > 0;

  const dueSoon = task.dueDate
    ? isDueSoon(task.dueDate, status, today)
    : false;
  const overdue = task.dueDate ? isOverdue(task.dueDate, status, today) : false;

  async function changeStatus(nextStatus: TaskStatus) {
    if (statusPending || nextStatus === status) return;

    const previous = status;
    setStatusPending(nextStatus);
    setStatus(nextStatus);

    try {
      await onAction.updateStatus(nextStatus);
    } catch {
      // 失败提示由 onAction 实现负责；回滚乐观状态。
      setStatus(previous);
    } finally {
      setStatusPending(null);
    }
  }

  async function changePriority(next: TaskPriority) {
    if (priorityPending || next === priority) return;

    const previous = priority;
    setPriorityPending(true);
    setPriority(next);

    try {
      await onAction.updateTask({ priority: next });
    } catch {
      // 失败提示由 onAction 实现负责；回滚乐观状态。
      setPriority(previous);
    } finally {
      setPriorityPending(false);
    }
  }

  async function handleSaveTitle(nextTitle: string) {
    const previous = titleValue;
    setTitleValue(nextTitle);
    try {
      await onAction.updateTask({ title: nextTitle });
    } catch (error) {
      setTitleValue(previous);
      throw error;
    }
  }

  async function handleSaveDescription(nextDescription: string) {
    const previous = descriptionValue;
    setDescriptionValue(nextDescription);
    try {
      await onAction.updateTask({ description: nextDescription });
    } catch (error) {
      setDescriptionValue(previous);
      throw error;
    }
  }

  async function handleDateChange(kind: "start" | "due", nextDate: string) {
    const previous = kind === "start" ? startDateValue : dueDateValue;
    const value = nextDate || null;
    if (kind === "start") setStartDateValue(nextDate);
    else setDueDateValue(nextDate);
    setDatePending(kind);
    try {
      await onAction.updateTask(
        kind === "start" ? { startDate: value } : { dueDate: value },
      );
    } catch {
      // 失败提示由 onAction 实现负责；日期控件没有独立错误槽，回滚乐观值即可。
      if (kind === "start") setStartDateValue(previous);
      else setDueDateValue(previous);
    } finally {
      setDatePending(null);
    }
  }

  async function handleToggleSubtask(
    subtaskId: string,
    completedNext: boolean,
  ) {
    const previous = subtasks;
    setSubtasks((current) =>
      current.map((subtask) =>
        subtask.id === subtaskId
          ? { ...subtask, completed: completedNext }
          : subtask,
      ),
    );

    try {
      await onAction.toggleSubtask(subtaskId, completedNext);
    } catch {
      setSubtasks(previous);
    }
  }

  async function handleAddSubtask(title: string) {
    if (!onAction.addSubtask) return;
    await onAction.addSubtask(title);
  }

  async function handleRemoveSubtask(subtaskId: string) {
    if (!onAction.removeSubtask) return;

    const previous = subtasks;
    setSubtasks((current) =>
      current.filter((subtask) => subtask.id !== subtaskId),
    );

    try {
      await onAction.removeSubtask(subtaskId);
    } catch {
      setSubtasks(previous);
    }
  }

  async function handleAssign(nextAssigneeId: string) {
    if (!onAssign || nextAssigneeId === assigneeId) return;

    const previous = assigneeId;
    setAssigneeId(nextAssigneeId);
    setAssigneePending(true);

    try {
      await onAssign(nextAssigneeId);
    } catch {
      // 失败提示由 onAssign 实现负责；回滚选中值。
      setAssigneeId(previous);
    } finally {
      setAssigneePending(false);
    }
  }

  async function handleDelete() {
    setDeleting(true);

    try {
      await onAction.deleteTask();
      setDeleteOpen(false);
      router.push(backHref);
    } catch {
      // 失败提示由 onAction 实现负责；停留在当前页。
    } finally {
      setDeleting(false);
    }
  }

  async function handleSaveTask(
    values: TaskFormSubmitValues,
  ): Promise<ActionResult<unknown>> {
    if (onSaveTask) return onSaveTask(values);
    try {
      await onAction.updateTask({
        title: values.title,
        description: values.description,
        priority: values.priority,
        dueDate: values.dueDate,
        startDate: values.startDate,
        projectId: values.projectId,
        milestoneId: values.milestoneId,
      });
      return { ok: true, data: undefined };
    } catch (error) {
      return {
        ok: false,
        errors: {
          form: error instanceof Error ? error.message : tCommon("networkError"),
        },
      };
    }
  }

  const nextStatus: TaskStatus = status === "done" ? "todo" : "done";

  // 改派选项：未指派是占位，不是可选项；成员离职后任务保留未指派状态，
  // 但改派只能指向团队内成员（控制器裁决 5）。
  const assigneeChoices = assigneeOptions
    ? [
        ...assigneeOptions,
        ...(assigneeId && !assigneeOptions.some((option) => option.id === assigneeId)
          ? [
              {
                id: assigneeId,
                name: task.assigneeName ?? t("leftMember"),
              },
            ]
          : []),
      ]
    : [];

  // 负责人邮箱（规格 §1「负责人信息处展示邮箱」）：改派后优先取目标选项的
  // 邮箱，未改派时回退读模型；未填写邮箱不渲染。
  const assigneeEmail = !assigneeId
    ? null
    : assigneeId === task.assigneeId
      ? task.assigneeEmail ?? null
      : assigneeChoices.find((option) => option.id === assigneeId)?.email ?? null;

  const breadcrumb =
    breadcrumbItems && breadcrumbItems.length > 0 ? (
      <Breadcrumb
        ariaLabel={breadcrumbAriaLabel ?? tCommon("breadcrumb")}
        items={breadcrumbItems}
        className={topbarContext ? "min-w-0 flex-1" : "mb-4"}
      />
    ) : null;

  return (
    <PageContainer width="taskDetail">
      {breadcrumb && topbarContext
        ? createPortal(breadcrumb, topbarContext)
        : breadcrumb ?? (
            <Link
              href={backHref}
              className="mb-6 inline-block text-[13px] text-[var(--color-text-muted)] no-underline transition-colors hover:text-[var(--color-primary)] hover:underline"
            >
              {resolvedBackLabel}
            </Link>
          )}

      <header className="mb-6 flex min-w-0 flex-col gap-4 lg:flex-row lg:items-start lg:justify-between">
        <div className="min-w-0 flex-1">
          {/* WHY: 标题是详情画布第一视觉层级；查看态为 H1 内的轻量按钮，编辑态复用同一排版。 */}
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-2.5 gap-y-1">
            <h1 className="m-0 min-w-0 break-words text-[30px] font-bold leading-[1.15] tracking-[-0.01em] text-[var(--color-text)]">
              <InlineEditable
                value={titleValue}
                onSave={handleSaveTitle}
                canEdit={permissions.canEdit}
                editLabel={t("editTaskAria", { title: titleValue })}
                placeholder={t("titlePlaceholder")}
                maxLength={TASK_TITLE_MAX_LENGTH}
                variant="title"
                testId="task-title-inline"
                className="break-words text-[30px] font-bold leading-[1.15] tracking-[-0.01em] text-[var(--color-text)] md:text-[30px]"
              />
            </h1>
            <TaskIdentifier identifier={task.identifier} />
          </div>

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <StatusTag status={status} />

            {dueDateValue ? (
              <span className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[12px] font-medium leading-[1.5] text-[var(--color-text-secondary)]">
                <CalendarDaysIcon aria-hidden="true" className="size-3.5 text-[var(--color-text-muted)]" />
                {formatTaskDate(dueDateValue)}
              </span>
            ) : null}

            {overdue ? (
              <DueTag tone="overdue">{tDate("overdue")}</DueTag>
            ) : dueSoon && dueDateValue ? (
              <DueTag tone="soon">
                {t("dueSoonFull", { date: formatTaskDate(dueDateValue) })}
              </DueTag>
            ) : null}

            {metaExtra ? <div className="flex min-w-0 items-center">{metaExtra}</div> : null}
          </div>
        </div>

        {permissions.canEdit || permissions.canDelete ? (
          <div className="flex shrink-0 flex-wrap items-center gap-1 lg:justify-end">
            {permissions.canEdit ? (
              <Button
                variant="quiet"
                onClick={() => setEditOpen(true)}
                data-testid="task-edit-open"
              >
                <Pencil aria-hidden="true" className="size-3.5" />
                {t("editTask")}
              </Button>
            ) : null}

            {permissions.canEdit ? (
              <Button
                variant="quiet"
                data-testid="task-status-toggle"
                disabled={statusPending !== null}
                onClick={() => {
                  void changeStatus(nextStatus);
                }}
              >
                {statusPending === nextStatus ? (
                  <Loader2Icon className="animate-spin" aria-hidden="true" />
                ) : null}
                {status === "done" ? t("markNotDone") : t("markDone")}
              </Button>
            ) : null}

            {permissions.canDelete ? (
              <DropdownMenu>
                <DropdownMenuTrigger asChild>
                  <Button
                    variant="quiet"
                    size="icon"
                    aria-label={tCommon("moreActions")}
                    data-testid="task-more-actions"
                  >
                    <MoreHorizontal aria-hidden="true" className="size-4" />
                  </Button>
                </DropdownMenuTrigger>
                <DropdownMenuContent align="end">
                  <DropdownMenuItem
                    variant="destructive"
                    onSelect={() => setDeleteOpen(true)}
                    data-testid="task-delete-menu-item"
                  >
                    <Trash2 aria-hidden="true" className="size-4" />
                    {t("deleteTask")}
                  </DropdownMenuItem>
                </DropdownMenuContent>
              </DropdownMenu>
            ) : null}
          </div>
        ) : null}
      </header>

      <div className="grid min-w-0 grid-cols-1 items-start gap-x-[var(--task-detail-grid-gap)] gap-y-10 min-[1180px]:grid-cols-[minmax(0,1fr)_var(--task-detail-aside-width)]">
        <div className="min-w-0">
          <InlineEditable
            value={descriptionValue}
            onSave={handleSaveDescription}
            canEdit={permissions.canEdit}
            editLabel={t("editDescriptionAria")}
            placeholder={t("addDescription")}
            readOnlyEmptyText={t("noDescription")}
            multiline
            allowEmpty
            maxLength={TASK_DESCRIPTION_MAX_LENGTH}
            testId="task-description-inline"
            className="whitespace-pre-wrap break-words text-[15px] leading-[1.75] text-[var(--color-text-secondary)] md:text-[15px]"
          />

          {attachments ? (
            <div className="mt-6">
              <TaskAttachmentList
                attachments={attachments}
                taskId={task.id}
                onUploaded={() => router.refresh()}
                onDeleteAttachment={onDeleteAttachment}
              />
            </div>
          ) : null}

          <div className="mt-6">
            <div className="mb-1.5 flex items-baseline justify-between gap-2 text-[12px] text-[var(--color-text-muted)]">
              <span>
                {hasSubtasks
                  ? t("progressWithSubtasks", { completed, total })
                  : t("progress")}
              </span>
              <span className={hasSubtasks ? "font-semibold text-[var(--color-text)]" : undefined}>
                {hasSubtasks ? `${percent}%` : t("noSubtasksProgress", { percent })}
              </span>
            </div>
            <ProgressBar value={progress} />
            <p className="mt-2 text-[12px] leading-relaxed text-[var(--color-text-faint)]">
              {hasSubtasks
                ? t("progressHintWithSubtasks", { completed, total })
                : t("progressHintByStatus")}
            </p>
          </div>

          <SectionHeading
            testId="subtask-heading"
            title={t("subtasksProgress", { completed, total })}
            className="mt-8"
          />
          {/* 子任务与状态同属编辑权：只读态下复选框禁用、增删入口隐藏。 */}
          <SubtaskList
            subtasks={subtasks}
            onToggle={permissions.canEdit ? handleToggleSubtask : undefined}
            onAdd={
              permissions.canEdit && onAction.addSubtask
                ? handleAddSubtask
                : undefined
            }
            onRemove={
              permissions.canEdit && onAction.removeSubtask
                ? handleRemoveSubtask
                : undefined
            }
          />

        </div>

        <aside className="min-w-0 min-[1180px]:row-start-1 min-[1180px]:row-span-2 min-[1180px]:self-start">
          <SectionHeading title={t("taskProperties")} className="mb-2" />
          <PropertyList className="gap-0.5">
            <PropertyRow
              label={t("statusLabel")}
              icon={<CheckCircle2Icon />}
              interactive={permissions.canEdit}
            >
              {/* 只读（团队态非责任人 / 非管理员）时只展示状态；可编辑时状态胶囊本身
                  就是菜单触发器，避免状态值和“更改”按钮形成重复操作入口。 */}
              {permissions.canEdit ? (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild disabled={statusPending !== null}>
                    <Button
                      variant="quiet"
                      size="sm"
                      data-testid="detail-status-menu"
                      aria-label={`${t("change")} · ${t("statusLabel")} · ${tStatus(STATUS_LABEL_KEY[status])}`}
                      className={`${PROPERTY_VALUE_CONTROL_CLASS} gap-1.5`}
                    >
                      <StatusTag status={status} />
                      {statusPending === status ? (
                        <Loader2Icon aria-hidden="true" className="size-3.5 animate-spin" />
                      ) : (
                        <ChevronDownIcon aria-hidden="true" className="size-3.5 text-[var(--color-text-faint)]" />
                      )}
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="start">
                    {STATUS_ORDER.map((candidate) => (
                      <DropdownMenuItem
                        key={candidate}
                        disabled={candidate === status}
                        onSelect={() => {
                          void changeStatus(candidate);
                        }}
                      >
                        {tStatus(STATUS_LABEL_KEY[candidate])}
                      </DropdownMenuItem>
                    ))}
                  </DropdownMenuContent>
                </DropdownMenu>
              ) : (
                <StatusTag status={status} className={PROPERTY_VALUE_BADGE_CLASS} />
              )}
            </PropertyRow>

            <PropertyRow
              label={t("priority")}
              icon={<FlagIcon />}
              interactive={permissions.canEdit}
            >
              {permissions.canEdit ? (
                <Select
                  value={priority}
                  onValueChange={(value) => {
                    void changePriority(value as TaskPriority);
                  }}
                  disabled={priorityPending}
                >
                  <SelectTrigger
                    variant="ghost"
                    className={`${PROPERTY_VALUE_CONTROL_CLASS} max-w-full`}
                    aria-label={t("priority")}
                    data-testid="detail-priority-select"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {TASK_PRIORITIES.map((candidate) => (
                      <SelectItem
                        key={candidate}
                        value={candidate}
                        disabled={candidate === priority}
                      >
                        {t(priorityLabelKey(candidate))}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <PriorityChip priority={priority} />
              )}
            </PropertyRow>

            {milestoneOptions && milestoneOptions.length > 0 ? (
              <PropertyRow
                label={t("milestoneLabel")}
                icon={<DiamondIcon />}
                interactive={permissions.canEdit}
              >
                {permissions.canEdit ? (
                  <Select
                    value={task.milestoneId ?? ""}
                    onValueChange={(value) => {
                      void onAction.updateTask({ milestoneId: value || null });
                    }}
                    data-testid="detail-milestone-select"
                  >
                    <SelectTrigger
                      variant="ghost"
                      className={`${PROPERTY_VALUE_CONTROL_CLASS} max-w-full`}
                      aria-label={t("milestoneLabel")}
                    >
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="">{t("milestoneNone")}</SelectItem>
                      {milestoneOptions.map((option) => (
                        <SelectItem key={option.id} value={option.id}>
                          {option.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                ) : (
                  <span className="text-[13px] text-[var(--color-text-secondary)]">
                    {milestoneOptions.find((o) => o.id === task.milestoneId)?.name ?? "-"}
                  </span>
                )}
              </PropertyRow>
            ) : null}

            <PropertyRow
              label={t("assigneeLabel")}
              icon={<UserIcon />}
              interactive={
                permissions.canAssign &&
                Boolean(assigneeOptions) &&
                Boolean(onAssign)
              }
            >
              {permissions.canAssign &&
              assigneeOptions &&
              onAssign ? (
                <div className="flex w-full min-w-0 flex-col items-start gap-0.5">
                  <Select
                    value={assigneeId ?? undefined}
                    onValueChange={(value) => {
                      void handleAssign(value);
                    }}
                    disabled={assigneePending}
                  >
                    <SelectTrigger
                      variant="ghost"
                      className={`${PROPERTY_VALUE_CONTROL_CLASS} max-w-full`}
                      aria-label={t("assigneeLabel")}
                      data-testid="detail-assignee-select"
                    >
                      <SelectValue placeholder={t("unassigned")} />
                    </SelectTrigger>
                    <SelectContent>
                      {assigneeChoices.map((option) => (
                        <SelectItem
                          key={option.id}
                          value={option.id}
                          disabled={option.id === assigneeId}
                        >
                          {option.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                  {assigneeEmail ? (
                    <span className="break-all text-[12px] font-normal text-[var(--color-text-faint)]">
                      {assigneeEmail}
                    </span>
                  ) : null}
                </div>
              ) : task.assigneeName ? (
                <>
                  {/* Avatar color is keyed by user id; "" is a deterministic sentinel never seeded from the name. */}
                  <UserAvatar
                    userId={task.assigneeId ?? ""}
                    name={task.assigneeName}
                    size={24}
                  />
                  <div className="min-w-0">
                    <div className="break-words">{task.assigneeName}</div>
                    {assigneeEmail ? (
                      <div className="break-all text-[12px] font-normal text-[var(--color-text-faint)]">
                        {assigneeEmail}
                      </div>
                    ) : null}
                  </div>
                </>
              ) : (
                <span className="font-normal text-[var(--color-text-faint)]">
                  {t("unassigned")}
                </span>
              )}
            </PropertyRow>

            <PropertyRow
              label={t("startDateLabel")}
              icon={<CalendarDaysIcon />}
              interactive={permissions.canEdit}
              className="mt-2"
            >
              {permissions.canEdit ? (
                <PropertyDateField
                  value={startDateValue}
                  label={t("startDateLabel")}
                  testId="detail-start-date"
                  disabled={datePending !== null}
                  onCommit={(value) => void handleDateChange("start", value)}
                  className={`${PROPERTY_VALUE_CONTROL_CLASS} w-full min-w-0 cursor-pointer border-transparent bg-transparent shadow-none hover:bg-[var(--color-surface-hover)] focus-visible:border-transparent [&::-webkit-datetime-edit]:px-0`}
                />
              ) : startDateValue ? (
                <span>{formatTaskDate(startDateValue)}</span>
              ) : (
                <span className="font-normal text-[var(--color-text-faint)]">—</span>
              )}
            </PropertyRow>

            <PropertyRow
              label={t("dueDateLabel")}
              icon={<CalendarDaysIcon />}
              interactive={permissions.canEdit}
            >
              {permissions.canEdit ? (
                <span className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                  <PropertyDateField
                    value={dueDateValue}
                    label={t("dueDateLabel")}
                    testId="detail-due-date"
                    disabled={datePending !== null}
                    onCommit={(value) => void handleDateChange("due", value)}
                    className={`${PROPERTY_VALUE_CONTROL_CLASS} w-[148px] min-w-0 flex-1 cursor-pointer border-transparent bg-transparent shadow-none hover:bg-[var(--color-surface-hover)] focus-visible:border-transparent [&::-webkit-datetime-edit]:px-0`}
                  />
                  {overdue ? (
                    <span className="font-semibold text-[var(--status-overdue)]">
                      {tDate("overdue")}
                    </span>
                  ) : null}
                  {dueSoon ? <DueTag tone="soon">{t("dueSoonTag")}</DueTag> : null}
                </span>
              ) : dueDateValue ? (
                <>
                  <span>{formatTaskDate(dueDateValue)}</span>
                  {overdue ? (
                    <span className="font-semibold text-[var(--status-overdue)]">
                      {tDate("overdue")}
                    </span>
                  ) : null}
                  {dueSoon ? <DueTag tone="soon">{t("dueSoonTag")}</DueTag> : null}
                </>
              ) : (
                <span className="font-normal text-[var(--color-text-faint)]">—</span>
              )}
            </PropertyRow>

            <PropertyRow label={t("projectLabel")} icon={<FolderIcon />}>
              {task.projectId && task.projectName ? (
                <Link
                  href={backHref}
                  className="min-w-0 break-words text-[var(--color-primary)] no-underline hover:underline"
                >
                  {task.projectName}
                </Link>
              ) : (
                <span className="font-normal text-[var(--color-text-faint)]">—</span>
              )}
            </PropertyRow>

            {task.creatorName ? (
              <PropertyRow label={t("creatorLabel")} icon={<Clock3Icon />} className="mt-2">
                <span className="font-normal text-[var(--color-text-muted)]">
                  {t("createdAtLine", {
                    name: task.creatorName,
                    date: formatShanghaiDate(task.createdAt),
                  })}
                </span>
              </PropertyRow>
            ) : null}
          </PropertyList>

          {/* 文案以责任人视角写成，故按身份（assigneeId === currentUserId）
              判断——canAssign 表示「可以改派」，owner/admin 也拥有，用它判断
              会让非责任人看到「你是此任务的责任人」。责任人选择器由
              permissions.canAssign 门控。 */}
          {shouldShowAssigneeCallout({
            currentUserId,
            assigneeId: task.assigneeId,
            canEdit: permissions.canEdit,
          }) ? (
            <div
              className="mt-6 flex items-start gap-2 rounded-[var(--radius-8)] bg-[var(--info-bg)] px-3 py-2.5 text-[12px] leading-relaxed text-[var(--info-600)]"
            >
              <span aria-hidden="true">ℹ</span>
              <span>{t(assigneeCalloutKey(permissions.canEdit))}</span>
            </div>
          ) : null}
        </aside>

        <section
          aria-labelledby="task-comments-heading"
          className="min-w-0 min-[1180px]:col-start-1 min-[1180px]:row-start-2"
        >
          <SectionHeading
            id="task-comments-heading"
            title={t("commentsCount", { count: task.comments.length })}
          />
          <CommentBox
            comments={task.comments}
            currentUserId={currentUserId ?? task.assigneeId ?? ""}
            onAdd={onAction.addComment}
            onDelete={onAction.deleteComment}
          />
        </section>
      </div>

      <TaskFormDialog
        open={editOpen}
        onOpenChange={setEditOpen}
        mode="edit"
        workspaceId={workspaceId ?? task.workspaceId}
        projects={(projectOptions ?? []).map(({ id, name }) => ({ id, name }))}
        allowNoProject
        members={assigneeOptions}
        tagPool={tagPool ?? []}
        milestoneOptionsByProject={milestoneOptionsByProject ?? {}}
        attachments={attachments ?? []}
        attachmentTaskId={task.id}
        onDeleteAttachment={onDeleteAttachment}
        initialValues={{
          title: task.title,
          projectId: task.projectId ?? null,
          milestoneId: task.milestoneId ?? null,
          assigneeId: task.assigneeId ?? null,
          priority: task.priority,
          tagIds: task.tags?.map((item) => item.id) ?? [],
          startDate: task.startDate ?? null,
          dueDate: task.dueDate ?? null,
          description: task.description ?? "",
        }}
        onSubmit={handleSaveTask}
        onAttachmentsCommitted={() => router.refresh()}
        onSuccess={() => setEditOpen(false)}
        titleTestId="task-edit-title"
        submitTestId="task-edit-save"
      />

      <ConfirmModal
        open={deleteOpen}
        title={t("deleteTask")}
        content={t("deleteConfirm", { title: task.title })}
        confirmText={tCommon("delete")}
        danger
        loading={deleting}
        onConfirm={handleDelete}
        onCancel={() => setDeleteOpen(false)}
      />
    </PageContainer>
  );
}
