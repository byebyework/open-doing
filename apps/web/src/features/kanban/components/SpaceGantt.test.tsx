/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { KanbanCardItem } from "@open-doing/core/features/kanban/service";
import type { AppLocale } from "@open-doing/core/i18n/config";
import { addDays } from "@open-doing/types";
import zh from "@/i18n/messages/zh.json";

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

describe("SpaceGantt（甘特视图渲染 + 密度切换 + today 锚定）", () => {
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
  ): void {
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <SpaceGantt
            variant="personal"
            rows={rows}
            today={TODAY}
            taskHrefs={{}}
            {...extra}
          />
        </NextIntlClientProvider>,
      );
    });
  }

  function rowByTitle(title: string): HTMLElement {
    const span = Array.from(
      document.querySelectorAll(`span[title="${title}"]`),
    )[0];
    const row = span?.closest('[data-testid="gantt-row"]');
    if (!row) throw new Error(`missing gantt row for ${title}`);
    return row as HTMLElement;
  }

  function coarseLabels(): string[] {
    // WHY: bands narrower than 64px intentionally drop their label in renderCoarseAxis; this helper asserts the visible ones.
    return Array.from(
      document.querySelectorAll<HTMLElement>(
        '[data-testid="gantt-axis-coarse"] > div',
      ),
    )
      .filter((band) => parseFloat(band.style.width) >= 64)
      .map((band) => band.textContent ?? "");
  }

  function clickScale(scale: string): void {
    const button = document.querySelector<HTMLButtonElement>(
      `[data-testid="gantt-scale-${scale}"]`,
    );
    if (!button) throw new Error(`missing scale button ${scale}`);
    act(() => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  const range = () => computeGanttRange(FIXTURE_ROWS, TODAY);

  it("bar 行左侧三列：项目 pill、标题、优先级 chip", () => {
    renderGantt();

    const left = rowByTitle("排期任务").children[0];
    expect(left.children).toHaveLength(3);
    expect(left.children[0].textContent).toBe("官网改版");
    expect(left.children[1].textContent).toBe("排期任务");
    expect(
      left.querySelector('[data-testid="priority-chip"]'),
    ).not.toBeNull();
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

  it("四种日期形态：open bar 带 mask、due-only 渲染菱形点、双 null 落入未排期段", () => {
    renderGantt();

    const openBar = rowByTitle("仅开始").querySelector(
      '[data-testid="gantt-bar"]',
    );
    expect(openBar?.className).toContain("mask-image");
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

  it("逾期 due point 带 date.overdue 文案与逾期色；done 行 dim 且无逾期文案", () => {
    renderGantt();

    const overduePoint = rowByTitle("逾期未完成").querySelector(
      '[data-testid="gantt-due-point"]',
    );
    expect(overduePoint?.className).toContain("var(--status-overdue)");
    expect(rowByTitle("逾期未完成").textContent).toContain(zh.date.overdue);

    const doneBar = rowByTitle("已完成").querySelector(
      '[data-testid="gantt-bar"]',
    );
    expect(doneBar?.className).toContain("opacity-60");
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

  it("due-point center is a circle; overdue center carries status-overdue", () => {
    renderGantt();

    const point = rowByTitle("仅截止").querySelector(
      '[data-testid="gantt-due-point"]',
    )!;
    expect(point.className).toContain("rounded-full");
    expect(point.className).not.toContain("rotate-45");

    const overduePoint = rowByTitle("逾期未完成").querySelector(
      '[data-testid="gantt-due-point"]',
    )!;
    expect(overduePoint.className).toContain("var(--status-overdue)");
  });

  it("zebra: even rows carry surface-subtle, odd rows surface-white; sticky left cell inherits", () => {
    renderGantt();

    const rows = document.querySelectorAll('[data-testid="gantt-row"]');
    expect(rows[0].className).toContain("var(--surface-white)");
    expect(rows[1].className).toContain("var(--surface-subtle)");
    const leftCell = rows[1].querySelector(".sticky");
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
  });

  it("逾期 in_progress 的双日期 bar 条尾带 danger tail", () => {
    renderGantt([
      card({
        id: "od-bar",
        title: "逾期进行中",
        status: "in_progress",
        startDate: "2026-12-01",
        dueDate: "2026-12-05",
      }),
    ]);

    const bar = rowByTitle("逾期进行中").querySelector<HTMLElement>(
      '[data-testid="gantt-bar"]',
    );
    expect(bar).not.toBeNull();
    const tail = bar?.querySelector('[data-testid="gantt-bar-overdue-tail"]');
    expect(tail).not.toBeNull();
    expect(tail?.className).toContain("var(--status-overdue)");
  });

  it("同形 done bar（日期已过）不带 overdue tail", () => {
    renderGantt([doneRow]);

    const bar = rowByTitle("已完成").querySelector<HTMLElement>(
      '[data-testid="gantt-bar"]',
    );
    expect(bar).not.toBeNull();
    expect(
      bar?.querySelector('[data-testid="gantt-bar-overdue-tail"]'),
    ).toBeNull();
  });

  it("bar 带 ring-inset 细描边（--border-default），斑马纹行上 todo bar 不再隐形", () => {
    renderGantt();

    const bar = rowByTitle("排期任务").querySelector<HTMLElement>(
      '[data-testid="gantt-bar"]',
    );
    expect(bar?.className).toContain("ring-1");
    expect(bar?.className).toContain("ring-inset");
    expect(bar?.className).toContain("ring-[var(--border-default)]");
  });

  it("未逾期 bar 无 overdue tail", () => {
    renderGantt([barRow]);

    expect(
      rowByTitle("排期任务").querySelector(
        '[data-testid="gantt-bar-overdue-tail"]',
      ),
    ).toBeNull();
  });

  it("bar 的 title 属性承载 dueDate（open bar 为 startDate）", () => {
    renderGantt();

    expect(
      rowByTitle("排期任务")
        .querySelector('[data-testid="gantt-bar"]')
        ?.getAttribute("title"),
    ).toBe("2026-12-10");
    expect(
      rowByTitle("仅开始")
        .querySelector('[data-testid="gantt-bar"]')
        ?.getAttribute("title"),
    ).toBe("2026-12-05");
    expect(
      rowByTitle("仅截止")
        .querySelector('[data-testid="gantt-due-point"]')
        ?.getAttribute("title"),
    ).toBe("2026-12-17");
  });

  it("默认月刻度；点「年」后 bar 宽度与轴标签随刻度变化", () => {
    renderGantt();

    const buttons = Array.from(
      document.querySelectorAll('[data-testid^="gantt-scale-"]'),
    );
    expect(buttons.map((button) => button.getAttribute("data-testid"))).toEqual([
      "gantt-scale-week",
      "gantt-scale-month",
      "gantt-scale-quarter",
      "gantt-scale-year",
    ]);
    expect(
      document
        .querySelector('[data-testid="gantt-scale-month"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
    expect(coarseLabels()).toEqual(["2026-11", "2026-12"]);

    const monthBar = rowByTitle("排期任务").querySelector<HTMLElement>(
      '[data-testid="gantt-bar"]',
    );
    const monthWidth = monthBar?.style.width;
    expect(monthWidth).toBe("100px");

    clickScale("year");

    expect(
      document
        .querySelector('[data-testid="gantt-scale-month"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("false");
    expect(
      document
        .querySelector('[data-testid="gantt-scale-year"]')
        ?.getAttribute("aria-pressed"),
    ).toBe("true");
    const expectedYear = barGeometry(
      { startDate: "2026-12-01", dueDate: "2026-12-10" },
      range(),
      GANTT_DAY_WIDTH.year,
    );
    if (expectedYear.kind !== "bar") throw new Error("expected bar geometry");
    const yearBar = rowByTitle("排期任务").querySelector<HTMLElement>(
      '[data-testid="gantt-bar"]',
    );
    expect(yearBar?.style.width).toBe(`${expectedYear.width}px`);
    expect(yearBar?.style.width).not.toBe(monthWidth);
    expect(coarseLabels()).toEqual(["2026"]);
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
    expect(parseFloat(content.style.width)).toBeCloseTo(905, 1);
    expect(stats.observe).toBe(2);
    expect(stats.disconnect).toBe(1);
  });

  it("only month stretches: quarter keeps the fixed 3.5px dayWidth under the same RO width", () => {
    stubResizeObserver(905);
    renderGantt();

    clickScale("quarter");

    const scroller = document.querySelector('[data-testid="gantt-scroll"]')!;
    const content = scroller.firstElementChild as HTMLElement;
    const totalDays = diffDays(range().start, range().end) + 1;
    // 340 mirrors SpaceGantt's LEFT_WIDTH (not exported).
    expect(parseFloat(content.style.width)).toBeCloseTo(
      340 + totalDays * GANTT_DAY_WIDTH.quarter,
      1,
    );
    expect(parseFloat(content.style.width)).not.toBeCloseTo(905, 1);
  });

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
});
