"use client";

import type { ProjectMemberRef, ProjectStatus, Tag, TaskPriority } from "@open-doing/types";
import { PROJECT_STATUSES } from "@open-doing/types";
import {
  CircleDotIcon,
  ListTodoIcon,
  MoreHorizontalIcon,
  SignalHighIcon,
  TagIcon,
  TagsIcon,
  Trash2Icon,
} from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";

import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";

import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { FilterBar, SortMenu, type FilterValues } from "@/components/ui/FilterBar";
import { Button } from "@/components/ui/shadcn/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/shadcn/dropdown-menu";
import { UserAvatar } from "@/components/ui/UserAvatar";
import { PriorityChip, PriorityDot } from "@/components/ui/PriorityChip";
import {
  deletePersonalProjectAction,
  deletePersonalProjectsAction,
  updatePersonalProjectStatusAction,
  updatePersonalProjectsStatusAction,
} from "@/features/personal/projects/actions";
import {
  deleteTeamProjectAction,
  deleteTeamProjectsAction,
  updateTeamProjectStatusAction,
  updateTeamProjectsStatusAction,
} from "../actions";
import {
  DEFAULT_PROJECT_LIST_VIEW,
  parseProjectListView,
  projectListViewToParams,
  type ProjectListView,
  type ProjectSort,
} from "@/lib/project-list-view";
import type { ProjectFormSpace } from "./ProjectForm";
import { ProjectStatusIcon, ProjectStatusPill } from "./ProjectStatusPill";

/** 每页行数（客户端分页；筛选变化重置页码）。 */
const PAGE_SIZE = 10;

/** 表格行（RSC 侧组装的可序列化数据；派生字段在页面算好传入）。 */
export interface ProjectListRow {
  id: string;
  name: string;
  /** 一句话简述（行内第二行；缺省回落 description）。 */
  summary?: string;
  description?: string;
  href: string;
  priority: TaskPriority;
  tags: Tag[];
  status: ProjectStatus;
  /** 团队负责人；个人空间为 null。 */
  lead: ProjectMemberRef | null;
  /** 项目成员视图（团队空间组装；个人空间空数组）。 */
  members: ProjectMemberRef[];
  /** 0–100 整数（RSC 侧 Math.round(progress*100)）。 */
  progressPercent: number;
  milestoneCount: number;
  startDate?: string;
  endDate?: string;
  createdAt: string;
  /** 任务统计（Drawer 概览用）。 */
  taskCount: number;
  doneCount: number;
  overdueCount: number;
}

export type ProjectListFilters = Pick<
  ProjectListView,
  "statuses" | "priorities" | "tagIds" | "keyword"
>;

/**
 * 客户端筛选（纯函数，单测锁定）：不同字段之间 AND，同一字段多个值 OR，
 * 标签含于项目标签，关键字对名称不区分大小写子串匹配。
 */
export function filterProjectRows(
  rows: ProjectListRow[],
  filters: ProjectListFilters,
): ProjectListRow[] {
  const keyword = filters.keyword.trim().toLowerCase();
  return rows.filter((row) => {
    if (filters.statuses.length > 0 && !filters.statuses.includes(row.status)) return false;
    if (filters.priorities.length > 0 && !filters.priorities.includes(row.priority)) return false;
    if (
      filters.tagIds.length > 0 &&
      !row.tags.some((tag) => filters.tagIds.includes(tag.id))
    ) return false;
    if (keyword && !row.name.toLowerCase().includes(keyword)) return false;
    return true;
  });
}

export interface ProjectFacetCounts {
  status: Record<ProjectStatus, number>;
  priority: Record<TaskPriority, number>;
  tag: Record<string, number>;
}

/**
 * Facet counts for Linear-style filter panels. Each field's own selection is
 * cleared while counting it, so a status panel still shows all status totals
 * under the other active filters/search.
 */
export function getProjectFacetCounts(
  rows: ProjectListRow[],
  filters: ProjectListFilters,
  tagOptions: Tag[],
): ProjectFacetCounts {
  const statusScoped = filterProjectRows(rows, { ...filters, statuses: [] });
  const priorityScoped = filterProjectRows(rows, { ...filters, priorities: [] });
  const tagScoped = filterProjectRows(rows, { ...filters, tagIds: [] });

  return {
    status: Object.fromEntries(
      PROJECT_STATUSES.map((status) => [
        status,
        statusScoped.filter((row) => row.status === status).length,
      ]),
    ) as Record<ProjectStatus, number>,
    priority: Object.fromEntries(
      (["high", "medium", "low"] as const).map((priority) => [
        priority,
        priorityScoped.filter((row) => row.priority === priority).length,
      ]),
    ) as Record<TaskPriority, number>,
    tag: Object.fromEntries(
      tagOptions.map((tag) => [
        tag.id,
        tagScoped.filter((row) => row.tags.some((rowTag) => rowTag.id === tag.id)).length,
      ]),
    ) as Record<string, number>,
  };
}

const priorityRank: Record<TaskPriority, number> = { high: 0, medium: 1, low: 2 };

function compareNames(a: ProjectListRow, b: ProjectListRow): number {
  return a.name.localeCompare(b.name, "zh-CN") || a.id.localeCompare(b.id);
}

export function sortProjectRows(
  rows: ProjectListRow[],
  sort: ProjectSort,
): ProjectListRow[] {
  const sorted = [...rows];
  sorted.sort((a, b) => {
    if (sort === "created_desc") {
      return b.createdAt.localeCompare(a.createdAt) || compareNames(a, b);
    }
    if (sort === "created_asc") {
      return a.createdAt.localeCompare(b.createdAt) || compareNames(a, b);
    }
    if (sort === "priority_desc") {
      return priorityRank[a.priority] - priorityRank[b.priority] || compareNames(a, b);
    }
    const aDate = a.endDate ?? "";
    const bDate = b.endDate ?? "";
    if (!aDate && !bDate) return compareNames(a, b);
    if (!aDate) return 1;
    if (!bDate) return -1;
    return aDate.localeCompare(bDate) || compareNames(a, b);
  });
  return sorted;
}

const progressFillVar: Record<ProjectStatus, string> = {
  backlog: "transparent",
  planned: "transparent",
  in_progress: "var(--color-progress)",
  completed: "var(--color-success)",
  canceled: "transparent",
};

function supportingText(row: ProjectListRow): string | undefined {
  return row.summary?.trim() || row.description?.trim() || row.tags[0]?.name;
}

function isOverdue(row: ProjectListRow, today: string): boolean {
  return Boolean(
    row.endDate &&
      row.endDate < today &&
      row.status !== "completed" &&
      row.status !== "canceled",
  );
}

/** 项目列表表格：筛选栏 + 客户端分页 + 项目链接与行内状态/操作。 */
export function ProjectListTable({
  rows,
  space,
  canManage,
  today,
  initialView = DEFAULT_PROJECT_LIST_VIEW,
}: {
  rows: ProjectListRow[];
  space: ProjectFormSpace;
  /** 团队 owner/admin、个人 owner（状态就地改 + Drawer 里程碑管理入口）。 */
  canManage: boolean;
  /** 上海时区的今天，由 RSC 传入以保证服务端/客户端判定一致。 */
  today: string;
  /** URL 中恢复的初始视图；缺省为未筛选的第一页。 */
  initialView?: ProjectListView;
}) {
  const t = useTranslations("projects");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");
  const tDate = useTranslations("date");
  const tDashboard = useTranslations("dashboard");
  const router = useRouter();
  const [view, setView] = useState<ProjectListView>(initialView);
  const spaceKey = space.kind === "team" ? space.teamId : "personal";
  const [previousSpaceKey, setPreviousSpaceKey] = useState(spaceKey);
  // Router.refresh() may carry stale RSC search params after history.replaceState.
  // Reset from props only for a real space switch; popstate handles history navigation.
  if (previousSpaceKey !== spaceKey) {
    setPreviousSpaceKey(spaceKey);
    setView(initialView);
  }
  const selectionResetKey = projectListViewToParams(view).toString();
  const page = view.page;
  /** 待删除项目（操作列删除按钮 → ConfirmModal）。 */
  const [pendingDelete, setPendingDelete] = useState<ProjectListRow | null>(null);
  const [deleting, setDeleting] = useState(false);

  const statusLabel = (kind: ProjectStatus) =>
    t(
      kind === "backlog"
        ? "statusBacklog"
        : kind === "planned"
          ? "statusPlanned"
          : kind === "in_progress"
            ? "statusInProgress"
            : kind === "completed"
              ? "statusCompleted"
              : "statusCanceled",
    );

  const changeStatus = async (row: ProjectListRow, status: ProjectStatus) => {
    if (!canManage || status === row.status) return;
    try {
      const result =
        space.kind === "team"
          ? await updateTeamProjectStatusAction({ teamId: space.teamId, projectId: row.id, status })
          : await updatePersonalProjectStatusAction(row.id, status);
      if (!result.ok) {
        toast.error(result.errors.form ?? tErrors("operationFailed"));
        return;
      }
      router.refresh();
    } catch {
      toast.error(tErrors("operationFailed"));
    }
  };

  const confirmDelete = async () => {
    if (!pendingDelete || deleting) return;
    setDeleting(true);
    try {
      const result =
        space.kind === "team"
          ? await deleteTeamProjectAction({ teamId: space.teamId, projectId: pendingDelete.id })
          : await deletePersonalProjectAction(pendingDelete.id);
      if (!result.ok) {
        toast.error(result.errors.form ?? tErrors("operationFailed"));
        return;
      }
      setPendingDelete(null);
      router.refresh();
    } catch {
      toast.error(tErrors("operationFailed"));
    } finally {
      setDeleting(false);
    }
  };

  const changeBatchStatus = async (ids: string[], value: string) => {
    if (!canManage) return;
    const status = value as ProjectStatus;
    let result: Awaited<ReturnType<typeof updateTeamProjectsStatusAction>>;
    try {
      result =
        space.kind === "team"
          ? await updateTeamProjectsStatusAction({ teamId: space.teamId, ids, status })
          : await updatePersonalProjectsStatusAction(ids, status);
    } catch {
      toast.error(tErrors("operationFailed"));
      throw new Error("Batch status request failed");
    }
    if (!result.ok) {
      toast.error(result.errors.form ?? tErrors("operationFailed"));
      throw new Error("Batch status update rejected");
    }
    toast.success(t("batchStatusUpdated", { count: result.data.count }));
    router.refresh();
  };

  const deleteBatchProjects = async (ids: string[]) => {
    if (!canManage) return;
    let result: Awaited<ReturnType<typeof deleteTeamProjectsAction>>;
    try {
      result =
        space.kind === "team"
          ? await deleteTeamProjectsAction({ teamId: space.teamId, ids })
          : await deletePersonalProjectsAction(ids);
    } catch {
      toast.error(tErrors("operationFailed"));
      throw new Error("Batch delete request failed");
    }
    if (!result.ok) {
      toast.error(result.errors.form ?? tErrors("operationFailed"));
      throw new Error("Batch delete rejected");
    }
    toast.success(t("batchDeleted", { count: result.data.count }));
    router.refresh();
  };

  // 标签筛选项从行内标签去重派生（保持首次出现顺序）。
  const tagOptions = useMemo(() => {
    const seen = new Map<string, Tag>();
    for (const row of rows) {
      for (const tag of row.tags) {
        if (!seen.has(tag.id)) seen.set(tag.id, tag);
      }
    }
    return Array.from(seen.values());
  }, [rows]);

  const validTagIds = useMemo(
    () => new Set(tagOptions.map((tag) => tag.id)),
    [tagOptions],
  );

  // Replace rather than push: typing and quick filter edits should not create
  // dozens of history entries. popstate still restores a view after navigation.
  useEffect(() => {
    const params = projectListViewToParams(
      view,
      new URLSearchParams(window.location.search),
    );
    const nextSearch = params.toString();
    if (nextSearch === window.location.search.replace(/^\?/, "")) return;
    const nextUrl = `${window.location.pathname}${nextSearch ? `?${nextSearch}` : ""}${window.location.hash}`;
    window.history.replaceState(window.history.state, "", nextUrl);
  }, [view]);

  useEffect(() => {
    function restoreFromHistory() {
      const params = new URLSearchParams(window.location.search);
      const next = parseProjectListView(params, validTagIds);
      setView(next);
    }
    window.addEventListener("popstate", restoreFromHistory);
    return () => window.removeEventListener("popstate", restoreFromHistory);
  }, [validTagIds]);

  const filtered = useMemo(() => filterProjectRows(rows, view), [rows, view]);
  const sorted = useMemo(() => sortProjectRows(filtered, view.sort), [filtered, view.sort]);
  const pageCount = Math.max(1, Math.ceil(sorted.length / PAGE_SIZE));
  if (view.page > pageCount) {
    setView((current) => ({ ...current, page: pageCount }));
  }

  function patchFilters(patch: Partial<ProjectListFilters>) {
    setView((current) => ({ ...current, ...patch, page: 1 }));
  }

  function changeFilter(fieldId: string, values: string[]) {
    if (fieldId === "status") {
      patchFilters({ statuses: values as ProjectStatus[] });
    } else if (fieldId === "priority") {
      patchFilters({ priorities: values as TaskPriority[] });
    } else if (fieldId === "tag") {
      patchFilters({ tagIds: values });
    }
  }

  function clearFilters() {
    setView((current) => ({
      ...current,
      statuses: [],
      priorities: [],
      tagIds: [],
      keyword: "",
      page: 1,
    }));
  }

  const priorityLabel = (priority: TaskPriority) =>
    t(priority === "high" ? "priorityHigh" : priority === "medium" ? "priorityMedium" : "priorityLow");

  const facetCounts = useMemo(
    () =>
      getProjectFacetCounts(
        rows,
        {
          statuses: view.statuses,
          priorities: view.priorities,
          tagIds: view.tagIds,
          keyword: view.keyword,
        },
        tagOptions,
      ),
    [rows, tagOptions, view.keyword, view.priorities, view.statuses, view.tagIds],
  );

  const filterFields = [
    {
      id: "status",
      label: t("colStatus"),
      icon: <CircleDotIcon />,
      options: PROJECT_STATUSES.map((status) => ({
        value: status,
        label: statusLabel(status),
        icon: <ProjectStatusIcon status={status} />,
        count: facetCounts.status[status] || undefined,
      })),
    },
    {
      id: "priority",
      label: t("colPriority"),
      icon: <SignalHighIcon />,
      options: (["high", "medium", "low"] as const).map((priority) => ({
        value: priority,
        label: priorityLabel(priority),
        icon: <PriorityDot priority={priority} />,
        count: facetCounts.priority[priority] || undefined,
      })),
    },
    ...(tagOptions.length > 0
      ? [{
          id: "tag",
          label: t("colTags"),
          icon: <TagsIcon />,
          options: tagOptions.map((tag) => ({
            value: tag.id,
            label: tag.name,
            icon: <TagIcon className="size-3.5 text-[var(--color-text-faint)]" />,
            count: facetCounts.tag[tag.id] || undefined,
          })),
        }]
      : []),
  ];
  const filterValues: FilterValues = {
    status: view.statuses,
    priority: view.priorities,
    tag: view.tagIds,
  };
  const sortOptions = [
    { value: "created_asc", label: t("sortCreatedAsc") },
    { value: "created_desc", label: t("sortCreatedDesc") },
    { value: "due_asc", label: t("sortDueDate") },
    { value: "priority_desc", label: t("sortPriority") },
  ];

  // 团队 7 列（含负责人）；个人 6 列（负责人恒为自己，不展示）。
  const showLeadColumn = space.kind === "team";

  const leadColumn: DataTableColumn<ProjectListRow> = {
    accessorKey: "lead",
    header: t("colLead"),
    meta: { width: 120 },
    cell: ({ row: { original: project } }) =>
      project.lead ? (
        <span className="flex min-w-0 items-center gap-1.5">
          <UserAvatar userId={project.lead.id} name={project.lead.name} size={22} />
          <span className="min-w-0 truncate text-[var(--color-text-secondary)]">
            {project.lead.name}
          </span>
        </span>
      ) : (
        <span className="text-[var(--color-text-faint)]">—</span>
      ),
  };

  const columns: DataTableColumn<ProjectListRow>[] = [
    {
      accessorKey: "name",
      header: t("colName"),
      cell: ({ row: { original: project, index } }) => {
        const rowIndex = index - (page - 1) * PAGE_SIZE;
        return (
          <Link
            href={project.href}
            data-testid={`project-row-${rowIndex}`}
            className="block min-w-0 max-w-full cursor-pointer text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--color-focus-ring)]"
          >
            <span className="block truncate font-semibold text-[var(--color-text)] hover:text-[var(--color-primary)]">
              {project.name}
            </span>
            {supportingText(project) ? (
              <span className="mt-0.5 block truncate text-[12px] font-normal text-[var(--color-text-faint)]">
                {supportingText(project)}
              </span>
            ) : null}
          </Link>
        );
      },
    },
    {
      accessorKey: "progressPercent",
      header: t("colProgress"),
      meta: { width: 156 },
      cell: ({ row: { original: project } }) => (
        <span className="flex items-center gap-2 whitespace-nowrap">
          <span
            role="progressbar"
            aria-label={tCommon("progress", { percent: project.progressPercent })}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={project.progressPercent}
            className="h-1.5 w-12 shrink-0 overflow-hidden rounded-full bg-[var(--color-surface-inset)]"
          >
            <span
              className="block h-full rounded-full"
              style={{
                width: `${project.progressPercent}%`,
                backgroundColor: progressFillVar[project.status],
              }}
            />
          </span>
          <span className="w-9 shrink-0 tabular-nums text-[var(--color-text-secondary)]">
            {project.progressPercent}%
          </span>
          {project.taskCount > 0 ? (
            <span
              data-testid={`project-task-count-${project.id}`}
              className="inline-flex items-center gap-1 tabular-nums text-[12px] text-[var(--color-text-faint)]"
            >
              <ListTodoIcon className="size-3.5" aria-hidden="true" />
              <span aria-hidden="true">{project.taskCount}</span>
              <span className="sr-only">
                {tDashboard("taskCount", { count: project.taskCount })}
              </span>
            </span>
          ) : null}
        </span>
      ),
    },
    {
      accessorKey: "priority",
      header: t("colPriority"),
      meta: { width: 88 },
      cell: ({ row: { original: project } }) => (
        <span className="whitespace-nowrap">
          <PriorityChip priority={project.priority} />
        </span>
      ),
    },
    ...(showLeadColumn ? [leadColumn] : []),
    {
      accessorKey: "endDate",
      header: t("colDueDate"),
      meta: { width: 112 },
      cell: ({ row: { original: project } }) =>
        project.endDate ? (
          <span
            title={
              isOverdue(project, today)
                ? tDate("overdueWithDate", { date: project.endDate })
                : project.endDate
            }
            className={`whitespace-nowrap tabular-nums ${
              isOverdue(project, today)
                ? "font-medium text-[var(--status-overdue)]"
                : "text-[var(--color-text-secondary)]"
            }`}
          >
            {project.endDate}
          </span>
        ) : (
          <span className="text-[var(--color-text-faint)]">—</span>
        ),
    },
    {
      accessorKey: "status",
      header: t("colStatus"),
      meta: { width: 132 },
      cell: ({ row: { original: project } }) => (
        <div className="-ml-3 whitespace-nowrap">
          <ProjectStatusPill
            status={project.status}
            quiet
            disabled={!canManage}
            onChange={(status) => void changeStatus(project, status)}
            onError={(message) => toast.error(message)}
            testid={`project-status-pill-${project.id}`}
          />
        </div>
      ),
    },
    {
      id: "actions",
      header: t("colActions"),
      meta: { width: 56, align: "right" },
      cell: ({ row: { original: project, index } }) => {
        const rowIndex = index - (page - 1) * PAGE_SIZE;
        return (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button
                type="button"
                variant="ghost"
                size="icon"
                aria-label={t("rowActions", { name: project.name })}
                data-testid={`project-row-actions-${rowIndex}`}
                disabled={deleting}
                className="size-8 text-[var(--color-text-muted)] opacity-100 transition-opacity hover:text-[var(--color-text)] focus-visible:opacity-100 data-[state=open]:opacity-100 [@media(hover:hover)_and_(pointer:fine)]:opacity-0 [@media(hover:hover)_and_(pointer:fine)]:group-hover:opacity-100 [@media(hover:hover)_and_(pointer:fine)]:group-focus-within:opacity-100 [@media(pointer:coarse)]:size-10"
              >
                <MoreHorizontalIcon className="size-4" aria-hidden="true" />
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              <DropdownMenuItem asChild>
                <Link href={project.href} data-testid={`project-row-detail-${rowIndex}`}>
                  {t("openFullPage")}
                </Link>
              </DropdownMenuItem>
              {canManage ? (
                <DropdownMenuItem
                  data-testid={`project-row-delete-${rowIndex}`}
                  disabled={deleting}
                  className="text-[var(--color-error)]"
                  onSelect={() => setPendingDelete(project)}
                >
                  <Trash2Icon className="size-3.5" aria-hidden="true" />
                  {tCommon("delete")}
                </DropdownMenuItem>
              ) : null}
            </DropdownMenuContent>
          </DropdownMenu>
        );
      },
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <FilterBar
        align="right"
        fields={filterFields}
        values={filterValues}
        onChange={changeFilter}
        labels={{
          filter: tCommon("filters"),
          clearAll: tCommon("clearFilters"),
          removeField: (label) => tCommon("removeFilter", { label }),
          optionSearchPlaceholder: tCommon("filterOptionSearch"),
          noOptions: tCommon("filterNoOptions"),
          backToFieldsLabel: tCommon("filterBackToFields"),
        }}
        testIdPrefix="project-filter"
        search={{
          value: view.keyword,
          onChange: (keyword) => patchFilters({ keyword }),
          placeholder: t("searchPlaceholder"),
          testId: "project-search-input",
        }}
        sort={
          <SortMenu
            value={view.sort}
            options={sortOptions}
            label={tCommon("sortBy")}
            testIdPrefix="project-sort"
            onChange={(sort) =>
              setView((current) => ({
                ...current,
                sort: sort as ProjectSort,
                page: 1,
              }))
            }
          />
        }
      />

      <DataTable
        columns={columns}
        data={sorted}
        selectionResetKey={selectionResetKey}
        getRowId={(project) => project.id}
        minWidth={880}
        caption={t("listTitle")}
        surface="bare"
        tableTestId="project-data-table"
        rowClassName={() => "group"}
        stickyHeader={false}
        empty={{
          title: t("filterEmpty"),
          mode: "row",
          rowTestId: "project-filter-empty",
          action: (
            <Button variant="ghost" size="sm" onClick={clearFilters}>
              {tCommon("clearFilters")}
            </Button>
          ),
        }}
        pagination={{
          page,
          size: PAGE_SIZE,
          pageSizes: [PAGE_SIZE],
          onPageChange: ({ page: nextPage }) =>
            setView((current) => ({ ...current, page: nextPage })),
        }}
        batch={
          canManage
            ? {
                actions: [
                  {
                    kind: "menu",
                    key: "status",
                    label: t("batchChangeStatus"),
                    options: PROJECT_STATUSES.map((status) => ({
                      value: status,
                      label: statusLabel(status),
                    })),
                    onSelect: changeBatchStatus,
                  },
                  {
                    kind: "button",
                    key: "delete",
                    label: tCommon("delete"),
                    tone: "danger",
                    confirm: {
                      title: t("batchDeleteConfirmTitle"),
                      description: t("batchDeleteConfirmDescription"),
                      confirmLabel: t("batchDeleteConfirmLabel"),
                    },
                    onSelect: deleteBatchProjects,
                  },
                ],
              }
            : undefined
        }
        batchUiLabels={
          canManage
            ? {
                selectedCount: (count) => tCommon("batchSelected", { count }),
                cancel: tCommon("cancel"),
              }
            : undefined
        }
        pagerLabels={{
          prev: t("pagePrev"),
          next: t("pageNext"),
          info: (current, total, count) =>
            t("pageInfo", { page: current, total, count }),
          selectAll: tCommon("selectAll"),
          selectRow: (project) => tCommon("selectRow", { name: project.name }),
          pagination: tCommon("pagination"),
        }}
        testIdPrefix="project"
        getRowTestId={() => "project-row"}
      />

      {/* 删除二次确认（此前弹层缺失，行内删除点击无反馈）。ConfirmModal
          不自动关闭：成功分支里清 pendingDelete，失败保持弹层与 loading。 */}
      <ConfirmModal
        open={pendingDelete !== null}
        title={t("deleteProject")}
        content={t("deleteConfirm")}
        confirmText={tCommon("delete")}
        danger
        loading={deleting}
        onConfirm={confirmDelete}
        onCancel={() => setPendingDelete(null)}
      />
    </div>
  );
}
