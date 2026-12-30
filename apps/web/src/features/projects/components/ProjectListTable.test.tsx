/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import type { Tag } from "@open-doing/types";
import type { AppLocale } from "@open-doing/core/i18n/config";
import zh from "@/i18n/messages/zh.json";

import { vi } from "vitest";
import {
  deleteWorkspaceProjectAction,
  deleteWorkspaceProjectsAction,
  updateWorkspaceProjectStatusAction,
  updateWorkspaceProjectsStatusAction,
} from "../actions";
import {
  filterProjectRows,
  getProjectFacetCounts,
  ProjectListTable,
  sortProjectRows,
  type ProjectListFilters,
  type ProjectListRow,
} from "./ProjectListTable";
import { parseProjectListView } from "@/lib/project-list-view";

const mockRouterPush = vi.fn();
const mockRouterRefresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: mockRouterPush, refresh: mockRouterRefresh }),
}));

vi.mock("../actions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../actions")>();
  return {
    ...actual,
    deleteWorkspaceProjectAction: vi.fn(),
    deleteWorkspaceProjectsAction: vi.fn(),
    updateWorkspaceProjectStatusAction: vi.fn(),
    updateWorkspaceProjectsStatusAction: vi.fn(),
  };
});

/**
 * 仓库 vitest 是 node 环境的 jsdom 探针写法（同 ProjectStatsCard.test.tsx）。
 *
 * 筛选逻辑（状态/优先级/标签/关键字/叠加）走导出的纯函数 `filterProjectRows`
 * 全面单测（Radix Select 在 jsdom 探针下难以稳定驱动）；DOM 层覆盖状态 tabs
 * 点击、关键字过滤、筛选空集 filterEmpty、行链接 href。
 */
function tag(id: string, name: string): Tag {
  return {
    id,
    workspaceId: "66666666-6666-6666-6666-666666666666",
    name,
    color: "purple",
    type: "project",
    updatedAt: "",
    createdAt: "",
  };
}

const rows: ProjectListRow[] = [
  {
    id: "a",
    name: "Alpha 重构",
    description: "支持目标标签与任务标签独立管理",
    href: "/space/growth/projects/alpha",
    priority: "high",
    tags: [tag("t1", "核心目标")],
    status: "in_progress",
    lead: { id: "m1", name: "负责人甲", image: null },
    members: [{ id: "m1", name: "负责人甲", image: null }],
    progressPercent: 65,
    milestoneCount: 1,
    startDate: "2026-11-01",
    endDate: "2026-11-30",
    createdAt: "2026-01-01T00:00:00.000Z",
    taskCount: 12,
    doneCount: 7,
    overdueCount: 1,
  },
  {
    id: "b",
    name: "Beta 工作流",
    href: "/space/growth/projects/beta",
    priority: "medium",
    tags: [],
    status: "backlog",
    lead: null,
    members: [],
    progressPercent: 0,
    milestoneCount: 0,
    taskCount: 0,
    doneCount: 0,
    overdueCount: 0,
    createdAt: "2026-01-02T00:00:00.000Z",
  },
  {
    id: "c",
    name: "Gamma 监控",
    href: "/space/growth/projects/gamma",
    priority: "low",
    tags: [tag("t1", "核心目标"), tag("t2", "日常维护")],
    status: "completed",
    lead: null,
    members: [],
    progressPercent: 100,
    milestoneCount: 2,
    taskCount: 5,
    doneCount: 5,
    overdueCount: 0,
    createdAt: "2026-01-03T00:00:00.000Z",
  },
];

describe("filterProjectRows（纯函数）", () => {
  function filters(patch: Partial<ProjectListFilters> = {}): ProjectListFilters {
    return { statuses: [], priorities: [], tagIds: [], keyword: "", ...patch };
  }

  it("默认无筛选返回全部行", () => {
    expect(filterProjectRows(rows, filters())).toHaveLength(3);
  });

  it("状态筛选：in_progress 只剩 Alpha；backlog 只剩 Beta", () => {
    const result = filterProjectRows(rows, filters({ statuses: ["in_progress"] }));
    expect(result.map((r) => r.id)).toEqual(["a"]);
    const backlog = filterProjectRows(rows, filters({ statuses: ["backlog"] }));
    expect(backlog.map((r) => r.id)).toEqual(["b"]);
  });

  it("优先级筛选：high 只剩 Alpha；medium 只剩 Beta", () => {
    expect(
      filterProjectRows(rows, filters({ priorities: ["high"] })).map((r) => r.id),
    ).toEqual(["a"]);
    expect(
      filterProjectRows(rows, filters({ priorities: ["medium"] })).map((r) => r.id),
    ).toEqual(["b"]);
  });

  it("标签筛选：核心目标剩 Alpha、Gamma", () => {
    expect(
      filterProjectRows(rows, filters({ tagIds: ["t1"] })).map((r) => r.id),
    ).toEqual(["a", "c"]);
  });

  it("关键字不区分大小写匹配名称", () => {
    expect(
      filterProjectRows(rows, filters({ keyword: "alpha" })).map((r) => r.id),
    ).toEqual(["a"]);
  });

  it("多条件叠加：high + in_progress + t1 + 命中关键字", () => {
    const hit = filterProjectRows(rows, filters({
      statuses: ["in_progress"],
      priorities: ["high"],
      tagIds: ["t1"],
      keyword: "重构",
    }));
    expect(hit.map((r) => r.id)).toEqual(["a"]);

    const none = filterProjectRows(rows, filters({
      statuses: ["completed"],
      priorities: ["high"],
      tagIds: ["t1"],
    }));
    expect(none).toEqual([]);
  });

  it("同一字段多值为 OR，不同字段之间为 AND", () => {
    expect(
      filterProjectRows(rows, filters({
        statuses: ["backlog", "completed"],
        priorities: ["low"],
      })).map((row) => row.id),
    ).toEqual(["c"]);
  });
});

describe("getProjectFacetCounts", () => {
  const tagOptions = [tag("t1", "核心目标"), tag("t2", "日常维护")];

  it("counts options under other filters while clearing the field being counted", () => {
    const counts = getProjectFacetCounts(
      rows,
      {
        statuses: ["in_progress"],
        priorities: [],
        tagIds: [],
        keyword: "alpha",
      },
      tagOptions,
    );

    expect(counts.status).toMatchObject({
      backlog: 0,
      planned: 0,
      in_progress: 1,
      completed: 0,
      canceled: 0,
    });
    expect(counts.priority.high).toBe(1);
    expect(counts.tag.t1).toBe(1);
    expect(counts.tag.t2).toBe(0);
  });

  it("keeps cross-field AND constraints in facet counts", () => {
    const counts = getProjectFacetCounts(
      rows,
      { statuses: [], priorities: ["low"], tagIds: [], keyword: "" },
      tagOptions,
    );

    expect(counts.status.completed).toBe(1);
    expect(counts.status.backlog).toBe(0);
    expect(counts.priority.low).toBe(1);
    expect(counts.tag.t1).toBe(1);
    expect(counts.tag.t2).toBe(1);
  });
});

describe("sortProjectRows", () => {
  it("sorts by creation, priority and due date with missing dates last", () => {
    expect(sortProjectRows(rows, "created_desc").map((row) => row.id)).toEqual(["c", "b", "a"]);
    expect(sortProjectRows(rows, "priority_desc").map((row) => row.id)).toEqual(["a", "b", "c"]);
    expect(sortProjectRows(rows, "due_asc").map((row) => row.id)).toEqual(["a", "b", "c"]);
  });
});

describe("ProjectListTable（DOM 探针）", () => {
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
    const button = document.body.querySelector<HTMLButtonElement>(`[data-testid="${testid}"]`);
    if (!button) throw new Error(`missing button ${testid}`);
    act(() => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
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

  function renderTable(inputRows: ProjectListRow[], canManage = true) {
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <ProjectListTable
            rows={inputRows}
            workspaceId="66666666-6666-6666-6666-666666666666"
            canManage={canManage}
            today="2026-12-01"
          />
        </NextIntlClientProvider>,
      );
    });
  }

  function queryAll(testid: string) {
    return document.body.querySelectorAll(`[data-testid="${testid}"]`);
  }

  function clickButton(selector: string) {
    const button = document.body.querySelector<HTMLElement>(selector);
    if (!button) throw new Error(`missing button ${selector}`);
    act(() => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  it("默认渲染全部行；名称是指向详情页的链接", () => {
    renderTable(rows);
    expect(queryAll("project-row")).toHaveLength(3);
    const link = document.body.querySelector<HTMLAnchorElement>('a[data-testid="project-row-0"]');
    expect(link?.getAttribute("href")).toBe("/space/growth/projects/alpha");
    const table = document.body.querySelector<HTMLTableElement>('[data-testid="project-data-table"]');
    expect(table).not.toBeNull();
    expect(table?.parentElement?.className).toContain("relative");
    expect(table?.parentElement?.className).toContain("overflow-x-auto");
    expect(table?.parentElement?.className).not.toContain("rounded-xl");
    expect(table?.parentElement?.className).not.toContain("shadow-[var(--shadow-rest)]");
    const row = document.body.querySelector<HTMLElement>('[data-testid="project-row"]');
    expect(row?.className).toContain("group");
    const actions = document.body.querySelector<HTMLElement>('[data-testid="project-row-actions-0"]');
    expect(actions?.className).toContain("group-hover:opacity-100");
    expect(actions?.className).toContain("group-focus-within:opacity-100");
  });

  it("表格包含选择列与 7 个业务列（负责人/截止时间在列）", () => {
    renderTable(rows);
    const headers = Array.from(document.body.querySelectorAll("th")).map((th) => th.textContent);
    expect(headers).toHaveLength(8);
    expect(headers.some((h) => h?.includes("负责人"))).toBe(true);
    expect(headers.some((h) => h?.includes("截止时间"))).toBe(true);
    expect(headers.some((h) => h?.includes("任务数"))).toBe(false);
    expect(headers.some((h) => h?.includes("标签"))).toBe(false);
    expect(headers.some((h) => h?.includes("里程碑"))).toBe(false);
    // 负责人单元格渲染头像+名
    expect(document.body.textContent).toContain("负责人甲");
  });

  it("状态就地改：pill 选项点击调用 status action", async () => {
    vi.mocked(updateWorkspaceProjectStatusAction).mockResolvedValue({
      ok: true,
      data: { ...rows[0]!, tags: undefined, lead: null, members: [] } as never,
    });
    renderTable(rows);
    openMenu(`project-status-pill-a`);
    click("project-status-option-canceled");
    await act(async () => {});
    await act(async () => {});
    expect(updateWorkspaceProjectStatusAction).toHaveBeenCalledWith({
      workspaceId: "66666666-6666-6666-6666-666666666666",
      projectId: "a",
      status: "canceled",
    });
  });

  it("关键字搜索过滤行", () => {
    renderTable(rows);
    const input = document.body.querySelector<HTMLInputElement>('[data-testid="project-search-input"]');
    if (!input) throw new Error("missing search input");
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "gamma");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(queryAll("project-row")).toHaveLength(1);
  });

  it("叠加筛选后空集渲染 filterEmpty 提示行", () => {
    renderTable(rows);
    const input = document.body.querySelector<HTMLInputElement>('[data-testid="project-search-input"]');
    if (!input) throw new Error("missing search input");
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "不存在的项目");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(queryAll("project-row")).toHaveLength(0);
    expect(document.body.querySelector('[data-testid="project-filter-empty"]')).not.toBeNull();
  });

  it("项目名称承担导航；点击非链接单元格不触发整行跳转", () => {
    renderTable(rows);
    mockRouterPush.mockClear();
    // 点截止时间单元格（非名称链接区）。
    const row = document.body.querySelectorAll('[data-testid="project-row"]')[0];
    const cell = row?.querySelector<HTMLTableCellElement>("td:nth-child(5)");
    if (!cell) throw new Error("missing date cell");
    act(() => {
      cell.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(mockRouterPush).not.toHaveBeenCalled();
    expect(row?.getAttribute("tabindex")).toBeNull();
  });

  it("分页：11 行时第 1 页 10 行，翻页见余行；筛选变化重置页码", async () => {
    const many: ProjectListRow[] = Array.from({ length: 11 }, (_, i) => ({
      id: `p${i}`,
      name: `项目 ${i}`,
      href: `/space/growth/projects/p${i}`,
      priority: "medium",
      tags: [],
      status: "backlog",
      lead: null,
      members: [],
      progressPercent: 0,
      milestoneCount: 0,
      taskCount: 0,
      doneCount: 0,
      overdueCount: 0,
      createdAt: `2026-01-${String(i + 1).padStart(2, "0")}T00:00:00.000Z`,
    }));
    renderTable(many);
    expect(queryAll("project-row")).toHaveLength(10);
    expect(document.body.querySelector('[data-testid="project-page-prev"]')).not.toBeNull();
    expect(document.body.textContent).toContain("共 11 个");

    clickButton('[data-testid="project-page-next"]');
    expect(queryAll("project-row")).toHaveLength(1);
    expect(document.body.querySelector('a[data-testid="project-row-0"]')).not.toBeNull();

    // 筛选变化重置回第 1 页
    const input = document.body.querySelector<HTMLInputElement>('[data-testid="project-search-input"]');
    if (!input) throw new Error("missing search input");
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "项目 1");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    // 关键字命中 2 个（1、10），重置后第 1 页全见
    expect(queryAll("project-row")).toHaveLength(2);
  });

  it("截止时间与进度内任务数渲染", () => {
    renderTable(rows);
    expect(document.body.textContent).toContain("2026-11-30");
    expect(
      document.body.querySelector('[data-testid="project-task-count-a"]')?.textContent,
    ).toContain("12");
    expect(
      document.body.querySelector('[data-testid="project-task-count-a"]')?.textContent,
    ).not.toContain("7/12");
  });

  it("未完成项目的过期截止日期使用错误色", () => {
    renderTable(rows);
    const row = document.body.querySelector('[data-testid="project-row"]');
    const date = row?.querySelectorAll("td")[5]?.querySelector("span");
    expect(date?.className).toContain("text-[var(--status-overdue)]");
  });
});

describe("ProjectListTable 批量操作", () => {
  let container: HTMLDivElement;
  let root: Root;
  const workspaceId = "66666666-6666-6666-6666-666666666666";

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    vi.mocked(updateWorkspaceProjectsStatusAction).mockResolvedValue({
      ok: true,
      data: { count: 1 },
    });
    vi.mocked(deleteWorkspaceProjectsAction).mockResolvedValue({
      ok: true,
      data: { count: 1 },
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function renderTable() {
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <ProjectListTable
            rows={[rows[0]!]}
            workspaceId={workspaceId}
            canManage
            today="2026-12-01"
          />
        </NextIntlClientProvider>,
      );
    });
  }

  function click(testId: string) {
    const element = document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
    if (!element) throw new Error(`missing ${testId}`);
    act(() => {
      element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  function openMenu(testId: string) {
    const trigger = document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
    if (!trigger) throw new Error(`missing ${testId}`);
    act(() => {
      trigger.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }),
      );
    });
  }

  it("wires selected ids to the batch status action", async () => {
    renderTable();
    click("project-select-all");
    openMenu("project-batch-status");
    click("project-batch-status-completed");
    await act(async () => {});
    await act(async () => {});

    expect(updateWorkspaceProjectsStatusAction).toHaveBeenCalledWith({
      workspaceId,
      ids: ["a"],
      status: "completed",
    });
  });

  it("confirms before calling the batch delete action", async () => {
    renderTable();
    click("project-select-all");
    click("project-batch-delete");
    const confirm = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="batch-confirm-button"]',
    );
    expect(confirm).not.toBeNull();
    act(() => confirm!.click());
    await act(async () => {});
    await act(async () => {});

    expect(deleteWorkspaceProjectsAction).toHaveBeenCalledWith({ workspaceId, ids: ["a"] });
  });
});

describe("ProjectListTable 行内删除", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    vi.mocked(deleteWorkspaceProjectAction).mockResolvedValue({
      ok: true,
      data: { ...rows[0]!, tags: undefined, lead: null, members: [] } as never,
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function renderTable() {
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <ProjectListTable
            rows={[rows[0]!]}
            workspaceId="66666666-6666-6666-6666-666666666666"
            canManage
            today="2026-12-01"
          />
        </NextIntlClientProvider>,
      );
    });
  }

  function openRowActions() {
    const trigger = document.body.querySelector<HTMLElement>(
      '[data-testid="project-row-actions-0"]',
    );
    if (!trigger) throw new Error("missing row actions trigger");
    act(() => {
      trigger.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }),
      );
    });
  }

  function clickButton(selector: string) {
    const button = document.body.querySelector<HTMLElement>(selector);
    if (!button) throw new Error(`missing button ${selector}`);
    act(() => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  it("行内删除：确认弹层出现且确认后调用删除 action（回归：弹层曾缺失致删除失效）", async () => {
    renderTable();

    openRowActions();
    clickButton('[data-testid="project-row-delete-0"]');

    // 确认弹层出现（此前缺失：点击后无任何反馈）
    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog?.textContent).toContain(zh.projects.deleteProject);

    // 确认按钮（危险操作）→ 调 action
    const confirm = Array.from(dialog!.querySelectorAll("button")).find((b) =>
      b.textContent?.includes(zh.common.delete),
    );
    expect(confirm).toBeDefined();
    act(() => {
      confirm!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    await act(async () => {});
    await act(async () => {});

    expect(deleteWorkspaceProjectAction).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: "66666666-6666-6666-6666-666666666666",
        projectId: "a",
      }),
    );
  });
});

describe("ProjectListTable 视图重置守卫", () => {
  let container: HTMLDivElement;
  let root: Root;
  const workspaceId = "66666666-6666-6666-6666-666666666666";

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    mockRouterRefresh.mockClear();
    vi.mocked(updateWorkspaceProjectStatusAction).mockResolvedValue({
      ok: true,
      data: { ...rows[0]!, tags: undefined, lead: null, members: [] } as never,
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  // WHY: RSC 每次渲染都重建 initialView（新对象、可能携带过期 search params）。
  function renderTable(search: string) {
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <ProjectListTable
            rows={rows}
            workspaceId={workspaceId}
            canManage
            today="2026-12-01"
            initialView={parseProjectListView(new URLSearchParams(search))}
          />
        </NextIntlClientProvider>,
      );
    });
  }

  function searchInput(): HTMLInputElement {
    const input = document.body.querySelector<HTMLInputElement>(
      '[data-testid="project-search-input"]',
    );
    if (!input) throw new Error("missing search input");
    return input;
  }

  function typeKeyword(keyword: string) {
    const input = searchInput();
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      )!.set!;
      setter.call(input, keyword);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  function openMenu(testId: string) {
    const trigger = document.body.querySelector(`[data-testid="${testId}"]`);
    if (!trigger) throw new Error(`missing ${testId}`);
    act(() => {
      trigger.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }),
      );
    });
  }

  function click(testId: string) {
    const element = document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
    if (!element) throw new Error(`missing ${testId}`);
    act(() => {
      element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  it("行内状态改触发 router.refresh 后客户端筛选保持；真实视图切换才重置", async () => {
    renderTable("");
    typeKeyword("gamma");
    expect(searchInput().value).toBe("gamma");
    expect(document.body.querySelectorAll('[data-testid="project-row"]')).toHaveLength(1);

    openMenu("project-status-pill-c");
    click("project-status-option-canceled");
    await act(async () => {});
    await act(async () => {});
    expect(updateWorkspaceProjectStatusAction).toHaveBeenCalledWith({
      workspaceId,
      projectId: "c",
      status: "canceled",
    });
    expect(mockRouterRefresh).toHaveBeenCalledTimes(1);

    renderTable("");
    expect(searchInput().value).toBe("gamma");
    expect(document.body.querySelectorAll('[data-testid="project-row"]')).toHaveLength(1);

    renderTable("q=beta");
    expect(searchInput().value).toBe("beta");
    expect(document.body.textContent).toContain("Beta 工作流");
  });
});
