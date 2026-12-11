/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { KanbanCardItem } from "@open-doing/core/features/kanban/service";
import type { AppLocale } from "@open-doing/core/i18n/config";
import type { GanttScale } from "../gantt-layout";
import { addDays } from "@open-doing/types";
import zh from "@/i18n/messages/zh.json";

import {
  GanttControlsProvider,
  type GanttControlsValue,
} from "../gantt-controls-context";
import type { SpaceGanttProps } from "./SpaceGantt";

vi.mock("next/link", () => ({
  default: (props: {
    href: string;
    className?: string;
    "data-testid"?: string;
    children?: React.ReactNode;
  }) => (
    <a
      href={props.href}
      className={props.className}
      data-testid={props["data-testid"]}
    >
      {props.children}
    </a>
  ),
}));

const { SpaceGantt } = await import("./SpaceGantt");
const {
  barGeometry,
  computeGanttRange,
  diffDays,
  GANTT_DAY_WIDTH,
} = await import("../gantt-layout");

const TODAY = "2026-12-08";

function card(overrides: Partial<KanbanCardItem>): KanbanCardItem {
  return {
    id: "row-1",
    title: "任务",
    status: "todo",
    priority: "medium",
    dueDate: null,
    startDate: null,
    projectId: "proj-1",
    projectName: "官网改版",
    subtaskTotal: 0,
    subtaskDone: 0,
    completedAt: null,
    tags: [],
    ...overrides,
  };
}

const barRow = card({
  id: "bar",
  title: "排期任务",
  status: "in_progress",
  startDate: "2026-12-01",
  dueDate: "2026-12-10",
  priority: "high",
  subtaskTotal: 2,
  subtaskDone: 1,
});
const openRow = card({
  id: "open",
  title: "仅开始",
  startDate: "2026-12-05",
  dueDate: null,
  priority: "low",
});
const dueRow = card({
  id: "due",
  title: "仅截止",
  startDate: null,
  dueDate: "2026-12-17",
});
const overdueRow = card({
  id: "od",
  title: "逾期未完成",
  startDate: null,
  dueDate: "2026-12-02",
});
const doneRow = card({
  id: "done",
  title: "已完成",
  status: "done",
  startDate: "2026-10-31",
  dueDate: "2026-11-30",
  subtaskTotal: 4,
  subtaskDone: 4,
});
const unscheduledRow = card({ id: "none", title: "无日期" });

const FIXTURE_ROWS = [barRow, openRow, dueRow, overdueRow, doneRow, unscheduledRow];

describe("SpaceGantt（甘特视图渲染 + today 锚定）", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  function renderGantt(
    rows: KanbanCardItem[] = FIXTURE_ROWS,
    extra: Partial<SpaceGanttProps> = {},
    controls?: GanttControlsValue,
  ): void {
    const gantt = (
      <SpaceGantt
        variant="personal"
        rows={rows}
        today={TODAY}
        taskHrefs={{}}
        {...extra}
      />
    );
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          {controls ? (
            <GanttControlsProvider value={controls}>
              {gantt}
            </GanttControlsProvider>
          ) : (
            gantt
          )}
        </NextIntlClientProvider>,
      );
    });
  }

  function controls(
    overrides: Partial<GanttControlsValue> = {},
  ): GanttControlsValue {
    return {
      scale: "month",
      setScale: () => {},
      status: "all",
      setStatus: () => {},
      todayScrollRef: { current: null },
      ...overrides,
    };
  }

  function rowByTitle(title: string): HTMLElement {
    const span = Array.from(
      document.querySelectorAll(`span[title="${title}"]`),
    )[0];
    const row = span?.closest('[data-testid="gantt-row"]');
    if (!row) throw new Error(`missing gantt row for ${title}`);
    return row as HTMLElement;
  }

  const range = () => computeGanttRange(FIXTURE_ROWS, TODAY);

  it("header renders colTask / statusLabel / colProgress labels (existing keys)", () => {
    renderGantt();

    const header = document.querySelector('[data-testid="gantt-left-header"]')!;
    expect(header).not.toBeNull();
    expect(header.textContent).toContain(zh.tasks.colTask);
    expect(header.textContent).toContain(zh.tasks.statusLabel);
    expect(header.textContent).toContain(zh.tasks.colProgress);
  });

  it("legend renders four items with labels + hint text", () => {
    renderGantt();

    const legend = document.querySelector<HTMLElement>(
      '[data-testid="gantt-legend"]',
    )!;
    expect(legend).not.toBeNull();
    expect(legend.className).toContain("mt-3");
    expect(legend.textContent).toContain(zh.kanban.ganttLegendProgress);
    expect(legend.textContent).toContain(zh.kanban.ganttLegendDone);
    expect(legend.textContent).toContain(zh.kanban.ganttLegendTodo);
    expect(legend.textContent).toContain(zh.kanban.ganttLegendOverdue);
    expect(legend.textContent).toContain(zh.kanban.ganttHoverHint);
    const dots = Array.from(legend.querySelectorAll("span > span"));
    expect(dots.map((dot) => dot.className)).toEqual([
      expect.stringContaining("var(--status-progress)"),
      expect.stringContaining("var(--status-done)"),
      expect.stringContaining("var(--status-todo)"),
      expect.stringContaining("var(--status-overdue)"),
    ]);
  });

  it("row shows status dot + status pill + progress percent; no ProjectTag/PriorityChip", () => {
    renderGantt([
      card({
        id: "pct",
        title: "两成进度",
        startDate: "2026-12-01",
        dueDate: "2026-12-10",
        subtaskTotal: 5,
        subtaskDone: 2,
      }),
      card({
        id: "zero",
        title: "零进度",
        startDate: "2026-12-03",
        dueDate: "2026-12-12",
      }),
    ]);

    const left = rowByTitle("两成进度").children[0];
    expect(left.children).toHaveLength(3);
    expect(
      left.querySelector('[data-testid="gantt-status-dot"]'),
    ).not.toBeNull();
    const pill = left.querySelector('[data-testid="gantt-status-pill"]');
    expect(pill?.tagName).toBe("SPAN");
    expect(pill?.textContent).toBe(zh.kanban.colTodo);
    expect(
      left.querySelector('[data-testid="gantt-progress-percent"]')?.textContent,
    ).toBe("40%");
    expect(
      rowByTitle("零进度").querySelector('[data-testid="gantt-progress-percent"]')
        ?.textContent,
    ).toBe("0%");
    const gantt = document.querySelector('[data-testid="space-gantt"]')!;
    expect(gantt.querySelector('[data-testid="priority-chip"]')).toBeNull();
    // WHY: ProjectTag renders no testid, so its removal is asserted indirectly —
    // the title segment must hold only dot + task title, never the project pill text.
    expect(left.children[0].textContent).toContain("两成进度");
    expect(left.children[0].textContent).not.toContain("官网改版");
  });

  it("group headers render with name + count; click collapses member rows", () => {
    renderGantt();

    const header = document.querySelector<HTMLElement>(
      '[data-testid="gantt-group-header"]',
    )!;
    expect(header).not.toBeNull();
    expect(header.getAttribute("aria-expanded")).toBe("true");
    expect(header.textContent).toContain("官网改版");
    expect(header.textContent).toContain("(5)");
    expect(document.querySelectorAll('[data-testid="gantt-row"]')).toHaveLength(
      6,
    );

    act(() => {
      header.click();
    });

    const after = document.querySelector<HTMLElement>(
      '[data-testid="gantt-group-header"]',
    )!;
    expect(after.getAttribute("aria-expanded")).toBe("false");
    expect(after.textContent).toContain("官网改版");
    expect(after.textContent).toContain("(5)");
    const titles = Array.from(
      document.querySelectorAll('[data-testid="gantt-title"]'),
    ).map((el) => el.textContent);
    expect(titles).toEqual(["无日期"]);
  });

  it("overdue row dot is status-overdue; others use status colors", () => {
    renderGantt();

    const overdueDot = rowByTitle("逾期未完成").querySelector(
      '[data-testid="gantt-status-dot"]',
    )!;
    expect(overdueDot.className).toContain("var(--status-overdue)");

    const inProgressDot = rowByTitle("排期任务").querySelector(
      '[data-testid="gantt-status-dot"]',
    )!;
    expect(inProgressDot.className).toContain("var(--status-progress)");
    expect(inProgressDot.className).not.toContain("var(--status-overdue)");

    const doneDot = rowByTitle("已完成").querySelector(
      '[data-testid="gantt-status-dot"]',
    )!;
    expect(doneDot.className).toContain("var(--status-done)");

    const todoDot = rowByTitle("无日期").querySelector(
      '[data-testid="gantt-status-dot"]',
    )!;
    expect(todoDot.className).toContain("var(--status-todo)");
  });

  it("geometry→DOM：默认月刻度下 bar 的 left/width 与 gantt-layout 一致", () => {
    renderGantt();

    const expected = barGeometry(
      { startDate: "2026-12-01", dueDate: "2026-12-10" },
      range(),
      GANTT_DAY_WIDTH.month,
    );
    if (expected.kind !== "bar") throw new Error("expected bar geometry");
    const bar = rowByTitle("排期任务").querySelector<HTMLElement>(
      '[data-testid="gantt-bar"]',
    );
    expect(bar?.style.left).toBe(`${expected.left}px`);
    expect(bar?.style.width).toBe(`${expected.width}px`);
  });

  it("进度填充 = subtaskDone/subtaskTotal；subtaskTotal 0 或 done 时无填充", () => {
    renderGantt();

    const fill = rowByTitle("排期任务").querySelector<HTMLElement>(
      '[data-testid="gantt-progress"]',
    );
    expect(fill?.style.width).toBe("50%");
    expect(
      rowByTitle("仅开始").querySelector('[data-testid="gantt-progress"]'),
    ).toBeNull();
    expect(
      rowByTitle("已完成").querySelector('[data-testid="gantt-progress"]'),
    ).toBeNull();
  });

  it("进度列：done 行即使无子任务也读 100%（与进度条口径一致）", () => {
    renderGantt([
      card({
        id: "done-bare",
        title: "完成无子任务",
        status: "done",
        startDate: "2026-12-01",
        dueDate: "2026-12-05",
      }),
      card({
        id: "done-partial",
        title: "完成未满子任务",
        status: "done",
        startDate: "2026-12-01",
        dueDate: "2026-12-05",
        subtaskTotal: 4,
        subtaskDone: 2,
      }),
    ]);

    expect(
      rowByTitle("完成无子任务").querySelector(
        '[data-testid="gantt-progress-percent"]',
      )?.textContent,
    ).toBe("100%");
    expect(
      rowByTitle("完成未满子任务").querySelector(
        '[data-testid="gantt-progress-percent"]',
      )?.textContent,
    ).toBe("100%");
  });

  it("bar is tall (h-7) with in-bar percent: 40% white text; 0% dark; done shows 100%", () => {
    renderGantt([
      card({
        id: "p40",
        title: "四成进度",
        status: "in_progress",
        startDate: "2026-12-01",
        dueDate: "2026-12-10",
        subtaskTotal: 5,
        subtaskDone: 2,
      }),
      card({
        id: "p0",
        title: "零进度子任务",
        status: "in_progress",
        startDate: "2026-12-02",
        dueDate: "2026-12-11",
        subtaskTotal: 3,
        subtaskDone: 0,
      }),
      doneRow,
    ]);

    const bar40 = rowByTitle("四成进度").querySelector<HTMLElement>(
      '[data-testid="gantt-bar"]',
    )!;
    expect(bar40.className).toContain("h-7");
    const pct40 = bar40.querySelector<HTMLElement>(
      '[data-testid="gantt-bar-percent"]',
    )!;
    expect(pct40.textContent).toBe("40%");
    expect(pct40.className).toContain("var(--surface-white)");

    const bar0 = rowByTitle("零进度子任务").querySelector<HTMLElement>(
      '[data-testid="gantt-bar"]',
    )!;
    const pct0 = bar0.querySelector<HTMLElement>(
      '[data-testid="gantt-bar-percent"]',
    )!;
    expect(pct0.textContent).toBe("0%");
    expect(pct0.className).toContain("var(--ink-900)");

    const doneBar = rowByTitle("已完成").querySelector<HTMLElement>(
      '[data-testid="gantt-bar"]',
    )!;
    expect(doneBar.className).toContain("h-7");
    const pctDone = doneBar.querySelector<HTMLElement>(
      '[data-testid="gantt-bar-percent"]',
    )!;
    expect(pctDone.textContent).toBe("100%");
    expect(pctDone.className).toContain("var(--ink-900)");
    expect(
      doneBar.querySelector('[data-testid="gantt-progress"]'),
    ).toBeNull();
  });

  it("四种日期形态：open bar 带 mask、due-only 渲染菱形点、双 null 落入未排期段", () => {
    renderGantt();

    const openBar = rowByTitle("仅开始").querySelector(
      '[data-testid="gantt-bar"]',
    );
    expect(openBar?.className).toContain("mask-image");
    expect(openBar?.className).toContain("border-[var(--ink-400)]");
    expect(
      rowByTitle("仅开始").querySelector('[data-testid="gantt-due-point"]'),
    ).toBeNull();

    const dueOnly = rowByTitle("仅截止");
    expect(
      dueOnly.querySelector('[data-testid="gantt-due-point"]'),
    ).not.toBeNull();
    expect(dueOnly.querySelector('[data-testid="gantt-bar"]')).toBeNull();

    const separator = document.querySelector(
      '[data-testid="gantt-unscheduled-separator"]',
    );
    expect(separator?.textContent).toContain(zh.kanban.ganttUnscheduled);
    const rows = Array.from(document.querySelectorAll('[data-testid="gantt-row"]'));
    expect(rows).toHaveLength(6);
    const unscheduledIndex = rows.findIndex((row) =>
      row.textContent?.includes("无日期"),
    );
    expect(unscheduledIndex).toBe(rows.length - 1);
    expect(
      separator!.compareDocumentPosition(rows[unscheduledIndex]) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(
      rows[unscheduledIndex].querySelector('[data-testid="gantt-bar"]'),
    ).toBeNull();
  });

  it("逾期 due point 带 ganttOverdueDays 天数标签与逾期色；done 行实心绿且无逾期标签", () => {
    renderGantt();

    const overduePoint = rowByTitle("逾期未完成").querySelector(
      '[data-testid="gantt-due-point"]',
    );
    expect(overduePoint?.className).toContain("var(--status-overdue)");
    const daysLabel = rowByTitle("逾期未完成").querySelector(
      '[data-testid="gantt-overdue-days"]',
    );
    // WHY: ⚠ 字形被 TriangleAlertIcon 替换（spec 12-10 §4 字面偏离：跨平台 emoji 渲染风险 + 文字/图标对比度分色）。
    expect(daysLabel?.textContent).toBe("已逾期 6 天");
    expect(daysLabel?.querySelector("svg")).not.toBeNull();

    const doneBar = rowByTitle("已完成").querySelector(
      '[data-testid="gantt-bar"]',
    );
    expect(doneBar?.className).toContain("bg-[var(--status-done)]");
    expect(
      rowByTitle("已完成").querySelector('[data-testid="gantt-overdue-days"]'),
    ).toBeNull();
    expect(rowByTitle("已完成").textContent).not.toContain(zh.date.overdue);
  });

  it("due-point with subtasks renders a progress ring; none without; none when done", () => {
    renderGantt([
      card({
        id: "ring",
        title: "带子任务的截止",
        startDate: null,
        dueDate: "2026-12-17",
        subtaskTotal: 5,
        subtaskDone: 2,
      }),
      card({
        id: "no-ring",
        title: "无子任务的截止",
        startDate: null,
        dueDate: "2026-12-18",
      }),
      card({
        id: "done-ring",
        title: "已完成的截止",
        status: "done",
        startDate: null,
        dueDate: "2026-12-19",
        subtaskTotal: 5,
        subtaskDone: 5,
      }),
    ]);

    const ring = rowByTitle("带子任务的截止").querySelector(
      '[data-testid="gantt-due-ring"]',
    );
    expect(ring).not.toBeNull();
    expect(ring!.getAttribute("data-progress")).toBe("40");
    expect(
      rowByTitle("无子任务的截止").querySelector(
        '[data-testid="gantt-due-ring"]',
      ),
    ).toBeNull();
    expect(
      rowByTitle("已完成的截止").querySelector('[data-testid="gantt-due-ring"]'),
    ).toBeNull();
  });

  it("due-point: diamond (rotate-45), overdue shows days label, done shows none", () => {
    renderGantt([
      card({
        id: "dp",
        title: "正常截止",
        startDate: null,
        dueDate: "2026-12-17",
      }),
      card({
        id: "dp-od",
        title: "逾期截止",
        startDate: null,
        dueDate: "2026-12-05",
      }),
      card({
        id: "dp-done",
        title: "完成截止",
        status: "done",
        startDate: null,
        dueDate: "2026-11-30",
        subtaskTotal: 2,
        subtaskDone: 2,
      }),
    ]);

    for (const title of ["正常截止", "逾期截止", "完成截止"]) {
      const point = rowByTitle(title).querySelector(
        '[data-testid="gantt-due-point"]',
      )!;
      expect(point.className).toContain("rotate-45");
      expect(point.className).toContain("size-2.5");
      expect(point.className).not.toContain("rounded-full");
    }

    const overduePoint = rowByTitle("逾期截止").querySelector(
      '[data-testid="gantt-due-point"]',
    )!;
    expect(overduePoint.className).toContain("var(--status-overdue)");
    // due 2026-12-05, today 2026-12-08 → 3
    expect(
      rowByTitle("逾期截止").querySelector(
        '[data-testid="gantt-overdue-days"]',
      )?.textContent,
    ).toBe("已逾期 3 天");

    expect(
      rowByTitle("正常截止").querySelector('[data-testid="gantt-overdue-days"]'),
    ).toBeNull();
    expect(
      rowByTitle("完成截止").querySelector('[data-testid="gantt-overdue-days"]'),
    ).toBeNull();
  });

  it("rows are white with hairline separators; sticky left cell inherits bg", () => {
    renderGantt();

    const rows = document.querySelectorAll('[data-testid="gantt-row"]');
    expect(rows.length).toBeGreaterThan(0);
    for (const row of rows) {
      expect(row.className).toContain("var(--surface-white)");
      expect(row.className).toContain("border-b");
      expect(row.className).not.toContain("var(--surface-subtle)");
    }
    const leftCell = rows[0].querySelector(".sticky");
    expect(leftCell!.className).toContain("bg-inherit");
  });

  it("Monday grid lines + month-start lines render on row timeline cells; today line is primary-colored", () => {
    renderGantt();

    const cell = document.querySelector(
      '[data-testid="gantt-row"] .relative',
    )!;
    expect((cell as HTMLElement).style.backgroundImage).toContain(
      "linear-gradient",
    );
    expect(
      cell.querySelector('[data-testid="gantt-month-line"]'),
    ).not.toBeNull();
    const line = document.querySelector('[data-testid="gantt-today-line"]')!;
    expect(line.className).toContain("var(--primary)");
    expect(line.className).not.toContain("var(--status-overdue)");

    const marker = document.querySelector('[data-testid="gantt-today-marker"]')!;
    expect(marker.textContent).toBe(zh.date.today);
    expect(marker.className).toContain("var(--primary)");
  });

  it("overdue bar: overdue-bg track + overdue border + gantt-overdue-days label with correct day count", () => {
    renderGantt([
      card({
        id: "od-bar",
        title: "逾期进行中",
        status: "in_progress",
        startDate: "2026-12-01",
        dueDate: "2026-12-05",
      }),
    ]);

    const row = rowByTitle("逾期进行中");
    const bar = row.querySelector<HTMLElement>('[data-testid="gantt-bar"]')!;
    expect(bar).not.toBeNull();
    expect(bar.className).toContain("var(--status-overdue-bg)");
    expect(bar.className).toContain("border-[var(--status-overdue)]");
    expect(
      bar.querySelector('[data-testid="gantt-bar-overdue-tail"]'),
    ).toBeNull();
    // due 2026-12-05, today 2026-12-08 → 3
    expect(
      row.querySelector('[data-testid="gantt-overdue-days"]')?.textContent,
    ).toBe("已逾期 3 天");
  });

  it("done bar renders solid --status-done with no overdue border or days label", () => {
    renderGantt([doneRow]);

    const row = rowByTitle("已完成");
    const bar = row.querySelector<HTMLElement>('[data-testid="gantt-bar"]')!;
    expect(bar).not.toBeNull();
    expect(bar.className).toContain("bg-[var(--status-done)]");
    expect(bar.className).not.toContain("var(--status-overdue)");
    expect(bar.className).not.toContain("border");
    expect(
      row.querySelector('[data-testid="gantt-overdue-days"]'),
    ).toBeNull();
    expect(
      bar.querySelector('[data-testid="gantt-bar-overdue-tail"]'),
    ).toBeNull();
  });

  it("non-overdue bar has no days label and no ring/border", () => {
    renderGantt([barRow]);

    const row = rowByTitle("排期任务");
    const bar = row.querySelector<HTMLElement>('[data-testid="gantt-bar"]')!;
    expect(bar).not.toBeNull();
    expect(bar.className).not.toContain("ring-");
    expect(bar.className).not.toContain("border");
    expect(bar.className).not.toContain("var(--status-overdue)");
    expect(row.querySelector('[data-testid="gantt-overdue-days"]')).toBeNull();
  });

  it("bar title attr joins segments: 开始 … · 截止 … · 子任务 …", () => {
    renderGantt();

    expect(
      rowByTitle("排期任务")
        .querySelector('[data-testid="gantt-bar"]')
        ?.getAttribute("title"),
    ).toBe(
      `${zh.kanban.ganttTipStart}: 2026-12-01 · ${zh.kanban.ganttTipDue}: 2026-12-10 · ${zh.kanban.ganttTipSubtasks}: 1/2`,
    );
    expect(
      rowByTitle("仅开始")
        .querySelector('[data-testid="gantt-bar"]')
        ?.getAttribute("title"),
    ).toBe(`${zh.kanban.ganttTipStart}: 2026-12-05`);
    expect(
      rowByTitle("仅截止")
        .querySelector('[data-testid="gantt-due-point"]')
        ?.getAttribute("title"),
    ).toBe(`${zh.kanban.ganttTipDue}: 2026-12-17`);
  });

  it("挂载后滚动容器 scrollLeft 定位到 today（jsdom clientWidth=0 → todayX + dayWidth/2）", () => {
    renderGantt();

    const scroll = document.querySelector<HTMLElement>(
      '[data-testid="gantt-scroll"]',
    );
    if (!scroll) throw new Error("missing scroll container");
    const todayX = diffDays(range().start, TODAY) * GANTT_DAY_WIDTH.month;
    expect(scroll.scrollLeft).toBeGreaterThan(0);
    expect(scroll.scrollLeft).toBe(todayX + GANTT_DAY_WIDTH.month / 2);
  });

  it("rows 为空 → EmptyState（kanban.listEmptyTitle）", () => {
    renderGantt([]);

    expect(document.querySelector('[data-testid="space-gantt"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="gantt-scroll"]')).toBeNull();
    expect(document.body.textContent).toContain(zh.kanban.listEmptyTitle);
    expect(document.body.textContent).toContain(zh.kanban.listEmptyDescription);
  });

  it("有 taskHrefs 的行渲染 <a> 且带 from=tasks；缺项的行无 anchor", () => {
    renderGantt(FIXTURE_ROWS, {
      taskOrigin: "tasks",
      taskHrefs: { bar: "/space/personal/tasks/bar" },
    });

    const linked = rowByTitle("排期任务");
    expect(linked.tagName).toBe("A");
    expect(linked.getAttribute("href")).toContain("from=tasks");

    const bare = rowByTitle("仅开始");
    expect(bare.tagName).toBe("DIV");
    expect(bare.querySelector("a")).toBeNull();
  });

  function scrollContainer(): HTMLElement {
    const scroll = document.querySelector<HTMLElement>(
      '[data-testid="gantt-scroll"]',
    );
    if (!scroll) throw new Error("missing scroll container");
    return scroll;
  }

  function pointer(type: string, clientX?: number): MouseEvent {
    return new MouseEvent(type, { bubbles: true, clientX });
  }

  function dispatchClick(el: Element): boolean {
    let notCanceled = true;
    act(() => {
      notCanceled = el.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true }),
      );
    });
    return notCanceled;
  }

  function captureDocumentClicks(): { seen: number; release: () => void } {
    const counter = { seen: 0, release: () => {} };
    const listener = () => {
      counter.seen += 1;
    };
    document.addEventListener("click", listener);
    counter.release = () => document.removeEventListener("click", listener);
    return counter;
  }

  it("pointer capture engages only past the 5px drag threshold (pointerdown alone captures nothing)", () => {
    renderGantt();
    const scroll = scrollContainer();
    const capture = vi.fn();
    Object.defineProperty(scroll, "setPointerCapture", {
      value: capture,
      configurable: true,
    });

    act(() => {
      scroll.dispatchEvent(pointer("pointerdown", 300));
    });
    expect(capture).not.toHaveBeenCalled();

    act(() => {
      scroll.dispatchEvent(pointer("pointermove", 290));
    });
    expect(capture).toHaveBeenCalledTimes(1);
  });

  it("pan: pointerdown + pointermove beyond 5px changes scrollLeft", () => {
    renderGantt();
    const scroll = scrollContainer();
    scroll.scrollLeft = 0;

    act(() => {
      scroll.dispatchEvent(pointer("pointerdown", 300));
      scroll.dispatchEvent(pointer("pointermove", 260));
    });

    expect(scroll.scrollLeft).toBe(40);
  });

  it("pan: click after a drag is preventDefault'ed (dispatchEvent returns false)", () => {
    renderGantt(FIXTURE_ROWS, {
      taskHrefs: { bar: "/space/personal/tasks/bar" },
    });
    const scroll = scrollContainer();

    act(() => {
      scroll.dispatchEvent(pointer("pointerdown", 300));
      scroll.dispatchEvent(pointer("pointermove", 260));
      scroll.dispatchEvent(pointer("pointerup"));
    });

    const doc = captureDocumentClicks();
    try {
      expect(dispatchClick(rowByTitle("排期任务"))).toBe(false);
      expect(doc.seen).toBe(0);
    } finally {
      doc.release();
    }
  });

  it("click without drag still navigates (dispatchEvent returns true)", () => {
    renderGantt(FIXTURE_ROWS, {
      taskHrefs: { bar: "/space/personal/tasks/bar" },
    });
    const scroll = scrollContainer();

    act(() => {
      scroll.dispatchEvent(pointer("pointerdown", 300));
      scroll.dispatchEvent(pointer("pointerup"));
    });

    const doc = captureDocumentClicks();
    try {
      expect(dispatchClick(rowByTitle("排期任务"))).toBe(true);
      expect(doc.seen).toBe(1);
    } finally {
      doc.release();
    }
  });

  it("rows are not natively draggable (browser link-drag must not cancel the pointer stream)", () => {
    renderGantt();
    const row = document.querySelector('[data-testid="gantt-row"]');
    expect(row?.getAttribute("draggable")).toBe("false");
  });
  it("dragstart on the scroller is prevented", () => {
    renderGantt();
    const scroller = document.querySelector('[data-testid="gantt-scroll"]')!;
    const evt = new MouseEvent("dragstart", { bubbles: true, cancelable: true });
    expect(scroller.dispatchEvent(evt)).toBe(false); // prevented
  });

  it("pointerdown resets the drag flag: a stale drag from an aborted gesture does not eat the next click", () => {
    renderGantt(FIXTURE_ROWS, {
      taskHrefs: { bar: "/space/personal/tasks/bar" },
    });
    const scroll = scrollContainer();
    scroll.scrollLeft = 0;

    act(() => {
      scroll.dispatchEvent(pointer("pointerdown", 300));
      scroll.dispatchEvent(pointer("pointermove", 200));
    });
    expect(scroll.scrollLeft).toBe(100);

    act(() => {
      scroll.dispatchEvent(pointer("pointerdown", 300));
      scroll.dispatchEvent(pointer("pointerup"));
    });

    expect(dispatchClick(rowByTitle("排期任务"))).toBe(true);
  });

  function stubResizeObserver(width: number): {
    observe: number;
    disconnect: number;
  } {
    const stats = { observe: 0, disconnect: 0 };
    vi.stubGlobal(
      "ResizeObserver",
      class {
        private readonly callback: ResizeObserverCallback;
        constructor(callback: ResizeObserverCallback) {
          this.callback = callback;
        }
        observe(): void {
          stats.observe += 1;
          this.callback(
            [
              { target: { clientWidth: width } } as unknown as ResizeObserverEntry,
            ],
            this as unknown as ResizeObserver,
          );
        }
        unobserve(): void {}
        disconnect(): void {
          stats.disconnect += 1;
        }
      },
    );
    return stats;
  }

  it("month scale stretches to fill the viewport when the range is narrow", () => {
    const stats = stubResizeObserver(905);
    renderGantt();

    const scroller = document.querySelector('[data-testid="gantt-scroll"]')!;
    const content = scroller.firstElementChild as HTMLElement;
    // 64 mirrors SpaceGantt's TIMELINE_SLACK (not exported): exact fill + slack.
    expect(parseFloat(content.style.width)).toBeCloseTo(905 + 64, 1);
    expect(stats.observe).toBe(2);
    expect(stats.disconnect).toBe(1);
  });

  it("grab cursor is always present: slack guarantees drag room on every scale", () => {
    stubResizeObserver(905);
    renderGantt();
    const scroller = document.querySelector('[data-testid="gantt-scroll"]')!;
    expect(scroller.className).toContain("cursor-grab");
  });

  it("week keeps the grab cursor (base dayWidth overflows the same viewport)", () => {
    stubResizeObserver(905);
    renderGantt(undefined, undefined, {
      scale: "week",
      setScale: () => {},
      status: "all",
      setStatus: () => {},
      todayScrollRef: { current: null },
    });
    const scroller = document.querySelector('[data-testid="gantt-scroll"]')!;
    expect(scroller.className).toContain("cursor-grab");
  });

  // WHY: 每档都必须撑满或溢出视口（content ≥ availWidth）——固定日宽在短日期
  // 范围下会让时间轴缩成窄带、右侧留白（季度档实测 508 < 1145 视口）。
  it.each<GanttScale>(["week", "month", "quarter", "year"])(
    "scale %s fills or overflows the viewport (content ≥ availWidth)",
    (scale) => {
      stubResizeObserver(905);
      renderGantt(undefined, undefined, {
        scale,
        setScale: () => {},
        status: "all",
        setStatus: () => {},
        todayScrollRef: { current: null },
      });

      const scroller = document.querySelector('[data-testid="gantt-scroll"]')!;
      const content = scroller.firstElementChild as HTMLElement;
      // 64 mirrors SpaceGantt's TIMELINE_SLACK: every scale keeps drag room.
      expect(parseFloat(content.style.width)).toBeGreaterThanOrEqual(905 + 64 - 0.5);
    },
  );

  it("month fine-axis sparse labels sit on the range's first Mondays (grid-aligned cadence)", () => {
    renderGantt();

    let firstMonday = range().start;
    while (new Date(`${firstMonday}T00:00:00Z`).getUTCDay() !== 1) {
      firstMonday = addDays(firstMonday, 1);
    }

    const labels = Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-testid="gantt-axis-fine"] > div',
      ),
    );
    const expectedLeft =
      diffDays(range().start, firstMonday) * GANTT_DAY_WIDTH.month;
    const hit = labels.find(
      (label) => parseFloat(label.style.left) === expectedLeft,
    );
    expect(hit).not.toBeUndefined();
    expect(hit!.textContent).toBe(String(Number(firstMonday.slice(8, 10))));
  });

  it("narrows month-band labels that cannot fit (no clipped 2026- text)", () => {
    renderGantt();

    const coarse = document.querySelector('[data-testid="gantt-axis-coarse"]')!;
    expect(coarse.textContent).not.toContain("2026-10");
    expect(coarse.textContent).toContain("2026-11");
  });

  it("status filter narrows rows: provider status=done renders only done rows", () => {
    renderGantt(undefined, undefined, controls({ status: "done" }));

    const titles = Array.from(
      document.querySelectorAll('[data-testid="gantt-title"]'),
    ).map((el) => el.textContent);
    expect(titles).toEqual(["已完成"]);
    expect(document.body.textContent).not.toContain("排期任务");
  });

  it("status filter to empty set renders EmptyState (kanban.listEmptyTitle)", () => {
    renderGantt([barRow], undefined, controls({ status: "done" }));

    expect(document.querySelector('[data-testid="space-gantt"]')).not.toBeNull();
    expect(document.querySelector('[data-testid="gantt-scroll"]')).toBeNull();
    expect(document.body.textContent).toContain(zh.kanban.listEmptyTitle);
    expect(document.body.textContent).toContain(zh.kanban.listEmptyDescription);
  });

  it("anchorRef registers todayScrollRef: invoking the registered fn sets scrollLeft to today-center", () => {
    const todayScrollRef: { current: (() => void) | null } = { current: null };
    renderGantt(undefined, undefined, controls({ todayScrollRef }));

    expect(typeof todayScrollRef.current).toBe("function");
    const scroll = scrollContainer();
    scroll.scrollLeft = 0;
    todayScrollRef.current!();

    const todayX = diffDays(range().start, TODAY) * GANTT_DAY_WIDTH.month;
    expect(scroll.scrollLeft).toBe(todayX + GANTT_DAY_WIDTH.month / 2);
  });
});
