/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import type { ComponentProps } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppLocale } from "@open-doing/core/i18n/config";
import zh from "@/i18n/messages/zh.json";

import { DataTable, type BatchActionDef, type DataTableProps } from "./DataTable";

interface Row {
  id: string;
  name: string;
  locked?: boolean;
}

const ROWS: Row[] = Array.from({ length: 12 }, (_, i) => ({
  id: `r${i + 1}`,
  name: `任务 ${i + 1}`,
}));

const COLUMNS: ComponentProps<typeof DataTable<Row>>["columns"] = [
  { accessorKey: "name", header: "名称" },
];

const EMPTY_BATCH: BatchActionDef[] = [
  { kind: "button", key: "delete", label: "删除", tone: "danger", onSelect: vi.fn() },
];

describe("DataTable", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function click(testid: string) {
    const el = document.body.querySelector<HTMLButtonElement>(`[data-testid="${testid}"]`);
    if (!el) throw new Error(`missing ${testid}`);
    act(() => {
      el.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  function render(overrides: Partial<DataTableProps<Row>> = {}) {
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
        <DataTable
          columns={COLUMNS}
          data={ROWS}
          getRowId={(row) => row.id}
          pagination={{ pageSizes: [10, 20, 50] }}
          empty={{ title: "空空如也" }}
          batch={{ actions: EMPTY_BATCH }}
          batchUiLabels={{ selectedCount: (count) => `已选 ${count} 项`, cancel: "取消" }}
          pagerLabels={{
            prev: "上一页",
            next: "下一页",
            info: (page, pageCount, total) => `第 ${page} / ${pageCount} 页 · 共 ${total} 项`,
            pageSizeLabel: (size: number) => `每页 ${size} 条`,
            selectAll: "全选",
            selectRow: () => "选择行",
            pagination: "分页导航",
          }}
          testIdPrefix="probe"
          {...overrides}
        />
        </NextIntlClientProvider>,
      );
    });
  }

  /** Radix DropdownMenuTrigger 由 pointerdown 打开（同 ProjectForm 探针）。 */
  function openMenu(testid: string) {
    const trigger = document.body.querySelector(`[data-testid="${testid}"]`);
    if (!trigger) throw new Error(`missing trigger ${testid}`);
    act(() => {
      trigger.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }),
      );
    });
  }

  it("renders all business rows across pages and the pager bounds", () => {
    render();
    expect(document.body.querySelectorAll("tbody tr").length).toBe(10);
    expect(document.body.textContent).toContain("任务 1");
    expect(document.body.textContent).not.toContain("任务 11");
    const prev = document.body.querySelector<HTMLButtonElement>('[data-testid="probe-page-prev"]')!;
    expect(prev.disabled).toBe(true);
    click("probe-page-next");
    expect(document.body.textContent).toContain("任务 11");
    expect(
      document.body.querySelector<HTMLButtonElement>('[data-testid="probe-page-prev"]')!.disabled,
    ).toBe(false);
  });

  it("select-all covers only the current page and only selectable rows", () => {
    const lockedRows = ROWS.map((r, i) => (i < 5 ? { ...r, locked: true } : r));
    render({
      data: lockedRows,
      canSelectRow: (row: Row) => !row.locked,
    });
    click("probe-select-all");
    const checked = document.body.querySelectorAll('[data-testid^="probe-row-select-"]:checked');
    expect(checked.length).toBe(5);
  });

  it("clears selection when paging away", () => {
    render();
    click("probe-select-all");
    expect(
      document.body.querySelector("[data-testid='probe-batch-bar']"),
    ).not.toBeNull();
    click("probe-page-next");
    expect(
      document.body.querySelector("[data-testid='probe-batch-bar']"),
    ).toBeNull();
    click("probe-page-prev");
    const first = document.body.querySelector<HTMLInputElement>(
      '[data-testid="probe-row-select-r1"]',
    )!;
    expect(first.checked).toBe(false);
  });

  it("page-size dropdown switches slice size (10 → 20)", () => {
    render();
    openMenu("probe-page-size");
    act(() => {
      const option = document.body.querySelector<HTMLButtonElement>("[data-testid='probe-page-size-20']");
      option!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    // size 切换回第 1 页：12 行全部落在 20/页 的第 1 页。
    expect(document.body.querySelectorAll("tbody tr").length).toBe(12);
  });

  it("renders EmptyState and no pager on empty data", () => {
    render({ data: [] });
    expect(document.body.textContent).toContain("空空如也");
    expect(document.body.querySelector('[data-testid="probe-page-next"]')).toBeNull();
    expect(document.body.querySelectorAll("tbody tr").length).toBe(0);
  });

  it("pagination undefined renders the full list with no pager", () => {
    render({ pagination: undefined });
    expect(document.body.querySelectorAll("tbody tr").length).toBe(ROWS.length);
    expect(document.body.querySelector('[data-testid="probe-page-next"]')).toBeNull();
  });

  it("renders grouped headers and reports row clicks outside interactive content", () => {
    const onRowClick = vi.fn();
    render({
      batch: undefined,
      pagination: undefined,
      onRowClick,
      groups: [
        { key: "g1", label: "分组一", rows: [ROWS[0]], testId: "probe-group" },
        { key: "g2", label: "分组二", rows: [ROWS[1]], testId: "probe-group" },
      ],
    });

    const groupRows = document.body.querySelectorAll('[data-testid="probe-group"]');
    expect(groupRows).toHaveLength(2);
    expect(groupRows[0].querySelector("th")?.colSpan).toBe(1);
    expect(document.body.textContent).toContain("任务 1");
    expect(document.body.textContent).toContain("任务 2");

    const rows = document.body.querySelectorAll("tbody tr");
    act(() => {
      rows[1].dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onRowClick).toHaveBeenCalledWith(ROWS[0]);
  });

  it("batch button action with confirm opens ConfirmModal and only fires onSelect after confirm", async () => {
    const onSelect = vi.fn().mockResolvedValue(undefined);
    render({
      batch: {
        actions: [
          {
            kind: "button",
            key: "delete",
            label: "删除",
            tone: "danger",
            confirm: { title: "确认删除", description: "不可恢复", confirmLabel: "删除" },
            onSelect,
          },
        ],
      },
    });
    click("probe-select-all");
    click("probe-batch-delete");
    expect(onSelect).not.toHaveBeenCalled();
    // ConfirmModal 确认输入（危险操作需输入/确认按钮）
    const confirmButton = document.body.querySelector<HTMLButtonElement>(
      "[data-testid='batch-confirm-button']",
    );
    expect(confirmButton, "confirm modal open").not.toBeNull();
    act(() => {
      confirmButton!.click();
    });
    await act(async () => {});
    expect(onSelect).toHaveBeenCalledWith(["r1", "r2", "r3", "r4", "r5", "r6", "r7", "r8", "r9", "r10"]);
  });

  it("batch menu action opens a dropdown and calls onSelect(ids, value)", async () => {
    const onSelect = vi.fn().mockResolvedValue(undefined);
    render({
      batch: {
        actions: [
          {
            kind: "menu",
            key: "status",
            label: "改状态",
            options: [
              { value: "done", label: "完成" },
              { value: "todo", label: "待办" },
            ],
            onSelect,
          },
        ],
      },
    });
    click("probe-select-all");
    openMenu("probe-batch-status");
    act(() => {
      const option = document.body.querySelector<HTMLButtonElement>("[data-testid='probe-batch-status-done']");
      option!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await act(async () => {});
    expect(onSelect).toHaveBeenCalledWith(["r1", "r2", "r3", "r4", "r5", "r6", "r7", "r8", "r9", "r10"], "done");
  });

  it("cancel clears selection and hides the bar", () => {
    render();
    click("probe-select-all");
    click("probe-batch-cancel");
    expect(document.body.querySelector("[data-testid='probe-batch-bar']")).toBeNull();
  });

  it("clears selection when selectionResetKey changes", () => {
    render({ selectionResetKey: "status=open" });
    click("probe-select-all");
    expect(document.body.querySelector("[data-testid='probe-batch-bar']")).not.toBeNull();

    render({ selectionResetKey: "status=done" });
    expect(document.body.querySelector("[data-testid='probe-batch-bar']")).toBeNull();
  });

  it("sticky header on by default; no pager when pagination undefined", () => {
    render();
    const th = document.body.querySelector("thead th")!;
    expect(th.className).toContain("sticky");
    render({ pagination: undefined });
    expect(document.body.querySelectorAll("tbody tr").length).toBe(ROWS.length);
  });

  it("forwards leading column header layout hooks to the selection column", () => {
    render({
      stickyHeader: false,
      columns: [
        {
          accessorKey: "name",
          header: "名称",
          meta: {
            headerClassName:
              "@min-[861px]:sticky @min-[861px]:top-0 @min-[861px]:bg-[var(--card)]",
          },
        },
      ],
    });

    const selectionHeader = document.body.querySelector("thead th")!;
    expect(selectionHeader.className).toContain("@min-[861px]:sticky");
    expect(selectionHeader.className).toContain("@min-[861px]:top-0");
    expect(selectionHeader.className).toContain("@min-[861px]:bg-[var(--card)]");
  });

  it("allows a non-paginated table without pager info copy", () => {
    render({
      pagination: undefined,
      pagerLabels: {
        prev: "上一页",
        next: "下一页",
        selectAll: "全选",
        pagination: "分页导航",
      },
    });

    expect(document.body.querySelector('[data-testid="probe-pager"]')).toBeNull();
  });

  it("applies shared column widths and alignment through colgroup and cells", () => {
    render({
      batch: undefined,
      columns: [
        {
          accessorKey: "name",
          header: "名称",
          meta: { width: 240, align: "right" },
        },
      ],
    });
    const col = document.body.querySelector("colgroup col") as HTMLTableColElement;
    const th = document.body.querySelector("thead th")!;
    const td = document.body.querySelector("tbody td")!;
    expect(col.style.width).toBe("240px");
    expect(th.className).toContain("text-right");
    expect(td.className).toContain("text-right");
  });

  it("supports a bare surface and specialized table/scroll hooks", () => {
    render({
      surface: "bare",
      tableTestId: "space-task-table",
      tableClassName: "[&_td]:overflow-hidden",
      scrollClassName: "@min-[861px]:overflow-visible",
      className: "@container",
    });
    const table = document.body.querySelector("table")!;
    expect(table.getAttribute("data-testid")).toBe("space-task-table");
    expect(table.className).toContain("[&_td]:overflow-hidden");
    expect(table.parentElement?.className).toContain("@min-[861px]:overflow-visible");
    expect(table.parentElement?.className).not.toContain("rounded-xl");
    expect(table.parentElement?.parentElement?.className).toContain("@container");
  });

  it("row empty mode keeps the table header and renders a colSpan empty row", () => {
    render({
      batch: undefined,
      data: [],
      empty: { title: "无匹配结果", mode: "row", rowTestId: "empty-row" },
    });
    const emptyCell = document.body.querySelector('[data-testid="empty-row"]')!;
    expect(emptyCell).not.toBeNull();
    expect(emptyCell.getAttribute("colspan")).toBe("1");
    expect(document.body.querySelector("thead th")).not.toBeNull();
  });

  it("hides the page-size switch when only one size is available", () => {
    render({ batch: undefined, pagination: { pageSizes: [10] } });
    expect(document.body.querySelector('[data-testid="probe-page-size"]')).toBeNull();
  });
});
