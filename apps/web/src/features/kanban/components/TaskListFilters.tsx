"use client";

import type { TaskPriority, TaskStatus } from "@open-doing/types";
import {
  CircleCheckIcon,
  CircleDashedIcon,
  CircleDotIcon,
  FlagIcon,
  FolderIcon,
  TagIcon,
  TagsIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { FilterBar, type FilterField, type FilterValues } from "@/components/ui/FilterBar";
import { PriorityDot } from "@/components/ui/PriorityChip";
import { cn } from "@/lib/utils";

import { useListFilters } from "../list-filters-context";

/**
 * 列表视图的 Linear 风格筛选组：统一入口 → 字段二级菜单。状态 / 优先级 /
 * 标签 / 里程碑只改客户端筛选 state；项目字段由 URL 驱动并由容器注入。
 * 选项文案沿用既有 kanban / tasks 命名空间键。
 */

export const STATUS_OPTIONS = [
  { value: "todo", labelKey: "colTodo" },
  { value: "in_progress", labelKey: "colInProgress" },
  { value: "done", labelKey: "colDone" },
] as const satisfies readonly {
  value: TaskStatus;
  labelKey: "colTodo" | "colInProgress" | "colDone";
}[];

const PRIORITY_OPTIONS = [
  { value: "high", labelKey: "priorityHigh" },
  { value: "medium", labelKey: "priorityMedium" },
  { value: "low", labelKey: "priorityLow" },
] as const satisfies readonly {
  value: TaskPriority;
  labelKey: "priorityHigh" | "priorityMedium" | "priorityLow";
}[];

/** 旧触发器样式仍被 URL 驱动的 TaskProjectFilter 复用。 */
const TRIGGER_BASE =
  "inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-[var(--radius-pill)] border border-transparent bg-transparent px-2.5 text-[13px] leading-none text-[var(--color-text-secondary)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--color-focus-ring)] data-[state=open]:bg-[var(--color-surface-hover)] data-[state=open]:text-[var(--color-text)]";

export function filterTriggerClass(active: boolean): string {
  return cn(
    TRIGGER_BASE,
    active
      ? "bg-[var(--color-primary-bg)] text-[var(--color-primary)] hover:bg-[var(--color-primary-bg-hover)] hover:text-[var(--color-primary)] data-[state=open]:bg-[var(--color-primary-bg-hover)] data-[state=open]:text-[var(--color-primary)]"
      : "",
  );
}

export function TaskStatusFilterIcon({
  status,
  className,
}: {
  status: TaskStatus;
  className?: string;
}) {
  const iconClassName = cn("size-3.5", className);

  if (status === "done") {
    return (
      <CircleCheckIcon
        className={cn(iconClassName, "text-[var(--color-done)]")}
        aria-hidden="true"
      />
    );
  }
  if (status === "in_progress") {
    return (
      <CircleDotIcon
        className={cn(iconClassName, "text-[var(--color-progress)]")}
        aria-hidden="true"
      />
    );
  }
  return (
    <CircleDashedIcon
      className={cn(iconClassName, "text-[var(--color-todo)]")}
      aria-hidden="true"
    />
  );
}

export interface TaskProjectFilterField {
  projects: { id: string; name: string; slug: string }[];
  /** 当前 URL 中经项目池校验过的 slug；null 表示全部项目。 */
  activeSlug?: string | null;
  projectProgress?: Record<string, number>;
  allProjectsProgress?: number;
  onSelect: (slug: string | null) => void;
}

export function formatTaskProjectFilterLabel(
  name: string,
  slug?: string,
  projectProgress?: Record<string, number>,
  allProjectsProgress?: number,
): string {
  const progress =
    slug === undefined ? allProjectsProgress : projectProgress?.[slug];
  return progress === undefined ? name : `${name} · ${Math.round(progress * 100)}%`;
}

export interface TaskListFiltersProps {
  /** 列表视图可把 URL 驱动的项目筛选并入同一个 FilterBar。 */
  projectField?: TaskProjectFilterField;
  /** 工具栏对齐方式；任务三视图右侧工具组使用 right。 */
  align?: "left" | "right";
}

export function TaskListFilters({ projectField, align = "left" }: TaskListFiltersProps = {}) {
  const t = useTranslations("kanban");
  const tTasks = useTranslations("tasks");
  const tCommon = useTranslations("common");
  const { filters, setFilter, tagOptions, milestoneOptions } = useListFilters();

  const fields: FilterField[] = [
    {
      id: "status",
      label: t("filterStatusLabel"),
      icon: <TaskStatusFilterIcon status={filters.status === "all" ? "todo" : filters.status} />,
      singleSelect: true,
      allLabel: t("filterAll"),
      options: STATUS_OPTIONS.map((option) => ({
        value: option.value,
        label: t(option.labelKey),
        icon: <TaskStatusFilterIcon status={option.value} />,
      })),
    },
    {
      id: "priority",
      label: t("filterPriorityLabel"),
      icon: <PriorityDot priority={filters.priority === "all" ? "medium" : filters.priority} />,
      singleSelect: true,
      allLabel: t("filterAll"),
      options: PRIORITY_OPTIONS.map((option) => ({
        value: option.value,
        label: tTasks(option.labelKey),
        icon: <PriorityDot priority={option.value} />,
      })),
    },
    ...(tagOptions.length > 0
      ? [
          {
            id: "tag",
            label: t("filterTag"),
            icon: <TagsIcon />,
            singleSelect: true,
            allLabel: t("filterAll"),
            options: tagOptions.map((option) => ({
              value: option.id,
              label: option.name,
              icon: <TagIcon className="text-[var(--color-text-faint)]" />,
            })),
          } satisfies FilterField,
        ]
      : []),
    ...(milestoneOptions.length > 0
      ? [
          {
            id: "milestone",
            label: t("filterMilestone"),
            icon: <FlagIcon />,
            singleSelect: true,
            allLabel: t("filterAll"),
            options: milestoneOptions.map((option) => ({
              value: option.id,
              label: option.name,
              icon: <FlagIcon className="text-[var(--color-text-faint)]" />,
            })),
          } satisfies FilterField,
        ]
      : []),
    ...(projectField && projectField.projects.length > 0
      ? [
          {
            id: "project",
            label: t("filterProjectLabel"),
            icon: <FolderIcon />,
            singleSelect: true,
            allLabel: t("filterAll"),
            options: projectField.projects.map((project) => ({
              value: project.slug,
              label: formatTaskProjectFilterLabel(
                project.name,
                project.slug,
                projectField.projectProgress,
                projectField.allProjectsProgress,
              ),
              icon: <FolderIcon className="text-[var(--color-text-faint)]" />,
            })),
          } satisfies FilterField,
        ]
      : []),
  ];

  const values: FilterValues = {
    status: filters.status === "all" ? [] : [filters.status],
    priority: filters.priority === "all" ? [] : [filters.priority],
    tag: filters.tag === "all" ? [] : [filters.tag],
    milestone: filters.milestone === "all" ? [] : [filters.milestone],
    project: projectField?.activeSlug ? [projectField.activeSlug] : [],
  };

  function handleChange(fieldId: string, next: string[]) {
    const value = next[next.length - 1] ?? "all";

    if (fieldId === "project") {
      projectField?.onSelect(next[0] ?? null);
      return;
    }

    if (
      fieldId === "status" ||
      fieldId === "priority" ||
      fieldId === "tag" ||
      fieldId === "milestone"
    ) {
      setFilter({ [fieldId]: value } as Partial<typeof filters>);
    }
  }

  return (
    <FilterBar
      fields={fields}
      values={values}
      onChange={handleChange}
      labels={{
        filter: tCommon("filters"),
        clearAll: tCommon("clearFilters"),
        removeField: (label) => tCommon("removeFilter", { label }),
        optionSearchPlaceholder: tCommon("filterOptionSearch"),
        noOptions: tCommon("filterNoOptions"),
        backToFieldsLabel: tCommon("filterBackToFields"),
      }}
      testIdPrefix="task-filter"
      triggerTestId="task-filter-entry"
      testIdLayout="flat"
      align={align}
    />
  );
}
