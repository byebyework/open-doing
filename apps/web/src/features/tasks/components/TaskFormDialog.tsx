"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { CalendarPlusIcon, CheckIcon, DiamondIcon, FlagIcon, FolderIcon, Loader2Icon, Maximize2, Minimize2, MoreHorizontal, UserIcon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { z } from "zod";

import { DialogShell } from "@/components/ui/DialogShell";
import { CharCounter } from "@/components/ui/CharCounter";
import { DatePill } from "@/components/ui/date-picker";
import { priorityLabelKey } from "@/components/ui/PriorityChip";
import { Alert } from "@/components/ui/shadcn/alert";
import { Button } from "@/components/ui/shadcn/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/shadcn/dropdown-menu";
import { DialogFooter } from "@/components/ui/shadcn/dialog";
import { Input } from "@/components/ui/shadcn/input";
import { Textarea } from "@/components/ui/shadcn/textarea";
import { UserAvatar } from "@/components/ui/UserAvatar";
import {
  TaskAttachmentField,
  type DraftAttachment,
  type ExistingAttachmentState,
} from "@/features/task-attachments/components/TaskAttachmentField";
import { uploadTaskAttachment } from "@/features/task-attachments/upload-task-attachment";
import { deleteTaskAttachmentAction } from "@/features/task-attachments/actions";
import {
  MAX_TASK_ATTACHMENT_FILE_SIZE,
  isAllowedTaskAttachmentFileName,
} from "@open-doing/core/features/task-attachments/policy";
import type { TaskAttachmentItem } from "@open-doing/types";
import { applyActionErrors } from "@/lib/action-form";
import { AttrPillMenu } from "@/features/projects/components/AttrPillMenu";
import { TaskTagPicker } from "@/features/tags/components/TaskTagPicker";
import {
  TASK_DESCRIPTION_MAX_LENGTH,
  TASK_TITLE_MAX_LENGTH,
} from "@open-doing/core/lib/task-fields";
import { TASK_PRIORITIES, type Tag, type TaskPriority } from "@open-doing/types";

import type { ActionResult } from "@/features/auth/actions";

export interface TaskFormSubmitValues {
  title: string;
  projectId: string | null;
  milestoneId: string | null;
  assigneeId: string | null;
  priority: TaskPriority;
  tagIds: string[];
  startDate: string | null;
  dueDate: string | null;
  description: string;
}

export interface TaskFormProjectGroup {
  label: string;
  options: { projectId: string | null; label: string }[];
}

export interface TaskFormDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: "create" | "edit";
  space: "personal" | "team";
  teamId?: string;
  projects: { id: string; name: string }[];
  allowNoProject: boolean;
  defaultProjectId?: string | null;
  defaultAssigneeId?: string | null;
  members?: { id: string; name: string }[];
  tagPool: Tag[];
  milestoneOptionsByProject: Record<string, { id: string; name: string }[]>;
  initialValues?: Partial<TaskFormSubmitValues>;
  onProjectChange?: (projectId: string | null) => void;
  onSubmit: (values: TaskFormSubmitValues) => Promise<ActionResult<unknown>>;
  onSuccess: () => void;
  submitLabel?: string;
  testIdPrefix?: string;
  titleTestId?: string;
  submitTestId?: string;
  /** 分组渲染项目选项（仪表盘跨空间用）；提供时 `projects` 仅用于回显查找。 */
  projectGroups?: TaskFormProjectGroup[];
  /** 覆盖项目 pill 的标签文案（缺省按 space 取 tasks.projectLabel / spaceProjectLabel）。 */
  projectMenuLabel?: string;
  /** 编辑态已有附件（RSC 预取）；新建态不传。 */
  attachments?: TaskAttachmentItem[];
  /** 编辑态任务 ID；新建态从 create action 返回值读取。 */
  attachmentTaskId?: string;
  /** 可注入的附件删除回调（测试/定制用）；缺省走 task attachment server action。 */
  onDeleteAttachment?: (attachmentId: string) => Promise<ActionResult<unknown>>;
  /** 附件上传/删除全部同步成功后的提交后回调（用于刷新 RSC 详情数据）。 */
  onAttachmentsCommitted?: () => void | Promise<void>;
}

/** 「不属于项目」在表单里的哨兵值，提交时统一映射为 projectId: null。 */
const NO_PROJECT = "__none__";

function projectExists(
  projects: { id: string; name: string }[],
  id: string | null | undefined,
): boolean {
  return !!id && projects.some((project) => project.id === id);
}

function resolveInitialProjectId(input: {
  projects: { id: string; name: string }[];
  allowNoProject: boolean;
  defaultProjectId?: string | null;
  initialValues?: Partial<TaskFormSubmitValues>;
}): string {
  const { projects, allowNoProject, defaultProjectId, initialValues } = input;
  if (initialValues && initialValues.projectId !== undefined) {
    if (initialValues.projectId === null) {
      return allowNoProject ? NO_PROJECT : "";
    }
    if (projectExists(projects, initialValues.projectId)) {
      return initialValues.projectId;
    }
    return initialValues.projectId;
  }
  if (projectExists(projects, defaultProjectId)) {
    return defaultProjectId!;
  }
  if (allowNoProject) return NO_PROJECT;
  return projects[0]?.id ?? "";
}

function resolveAssigneeId(input: {
  space: "personal" | "team";
  members: { id: string; name: string }[];
  defaultAssigneeId?: string | null;
  hasInitial: boolean;
  initialAssigneeId?: string | null;
}): string {
  const { space, members, defaultAssigneeId, hasInitial, initialAssigneeId } = input;
  if (space !== "team" || members.length === 0) return "";
  if (hasInitial) {
    return initialAssigneeId &&
      members.some((member) => member.id === initialAssigneeId)
      ? initialAssigneeId
      : "";
  }
  if (
    defaultAssigneeId &&
    members.some((member) => member.id === defaultAssigneeId)
  ) {
    return defaultAssigneeId;
  }
  return members[0]?.id ?? "";
}

/**
 * 任务新建 / 编辑共享表单（900 档 structured 壳）。
 *
 * `projectId` 在表单内用 NO_PROJECT 哨兵承载空值，提交时统一映射为 null；
 * 团队形态项目必选、个人/仪表盘经 allowNoProject 提供「不属于项目」。
 * 每次打开经 generation 更换内层 form key，等价 resetFields（不写 useEffect）；
 * 退出保持窗口内 `open === false` 作提交幂等闸门。
 */
export function TaskFormDialog({
  open,
  onOpenChange,
  mode,
  space,
  teamId,
  projects,
  allowNoProject,
  defaultProjectId,
  defaultAssigneeId,
  members = [],
  tagPool,
  milestoneOptionsByProject,
  initialValues,
  onProjectChange,
  onSubmit,
  onSuccess,
  submitLabel,
  testIdPrefix = "task",
  titleTestId,
  submitTestId,
  projectGroups,
  projectMenuLabel,
  attachments,
  attachmentTaskId,
  onDeleteAttachment,
  onAttachmentsCommitted,
}: TaskFormDialogProps) {
  const t = useTranslations("tasks");
  const tCommon = useTranslations("common");
  const [generation, setGeneration] = useState(0);
  const [syncedOpen, setSyncedOpen] = useState(open);
  const [expanded, setExpanded] = useState(false);
  if (open !== syncedOpen) {
    setSyncedOpen(open);
    if (open) {
      setGeneration((current) => current + 1);
      setExpanded(false);
    }
  }
  const resolvedSubmitLabel =
    submitLabel ?? (mode === "edit" ? tCommon("save") : t("okCreateTask"));

  return (
    <DialogShell
      open={open}
      onOpenChange={onOpenChange}
      size={expanded ? "structured" : "structuredCompact"}
      animatedSize
      hideTitle
      title={mode === "edit" ? t("editTask") : t("newTaskTitle")}
      headerActions={
        <button
          type="button"
          data-testid="task-dialog-expand-toggle"
          aria-expanded={expanded}
          aria-label={expanded ? t("collapseDialog") : t("expandDialog")}
          onClick={() => setExpanded((current) => !current)}
          className="grid size-6 place-items-center rounded-[var(--radius-4)] text-[var(--ink-500)] opacity-70 transition-colors hover:bg-[var(--surface-subtle)] hover:opacity-100 focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--primary)]"
        >
          {expanded ? (
            <Minimize2 className="size-4" aria-hidden="true" />
          ) : (
            <Maximize2 className="size-4" aria-hidden="true" />
          )}
        </button>
      }
    >
      <TaskFormBody
        key={generation}
        open={open}
        expanded={expanded}
        onOpenChange={onOpenChange}
        mode={mode}
        space={space}
        teamId={teamId}
        projects={projects}
        allowNoProject={allowNoProject}
        defaultProjectId={defaultProjectId}
        defaultAssigneeId={defaultAssigneeId}
        members={members}
        tagPool={tagPool}
        milestoneOptionsByProject={milestoneOptionsByProject}
        initialValues={initialValues}
        onProjectChange={onProjectChange}
        onSubmit={onSubmit}
        onSuccess={onSuccess}
        submitLabel={resolvedSubmitLabel}
        testIdPrefix={testIdPrefix}
        titleTestId={titleTestId}
        submitTestId={submitTestId}
        projectGroups={projectGroups}
        projectMenuLabel={projectMenuLabel}
        attachments={attachments}
        attachmentTaskId={attachmentTaskId}
        onDeleteAttachment={onDeleteAttachment}
        onAttachmentsCommitted={onAttachmentsCommitted}
      />
    </DialogShell>
  );
}

type TaskFormBodyProps = TaskFormDialogProps & { expanded: boolean };

function TaskFormBody({
  open,
  expanded,
  onOpenChange,
  mode,
  space,
  teamId,
  projects,
  allowNoProject,
  defaultProjectId,
  defaultAssigneeId,
  members = [],
  tagPool,
  milestoneOptionsByProject,
  initialValues,
  onProjectChange,
  onSubmit,
  onSuccess,
  submitLabel,
  testIdPrefix = "task",
  titleTestId,
  submitTestId,
  projectGroups,
  projectMenuLabel,
  attachments,
  attachmentTaskId,
  onDeleteAttachment,
  onAttachmentsCommitted,
}: TaskFormBodyProps) {
  const t = useTranslations("tasks");
  const tCommon = useTranslations("common");

  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [extraErrors, setExtraErrors] = useState<Record<string, string>>({});
  const tAttachments = useTranslations("taskAttachments");
  const [existingAttachments, setExistingAttachments] = useState<ExistingAttachmentState[]>(
    () => (attachments ?? []).map((attachment) => ({ ...attachment, pendingDelete: false })),
  );
  const [draftAttachments, setDraftAttachments] = useState<DraftAttachment[]>([]);
  const [attachmentPhase, setAttachmentPhase] = useState<"idle" | "syncing" | "partial-error">("idle");
  const [attachmentError, setAttachmentError] = useState<string | null>(null);
  const committedTaskIdRef = useRef<string | null>(attachmentTaskId ?? null);

  const [initial] = useState(() => {
    const initialProjectId = resolveInitialProjectId({
      projects,
      allowNoProject,
      defaultProjectId,
      initialValues,
    });
    const hasInitialAssignee = initialValues?.assigneeId !== undefined;
    return {
      form: {
        title: initialValues?.title ?? "",
        projectId: initialProjectId,
        milestoneId: initialValues?.milestoneId ?? "",
        priority: initialValues?.priority ?? ("medium" as TaskPriority),
        startDate: initialValues?.startDate ?? "",
        dueDate: initialValues?.dueDate ?? "",
        description: initialValues?.description ?? "",
      },
      assigneeId: resolveAssigneeId({
        space,
        members,
        defaultAssigneeId,
        hasInitial: hasInitialAssignee,
        initialAssigneeId: initialValues?.assigneeId,
      }),
      tagIds: initialValues?.tagIds ?? [],
    };
  });

  const [assigneeId, setAssigneeId] = useState(initial.assigneeId);
  const [tagIds, setTagIds] = useState<string[]>(initial.tagIds);
  const [shownOptional, setShownOptional] = useState(() => ({
    milestone: Boolean(initial.form.milestoneId),
    startDate: Boolean(initial.form.startDate),
    dueDate: Boolean(initial.form.dueDate),
  }));

  const contextKey = `${space}:${teamId ?? ""}`;
  const [syncedContextKey, setSyncedContextKey] = useState(contextKey);
  if (contextKey !== syncedContextKey) {
    setSyncedContextKey(contextKey);
    setAssigneeId(
      resolveAssigneeId({
        space,
        members,
        defaultAssigneeId,
        hasInitial: false,
      }),
    );
    setTagIds((current) => {
      const next = current.filter((id) =>
        tagPool.some((tag) => tag.id === id),
      );
      return next.length === current.length ? current : next;
    });
  }

  const projectRequired = space === "team" || !allowNoProject;
  const schema = z.object({
    title: z
      .string()
      .trim()
      .min(1, t("titleRequired"))
      .max(TASK_TITLE_MAX_LENGTH, t("titleTooLong", { max: TASK_TITLE_MAX_LENGTH })),
    projectId: projectRequired
      ? z.string().refine((value) => value !== "" && value !== NO_PROJECT, {
          message: t("projectRequired"),
        })
      : z.string(),
    milestoneId: z.string(),
    priority: z.string(),
    startDate: z.string(),
    dueDate: z.string(),
    description: z
      .string()
      .refine(
        (value) => value.trim().length <= TASK_DESCRIPTION_MAX_LENGTH,
        t("descriptionTooLong", { max: TASK_DESCRIPTION_MAX_LENGTH }),
      ),
  });
  type FormValues = z.infer<typeof schema>;

  const {
    register,
    control,
    handleSubmit,
    setError,
    setValue,
    watch,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: initial.form,
  });

  const projectValue = watch("projectId");
  const milestoneValue = watch("milestoneId");
  const priorityValue = watch("priority");
  const descriptionValue = watch("description");

  const milestoneProjectKey =
    projectValue && projectValue !== NO_PROJECT ? projectValue : null;
  const milestoneOptions = milestoneProjectKey
    ? (milestoneOptionsByProject[milestoneProjectKey] ?? [])
    : [];
  const showMilestone =
    milestoneProjectKey !== null &&
    (milestoneOptions.length > 0 ||
      (mode === "edit" && Boolean(milestoneValue)));

  const showAssignee = space === "team" && members.length > 0;

  const currentAssignee = members.find((member) => member.id === assigneeId);
  const assigneeDisplay = !currentAssignee
    ? t("unassigned")
    : currentAssignee.id === defaultAssigneeId
      ? t("memberSelf", { name: currentAssignee.name })
      : currentAssignee.name;

  function projectDisplayValue(): string | undefined {
    if (projectGroups) {
      const targetId = projectValue === NO_PROJECT ? null : projectValue;
      for (const group of projectGroups) {
        const found = group.options.find((option) => option.projectId === targetId);
        if (found) return found.label;
      }
      if (projectValue === NO_PROJECT) return t("noProjectOption");
      return projects.find((project) => project.id === projectValue)?.name;
    }
    if (projectValue === NO_PROJECT) return t("personalLooseOption");
    if (!projectValue) return undefined;
    const project = projects.find((item) => item.id === projectValue);
    if (!project) return undefined;
    return space === "team"
      ? project.name
      : t("personalProjectOption", { name: project.name });
  }

  function selectProject(nextProjectId: string | null): void {
    setValue("projectId", nextProjectId ?? NO_PROJECT);
    setValue("milestoneId", "");
    onProjectChange?.(nextProjectId);
  }

  const fieldIdPrefix =
    testIdPrefix === "task"
      ? space === "team"
        ? "team"
        : "personal"
      : testIdPrefix;
  const titleTestIdValue = titleTestId ?? `${testIdPrefix}-title-input`;
  const submitTestIdValue = submitTestId ?? `${testIdPrefix}-submit-button`;
  const titleErrorId = `${fieldIdPrefix}-task-title-error`;
  const descriptionId = `${fieldIdPrefix}-task-description`;
  const descriptionErrorId = `${descriptionId}-error`;
  const startDateId = `${fieldIdPrefix}-task-start-date`;
  const dueDateId = `${fieldIdPrefix}-task-due-date`;

  function patchDraft(clientId: string, patch: Partial<DraftAttachment>) {
    setDraftAttachments((current) =>
      current.map((draft) => (draft.clientId === clientId ? { ...draft, ...patch } : draft)),
    );
  }

  function handleSelectAttachmentFiles(files: File[]) {
    const nextDrafts: DraftAttachment[] = files.map((file) => {
      const validSize = file.size <= MAX_TASK_ATTACHMENT_FILE_SIZE;
      const validType = isAllowedTaskAttachmentFileName(file.name);
      const valid = validSize && validType;
      return {
        clientId:
          typeof crypto !== "undefined" && "randomUUID" in crypto
            ? crypto.randomUUID()
            : `${Date.now()}-${Math.random()}`,
        file,
        status: valid ? "ready" : "error",
        progress: 0,
        validationError: !valid,
        error: !validSize
          ? tAttachments("fileTooLarge")
          : !validType
            ? tAttachments("typeNotAllowed")
            : undefined,
      } as DraftAttachment;
    });
    setDraftAttachments((current) => [...current, ...nextDrafts]);
  }

  function handleRemoveDraft(clientId: string) {
    setDraftAttachments((current) => current.filter((draft) => draft.clientId !== clientId));
  }

  function handleMarkExistingForDelete(attachmentId: string) {
    setExistingAttachments((current) =>
      current.map((attachment) =>
        attachment.id === attachmentId ? { ...attachment, pendingDelete: true } : attachment,
      ),
    );
  }

  function handleUndoExistingDelete(attachmentId: string) {
    setExistingAttachments((current) =>
      current.map((attachment) =>
        attachment.id === attachmentId ? { ...attachment, pendingDelete: false } : attachment,
      ),
    );
  }

  async function uploadDraft(taskId: string, draft: DraftAttachment): Promise<boolean> {
    patchDraft(draft.clientId, {
      status: "uploading",
      progress: 0,
      error: undefined,
      validationError: false,
    });
    try {
      const saved = await uploadTaskAttachment({
        file: draft.file,
        taskId,
        onProgress: (progress) => patchDraft(draft.clientId, { progress }),
      });
      patchDraft(draft.clientId, {
        status: "uploaded",
        progress: 100,
        serverAttachment: saved,
      });
      return true;
    } catch (error) {
      patchDraft(draft.clientId, {
        status: "error",
        error: error instanceof Error && error.message ? error.message : tAttachments("networkError"),
      });
      return false;
    }
  }

  async function syncAttachments(taskId: string): Promise<boolean> {
    setAttachmentPhase("syncing");
    setAttachmentError(null);
    let allSucceeded = true;

    for (const attachment of existingAttachments.filter((item) => item.pendingDelete)) {
      const result = onDeleteAttachment
        ? await onDeleteAttachment(attachment.id)
        : await deleteTaskAttachmentAction(attachment.id);
      if (!result.ok) {
        allSucceeded = false;
        setAttachmentError(result.errors.form ?? tAttachments("deleteDenied"));
        break;
      }
      setExistingAttachments((current) => current.filter((item) => item.id !== attachment.id));
    }

    if (allSucceeded) {
      const queue = draftAttachments.filter(
        (draft) => draft.status !== "uploaded" && !draft.validationError,
      );
      for (const draft of queue) {
        const uploaded = await uploadDraft(taskId, draft);
        if (!uploaded) allSucceeded = false;
      }
    }

    setAttachmentPhase(allSucceeded ? "idle" : "partial-error");
    return allSucceeded;
  }

  async function handleRetryAttachments() {
    if (!committedTaskIdRef.current || submitting || attachmentPhase === "syncing") return;
    setSubmitting(true);
    try {
      const succeeded = await syncAttachments(committedTaskIdRef.current);
      if (succeeded) {
        await onAttachmentsCommitted?.();
        onSuccess();
      }
    } finally {
      setSubmitting(false);
    }
  }

  const handleValidSubmit = handleSubmit(async (values) => {
    // WHY: 成功分支会关闭弹窗，但内容在退出保持窗口（约 200ms）内仍可交互；
    // 期间按钮恢复可点/可回车提交，这里按 open 做幂等闸门避免重复创建。
    if (!open || submitting || attachmentPhase === "syncing") return;

    if (projectRequired && (values.projectId === "" || values.projectId === NO_PROJECT)) {
      setError("projectId", { message: t("projectRequired") });
      return;
    }

    setSubmitting(true);
    setFormError(null);
    setExtraErrors({});

    const projectId =
      values.projectId === NO_PROJECT || values.projectId === ""
        ? null
        : values.projectId;
    const milestoneId =
      projectId !== null && values.milestoneId.trim()
        ? values.milestoneId
        : null;

    try {
      const result = await onSubmit({
        title: values.title,
        projectId,
        milestoneId,
        assigneeId: showAssignee && assigneeId ? assigneeId : null,
        priority: values.priority as TaskPriority,
        tagIds,
        startDate: values.startDate.trim() ? values.startDate : null,
        dueDate: values.dueDate.trim() ? values.dueDate : null,
        description: values.description ?? "",
      });

      if (!result.ok) {
        applyActionErrors(result.errors, {
          setFieldError: (name, message) => {
            if (
              name === "title" ||
              name === "projectId" ||
              name === "milestoneId" ||
              name === "priority" ||
              name === "startDate" ||
              name === "dueDate" ||
              name === "description"
            ) {
              setError(name, { message });
              return;
            }
            if (name === "assigneeId" || name === "tagIds") {
              setExtraErrors((current) => ({ ...current, [name]: message }));
              return;
            }
            setFormError(message);
          },
          onFormError: setFormError,
        });
        return;
      }

      const resultData = result.data as { id?: string } | null | undefined;
      const resolvedTaskId =
        mode === "edit"
          ? (attachmentTaskId ?? committedTaskIdRef.current)
          : (resultData?.id ?? committedTaskIdRef.current);
      const hasAttachmentChanges =
        draftAttachments.length > 0 || existingAttachments.some((item) => item.pendingDelete);

      if (!hasAttachmentChanges) {
        onSuccess();
        return;
      }
      if (!resolvedTaskId) {
        setFormError(tAttachments("invalidTarget"));
        return;
      }

      committedTaskIdRef.current = resolvedTaskId;
      const attachmentsSucceeded = await syncAttachments(resolvedTaskId);
      if (attachmentsSucceeded) {
        await onAttachmentsCommitted?.();
        onSuccess();
      }
    } catch {
      setFormError(tCommon("networkError"));
    } finally {
      setSubmitting(false);
    }
  });

  const pillFieldErrors: { key: string; message: string | undefined }[] = [
    { key: "projectId", message: errors.projectId?.message },
    { key: "milestoneId", message: errors.milestoneId?.message },
    { key: "assigneeId", message: extraErrors.assigneeId },
    { key: "priority", message: errors.priority?.message },
    { key: "tagIds", message: extraErrors.tagIds },
    { key: "startDate", message: errors.startDate?.message },
    { key: "dueDate", message: errors.dueDate?.message },
  ];
  const hasHiddenOptional =
    (showMilestone && !shownOptional.milestone) ||
    !shownOptional.startDate ||
    !shownOptional.dueDate;

  return (
    <form
      onSubmit={handleValidSubmit}
      noValidate
      className="flex min-h-0 flex-1 flex-col gap-3"
    >
      {formError ? (
        <Alert variant="destructive" role="alert">
          {formError}
        </Alert>
      ) : null}

      <Input
        type="text"
        data-testid={titleTestIdValue}
        placeholder={t("titlePlaceholder")}
        maxLength={TASK_TITLE_MAX_LENGTH}
        autoFocus
        aria-invalid={errors.title ? true : undefined}
        aria-describedby={errors.title ? titleErrorId : undefined}
        disabled={submitting}
        className="h-auto border-none bg-transparent px-0 text-[24px] font-semibold tracking-[-0.01em] shadow-none placeholder:font-medium placeholder:text-[var(--ink-400)] focus-visible:ring-0 dark:bg-transparent md:text-[24px]"
        {...register("title")}
      />
      {errors.title ? (
        <p id={titleErrorId} className="text-[13px] text-[var(--error)]">
          {errors.title.message}
        </p>
      ) : null}

      <div
        className={
          expanded ? "mt-1 flex min-h-0 flex-1 flex-col" : "mt-1 flex flex-col"
        }
      >
        <Textarea
          id={descriptionId}
          placeholder={t("descriptionPlaceholder")}
          aria-invalid={errors.description ? true : undefined}
          aria-describedby={errors.description ? descriptionErrorId : undefined}
          disabled={submitting}
          className={`resize-none border-none bg-transparent px-0 py-1 text-[15px] leading-relaxed shadow-none placeholder:text-[var(--ink-400)] focus-visible:ring-0 dark:bg-transparent md:text-[15px] ${
            expanded ? "min-h-[120px] flex-1" : "min-h-[72px]"
          }`}
          {...register("description")}
        />
        {(descriptionValue?.length ?? 0) > 0 || expanded ? (
          <CharCounter value={descriptionValue ?? ""} max={TASK_DESCRIPTION_MAX_LENGTH} />
        ) : null}
      </div>
      {errors.description ? (
        <p id={descriptionErrorId} className="text-[13px] text-[var(--error)]">
          {errors.description.message}
        </p>
      ) : null}

      <div className="flex flex-wrap items-center gap-2">
        <AttrPillMenu
          testid={`${testIdPrefix}-priority-select`}
          icon={<FlagIcon className="size-4" aria-hidden="true" />}
          label={t("priority")}
          value={t(priorityLabelKey(priorityValue as TaskPriority))}
          disabled={submitting}
        >
          {TASK_PRIORITIES.map((candidate) => (
            <DropdownMenuItem
              key={candidate}
              data-testid={`${testIdPrefix}-priority-option-${candidate}`}
              onSelect={() => {
                setValue("priority", candidate);
              }}
            >
              <FlagIcon
                className="size-4 text-[var(--color-text-muted)]"
                aria-hidden="true"
              />
              {t(priorityLabelKey(candidate))}
            </DropdownMenuItem>
          ))}
        </AttrPillMenu>

        {showAssignee ? (
          <AttrPillMenu
            testid={`${testIdPrefix}-assignee-select`}
            icon={<UserIcon className="size-4" aria-hidden="true" />}
            label={t("assigneeLabel")}
            value={assigneeDisplay}
            disabled={submitting}
          >
            {members.map((member) => (
              <DropdownMenuItem
                key={member.id}
                data-testid={`${testIdPrefix}-assignee-option-${member.id}`}
                onSelect={() => {
                  setAssigneeId(member.id);
                }}
              >
                <UserAvatar userId={member.id} name={member.name} size={22} />
                <span className="flex-1">
                  {member.id === defaultAssigneeId
                    ? t("memberSelf", { name: member.name })
                    : member.name}
                </span>
                {assigneeId === member.id ? (
                  <CheckIcon
                    className="size-4 text-[var(--color-text)]"
                    aria-hidden="true"
                  />
                ) : null}
              </DropdownMenuItem>
            ))}
          </AttrPillMenu>
        ) : null}

        <AttrPillMenu
          testid={`${testIdPrefix}-project-select`}
          icon={<FolderIcon className="size-4" aria-hidden="true" />}
          label={
            projectMenuLabel ??
            (space === "team" ? t("projectPillLabel") : t("spaceProjectLabel"))
          }
          value={projectDisplayValue()}
          valueActive={Boolean(projectGroups)}
          disabled={submitting}
        >
          {projectGroups ? (
            projectGroups.map((group, index) => (
              <div key={`${group.label}-${index}`}>
                <DropdownMenuLabel>{group.label}</DropdownMenuLabel>
                {group.options.map((option) => {
                  const value = option.projectId ?? NO_PROJECT;
                  return (
                    <DropdownMenuItem
                      key={value}
                      data-testid={`${testIdPrefix}-project-option-${value}`}
                      onSelect={() => {
                        selectProject(option.projectId);
                      }}
                    >
                      <FolderIcon
                        className="size-4 text-[var(--color-text-muted)]"
                        aria-hidden="true"
                      />
                      <span className="flex-1">{option.label}</span>
                      {projectValue === value ? (
                        <CheckIcon
                          className="size-4 text-[var(--color-text)]"
                          aria-hidden="true"
                        />
                      ) : null}
                    </DropdownMenuItem>
                  );
                })}
              </div>
            ))
          ) : (
            <>
              {projects.map((project) => (
                <DropdownMenuItem
                  key={project.id}
                  data-testid={`${testIdPrefix}-project-option-${project.id}`}
                  onSelect={() => {
                    selectProject(project.id);
                  }}
                >
                  <FolderIcon
                    className="size-4 text-[var(--color-text-muted)]"
                    aria-hidden="true"
                  />
                  <span className="flex-1">
                    {space === "team"
                      ? project.name
                      : t("personalProjectOption", { name: project.name })}
                  </span>
                  {projectValue === project.id ? (
                    <CheckIcon
                      className="size-4 text-[var(--color-text)]"
                      aria-hidden="true"
                    />
                  ) : null}
                </DropdownMenuItem>
              ))}
              {allowNoProject && space !== "team" ? (
                <DropdownMenuItem
                  data-testid={`${testIdPrefix}-project-option-${NO_PROJECT}`}
                  onSelect={() => {
                    selectProject(null);
                  }}
                >
                  <FolderIcon
                    className="size-4 text-[var(--color-text-muted)]"
                    aria-hidden="true"
                  />
                  <span className="flex-1">{t("personalLooseOption")}</span>
                  {projectValue === NO_PROJECT ? (
                    <CheckIcon
                      className="size-4 text-[var(--color-text)]"
                      aria-hidden="true"
                    />
                  ) : null}
                </DropdownMenuItem>
              ) : null}
            </>
          )}
        </AttrPillMenu>

        {/* 空池也渲染：TaskTagPicker 自带 tags.emptyPool 空态（入口常显）。 */}
        <TaskTagPicker
          space={
            space === "team" && teamId
              ? { kind: "team", teamId }
              : { kind: "personal" }
          }
          pool={tagPool}
          value={tagIds}
          onChange={setTagIds}
          canEdit={!submitting}
        />

        {showMilestone && shownOptional.milestone ? (
          <AttrPillMenu
            testid={`${testIdPrefix}-milestone-select`}
            icon={<DiamondIcon className="size-4" aria-hidden="true" />}
            label={t("milestoneLabel")}
            value={
              milestoneOptions.find((milestone) => milestone.id === milestoneValue)
                ?.name ?? t("milestoneNone")
            }
            disabled={submitting}
          >
            <DropdownMenuItem
              data-testid={`${testIdPrefix}-milestone-option-none`}
              onSelect={() => {
                setValue("milestoneId", "");
              }}
            >
              <DiamondIcon
                className="size-4 text-[var(--color-text-muted)]"
                aria-hidden="true"
              />
              {t("milestoneNone")}
            </DropdownMenuItem>
            {milestoneOptions.map((milestone) => (
              <DropdownMenuItem
                key={milestone.id}
                data-testid={`${testIdPrefix}-milestone-option-${milestone.id}`}
                onSelect={() => {
                  setValue("milestoneId", milestone.id);
                }}
              >
                <DiamondIcon
                  className="size-4 text-[var(--color-text-muted)]"
                  aria-hidden="true"
                />
                <span className="flex-1">{milestone.name}</span>
                {milestoneValue === milestone.id ? (
                  <CheckIcon
                    className="size-4 text-[var(--color-text)]"
                    aria-hidden="true"
                  />
                ) : null}
              </DropdownMenuItem>
            ))}
          </AttrPillMenu>
        ) : null}

        {shownOptional.startDate ? (
          <Controller
            control={control}
            name="startDate"
            render={({ field }) => (
              <DatePill
                id={startDateId}
                testid={`${testIdPrefix}-start-date-input`}
                label={t("startDateLabel")}
                value={field.value ?? ""}
                onChange={field.onChange}
                disabled={submitting}
                invalid={errors.startDate ? true : undefined}
              />
            )}
          />
        ) : null}
        {shownOptional.dueDate ? (
          <Controller
            control={control}
            name="dueDate"
            render={({ field }) => (
              <DatePill
                id={dueDateId}
                testid={`${testIdPrefix}-due-date-input`}
                label={t("dueDateLabel")}
                value={field.value ?? ""}
                onChange={field.onChange}
                disabled={submitting}
                invalid={errors.dueDate ? true : undefined}
              />
            )}
          />
        ) : null}

        {hasHiddenOptional ? (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                data-testid={`${testIdPrefix}-more-props`}
                aria-label={t("moreProperties")}
                title={t("moreProperties")}
                disabled={submitting}
                className="inline-flex size-8 items-center justify-center rounded-full border border-[var(--border)] bg-[var(--card)] text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus-ring)] disabled:opacity-50"
              >
                <MoreHorizontal className="size-4" aria-hidden="true" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              {showMilestone && !shownOptional.milestone ? (
                <DropdownMenuItem
                  data-testid={`${testIdPrefix}-more-milestone`}
                  onSelect={() =>
                    setShownOptional((current) => ({ ...current, milestone: true }))
                  }
                >
                  <DiamondIcon
                    className="size-4 text-[var(--color-text-muted)]"
                    aria-hidden="true"
                  />
                  {t("setMilestone")}
                </DropdownMenuItem>
              ) : null}
              {!shownOptional.startDate ? (
                <DropdownMenuItem
                  data-testid={`${testIdPrefix}-more-start-date`}
                  onSelect={() =>
                    setShownOptional((current) => ({ ...current, startDate: true }))
                  }
                >
                  <CalendarPlusIcon
                    className="size-4 text-[var(--color-text-muted)]"
                    aria-hidden="true"
                  />
                  {t("setStartDate")}
                </DropdownMenuItem>
              ) : null}
              {!shownOptional.dueDate ? (
                <DropdownMenuItem
                  data-testid={`${testIdPrefix}-more-due-date`}
                  onSelect={() =>
                    setShownOptional((current) => ({ ...current, dueDate: true }))
                  }
                >
                  <CalendarPlusIcon
                    className="size-4 text-[var(--color-text-muted)]"
                    aria-hidden="true"
                  />
                  {t("setDueDate")}
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        ) : null}
      </div>

      {pillFieldErrors.map(({ key, message }) =>
        message ? (
          <p
            key={key}
            id={`${fieldIdPrefix}-task-${key}-error`}
            className="text-[13px] text-[var(--error)]"
          >
            {message}
          </p>
        ) : null,
      )}

      <TaskAttachmentField
        existing={existingAttachments}
        drafts={draftAttachments}
        disabled={submitting || attachmentPhase === "syncing"}
        onSelectFiles={handleSelectAttachmentFiles}
        onRemoveDraft={handleRemoveDraft}
        onRetryDraft={() => {
          void handleRetryAttachments();
        }}
        onMarkExistingForDelete={handleMarkExistingForDelete}
        onUndoExistingDelete={handleUndoExistingDelete}
      />
      {attachmentError ? (
        <p role="alert" className="text-[13px] text-[var(--error)]">
          {attachmentError}
        </p>
      ) : null}
      {attachmentPhase === "partial-error" ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 rounded-[var(--radius-8)] bg-[var(--color-surface-subtle)] px-3 py-2 text-[13px]"
        >
          <span className="min-w-0 flex-1 text-[var(--color-text)]">
            {tAttachments("partialFailureDescription")}
          </span>
          <Button type="button" size="sm" variant="outline" onClick={handleRetryAttachments} disabled={submitting}>
            {tAttachments("retry")}
          </Button>
          <Button type="button" size="sm" onClick={onSuccess}>
            {tAttachments("finishAndRefresh")}
          </Button>
        </div>
      ) : null}

      <DialogFooter>
        {attachmentPhase === "partial-error" ? (
          <Button type="button" variant="outline" onClick={() => onSuccess()}>
            {tAttachments("finishAndRefresh")}
          </Button>
        ) : (
          <Button
            type="button"
            variant="outline"
            disabled={submitting || attachmentPhase === "syncing"}
            onClick={() => onOpenChange(false)}
          >
            {tCommon("cancel")}
          </Button>
        )}
        <Button
          type="submit"
          disabled={submitting || attachmentPhase === "partial-error"}
          data-testid={submitTestIdValue}
        >
          {submitting ? (
            <Loader2Icon className="animate-spin" aria-hidden="true" />
          ) : null}
          {submitLabel ?? t("okCreateTask")}
        </Button>
      </DialogFooter>
    </form>
  );
}
