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
import en from "@/i18n/messages/en.json";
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
  computeGanttRange,
  diffDays,
  fineTickDates,
  GANTT_DAY_WIDTH,
  layoutGanttRows,
  overrunGeometry,
} = await import("../gantt-layout");

const TODAY = "2026-12-08";

function card(overrides: Partial<KanbanCardItem>): KanbanCardItem {
  return {
    id: "row-1",
    identifier: "GROW-1",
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
    assigneeId: null,
    assigneeName: null,
    ...overrides,
  };
}

const overdueRow = card({ id: "od", title: "逾期未完成", status: "in_progress", startDate: "2026-12-01", dueDate: "2026-12-04", subtaskTotal: 5, subtaskDone: 3 });
const dueTodayRow = card({ id: "today", title: "今天到期", startDate: "2026-12-05", dueDate: "2026-12-08", subtaskTotal: 4, subtaskDone: 1 });
const dueTomorrowRow = card({ id: "tmr", title: "明天到期", dueDate: "2026-12-09" });
const normalRow = card({ id: "ok", title: "还有五天", startDate: "2026-12-10", dueDate: "2026-12-13" });
const startOnlyRow = card({ id: "open", title: "仅开始", startDate: "2026-12-05" });
const doneRecentRow = card({ id: "done", title: "已完成", status: "done", startDate: "2026-12-01", dueDate: "2026-12-06", completedAt: "2026-12-07T02:00:00.000Z" });
const doneOldRow = card({ id: "old", title: "旧已完成", status: "done", startDate: "2026-10-01", dueDate: "2026-10-10", completedAt: "2026-10-10T02:00:00.000Z" });
const unscheduledRow = card({ id: "none", title: "无日期" });

const FIXTURE_ROWS = [overdueRow, dueTodayRow, dueTomorrowRow, normalRow, startOnlyRow, doneRecentRow, doneOldRow, unscheduledRow];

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

  function renderGanttWith(
    messages: typeof zh,
    locale: AppLocale,
    rows: KanbanCardItem[] = FIXTURE_ROWS,
    extra: Partial<SpaceGanttProps> = {},
    controls?: GanttControlsValue,
  ): void {
    const gantt = (
      <SpaceGantt
        rows={rows}
        today={TODAY}
        taskHrefs={{}}
        {...extra}
      />
    );
    act(() => {
      root.render(
        <NextIntlClientProvider locale={locale} messages={messages}>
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

  function renderGantt(
    rows: KanbanCardItem[] = FIXTURE_ROWS,
    extra: Partial<SpaceGanttProps> = {},
    controls?: GanttControlsValue,
  ): void {
    renderGanttWith(zh, "zh" as AppLocale, rows, extra, controls);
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

  const range = () =>
    computeGanttRange(
      layoutGanttRows(FIXTURE_ROWS, TODAY).groups.flatMap((g) => g.rows),
      TODAY,
    );

  it("左列表头：任务 / 截止 / 剩余", () => {
    renderGantt();
    expect(document.querySelector('[data-testid="gantt-left-header"]')?.textContent).toBe("任务截止剩余");
  });

  it("行左列：状态图标 + 任务名 + 截止日期 + 剩余", () => {
    renderGantt();
    const row = rowByTitle("逾期未完成");
    expect(row.querySelector('[data-testid="gantt-status-glyph"]')?.getAttribute("data-status")).toBe("in_progress");
    expect(row.querySelector('[data-testid="gantt-due"]')?.textContent).toBe("12-04");
    expect(rowByTitle("仅开始").querySelector('[data-testid="gantt-due"]')?.textContent).toBe("—");
  });

  it("剩余列：六种文案、data-health 与颜色", () => {
    renderGantt();
    const remaining = (title: string) => rowByTitle(title).querySelector('[data-testid="gantt-remaining"]') as HTMLElement;
    expect(remaining("逾期未完成").textContent).toBe("逾期 4 天");
    expect(remaining("逾期未完成").getAttribute("data-health")).toBe("overdue");
    expect(remaining("逾期未完成").className).toContain("text-[var(--error-600)]");
    expect(remaining("今天到期").textContent).toBe("今天到期");
    expect(remaining("今天到期").getAttribute("data-health")).toBe("soon");
    expect(remaining("今天到期").className).toContain("text-[var(--warning-600)]");
    expect(remaining("明天到期").textContent).toBe("明天到期");
    expect(remaining("还有五天").textContent).toBe("还有 5 天");
    expect(remaining("仅开始").textContent).toBe("未设截止");
    expect(remaining("已完成").textContent).toBe("已完成");
    expect(remaining("已完成").getAttribute("data-health")).toBe("done");
  });

  it("已完成行：任务名与截止日期用 ink-400", () => {
    renderGantt();
    const row = rowByTitle("已完成");
    expect(row.querySelector('[data-testid="gantt-title"]')?.className).toContain("text-[var(--ink-400)]");
    expect(row.querySelector('[data-testid="gantt-due"]')?.className).toContain("text-[var(--ink-400)]");
  });

  it("图例、悬停提示、状态标签、进度列全部移除", () => {
    renderGantt();
    for (const id of ["gantt-legend", "gantt-status-pill", "gantt-progress-percent", "gantt-status-dot", "gantt-unscheduled-separator"]) {
      expect(document.querySelector(`[data-testid="${id}"]`)).toBeNull();
    }
    expect(document.body.textContent).not.toContain("悬停任务条");
  });

  it("排序：组按最早截止；组内未完成在前、已完成在后", () => {
    renderGantt([
      card({ id: "x", title: "晚", projectId: "p1", projectName: "甲", dueDate: "2026-12-20" }),
      card({ id: "y", title: "早", projectId: "p2", projectName: "乙", dueDate: "2026-12-09" }),
      card({ id: "z", title: "完成", projectId: "p2", projectName: "乙", status: "done", dueDate: "2026-12-01", completedAt: "2026-12-07T02:00:00.000Z" }),
    ]);
    const order = [...document.querySelectorAll('[data-testid="gantt-row"] [data-testid="gantt-title"]')].map((n) => n.textContent);
    expect(order).toEqual(["早", "完成", "晚"]);
  });

  it("折叠区：未排期 / 更早已完成默认收起，点击展开", () => {
    renderGantt();
    const fold = (name: string) => document.querySelector(`[data-testid="gantt-fold"][data-fold="${name}"]`) as HTMLElement;
    expect(fold("unscheduled").getAttribute("aria-expanded")).toBe("false");
    expect(fold("unscheduled").textContent).toContain(zh.kanban.ganttUnscheduled);
    expect(fold("olderDone").textContent).toContain(zh.kanban.ganttOlderDone);
    expect(document.querySelector('span[title="无日期"]')).toBeNull();
    expect(document.querySelector('span[title="旧已完成"]')).toBeNull();
    act(() => fold("unscheduled").click());
    expect(fold("unscheduled").getAttribute("aria-expanded")).toBe("true");
    expect(rowByTitle("无日期")).toBeTruthy();
    act(() => fold("olderDone").click());
    expect(rowByTitle("旧已完成")).toBeTruthy();
  });

  it("状态筛选=已完成：更早已完成默认展开", () => {
    renderGantt(undefined, {}, controls({ status: "done" }));
    expect(document.querySelector('[data-testid="gantt-fold"][data-fold="olderDone"]')?.getAttribute("aria-expanded")).toBe("true");
    expect(rowByTitle("旧已完成")).toBeTruthy();
  });

  const todayX = () => diffDays(range().start, TODAY) * GANTT_DAY_WIDTH.month + GANTT_DAY_WIDTH.month / 2;

  it("任务条：12px 胶囊，底轨 surface-inset，进度填充 ink-700", () => {
    renderGantt();
    const bar = rowByTitle("逾期未完成").querySelector('[data-testid="gantt-bar"]') as HTMLElement;
    expect(bar.getAttribute("data-kind")).toBe("bar");
    expect(bar.getAttribute("data-health")).toBe("overdue");
    expect(bar.className).toContain("h-3");
    expect(bar.className).toContain("rounded-full");
    expect(bar.className).toContain("bg-[var(--surface-inset)]");
    const fill = bar.querySelector('[data-testid="gantt-progress"]') as HTMLElement;
    expect(fill.className).toContain("bg-[var(--ink-700)]");
    expect(fill.style.width).toBe("60%");
  });

  it("临期条换临期色；已完成条整条 border-strong 且无填充", () => {
    renderGantt();
    const soon = rowByTitle("今天到期").querySelector('[data-testid="gantt-bar"]') as HTMLElement;
    expect(soon.className).toContain("bg-[var(--status-due-soon-bg)]");
    expect(soon.querySelector('[data-testid="gantt-progress"]')?.className).toContain("bg-[var(--status-due-soon)]");
    const done = rowByTitle("已完成").querySelector('[data-testid="gantt-bar"]') as HTMLElement;
    expect(done.className).toContain("bg-[var(--border-strong)]");
    expect(done.querySelector('[data-testid="gantt-progress"]')).toBeNull();
  });

  it("逾期：条本身不着色，逾期线从条尾画到今天", () => {
    renderGantt();
    const row = rowByTitle("逾期未完成");
    expect(row.querySelector('[data-testid="gantt-bar"]')?.className).not.toContain("status-overdue");
    const overrun = row.querySelector('[data-testid="gantt-overrun"]') as HTMLElement;
    expect(overrunGeometry(overdueRow, range(), TODAY, GANTT_DAY_WIDTH.month)).toEqual({ left: parseFloat(overrun.style.left), width: parseFloat(overrun.style.width) });
    expect(overrun.className).toContain("bg-[var(--status-overdue)]");
    expect(rowByTitle("还有五天").querySelector('[data-testid="gantt-overrun"]')).toBeNull();
  });

  it("逾期线最小宽度：季度刻度逾期 1 天仍有 6px", () => {
    renderGantt([card({ id: "q", title: "季度逾期", startDate: "2026-12-01", dueDate: "2026-12-07" })], {}, controls({ scale: "quarter" }));
    const overrun = rowByTitle("季度逾期").querySelector('[data-testid="gantt-overrun"]') as HTMLElement;
    expect(parseFloat(overrun.style.width)).toBe(6);
  });

  it("百分比：只在有起止、未完成、0–100% 之间显示；逾期写在今天线右侧", () => {
    renderGantt();
    const pct = rowByTitle("逾期未完成").querySelector('[data-testid="gantt-percent"]') as HTMLElement;
    expect(pct.textContent).toBe("60%");
    expect(parseFloat(pct.style.left)).toBe(todayX() + 8);
    for (const title of ["还有五天", "仅开始", "已完成", "明天到期"]) {
      expect(rowByTitle(title).querySelector('[data-testid="gantt-percent"]')).toBeNull();
    }
  });

  it("百分比：贴着时间轴右缘放不下时不渲染（不出界）", () => {
    // 季度档日宽 3.5px、jsdom 视口为 0：贴右缘的标签只剩个位数 px 空间，直接隐藏而不是被裁剪
    renderGantt(
      [
        card({ id: "edge-ok", title: "右缘进行", status: "in_progress", startDate: "2026-12-05", dueDate: "2026-12-11", subtaskTotal: 5, subtaskDone: 2 }),
        card({ id: "edge-od", title: "右缘逾期", status: "in_progress", startDate: "2026-12-03", dueDate: "2026-12-05", subtaskTotal: 5, subtaskDone: 2 }),
      ],
      {},
      controls({ scale: "quarter" }),
    );
    expect(rowByTitle("右缘进行").querySelector('[data-testid="gantt-percent"]')).toBeNull();
    expect(rowByTitle("右缘逾期").querySelector('[data-testid="gantt-percent"]')).toBeNull();
  });

  it("只有开始：条画到范围右端并渐隐；只有截止：菱形按健康度着色、无进度环", () => {
    renderGantt();
    const open = rowByTitle("仅开始").querySelector('[data-testid="gantt-bar"]') as HTMLElement;
    expect(open.getAttribute("data-kind")).toBe("openBar");
    expect(open.className).toContain("mask-image");
    const due = rowByTitle("明天到期").querySelector('[data-testid="gantt-due-point"]') as HTMLElement;
    expect(due.className).toContain("rotate-45");
    expect(due.className).toContain("bg-[var(--status-due-soon)]");
    expect(document.querySelector('[data-testid="gantt-due-ring"]')).toBeNull();
    expect(document.querySelector('[data-testid="gantt-bar-percent"]')).toBeNull();
    expect(document.querySelector('[data-testid="gantt-overdue-days"]')).toBeNull();
  });

  it("逾期且只有截止日期：菱形用逾期色", () => {
    renderGantt([card({ id: "d", title: "逾期菱形", dueDate: "2026-12-01" })]);
    expect(rowByTitle("逾期菱形").querySelector('[data-testid="gantt-due-point"]')?.className).toContain("bg-[var(--status-overdue)]");
  });

  it("月刻度：细标签是每周一的 M/D，细线与月份线按 fineTickDates 渲染", () => {
    renderGantt();
    const labels = [...document.querySelectorAll('[data-testid="gantt-axis-fine"] [data-testid="gantt-fine-label"]')].map((n) => n.textContent);
    // jsdom 里视口宽为 0，时间轴只有 190px：12/14 左侧剩 30px，放不下标签，被隐藏
    expect(labels).toEqual(["11/30", "12/7"]);
    expect(document.querySelectorAll('[data-testid="gantt-fine-line"]')).toHaveLength(fineTickDates(range(), "month").length);
    expect(document.querySelectorAll('[data-testid="gantt-month-line"]')).toHaveLength(1);
  });

  it("行、组头、折叠行不建立独立层叠上下文：今天竖线滚到左侧时被左块盖住", () => {
    renderGantt();
    for (const selector of ['[data-testid="gantt-row"]', '[data-testid="gantt-group-header"]', '[data-testid="gantt-fold"]']) {
      const el = document.querySelector(selector) as HTMLElement;
      expect(el.className).not.toContain("z-[1]");
    }
    const title = rowByTitle("逾期未完成").querySelector('[data-testid="gantt-title"]') as HTMLElement;
    expect(title.closest(".sticky")?.className).toContain("z-10");
    // 表头行已挪出滚动容器（页面级 sticky 吸顶）：其层叠上下文独立于
    // 今天竖线所在的滚动内容，不再参与“左块盖住竖线”的几何。
    const leftHeader = document.querySelector('[data-testid="gantt-left-header"]') as HTMLElement;
    expect(leftHeader.closest(".sticky")?.className).toContain("z-20");
  });

  it("上行标签：所在分段不足 90px 时不渲染（月初残段不与下一个月标签重叠）", () => {
    renderGantt([
      card({ id: "a", title: "月初逾期", dueDate: "2026-12-02" }),
      card({ id: "b", title: "远期", startDate: "2027-05-20", dueDate: "2027-06-01" }),
    ]);
    const labels = [...document.querySelectorAll('[data-testid="gantt-coarse-label"]')].map((n) => n.textContent);
    expect(labels.slice(0, 2)).toEqual(["2026年12月", "2027年1月"]);
  });

  it("今天：竖线用品牌紫，表头有「今天」胶囊", () => {
    renderGantt();
    const line = document.querySelector('[data-testid="gantt-today-line"]') as HTMLElement;
    expect(line.className).toContain("bg-[var(--primary)]");
    expect(document.querySelector('[data-testid="gantt-today-marker"]')?.textContent).toBe("今天");
  });

  it("季度刻度：上行标签是 2026 Q4", () => {
    // 季度档日宽 3.5px，jsdom 视口为 0：默认夹具的时间轴只有 66px，放不下上行标签（不足 90px 不渲染），所以给一个跨季度的范围
    renderGantt([card({ id: "wide", title: "宽范围", startDate: "2026-10-01", dueDate: "2027-03-01" })], {}, controls({ scale: "quarter" }));
    expect([...document.querySelectorAll('[data-testid="gantt-coarse-label"]')].map((n) => n.textContent)).toContain("2026 Q4");
  });

  it("旧已完成默认收起时范围不含它；展开后范围撑开", () => {
    renderGantt();
    const before = (rowByTitle("逾期未完成").querySelector('[data-testid="gantt-bar"]') as HTMLElement).style.left;
    act(() => (document.querySelector('[data-testid="gantt-fold"][data-fold="olderDone"]') as HTMLElement).click());
    const after = (rowByTitle("逾期未完成").querySelector('[data-testid="gantt-bar"]') as HTMLElement).style.left;
    expect(parseFloat(after)).toBeGreaterThan(parseFloat(before));
  });

  it("英文界面：倒计时与季度标签", () => {
    renderGanttWith(en, "en" as AppLocale);
    expect(rowByTitle("今天到期").querySelector('[data-testid="gantt-remaining"]')?.textContent).toBe("Due today");
    expect(rowByTitle("还有五天").querySelector('[data-testid="gantt-remaining"]')?.textContent).toBe("5 days left");
    expect(rowByTitle("逾期未完成").querySelector('[data-testid="gantt-remaining"]')?.textContent).toBe("4 days overdue");
  });

  it("group headers render with name + count; click collapses member rows", () => {
    renderGantt();

    const header = document.querySelector<HTMLElement>(
      '[data-testid="gantt-group-header"]',
    )!;
    expect(header).not.toBeNull();
    expect(header.getAttribute("aria-expanded")).toBe("true");
    expect(header.textContent).toContain("官网改版");
    expect(header.textContent).toContain("6");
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
    expect(after.textContent).toContain("6");
    expect(document.querySelectorAll('[data-testid="gantt-row"]')).toHaveLength(
      0,
    );
  });

  it("bars and due points drop native title (tooltip owns schedule details)", () => {
    renderGantt();

    expect(
      rowByTitle("逾期未完成")
        .querySelector('[data-testid="gantt-bar"]')
        ?.getAttribute("title"),
    ).toBeNull();
    expect(
      rowByTitle("明天到期")
        .querySelector('[data-testid="gantt-due-point"]')
        ?.getAttribute("title"),
    ).toBeNull();
    expect(
      rowByTitle("逾期未完成")
        .querySelector('[data-testid="gantt-title"]')
        ?.getAttribute("title"),
    ).toBe("逾期未完成");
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
      taskHrefs: { od: "/space/personal/tasks/od" },
    });

    const linked = rowByTitle("逾期未完成");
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
      taskHrefs: { od: "/space/personal/tasks/od" },
    });
    const scroll = scrollContainer();

    act(() => {
      scroll.dispatchEvent(pointer("pointerdown", 300));
      scroll.dispatchEvent(pointer("pointermove", 260));
      scroll.dispatchEvent(pointer("pointerup"));
    });

    const doc = captureDocumentClicks();
    try {
      expect(dispatchClick(rowByTitle("逾期未完成"))).toBe(false);
      expect(doc.seen).toBe(0);
    } finally {
      doc.release();
    }
  });

  it("click without drag still navigates (dispatchEvent returns true)", () => {
    renderGantt(FIXTURE_ROWS, {
      taskHrefs: { od: "/space/personal/tasks/od" },
    });
    const scroll = scrollContainer();

    act(() => {
      scroll.dispatchEvent(pointer("pointerdown", 300));
      scroll.dispatchEvent(pointer("pointerup"));
    });

    const doc = captureDocumentClicks();
    try {
      expect(dispatchClick(rowByTitle("逾期未完成"))).toBe(true);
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
      taskHrefs: { od: "/space/personal/tasks/od" },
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

    expect(dispatchClick(rowByTitle("逾期未完成"))).toBe(true);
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

  it("status filter narrows rows: provider status=done renders only done rows", () => {
    renderGantt(undefined, undefined, controls({ status: "done" }));

    const titles = Array.from(
      document.querySelectorAll('[data-testid="gantt-title"]'),
    ).map((el) => el.textContent);
    expect(titles).toEqual(["已完成", "旧已完成"]);
    expect(document.body.textContent).not.toContain("逾期未完成");
  });

  it("status filter to empty set renders EmptyState (kanban.listEmptyTitle)", () => {
    renderGantt([overdueRow], undefined, controls({ status: "done" }));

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
