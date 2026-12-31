/**
 * @vitest-environment jsdom
 */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// TaskProjectFilter（tab 行右侧）读路径/参数拼 push URL；本文件只断言
// DOM 形态，push 行为在 TaskProjectFilter.test.tsx 里专测。
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
  usePathname: () => "/space/personal/tasks",
  useSearchParams: () => new URLSearchParams(),
}));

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

import type { KanbanCardItem } from "@open-doing/core/features/kanban/service";

import en from "@/i18n/messages/en.json";
import zh from "@/i18n/messages/zh.json";

import { useGanttControls } from "../gantt-controls-context";
import {
  barGeometry,
  computeGanttRange,
  GANTT_DAY_WIDTH,
} from "../gantt-layout";
import { useListFilters } from "../list-filters-context";
import { filterTaskRows } from "../sort-task-rows";
import { SpaceGantt } from "./SpaceGantt";
import { TasksViewTabs, type TasksView } from "./TasksViewTabs";

/** 筛选下拉依赖的项目池（id/name/slug，页面同款形状）。 */
const PROJECTS = [
  { id: "proj-a", name: "项目A", slug: "project-a" },
  { id: "proj-b", name: "项目B", slug: "project-b" },
];

const FILTER_SELECTOR = {
  status: '[data-testid="task-filter-status"]',
  priority: '[data-testid="task-filter-priority"]',
  tag: '[data-testid="task-filter-tag"]',
  milestone: '[data-testid="task-filter-milestone"]',
  project: '[data-testid="task-filter-project"]',
} as const;

/**
 * 三视图壳探针：仓库 vitest 是 node 环境（无 @testing-library），交互
 * 组件测试沿用 LanguageSwitch.test.tsx 的 jsdom + React 官方 act 最小
 * 探针写法：真实挂载到 DOM、原生 click / KeyboardEvent、读 DOM 属性。
 *
 * URL 同步断言靠 spy `window.history.replaceState`（jsdom 自带该方法）；
 * 装spy 前先用原生 replaceState 把地址定位到任务页，组件随后读到的
 * `window.location.href` 即 `/space/personal/tasks`。
 */

const TAB_SELECTOR = {
  board: '[data-testid="tasks-view-tab-board"]',
  list: '[data-testid="tasks-view-tab-list"]',
  gantt: '[data-testid="tasks-view-tab-gantt"]',
} as const;

const PANEL_SELECTOR = {
  board: '[data-testid="tasks-view-panel-board"]',
  list: '[data-testid="tasks-view-panel-list"]',
  gantt: '[data-testid="tasks-view-panel-gantt"]',
} as const;

let container: HTMLDivElement;
let root: Root;
let replaceStateSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
  window.history.replaceState(null, "", "/space/personal/tasks");
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  replaceStateSpy = vi.spyOn(window.history, "replaceState");
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  replaceStateSpy.mockRestore();
  vi.clearAllMocks();
});

function renderTabs(
  initialView: TasksView = "board",
  projects?: { id: string; name: string; slug: string }[],
  listSlot: ReactNode = <div data-testid="slot-list">列表内容</div>,
  tagOptions?: { id: string; name: string }[],
  milestoneOptions?: { id: string; name: string }[],
  ganttSlot: ReactNode = <div data-testid="slot-gantt">甘特内容</div>,
  secondaryToolbar?: ReactNode,
): void {
  act(() => {
    root.render(
      <NextIntlClientProvider locale="zh" messages={zh}>
        <TasksViewTabs
          initialView={initialView}
          projects={projects}
          board={<div data-testid="slot-board">看板内容</div>}
          list={listSlot}
          gantt={ganttSlot}
          tagOptions={tagOptions}
          milestoneOptions={milestoneOptions}
          secondaryToolbar={secondaryToolbar}
        />
      </NextIntlClientProvider>,
    );
  });
}

function tab(name: TasksView): HTMLButtonElement {
  const element = container.querySelector<HTMLButtonElement>(TAB_SELECTOR[name]);
  if (!element) throw new Error(`missing ${TAB_SELECTOR[name]}`);
  return element;
}

function panel(name: TasksView): HTMLElement {
  const element = container.querySelector<HTMLElement>(PANEL_SELECTOR[name]);
  if (!element) throw new Error(`missing ${PANEL_SELECTOR[name]}`);
  return element;
}

function filterTrigger(field: keyof typeof FILTER_SELECTOR): HTMLElement | null {
  return container.querySelector<HTMLElement>(FILTER_SELECTOR[field]);
}

/** 列表槽探针夹具：一行 todo、一行 done，供 filterTaskRows 演示行收窄。 */
const PROBE_ROWS = [
  { status: "todo" as const, priority: "high" as const, projectId: "proj-a" },
  { status: "done" as const, priority: "low" as const, projectId: "proj-b" },
];

/**
 * 列表槽探针：读 provider 的筛选 state，并用 filterTaskRows 算可见行数，
 * 让「切 tab 重置筛选」同时钉住 state 与派生的行结果（不限触发器文案）。
 */
function FilterProbe() {
  const { filters } = useListFilters();
  return (
    <div>
      <span data-testid="filter-probe-status">{filters.status}</span>
      <span data-testid="filter-probe-tag">{filters.tag}</span>
      <span data-testid="filter-probe-milestone">{filters.milestone}</span>
      <span data-testid="filter-probe-rows">
        {filterTaskRows(PROBE_ROWS, filters).length}
      </span>
    </div>
  );
}

function probeMilestone(): string | null {
  return (
    container.querySelector('[data-testid="filter-probe-milestone"]')
      ?.textContent ?? null
  );
}

function probeStatus(): string | null {
  return (
    container.querySelector('[data-testid="filter-probe-status"]')
      ?.textContent ?? null
  );
}

function probeTag(): string | null {
  return (
    container.querySelector('[data-testid="filter-probe-tag"]')?.textContent ??
    null
  );
}

function probeRowCount(): number | null {
  const text = container.querySelector('[data-testid="filter-probe-rows"]')
    ?.textContent;
  return text ? Number(text) : null;
}

/** 打开统一筛选入口的字段列表面板。 */
function openFilterEntry(): void {
  const entry = document.querySelector<HTMLElement>(
    '[data-testid="task-filter-entry"]',
  );
  if (!entry) throw new Error("missing task-filter-entry");
  act(() => {
    entry.dispatchEvent(
      new MouseEvent("pointerdown", { bubbles: true, cancelable: true }),
    );
    entry.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );
  });
}

/** 打开统一筛选入口，再进入指定字段的选项面板。 */
function openFilterMenu(field: keyof typeof FILTER_SELECTOR): void {
  openFilterEntry();

  const trigger = document.querySelector<HTMLElement>(FILTER_SELECTOR[field]);
  if (!trigger) throw new Error(`missing ${field} filter trigger`);
  act(() => {
    trigger.dispatchEvent(
      new PointerEvent("pointerenter", {
        bubbles: true,
        cancelable: true,
        pointerType: "mouse",
      }),
    );
    trigger.dispatchEvent(
      new PointerEvent("pointermove", {
        bubbles: true,
        cancelable: true,
        pointerType: "mouse",
      }),
    );
    trigger.dispatchEvent(
      new MouseEvent("pointerdown", { bubbles: true, cancelable: true }),
    );
    trigger.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );
  });
}

function filterChip(field: keyof typeof FILTER_SELECTOR): HTMLElement | null {
  return document.querySelector<HTMLElement>(`[data-testid="task-filter-chip-${field}"]`);
}

function expectFilterFieldAbsent(field: keyof typeof FILTER_SELECTOR): void {
  const entry = document.querySelector<HTMLElement>(
    '[data-testid="task-filter-entry"]',
  );
  if (!entry) throw new Error("missing task-filter-entry");
  act(() => {
    entry.dispatchEvent(
      new MouseEvent("pointerdown", { bubbles: true, cancelable: true }),
    );
  });
  expect(document.querySelector(FILTER_SELECTOR[field])).toBeNull();
  act(() => {
    document.body.dispatchEvent(
      new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
    );
  });
}

/** 点选筛选菜单项；菜单挂在 document.body（portal）。 */
function clickFilterOption(
  field: keyof typeof FILTER_SELECTOR,
  value: string,
): void {
  const option = document.body.querySelector<HTMLElement>(
    `[data-testid="task-filter-${field}-option-${value}"]`,
  );
  if (!option) throw new Error(`missing ${field} option ${value}`);
  act(() => {
    option.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );
  });
}

/** 最近一次 replaceState 调用的 URL（组件传的是 URL 对象，统一转字符串比对）。 */
function lastSyncedUrl(): string {
  const calls = replaceStateSpy.mock.calls;
  const last = calls[calls.length - 1];
  if (!last) throw new Error("replaceState was not called");
  return String(last[2]);
}

/**
 * layoutId 不落 DOM 属性（motion 消费掉），沿 React fiber 链向上找
 * memoizedProps 里的 layoutId——直接断言「渲染出的胶囊元素带该 prop」。
 */
type FiberLike = {
  memoizedProps?: Record<string, unknown>;
  return?: FiberLike | null;
};

function layoutIdOf(element: Element): unknown {
  const fiberKey = Object.keys(element).find((key) =>
    key.startsWith("__reactFiber$"),
  );
  let fiber: FiberLike | undefined = fiberKey
    ? ((element as unknown as Record<string, unknown>)[fiberKey] as FiberLike)
    : undefined;
  while (fiber) {
    const props = fiber.memoizedProps;
    if (props && typeof props === "object" && "layoutId" in props) {
      return props.layoutId;
    }
    fiber = fiber.return ?? undefined;
  }
  return undefined;
}

function click(element: HTMLElement): void {
  act(() => {
    element.click();
  });
}

function pressArrow(element: HTMLElement, key: "ArrowLeft" | "ArrowRight"): void {
  act(() => {
    element.dispatchEvent(
      new KeyboardEvent("keydown", { key, bubbles: true }),
    );
  });
}

const GANTT_CONTROL_SELECTOR = {
  status: '[data-testid="gantt-status-filter"]',
  today: '[data-testid="gantt-today-button"]',
} as const;

function ganttScaleButton(scale: string): HTMLButtonElement {
  const button = container.querySelector<HTMLButtonElement>(
    `[data-testid="gantt-scale-${scale}"]`,
  );
  if (!button) throw new Error(`missing scale button ${scale}`);
  return button;
}

function ganttScaleTestIds(): (string | null)[] {
  return Array.from(
    container.querySelectorAll('[data-testid^="gantt-scale-"]'),
  ).map((button) => button.getAttribute("data-testid"));
}

function openGanttStatusMenu(): void {
  const trigger = container.querySelector<HTMLElement>(
    GANTT_CONTROL_SELECTOR.status,
  );
  if (!trigger) throw new Error("missing gantt status trigger");
  act(() => {
    trigger.dispatchEvent(
      new MouseEvent("pointerdown", { bubbles: true, cancelable: true }),
    );
  });
}

function clickGanttStatusOption(value: string): void {
  const option = document.body.querySelector<HTMLElement>(
    `[data-testid="gantt-status-option-${value}"]`,
  );
  if (!option) throw new Error(`missing gantt status option ${value}`);
  act(() => {
    option.dispatchEvent(
      new MouseEvent("click", { bubbles: true, cancelable: true }),
    );
  });
}

const ganttTodaySpy = vi.fn();

// WHY: 渲染期直写 ref 是测试专用的登记捷径（生产端的滚动登记由 Task 3
// 的 anchorRef 承担），省掉为单测再造一层 provider 装具。
function GanttControlsProbe() {
  const { scale, status, todayScrollRef } = useGanttControls();
  // eslint-disable-next-line react-hooks/refs -- 测试专用登记捷径，见上方 WHY。
  todayScrollRef.current = ganttTodaySpy;
  return (
    <div>
      <span data-testid="gantt-probe-scale">{scale}</span>
      <span data-testid="gantt-probe-status">{status}</span>
    </div>
  );
}

const GANTT_TODAY = "2026-12-08";

function ganttCard(overrides: Partial<KanbanCardItem>): KanbanCardItem {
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

const GANTT_ROWS: KanbanCardItem[] = [
  ganttCard({
    id: "bar",
    title: "排期任务",
    status: "in_progress",
    startDate: "2026-12-01",
    dueDate: "2026-12-10",
    priority: "high",
  }),
  ganttCard({
    id: "done",
    title: "已完成",
    status: "done",
    startDate: "2026-10-31",
    dueDate: "2026-11-30",
  }),
  // WHY: range 必须铺满 54 天，年刻度下时间轴（54 × 1.2px = 64.8px）才不足 90px，上行标签按规则隐藏。
  ganttCard({ id: "due", title: "仅截止", dueDate: "2026-12-17" }),
];

function ganttFixtureSlot(): ReactNode {
  return (
    <SpaceGantt
      rows={GANTT_ROWS}
      today={GANTT_TODAY}
      taskHrefs={{}}
    />
  );
}

function ganttRowByTitle(title: string): HTMLElement {
  const span = Array.from(
    document.querySelectorAll(`span[title="${title}"]`),
  )[0];
  const row = span?.closest('[data-testid="gantt-row"]');
  if (!row) throw new Error(`missing gantt row for ${title}`);
  return row as HTMLElement;
}

function ganttCoarseLabels(): string[] {
  return Array.from(
    document.querySelectorAll<HTMLElement>(
      '[data-testid="gantt-coarse-label"]',
    ),
  ).map((label) => label.textContent ?? "");
}

describe("TasksViewTabs（看板 / 列表 / 甘特图三视图壳）", () => {
  it("initialView=board：board 面板可见，list 面板 inert + aria-hidden", () => {
    renderTabs("board");

    const board = panel("board");
    const list = panel("list");
    const tabsShell = container.querySelector('[data-testid="tasks-view-tabs"]');

    expect(tabsShell?.getAttribute("data-hydrated")).toBe("true");

    // 双面板常驻挂载：两个 slot 都在文档里。
    expect(container.querySelector('[data-testid="slot-board"]')).not.toBeNull();
    expect(container.querySelector('[data-testid="slot-list"]')).not.toBeNull();

    // 激活面板：无 inert / aria-hidden / pointer-events-none。
    expect(board.hasAttribute("inert")).toBe(false);
    expect(board.getAttribute("aria-hidden")).toBeNull();
    expect(board.className).not.toContain("pointer-events-none");

    // 非激活面板：inert + aria-hidden="true" + pointer-events-none。
    expect(list.hasAttribute("inert")).toBe(true);
    expect(list.getAttribute("aria-hidden")).toBe("true");
    expect(list.className).toContain("pointer-events-none");

    // 激活面板留在文档流（撑起容器高度）；非激活面板 absolute 脱离高度。
    expect(board.className).not.toContain("absolute");
    expect(list.className).toContain("absolute");
    expect(board.parentElement?.className).toContain("relative");
  });

  it("secondaryToolbar 位于主视图 Tab 上方的空间范围工具行", () => {
    renderTabs(
      "board",
      undefined,
      undefined,
      undefined,
      undefined,
      undefined,
      <div data-testid="secondary-filter">空间筛选</div>,
    );

    const secondaryFilter = document.querySelector('[data-testid="secondary-filter"]');
    const secondaryRow = document.querySelector(
      '[data-testid="tasks-view-secondary-toolbar"]',
    );
    expect(secondaryFilter).not.toBeNull();
    expect(secondaryRow?.contains(secondaryFilter)).toBe(true);
    expect(secondaryRow?.compareDocumentPosition(tab("board"))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
    expect(secondaryRow?.compareDocumentPosition(panel("board"))).toBe(
      Node.DOCUMENT_POSITION_FOLLOWING,
    );
  });

  it("点击列表 tab：list 变可见、board 变 inert，URL 同步为 ?view=list", () => {
    renderTabs("board");

    click(tab("list"));

    expect(panel("list").hasAttribute("inert")).toBe(false);
    expect(panel("list").getAttribute("aria-hidden")).toBeNull();
    expect(panel("board").hasAttribute("inert")).toBe(true);
    expect(panel("board").getAttribute("aria-hidden")).toBe("true");
    // 流式/absolute 随之互换：容器高度改由列表视图决定。
    expect(panel("list").className).not.toContain("absolute");
    expect(panel("board").className).toContain("absolute");
    expect(lastSyncedUrl()).toBe(
      "http://localhost:3000/space/personal/tasks?view=list",
    );
  });

  it("再点看板 tab：URL 的 view 参数被删除（回归默认看板地址）", () => {
    renderTabs("board");

    click(tab("list"));
    click(tab("board"));

    expect(lastSyncedUrl()).toBe("http://localhost:3000/space/personal/tasks");
  });

  it("initialView=gantt：gantt 面板激活，board/list inert", () => {
    renderTabs("gantt");

    const gantt = panel("gantt");

    expect(
      container.querySelector('[data-testid="slot-gantt"]'),
      "missing gantt slot",
    ).not.toBeNull();
    expect(gantt.hasAttribute("inert")).toBe(false);
    expect(gantt.getAttribute("aria-hidden")).toBeNull();
    expect(gantt.className).not.toContain("pointer-events-none");
    expect(gantt.className).not.toContain("absolute");

    expect(panel("board").hasAttribute("inert")).toBe(true);
    expect(panel("board").getAttribute("aria-hidden")).toBe("true");
    expect(panel("list").hasAttribute("inert")).toBe(true);
    expect(panel("list").getAttribute("aria-hidden")).toBe("true");

    expect(tab("gantt").getAttribute("aria-selected")).toBe("true");
    expect(tab("gantt").getAttribute("tabindex")).toBe("0");
    expect(tab("board").getAttribute("tabindex")).toBe("-1");
    expect(tab("list").getAttribute("tabindex")).toBe("-1");
  });

  it("点击 gantt tab：URL 同步 ?view=gantt，gantt 面板可见、其余 inert", () => {
    renderTabs("board");

    click(tab("gantt"));

    expect(panel("gantt").hasAttribute("inert")).toBe(false);
    expect(panel("gantt").getAttribute("aria-hidden")).toBeNull();
    expect(panel("board").hasAttribute("inert")).toBe(true);
    expect(panel("list").hasAttribute("inert")).toBe(true);
    expect(tab("gantt").getAttribute("aria-selected")).toBe("true");
    expect(lastSyncedUrl()).toBe(
      "http://localhost:3000/space/personal/tasks?view=gantt",
    );
  });

  it("从 gantt 点看板：view 参数删除且 page/size 一并清掉", () => {
    renderTabs("gantt");
    window.history.replaceState(
      null,
      "",
      "/space/personal/tasks?view=gantt&page=3&size=20",
    );

    click(tab("board"));

    expect(lastSyncedUrl()).toBe("http://localhost:3000/space/personal/tasks");
    expect(panel("board").hasAttribute("inert")).toBe(false);
  });

  it("方向键三 tab 游走：ArrowRight board→list→gantt（gantt 处不回绕），ArrowLeft 反向", () => {
    renderTabs("board");

    act(() => {
      tab("board").focus();
    });

    pressArrow(tab("board"), "ArrowRight");
    expect(document.activeElement).toBe(tab("list"));
    expect(panel("list").hasAttribute("inert")).toBe(false);

    pressArrow(tab("list"), "ArrowRight");
    expect(document.activeElement).toBe(tab("gantt"));
    expect(panel("gantt").hasAttribute("inert")).toBe(false);

    pressArrow(tab("gantt"), "ArrowRight");
    expect(document.activeElement).toBe(tab("gantt"));
    expect(panel("gantt").hasAttribute("inert")).toBe(false);

    pressArrow(tab("gantt"), "ArrowLeft");
    expect(document.activeElement).toBe(tab("list"));
    expect(panel("list").hasAttribute("inert")).toBe(false);

    pressArrow(tab("list"), "ArrowLeft");
    expect(document.activeElement).toBe(tab("board"));
    expect(panel("board").hasAttribute("inert")).toBe(false);

    pressArrow(tab("board"), "ArrowLeft");
    expect(document.activeElement).toBe(tab("board"));
    expect(panel("board").hasAttribute("inert")).toBe(false);
  });

  it("gantt 视图：有项目池时项目筛选渲染，TaskListFilters 不渲染", () => {
    renderTabs("gantt", PROJECTS);

    expect(
      document.querySelector('[data-testid="task-filter-project"]'),
      "missing project filter",
    ).not.toBeNull();
    expect(filterTrigger("status")).toBeNull();
    expect(filterTrigger("priority")).toBeNull();
    expect(filterTrigger("tag")).toBeNull();
    expect(filterTrigger("milestone")).toBeNull();
  });

  it("tabGantt 标签在 zh / en 消息包中都存在", () => {
    expect(zh.kanban.tabGantt).toBe("甘特图");
    expect(en.kanban.tabGantt).toBe("Gantt");
  });

  it("tablist 语义 + roving tabindex + 方向键切换且焦点随迁", () => {
    renderTabs("board");

    const tablist = container.querySelector('[role="tablist"]');
    expect(tablist).not.toBeNull();
    expect(tab("board").getAttribute("role")).toBe("tab");
    expect(tab("list").getAttribute("role")).toBe("tab");

    // 激活 tab：aria-selected=true、tabIndex=0；非激活：false、-1。
    expect(tab("board").getAttribute("aria-selected")).toBe("true");
    expect(tab("board").getAttribute("tabindex")).toBe("0");
    expect(tab("list").getAttribute("aria-selected")).toBe("false");
    expect(tab("list").getAttribute("tabindex")).toBe("-1");

    // ArrowRight：board → list，焦点迁到 list tab。
    act(() => {
      tab("board").focus();
    });
    pressArrow(tab("board"), "ArrowRight");
    expect(panel("list").hasAttribute("inert")).toBe(false);
    expect(document.activeElement).toBe(tab("list"));
    expect(tab("list").getAttribute("aria-selected")).toBe("true");
    expect(tab("list").getAttribute("tabindex")).toBe("0");
    expect(tab("board").getAttribute("tabindex")).toBe("-1");

    // ArrowLeft：list → board，焦点迁回 board tab。
    pressArrow(tab("list"), "ArrowLeft");
    expect(panel("board").hasAttribute("inert")).toBe(false);
    expect(document.activeElement).toBe(tab("board"));
    expect(tab("board").getAttribute("aria-selected")).toBe("true");
  });

  it("指示胶囊带共享 layoutId，随激活 tab 移动", () => {
    renderTabs("board");

    // 激活 tab 内渲染胶囊（aria-hidden 的 motion.span），非激活 tab 没有。
    const pillOnBoard = tab("board").querySelector('span[aria-hidden="true"]');
    expect(pillOnBoard).not.toBeNull();
    expect(tab("list").querySelector('span[aria-hidden="true"]')).toBeNull();
    expect(layoutIdOf(pillOnBoard as Element)).toBe("tasks-view-active-pill");

    // 切到 list 后胶囊移到 list tab（同一 layoutId，两 tab 共享）。
    click(tab("list"));
    const pillOnList = tab("list").querySelector('span[aria-hidden="true"]');
    expect(pillOnList).not.toBeNull();
    expect(tab("board").querySelector('span[aria-hidden="true"]')).toBeNull();
    expect(layoutIdOf(pillOnList as Element)).toBe("tasks-view-active-pill");
  });

  it("列表视图：统一筛选入口下渲染状态 / 优先级 / 项目字段", () => {
    renderTabs("list", PROJECTS);

    const entry = document.querySelector<HTMLElement>(
      '[data-testid="task-filter-entry"]',
    );
    expect(entry, "missing filter entry").not.toBeNull();
    // Linear 风格：字段触发器收纳在二级菜单中，初始不平铺。
    expect(filterTrigger("status")).toBeNull();
    expect(filterTrigger("priority")).toBeNull();
    expect(
      document.querySelector('[data-testid="task-filter-project"]'),
    ).toBeNull();

    openFilterEntry();
    expect(
      document.querySelector('[data-testid="task-filter-status"]')?.textContent,
    ).toContain(zh.kanban.filterStatusLabel);
    expect(
      document.querySelector('[data-testid="task-filter-priority"]')?.textContent,
    ).toContain(zh.kanban.filterPriorityLabel);
    expect(
      document.querySelector('[data-testid="task-filter-project"]')?.textContent,
    ).toContain(zh.kanban.filterProjectLabel);

    // 字段项点击后在同一浮层内钻取到选项，不再依赖易被裁剪的嵌套 SubMenu。
    act(() => {
      document
        .querySelector<HTMLElement>('[data-testid="task-filter-status"]')
        ?.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true }));
    });
    expect(
      document.querySelector('[data-testid="task-filter-back"]'),
    ).not.toBeNull();
    expect(
      document.querySelector('[data-testid="task-filter-status-option-todo"]'),
    ).not.toBeNull();

    // 筛选组保持在工具栏右侧，不与视图 Tab 紧贴；窄屏下仍可折行。
    expect(entry?.closest(".ml-auto")).not.toBeNull();
    expect(entry?.closest(".flex-wrap")).not.toBeNull();
  });

  it("传入 tagOptions：列表视图渲染标签下拉，选择写入 filters.tag", () => {
    renderTabs("list", PROJECTS, <FilterProbe />, [{ id: "tag-x", name: "设计" }]);

    expect(
      document.querySelector('[data-testid="task-filter-entry"]'),
      "missing filter entry",
    ).not.toBeNull();

    openFilterMenu("tag");
    clickFilterOption("tag", "tag-x");
    expect(probeTag()).toBe("tag-x");

    openFilterMenu("tag");
    clickFilterOption("tag", "all");
    expect(probeTag()).toBe("all");
  });

  it("里程碑筛选在选项集合变化（切项目 / 清项目）后重置为 all", () => {
    renderTabs(
      "list",
      PROJECTS,
      <FilterProbe />,
      undefined,
      [{ id: "msA", name: "项目A里程碑" }],
    );
    openFilterMenu("milestone");
    clickFilterOption("milestone", "msA");
    expect(probeMilestone()).toBe("msA");

    // 切到另一项目：选项换成 msB，旧 msA 失效 → 回 all。
    renderTabs(
      "list",
      PROJECTS,
      <FilterProbe />,
      undefined,
      [{ id: "msB", name: "项目B里程碑" }],
    );
    expect(probeMilestone()).toBe("all");

    // 再设一次后清项目（选项空）：回 all 且下拉隐藏。
    openFilterMenu("milestone");
    clickFilterOption("milestone", "msB");
    expect(probeMilestone()).toBe("msB");
    renderTabs("list", PROJECTS, <FilterProbe />, undefined, []);
    expect(probeMilestone()).toBe("all");
    expectFilterFieldAbsent("milestone");
  });

  it("milestoneOptions 非空渲染里程碑下拉并可设值，空数组不渲染", () => {
    renderTabs(
      "list",
      PROJECTS,
      <FilterProbe />,
      undefined,
      [{ id: "ms1", name: "上线" }],
    );

    openFilterMenu("milestone");
    expect(
      document.querySelector('[data-testid="task-filter-back"]'),
      "missing milestone option panel",
    ).not.toBeNull();
    expect(
      document.querySelector('[data-testid="task-filter-milestone-option-ms1"]'),
      "missing milestone option",
    ).not.toBeNull();
    clickFilterOption("milestone", "ms1");
    expect(
      container.querySelector('[data-testid="filter-probe-milestone"]')?.textContent,
    ).toBe("ms1");

    renderTabs("list", PROJECTS, <FilterProbe />, undefined, []);
    expect(
      document.querySelector('[data-testid="task-filter-milestone"]'),
    ).toBeNull();
  });

  it("tagOptions 缺省 / 为空数组：字段菜单不渲染标签项", () => {
    renderTabs("list", PROJECTS);
    expectFilterFieldAbsent("tag");

    renderTabs("list", PROJECTS, undefined, []);
    expectFilterFieldAbsent("tag");
  });

  it("项目筛选视图边界：看板保留独立项目筛选，列表并入统一入口", () => {
    renderTabs("board", PROJECTS);

    // 看板视图：项目筛选保留（URL 驱动，服务端过滤三视图），本地状态 /
    // 优先级筛选不出现。
    expect(
      document.querySelector('[data-testid="task-filter-project"]'),
    ).not.toBeNull();
    expect(filterTrigger("status")).toBeNull();
    expect(filterTrigger("priority")).toBeNull();

    click(tab("list"));
    expect(
      document.querySelector('[data-testid="task-filter-entry"]'),
    ).not.toBeNull();
    expect(filterTrigger("status")).toBeNull();
    expect(filterTrigger("priority")).toBeNull();
    expect(
      document.querySelector('[data-testid="task-filter-project"]'),
    ).toBeNull();

    openFilterEntry();
    expect(
      document.querySelector('[data-testid="task-filter-status"]'),
    ).not.toBeNull();
    expect(
      document.querySelector('[data-testid="task-filter-priority"]'),
    ).not.toBeNull();
    expect(
      document.querySelector('[data-testid="task-filter-project"]'),
    ).not.toBeNull();

    act(() => {
      document.body.dispatchEvent(
        new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
      );
    });
    click(tab("board"));
    expect(filterTrigger("status")).toBeNull();
    expect(
      document.querySelector('[data-testid="task-filter-project"]'),
    ).not.toBeNull();
  });

  it("零项目空间（未传 projects / 空数组）：状态 + 优先级字段照常渲染，项目字段不渲染", () => {
    // 个人空间可只有散任务而无项目：统一筛选入口不得整体消失，否则连状态 /
    // 优先级都无法筛选（生产回归：曾经按 projects?.length 整体门控）。
    const projectPools: ({ id: string; name: string; slug: string }[] | undefined)[] =
      [undefined, []];
    for (const projects of projectPools) {
      renderTabs("list", projects);

      expect(
        document.querySelector('[data-testid="task-filter-entry"]'),
      ).not.toBeNull();
      expect(
        document.querySelector('[data-testid="task-filter-project"]'),
      ).toBeNull();

      openFilterEntry();
      expect(
        document.querySelector('[data-testid="task-filter-status"]'),
      ).not.toBeNull();
      expect(
        document.querySelector('[data-testid="task-filter-priority"]'),
      ).not.toBeNull();
      expect(
        document.querySelector('[data-testid="task-filter-project"]'),
      ).toBeNull();

      act(() => {
        document.body.dispatchEvent(
          new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }),
        );
      });
    }
  });

  it("切换 tab 重置本地筛选：状态筛选在看板 ↔ 列表往返后归零", () => {
    renderTabs("list", PROJECTS, <FilterProbe />);

    // 初始：筛选为「全部」，两行都在；已选 chip 不渲染。
    expect(filterChip("status")).toBeNull();
    expect(probeStatus()).toBe("all");
    expect(probeRowCount()).toBe(2);

    openFilterMenu("status");
    clickFilterOption("status", "todo");

    // 选中待办：中性 token 回显状态与值，探针只剩待办那一行。
    expect(filterChip("status")?.textContent).toContain(
      zh.kanban.filterStatusLabel,
    );
    expect(filterChip("status")?.textContent).toContain(zh.kanban.colTodo);
    expect(probeStatus()).toBe("todo");
    expect(probeRowCount()).toBe(1);

    // 切到看板（重置筛选）再切回列表：chip 消失，行恢复全量。
    click(tab("board"));
    click(tab("list"));

    expect(filterChip("status")).toBeNull();
    expect(probeStatus()).toBe("all");
    expect(probeRowCount()).toBe(2);
  });

  it("筛选文案键在 zh / en 消息包中都存在", () => {
    expect(zh.kanban.filterStatusLabel).toBe("状态");
    expect(zh.kanban.filterPriorityLabel).toBe("优先级");
    expect(zh.kanban.filterProjectLabel).toBe("项目");
    expect(zh.kanban.filterAll).toBe("全部");
    expect(en.kanban.filterStatusLabel).toBe("Status");
    expect(en.kanban.filterPriorityLabel).toBe("Priority");
    expect(en.kanban.filterProjectLabel).toBe("Project");
    expect(en.kanban.filterAll).toBe("All");
  });

  it("甘特视图渲染状态 / 今天 / 刻度切换；看板、列表不渲染", () => {
    renderTabs("board", PROJECTS);

    expect(container.querySelector(GANTT_CONTROL_SELECTOR.status)).toBeNull();
    expect(container.querySelector(GANTT_CONTROL_SELECTOR.today)).toBeNull();
    expect(ganttScaleTestIds()).toEqual([]);

    click(tab("list"));
    expect(container.querySelector(GANTT_CONTROL_SELECTOR.status)).toBeNull();
    expect(container.querySelector(GANTT_CONTROL_SELECTOR.today)).toBeNull();
    expect(ganttScaleTestIds()).toEqual([]);

    click(tab("gantt"));
    const status = container.querySelector(GANTT_CONTROL_SELECTOR.status);
    const today = container.querySelector(GANTT_CONTROL_SELECTOR.today);
    expect(status, "missing gantt status filter").not.toBeNull();
    expect(today, "missing gantt today button").not.toBeNull();
    expect(ganttScaleTestIds()).toEqual([
      "gantt-scale-week",
      "gantt-scale-month",
      "gantt-scale-quarter",
      "gantt-scale-year",
    ]);

    const projectFilter = document.querySelector(
      '[data-testid="task-filter-project"]',
    );
    expect(projectFilter, "missing project filter").not.toBeNull();
    // 甘特分支只插入一次，通用分支不再渲染 → 恰好一个项目筛选触发器。
    expect(
      document.querySelectorAll('[data-testid="task-filter-project"]'),
    ).toHaveLength(1);
    // 顺序（参考稿 §1）：状态 → 项目 → 今天 → 刻度。
    expect(
      status!.compareDocumentPosition(projectFilter!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(
      projectFilter!.compareDocumentPosition(today!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
    expect(
      today!.compareDocumentPosition(ganttScaleButton("week")) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).not.toBe(0);
  });

  it("刻度切换迁至 tab 行：点「年」更新 aria-pressed，甘特几何随刻度变化（原 SpaceGantt 刻度测试移植）", () => {
    renderTabs(
      "gantt",
      undefined,
      undefined,
      undefined,
      undefined,
      ganttFixtureSlot(),
    );

    expect(ganttScaleTestIds()).toEqual([
      "gantt-scale-week",
      "gantt-scale-month",
      "gantt-scale-quarter",
      "gantt-scale-year",
    ]);
    expect(ganttScaleButton("month").getAttribute("aria-pressed")).toBe(
      "true",
    );
    // 10 月只剩 10-28..11-01 四天（40px），不足 90px，标签不渲染
    expect(ganttCoarseLabels()).toEqual(["2026年11月", "2026年12月"]);

    const monthBar = ganttRowByTitle("排期任务").querySelector<HTMLElement>(
      '[data-testid="gantt-bar"]',
    );
    const monthWidth = monthBar?.style.width;
    expect(monthWidth).toBe("100px");

    click(ganttScaleButton("year"));

    expect(ganttScaleButton("month").getAttribute("aria-pressed")).toBe(
      "false",
    );
    expect(ganttScaleButton("year").getAttribute("aria-pressed")).toBe("true");
    const expectedYear = barGeometry(
      { startDate: "2026-12-01", dueDate: "2026-12-10" },
      computeGanttRange(GANTT_ROWS, GANTT_TODAY),
      GANTT_DAY_WIDTH.year,
    );
    if (expectedYear.kind !== "bar") throw new Error("expected bar geometry");
    const yearBar = ganttRowByTitle("排期任务").querySelector<HTMLElement>(
      '[data-testid="gantt-bar"]',
    );
    expect(yearBar?.style.width).toBe(`${expectedYear.width}px`);
    expect(yearBar?.style.width).not.toBe(monthWidth);
    // jsdom 视口为 0：年刻度时间轴 64.8px，不足 90px，上行标签隐藏
    expect(ganttCoarseLabels()).toEqual([]);
  });

  it("状态下拉选「进行中」：触发器文案更新，context.status 同步", () => {
    renderTabs(
      "gantt",
      undefined,
      undefined,
      undefined,
      undefined,
      <GanttControlsProbe />,
    );

    const trigger = () =>
      container.querySelector<HTMLElement>(GANTT_CONTROL_SELECTOR.status);
    expect(trigger()?.textContent).toContain(zh.kanban.filterStatusLabel);
    expect(trigger()?.textContent).toContain(zh.kanban.filterAll);

    openGanttStatusMenu();
    clickGanttStatusOption("in_progress");

    expect(trigger()?.textContent).toContain(zh.kanban.colInProgress);
    expect(trigger()?.textContent).not.toContain(zh.kanban.filterAll);
    expect(
      container.querySelector('[data-testid="gantt-probe-status"]')
        ?.textContent,
    ).toBe("in_progress");
  });

  it("今天按钮触发探针登记的 todayScrollRef 回调", () => {
    renderTabs(
      "gantt",
      undefined,
      undefined,
      undefined,
      undefined,
      <GanttControlsProbe />,
    );

    expect(ganttTodaySpy).not.toHaveBeenCalled();
    click(container.querySelector<HTMLElement>(GANTT_CONTROL_SELECTOR.today)!);
    expect(ganttTodaySpy).toHaveBeenCalledTimes(1);
  });
});
