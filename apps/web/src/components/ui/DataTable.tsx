"use client";

import { ChevronLeftIcon, ChevronRightIcon } from "lucide-react";
import {
  columnVisibilityFeature,
  createPaginatedRowModel,
  FlexRender,
  rowPaginationFeature,
  rowSelectionFeature,
  tableFeatures,
  useTable,
  type ColumnDef,
  type RowData,
  type RowSelectionState,
} from "@tanstack/react-table";
import { Fragment, useState, type ReactNode } from "react";

import { EmptyState } from "@/components/ui/EmptyState";
import { Button } from "@/components/ui/shadcn/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/shadcn/dropdown-menu";
import { cn } from "@/lib/utils";

import { BatchActionBar } from "./BatchActionBar";
import { CARD_SHELL } from "./card";

/**
 * 统一数据表（设计文档 §5）：TanStack v9 表壳 + 选择列（页内作用域选择）+
 * 吸顶表头 + 统一分页器 + 空态插槽 + 批量操作条。
 *
 * 选择语义：表头全选只覆盖当前页可选行；翻页/改页大小/数据更新即清空选择
 * （批量操作只作用于用户可见行）。不可选行（enableRowSelection=false）的
 * checkbox 置灰且不进入选择集。列定义只含业务列，选择列由本组件注入首列。
 */
const dataTableFeatures = tableFeatures({
  columnVisibilityFeature,
  rowSelectionFeature,
  rowPaginationFeature,
  paginatedRowModel: createPaginatedRowModel(),
  columnMeta: {} as DataTableColumnMeta,
});

/** 列级展示规范：宽度进入 colgroup；对齐同时作用于表头与单元格。 */
export interface DataTableColumnMeta {
  width?: number | string;
  align?: "left" | "right";
  headerClassName?: string;
  cellClassName?: string;
}

export type DataTableColumn<TData extends RowData> = ColumnDef<
  typeof dataTableFeatures,
  TData,
  unknown
>;

/** 可选分组标题；分组只渲染标题与传入行，不改变数据本身的排序/筛选。 */
export interface DataTableGroup<TData extends RowData> {
  key: string;
  label?: ReactNode;
  rows: TData[];
  testId?: string;
}

export type BatchActionDef =
  | {
      kind: "button";
      key: string;
      label: string;
      tone?: "default" | "danger";
      confirm?: { title: string; description: string; confirmLabel: string };
      onSelect: (ids: string[]) => Promise<void>;
    }
  | {
      kind: "menu";
      key: string;
      label: string;
      options: { value: string; label: string }[];
      onSelect: (ids: string[], value: string) => Promise<void>;
    };

export interface DataTableProps<TData extends RowData> {
  columns: DataTableColumn<TData>[];
  data: TData[];
  getRowId: (row: TData) => string;
  canSelectRow?: (row: TData) => boolean;
  stickyHeader?: boolean;
  pagination?: {
    pageSizes?: number[];
    /** 受控页码（1-based）。传入后分页完全由外部 state 驱动（URL 写回用）。 */
    page?: number;
    /** 受控页大小。 */
    size?: number;
    /** 受控模式下分页变化回调。 */
    onPageChange?: (next: { page: number; size: number }) => void;
  };
  empty: {
    title: string;
    description?: string;
    action?: ReactNode;
    /** state = 完整空态；row = 保留表头的表格内空行（筛选无结果时使用）。 */
    mode?: "state" | "row";
    rowTestId?: string;
  };
  batch?: { actions: BatchActionDef[] };
  /** 批量条文案由调用方传译文（组件保持 i18n 无关）。 */
  batchUiLabels?: { selectedCount: (count: number) => string; cancel: string };
  /** 分页器/全选文案由调用方传译文。 */
  pagerLabels: {
    prev: string;
    next: string;
    /** 分页信息；不启用分页的表格无需提供。 */
    info?: (page: number, pageCount: number, total: number) => string;
    pageSizeLabel?: (size: number) => string;
    selectAll: string;
    selectRow?: (row: TData) => string;
    pagination: string;
  };
  /** 分页变化回调（SpaceTaskTable 的 ?page/?size 写回用）。 */
  onPageChange?: (pagination: { page: number; size: number }) => void;
  /** 变化时清空勾选（例如筛选、搜索或排序改变了可见数据集）。 */
  selectionResetKey?: string;
  testIdPrefix: string;
  className?: string;
  /** 表格横向滚动的最小宽度；不传时由列宽和容器共同决定。 */
  minWidth?: number;
  /** card = 统一卡片外壳；bare = 嵌入已有容器（如项目详情任务 Tab）。 */
  surface?: "card" | "bare";
  /** 传给原生 table 的测试标识（专用列表迁移期间保留既有契约）。 */
  tableTestId?: string;
  /** 追加到原生 table 的类名（例如 `[&_td]:overflow-hidden`）。 */
  tableClassName?: string;
  /** 追加到横向滚动/裁剪容器的类名（支持容器查询断点门控）。 */
  scrollClassName?: string;
  caption?: ReactNode;
  getRowTestId?: (row: TData, index: number) => string;
  rowClassName?: (row: TData) => string | undefined;
  /** 可选的表内分组（如文档列表的时间/位置分组）；当前用于无分页列表。 */
  groups?: DataTableGroup<TData>[];
  /** 点击行内非交互区域时触发；首列链接仍保留原生导航/新标签打开能力。 */
  onRowClick?: (row: TData) => void;
}

const DEFAULT_PAGE_SIZES = [10, 20, 50];

export function DataTable<TData extends RowData>({
  columns,
  data,
  getRowId,
  canSelectRow,
  stickyHeader = true,
  pagination,
  empty,
  batch,
  batchUiLabels,
  pagerLabels,
  onPageChange,
  selectionResetKey,
  testIdPrefix,
  className,
  minWidth,
  surface = "card",
  tableTestId,
  tableClassName,
  scrollClassName,
  caption,
  getRowTestId,
  rowClassName,
  groups,
  onRowClick,
}: DataTableProps<TData>) {
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const [previousSelectionResetKey, setPreviousSelectionResetKey] = useState(selectionResetKey);
  if (previousSelectionResetKey !== selectionResetKey) {
    setPreviousSelectionResetKey(selectionResetKey);
    setRowSelection({});
  }
  const [internalPagination, setInternalPagination] = useState({
    pageIndex: 0,
    pageSize: pagination?.pageSizes?.[0] ?? 10,
  });

  const paged = pagination !== undefined && groups === undefined;
  // 受控模式：页码/页大小来自 props；非受控：内部 state。
  const paginationState = pagination?.page !== undefined
    ? {
        pageIndex: Math.max(0, pagination.page - 1),
        pageSize: pagination.size ?? pagination.pageSizes?.[0] ?? 10,
      }
    : internalPagination;

  const table = useTable(
    {
      features: dataTableFeatures,
      columns,
      data,
      getRowId,
      enableRowSelection: canSelectRow ? (row) => canSelectRow(row.original) : true,
      // pagination 未启用时 pageSize=Infinity（v9 语义：全部行单页呈现）。
      autoResetPageIndex: true,
      state: {
        rowSelection,
        pagination: paged
          ? paginationState
          : { pageIndex: 0, pageSize: Infinity },
      },
      onRowSelectionChange: setRowSelection,
      ...(paged && pagination?.page === undefined
        ? {
            onPaginationChange: setInternalPagination as never,
          }
        : {}),
    },
    (state) => ({ rowSelection: state.rowSelection }),
  );

  function changePage(nextIndex: number) {
    setRowSelection({});
    if (pagination?.page !== undefined) {
      const next = { page: nextIndex + 1, size: paginationState.pageSize };
      (pagination.onPageChange ?? onPageChange)?.(next);
      return;
    }
    setInternalPagination((current) => ({ ...current, pageIndex: nextIndex }));
  }

  function changePageSize(size: number) {
    setRowSelection({});
    if (pagination?.page !== undefined) {
      (pagination.onPageChange ?? onPageChange)?.({ page: 1, size });
      return;
    }
    setInternalPagination({ pageIndex: 0, pageSize: size });
  }

  const dataIds = new Set(data.map(getRowId));
  const selectedIds = Object.keys(rowSelection).filter((id) => dataIds.has(id));
  const showBatchBar = batch !== undefined && batchUiLabels !== undefined && selectedIds.length > 0;
  const thClass = cn(
    "whitespace-nowrap px-3 pb-3 pt-3 text-left text-[12px] font-semibold text-[var(--ink-400)]",
    stickyHeader && "sticky top-0 z-10 bg-[var(--card)]",
  );
  const tdClass = "border-b border-[var(--border-subtle)] px-3 py-3 align-middle";

  if (data.length === 0 && empty.mode !== "row") {
    return (
      <EmptyState title={empty.title} description={empty.description} action={empty.action} />
    );
  }

  const pageCount = paged ? Math.max(1, Math.ceil(data.length / paginationState.pageSize)) : 1;
  const pageSizes = pagination?.pageSizes ?? DEFAULT_PAGE_SIZES;
  const showPager = paged && data.length > Math.min(...pageSizes);
  const headerGroups = table.getHeaderGroups();
  const headers = headerGroups[0]?.headers ?? [];
  const leadingHeaderClassName = headers[0]?.column.columnDef.meta?.headerClassName;
  const visibleRows = table.getRowModel().rows;
  const columnCount = headers.length + (batch !== undefined ? 1 : 0);

  const tableRowById = new Map(visibleRows.map((row) => [row.id, row]));

  const renderTableRow = (row: (typeof visibleRows)[number], index: number) => (
    <tr
      key={row.id}
      data-testid={getRowTestId?.(row.original, index)}
      onClick={
        onRowClick
          ? (event) => {
              const target = event.target as HTMLElement;
              if (
                target.closest(
                  "a,button,input,select,textarea,label,[data-row-click-ignore]",
                )
              ) {
                return;
              }
              onRowClick(row.original);
            }
          : undefined
      }
      className={cn(
        "border-b border-[var(--border-subtle)] transition-colors last:border-b-0 hover:bg-[var(--color-surface-hover)]",
        onRowClick && "cursor-pointer",
        row.getIsSelected() && "bg-[var(--purple-08)] hover:bg-[var(--purple-14)]",
        rowClassName?.(row.original),
      )}
    >
      {batch !== undefined ? (
        <td className={cn(tdClass, "w-10 pl-4 pr-0")}>
          <input
            type="checkbox"
            data-testid={`${testIdPrefix}-row-select-${row.id}`}
            aria-label={pagerLabels.selectRow?.(row.original) ?? pagerLabels.selectAll}
            className="size-3.5 cursor-pointer accent-[var(--purple-600)] disabled:opacity-50"
            checked={row.getIsSelected()}
            onChange={(event) => row.toggleSelected(event.target.checked)}
            disabled={!row.getCanSelect()}
          />
        </td>
      ) : null}
      {row.getVisibleCells().map((cell) => {
        const meta = cell.column.columnDef.meta;
        return (
          <td
            key={cell.id}
            className={cn(
              tdClass,
              meta?.align === "right" && "text-right",
              meta?.cellClassName,
            )}
          >
            <FlexRender cell={cell} />
          </td>
        );
      })}
    </tr>
  );

  return (
    <div className={cn("flex flex-col gap-3", className)}>
      <div
        className={cn(
          // `relative` makes the scroll container the containing block for
          // in-cell sr-only/absolute utilities, preventing their 1px clip
          // region from escaping horizontal overflow on narrow viewports.
          "relative overflow-x-auto",
          surface === "card" && CARD_SHELL,
          scrollClassName,
        )}
      >
        <table
          data-testid={tableTestId}
          className={cn(
            "w-full table-fixed border-collapse text-[13px]",
            tableClassName,
          )}
          style={minWidth ? { minWidth } : undefined}
        >
          {caption ? <caption className="sr-only">{caption}</caption> : null}
          <colgroup>
            {batch !== undefined ? <col className="w-10" /> : null}
            {headers.map((header) => {
              const meta = header.column.columnDef.meta;
              return (
                <col
                  key={header.id}
                  style={meta?.width ? { width: meta.width } : undefined}
                />
              );
            })}
          </colgroup>
          <thead>
            <tr className="border-b border-[var(--border-default)]">
              {batch !== undefined ? (
                <th className={cn(thClass, "w-10 pl-4 pr-0", leadingHeaderClassName)}>
                  <input
                    type="checkbox"
                    data-testid={`${testIdPrefix}-select-all`}
                    aria-label={pagerLabels.selectAll}
                    className="size-3.5 cursor-pointer accent-[var(--purple-600)] disabled:opacity-50"
                    checked={table.getIsAllPageRowsSelected()}
                    ref={(el) => {
                      if (el) {
                        el.indeterminate =
                          table.getIsSomePageRowsSelected() && !table.getIsAllPageRowsSelected();
                      }
                    }}
                    onChange={(event) => table.toggleAllPageRowsSelected(event.target.checked)}
                    disabled={table.getRowModel().rows.every((row) => !row.getCanSelect())}
                  />
                </th>
              ) : null}
              {headers.map((header) => {
                const meta = header.column.columnDef.meta;
                return (
                <th
                  key={header.id}
                  className={cn(
                    thClass,
                    meta?.align === "right" && "text-right",
                    meta?.headerClassName,
                  )}
                >
                  {header.isPlaceholder ? null : (
                    <FlexRender header={header} />
                  )}
                </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {visibleRows.length === 0 ? (
              <tr>
                <td
                  colSpan={columnCount}
                  data-testid={empty.rowTestId}
                  className="px-4 py-10 text-center text-[var(--color-text-muted)]"
                >
                  <div className="flex flex-col items-center justify-center gap-1">
                    <span>{empty.title}</span>
                    {empty.description ? (
                      <span className="text-[12px] text-[var(--color-text-faint)]">
                        {empty.description}
                      </span>
                    ) : null}
                    {empty.action ? <div className="mt-1">{empty.action}</div> : null}
                  </div>
                </td>
              </tr>
            ) : null}
            {groups
              ? groups.map((group) => (
                  <Fragment key={group.key}>
                    {group.label ? (
                      <tr
                        data-testid={group.testId}
                        className="bg-[var(--surface-subtle)] hover:bg-[var(--surface-subtle)]"
                      >
                        <th
                          colSpan={columnCount}
                          className="px-4 py-1.5 text-left text-[12px] font-semibold text-[var(--ink-700)]"
                        >
                          {group.label}
                        </th>
                      </tr>
                    ) : null}
                    {group.rows.map((item) => {
                      const row = tableRowById.get(getRowId(item));
                      return row ? renderTableRow(row, row.index) : null;
                    })}
                  </Fragment>
                ))
              : visibleRows.map((row, index) => renderTableRow(row, index))}
          </tbody>
        </table>
      </div>

      {showPager ? (
        <nav
          aria-label={pagerLabels.pagination}
          data-testid={`${testIdPrefix}-pager`}
          className="flex items-center justify-end gap-3 text-[13px] text-[var(--color-text-muted)]"
        >
          {pagerLabels.info ? (
            <span data-testid={`${testIdPrefix}-page-info`}>
              {pagerLabels.info(paginationState.pageIndex + 1, pageCount, data.length)}
            </span>
          ) : null}
          {pageSizes.length > 1 ? (
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  data-testid={`${testIdPrefix}-page-size`}
                  className="inline-flex cursor-pointer items-center gap-1 rounded-[var(--radius-sm)] px-1.5 py-0.5 transition-colors hover:text-[var(--ink-900)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--primary)]"
                >
                  {pagerLabels.pageSizeLabel?.(paginationState.pageSize)}
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                {pageSizes.map((size) => (
                  <DropdownMenuItem
                    key={size}
                    data-testid={`${testIdPrefix}-page-size-${size}`}
                    onSelect={() => changePageSize(size)}
                  >
                    {pagerLabels.pageSizeLabel?.(size)}
                  </DropdownMenuItem>
                ))}
              </DropdownMenuContent>
            </DropdownMenu>
          ) : null}
          <div className="flex items-center gap-1">
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={pagerLabels.prev}
              data-testid={`${testIdPrefix}-page-prev`}
              disabled={paginationState.pageIndex === 0}
              onClick={() => changePage(paginationState.pageIndex - 1)}
            >
              <ChevronLeftIcon className="size-4" aria-hidden="true" />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={pagerLabels.next}
              data-testid={`${testIdPrefix}-page-next`}
              disabled={paginationState.pageIndex >= pageCount - 1}
              onClick={() => changePage(paginationState.pageIndex + 1)}
            >
              <ChevronRightIcon className="size-4" aria-hidden="true" />
            </Button>
          </div>
        </nav>
      ) : null}

      {showBatchBar && batch !== undefined && batchUiLabels !== undefined ? (
        <BatchActionBar
          actions={batch.actions}
          selectedIds={selectedIds}
          labels={batchUiLabels}
          selectedCount={selectedIds.length}
          onClear={() => setRowSelection({})}
          testIdPrefix={testIdPrefix}
        />
      ) : null}
    </div>
  );
}
