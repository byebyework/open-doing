"use client";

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
  type TableFeatures,
} from "@tanstack/react-table";
import { useState, type ReactNode } from "react";

import { EmptyState } from "@/components/ui/EmptyState";
import { cn } from "@/lib/utils";

import { BatchActionBar } from "./BatchActionBar";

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
});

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
  columns: ColumnDef<TableFeatures, TData, unknown>[];
  data: TData[];
  getRowId: (row: TData) => string;
  canSelectRow?: (row: TData) => boolean;
  stickyHeader?: boolean;
  pagination?: { pageSizes?: number[] };
  empty: { title: string; description?: string; action?: ReactNode };
  batch?: { actions: BatchActionDef[] };
  /** 批量条文案由调用方传译文（组件保持 i18n 无关）。 */
  batchUiLabels?: { selectedCount: string; cancel: string };
  /** 分页器/全选文案由调用方传译文。 */
  pagerLabels: {
    prev: string;
    next: string;
    info: (page: number, pageCount: number, total: number) => string;
    sizeUnit: string;
    selectAll: string;
  };
  /** 分页变化回调（SpaceTaskTable 的 ?page/?size 写回用）。 */
  onPageChange?: (pagination: { page: number; size: number }) => void;
  testIdPrefix: string;
  className?: string;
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
  testIdPrefix,
  className,
}: DataTableProps<TData>) {
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const [paginationState, setPaginationState] = useState({
    pageIndex: 0,
    pageSize: pagination?.pageSizes?.[0] ?? 10,
  });

  const paged = pagination !== undefined;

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
        pagination: paged ? paginationState : { pageIndex: 0, pageSize: Infinity },
      },
      onRowSelectionChange: setRowSelection,
      ...(paged
        ? {
            onPaginationChange: setPaginationState as never,
          }
        : {}),
    },
    (state) => ({ rowSelection: state.rowSelection }),
  );

  function changePage(nextIndex: number) {
    setRowSelection({});
    setPaginationState((current) => ({ ...current, pageIndex: nextIndex }));
    if (onPageChange) {
      onPageChange({ page: nextIndex + 1, size: paginationState.pageSize });
    }
  }

  function changePageSize(size: number) {
    setRowSelection({});
    setPaginationState((current) => ({ pageIndex: 0, pageSize: size }));
    if (onPageChange) {
      onPageChange({ page: 1, size });
    }
  }

  const dataIds = new Set(data.map(getRowId));
  const selectedIds = Object.keys(rowSelection).filter((id) => dataIds.has(id));
  const showBatchBar = batch !== undefined && batchUiLabels !== undefined && selectedIds.length > 0;
  const thClass = cn(
    "text-left text-[12px] font-semibold uppercase tracking-[0.04em] text-[var(--ink-400)] px-3 py-3",
    stickyHeader && "sticky top-0 z-10 bg-[var(--card)]",
  );
  const tdClass = "border-b border-[var(--border-subtle)] px-3 py-3 align-middle";

  if (data.length === 0) {
    return (
      <EmptyState title={empty.title} description={empty.description} action={empty.action} />
    );
  }

  const pageCount = paged ? Math.max(1, Math.ceil(data.length / paginationState.pageSize)) : 1;
  const pageSizes = pagination?.pageSizes ?? DEFAULT_PAGE_SIZES;

  return (
    <div className={cn("flex flex-col", className)}>
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-[13px]">
          <thead>
            <tr>
              {batch !== undefined ? (
                <th className={cn(thClass, "w-10 pr-0")}>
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
              {table.getHeaderGroups()[0].headers.map((header) => (
                <th key={header.id} className={thClass}>
                  {header.isPlaceholder ? null : (
                    <FlexRender header={header} />
                  )}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {table.getRowModel().rows.map((row) => (
              <tr
                key={row.id}
                className="border-b border-[var(--border-subtle)] transition-colors last:border-b-0 hover:bg-[var(--color-surface-hover)]"
              >
                {batch !== undefined ? (
                  <td className={cn(tdClass, "w-10 pr-0")}>
                    <input
                      type="checkbox"
                      data-testid={`${testIdPrefix}-row-select-${row.id}`}
                      className="size-3.5 cursor-pointer accent-[var(--purple-600)] disabled:opacity-50"
                      checked={row.getIsSelected()}
                      onChange={(event) => row.toggleSelected(event.target.checked)}
                      disabled={!row.getCanSelect()}
                    />
                  </td>
                ) : null}
                {row.getVisibleCells().map((cell) => (
                  <td key={cell.id} className={cn(tdClass, cell.column.id === "actions" && "text-right")}>
                    <FlexRender cell={cell} />
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {paged ? (
        <div
          data-testid={`${testIdPrefix}-pager`}
          className="mt-3 flex items-center justify-end gap-3 text-[13px] text-[var(--color-text-muted)]"
        >
          <span data-testid={`${testIdPrefix}-page-info`}>
            {pagerLabels.info(paginationState.pageIndex + 1, pageCount, data.length)}
          </span>
          <select
            data-testid={`${testIdPrefix}-page-size`}
            value={paginationState.pageSize}
            onChange={(event) => changePageSize(Number(event.target.value))}
            className="cursor-pointer rounded-[var(--radius-xs)] border border-[var(--border)] bg-[var(--card)] px-2 py-1"
          >
            {pageSizes.map((size) => (
              <option key={size} value={size}>
                {size} {pagerLabels.sizeUnit}
              </option>
            ))}
          </select>
          <button
            type="button"
            data-testid={`${testIdPrefix}-page-prev`}
            disabled={paginationState.pageIndex === 0}
            onClick={() => changePage(paginationState.pageIndex - 1)}
            className="cursor-pointer rounded-[var(--radius-xs)] border border-[var(--border)] px-2 py-1 disabled:opacity-50"
          >
            {pagerLabels.prev}
          </button>
          <button
            type="button"
            data-testid={`${testIdPrefix}-page-next`}
            disabled={paginationState.pageIndex >= pageCount - 1}
            onClick={() => changePage(paginationState.pageIndex + 1)}
            className="cursor-pointer rounded-[var(--radius-xs)] border border-[var(--border)] px-2 py-1 disabled:opacity-50"
          >
            {pagerLabels.next}
          </button>
        </div>
      ) : null}

      {showBatchBar && batch !== undefined && batchUiLabels !== undefined ? (
        <BatchActionBar
          actions={batch.actions}
          selectedIds={selectedIds}
          labels={batchUiLabels}
          onClear={() => setRowSelection({})}
          testIdPrefix={testIdPrefix}
        />
      ) : null}
    </div>
  );
}
