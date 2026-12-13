"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { CharCounter } from "@/components/ui/CharCounter";
import { TASK_PRIORITIES, type TaskPriority } from "@open-doing/types";
import { CalendarPlusIcon, CheckIcon, FolderIcon, FlagIcon, Loader2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { Controller, useForm } from "react-hook-form";
import { toast } from "sonner";
import { z } from "zod";

import { Alert } from "@/components/ui/shadcn/alert";
import { Button } from "@/components/ui/shadcn/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/shadcn/dialog";
import { Input } from "@/components/ui/shadcn/input";
import { Label } from "@/components/ui/shadcn/label";
import { DatePill } from "@/components/ui/date-picker";
import { AttrPillMenu } from "@/features/projects/components/AttrPillMenu";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuTrigger,
} from "@/components/ui/shadcn/dropdown-menu";
import { Textarea } from "@/components/ui/shadcn/textarea";
import { priorityLabelKey } from "@/components/ui/PriorityChip";
import { applyActionErrors } from "@/lib/action-form";
import { createPersonalTaskAction } from "@/features/personal/tasks/actions";
import {
  TASK_DESCRIPTION_MAX_LENGTH,
  TASK_TITLE_MAX_LENGTH,
} from "@open-doing/core/lib/task-fields";
import { createTeamTaskAction } from "@/features/tasks/actions";

import type { CrossSpaceProjectOption } from "../service";

/** 新建任务弹窗入参（项目来自跨空间聚合：个人项目 + 本人所在团队项目）。 */
export interface NewTaskModalProps {
  /** 是否显示。 */
  open: boolean;
  /** 可选项目；个人项目（teamId = null）排在前，团队项目按团队分组。 */
  projects: CrossSpaceProjectOption[];
  /** 创建成功后回调（由调用方关闭弹窗并刷新数据）。 */
  onSuccess: () => void;
  /** 取消 / 关闭。 */
  onCancel: () => void;
}

/** 「不属于项目」在 Radix Select 里的哨兵值（不允许空字符串 item value）。 */
const NO_PROJECT = "__none__";

/**
 * 把跨空间项目选项整理成 Radix Select 的分组结构。
 *
 * 服务端已保证个人项目在前、团队项目按团队名排序；这里只按 teamId
 * 分组并保留原顺序，个人空间固定为第一组。
 */
function buildProjectGroups(
  projects: CrossSpaceProjectOption[],
  t: (key: "teamGroupLabel" | "personalSpaceGroup" | "noProjectOption") => string,
): { label: string; options: { value: string; label: string }[] }[] {
  const personal = projects.filter((project) => project.teamId === null);
  const teamGroups = new Map<
    string,
    { label: string; options: { value: string; label: string }[] }
  >();

  for (const project of projects) {
    if (project.teamId === null) continue;

    const key = project.teamId;
    const group = teamGroups.get(key) ?? {
      label: project.teamName ?? t("teamGroupLabel"),
      options: [],
    };
    group.options.push({
      value: project.projectId,
      label: project.projectName,
    });
    teamGroups.set(key, group);
  }

  return [
    {
      label: t("personalSpaceGroup"),
      options: [
        { value: NO_PROJECT, label: t("noProjectOption") },
        ...personal.map((project) => ({
          value: project.projectId,
          label: project.projectName,
        })),
      ],
    },
    ...teamGroups.values(),
  ];
}

/**
 * 跨空间新建任务弹窗。
 *
 * 对照 `my-tasks.html`「新建任务」弹窗：项目下拉同时列出个人项目、
 * 「不属于项目」与各团队项目（按团队分组）。提交时按所选项目的
 * teamId 分流到对应的 Server Action；团队任务的默认责任人即创建者。
 * RHF 状态挂在常驻包装件上，Radix Dialog 在退出保持窗口（约 200ms）结束后
 * 卸载内容，打开时重置表单以还原 antd `resetFields` 语义。
 */
export function NewTaskModal({
  open,
  projects,
  onSuccess,
  onCancel,
}: NewTaskModalProps) {
  const t = useTranslations("tasks");
  const tCommon = useTranslations("common");
  const [submitting, setSubmitting] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // zod schema 在组件内构建:必填文案取自 next-intl。
  const schema = z.object({
    title: z
      .string()
      .trim()
      .min(1, t("titleRequired"))
      .max(TASK_TITLE_MAX_LENGTH, t("titleTooLong", { max: TASK_TITLE_MAX_LENGTH })),
    projectId: z.string(),
    priority: z.string(),
    dueDate: z.string(),
    startDate: z.string(),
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
    reset,
    formState: { errors },
  } = useForm<FormValues>({
    resolver: zodResolver(schema),
    defaultValues: {
      title: "",
      projectId: NO_PROJECT,
      priority: "medium",
      dueDate: "",
      startDate: "",
      description: "",
    },
  });

  // 每次打开都重置为初始值（关闭期间内容被卸载，但 RHF 状态常驻）。
  useEffect(() => {
    if (open) {
      reset({
        title: "",
        projectId: NO_PROJECT,
        priority: "medium",
        dueDate: "",
        startDate: "",
        description: "",
      });
      setFormError(null);
    }
  }, [open, reset]);

  const projectGroups = buildProjectGroups(projects, t);

  const titleValue = watch("title");
  const descriptionValue = watch("description");

  const onSubmit = handleSubmit(async (values) => {
    // 成功分支会关闭弹窗，但内容在退出保持窗口（约 200ms）内仍可交互；
    // 期间按钮恢复可点/可回车提交，这里按 open 作幂等闸门避免重复创建。
    if (!open) return;
    setSubmitting(true);
    setFormError(null);

    const selectedProjectId =
      values.projectId === NO_PROJECT ? null : values.projectId;

    try {
      const selected =
        selectedProjectId === null
          ? null
          : (projects.find(
              (project) => project.projectId === selectedProjectId,
            ) ?? null);
      const dueDate = values.dueDate.trim() ? values.dueDate : null;
      const startDate = values.startDate.trim() ? values.startDate : null;
      const description = values.description ?? "";
      const priority = values.priority as TaskPriority;

      const result =
        selected && selected.teamId !== null
          ? await createTeamTaskAction({
              teamId: selected.teamId,
              projectId: selected.projectId,
              title: values.title,
              description,
              priority,
              dueDate,
              startDate,
            })
          : await createPersonalTaskAction({
              projectId: selectedProjectId,
              title: values.title,
              description,
              priority,
              dueDate,
              startDate,
            });

      if (!result.ok) {
        applyActionErrors(result.errors, {
          setFieldError: (name, message) =>
            setError(name as keyof FormValues, { message }),
          onFormError: setFormError,
        });
        return;
      }

      toast.success(t("taskCreated"));
      onSuccess();
    } catch {
      setFormError(tCommon("networkError"));
    } finally {
      setSubmitting(false);
    }
  });

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onCancel();
      }}
    >
      <DialogContent className="flex h-[min(90dvh,880px)] w-full flex-col gap-3 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:max-w-[900px]">
        <DialogHeader>
          <DialogTitle>{t("newTaskTitle")}</DialogTitle>
        </DialogHeader>

        {formError ? (
          <Alert variant="destructive" role="alert" className="mb-4">
            {formError}
          </Alert>
        ) : null}

        <form onSubmit={onSubmit} noValidate className="flex h-full flex-col">
          {/* 大标题内联输入（任务弹窗族同款：占位即标签）。 */}
          <Input
            id="dashboard-task-title"
            type="text"
            data-testid="task-title-input"
            placeholder={t("titlePlaceholder")}
            maxLength={TASK_TITLE_MAX_LENGTH}
            autoFocus
            aria-invalid={errors.title ? true : undefined}
            aria-describedby={errors.title ? "dashboard-task-title-error" : undefined}
            disabled={submitting}
            className="h-auto border-none bg-transparent px-0 text-[22px] font-semibold shadow-none focus-visible:ring-0 dark:bg-transparent"
            {...register("title")}
          />
          {errors.title ? (
            <p id="dashboard-task-title-error" className="mb-2 text-[13px] text-[var(--error)]">
              {errors.title.message}
            </p>
          ) : null}

          <div className="my-3 flex flex-wrap items-center gap-2">
            {/* 项目 pill：跨空间（个人空间组 + 团队分组），分组经 DropdownMenuLabel 呈现。 */}
            <AttrPillMenu
              testid="task-project-select"
              icon={<FolderIcon className="size-3.5" aria-hidden="true" />}
              label={t("spaceProjectLabel")}
              value={
                watch("projectId") === NO_PROJECT
                  ? t("noProjectOption")
                  : (projects.find((project) => project.projectId === watch("projectId"))?.projectName ?? "")
              }
              valueActive
              disabled={submitting}
            >
              {projectGroups.map((group) => (
                <div key={group.label}>
                  <DropdownMenuLabel>{group.label}</DropdownMenuLabel>
                  {group.options.map((option) => (
                    <DropdownMenuItem
                      key={option.value}
                      data-testid={`task-project-option-${option.value}`}
                      onSelect={() => {
                        setValue("projectId", option.value);
                      }}
                    >
                      <FolderIcon className="size-3.5 text-[var(--color-text-muted)]" aria-hidden="true" />
                      <span className="flex-1">{option.label}</span>
                      {watch("projectId") === option.value ? (
                        <CheckIcon className="size-3.5 text-[var(--color-text)]" aria-hidden="true" />
                      ) : null}
                    </DropdownMenuItem>
                  ))}
                </div>
              ))}
            </AttrPillMenu>

            <AttrPillMenu
              testid="task-priority-select"
              icon={<FlagIcon className="size-3.5" aria-hidden="true" />}
              label={t("priority")}
              value={t(priorityLabelKey(watch("priority") as TaskPriority))}
              valueActive
              disabled={submitting}
            >
              {TASK_PRIORITIES.map((candidate) => (
                <DropdownMenuItem
                  key={candidate}
                  data-testid={`task-priority-option-${candidate}`}
                  onSelect={() => {
                    setValue("priority", candidate);
                  }}
                >
                  <FlagIcon className="size-3.5 text-[var(--color-text-muted)]" aria-hidden="true" />
                  {t(priorityLabelKey(candidate))}
                </DropdownMenuItem>
              ))}
            </AttrPillMenu>

            <Controller
              control={control}
              name="startDate"
              render={({ field }) => (
                <DatePill
                  id="dashboard-task-start-date"
                  testid="task-start-date-input"
                  label={t("startDateLabel")}
                  value={field.value ?? ""}
                  onChange={field.onChange}
                  disabled={submitting}
                  invalid={errors.startDate ? true : undefined}
                />
              )}
            />
            <Controller
              control={control}
              name="dueDate"
              render={({ field }) => (
                <DatePill
                  id="dashboard-task-due-date"
                  testid="task-due-date-input"
                  label={t("dueDateLabel")}
                  value={field.value ?? ""}
                  onChange={field.onChange}
                  disabled={submitting}
                  invalid={errors.dueDate ? true : undefined}
                />
              )}
            />
          </div>

          {errors.startDate ? (
            <p className="text-[13px] text-[var(--error)]">{errors.startDate.message}</p>
          ) : null}
          {errors.dueDate ? (
            <p className="text-[13px] text-[var(--error)]">{errors.dueDate.message}</p>
          ) : null}

          <div className="my-3 border-t border-[var(--border)]" />

          {/* 描述区（任务弹窗族同款弹性大区）。 */}
          <div className="flex min-h-0 flex-1 flex-col">
            <Textarea
              id="dashboard-task-description"
              placeholder={t("descriptionPlaceholder")}
              aria-invalid={errors.description ? true : undefined}
              aria-describedby={
                errors.description ? "dashboard-task-description-error" : undefined
              }
              disabled={submitting}
              className="min-h-[120px] flex-1 resize-none border-none bg-transparent px-0 text-[14px] leading-relaxed shadow-none focus-visible:ring-0 dark:bg-transparent"
              {...register("description")}
            />
            <CharCounter value={descriptionValue} max={TASK_DESCRIPTION_MAX_LENGTH} />
          </div>
          {errors.description ? (
            <p
              id="dashboard-task-description-error"
              className="text-[13px] text-[var(--error)]"
            >
              {errors.description.message}
            </p>
          ) : null}

          <DialogFooter>
            <Button type="button" variant="outline" disabled={submitting} onClick={onCancel}>
              {tCommon("cancel")}
            </Button>
            <Button type="submit" disabled={submitting} data-testid="task-create-submit-button">
              {submitting ? <Loader2Icon className="animate-spin" aria-hidden="true" /> : null}
              {t("okCreateTask")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** 「我的任务」页顶部的新建任务入口：按钮 + 弹窗 + 成功刷新。 */
export function NewTaskButton({
  projects,
}: {
  projects: CrossSpaceProjectOption[];
}) {
  const router = useRouter();
  const t = useTranslations("tasks");
  const [open, setOpen] = useState(false);

  return (
    <>
      <Button onClick={() => setOpen(true)}>
        {t("newTaskButton")}
      </Button>

      <NewTaskModal
        open={open}
        projects={projects}
        onSuccess={() => {
          setOpen(false);
          router.refresh();
        }}
        onCancel={() => setOpen(false)}
      />
    </>
  );
}
