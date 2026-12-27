/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  Project,
  ProjectDependencyCandidate,
  ProjectDependencyRef,
} from "@open-doing/types";
import type { AppLocale } from "@open-doing/core/i18n/config";
import zh from "@/i18n/messages/zh.json";

import {
  addProjectDependencyAction,
  removeProjectDependencyAction,
  updateTeamProjectAction,
} from "../actions";
import { ProjectPropertiesPanel } from "./ProjectPropertiesPanel";

/** 成员行可编辑：Popover 勾选名册成员 → memberIds 全量覆写且保留 lead。 */
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
globalThis.ResizeObserver = globalThis.ResizeObserver ?? (ResizeObserverStub as never);

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("../actions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../actions")>();
  return {
    ...actual,
    updateTeamProjectAction: vi.fn(),
    addProjectDependencyAction: vi.fn(),
    removeProjectDependencyAction: vi.fn(),
  };
});

const mockUpdate = vi.mocked(updateTeamProjectAction);
const mockAddDependency = vi.mocked(addProjectDependencyAction);
const mockRemoveDependency = vi.mocked(removeProjectDependencyAction);

const project: Project = {
  id: "p1",
  teamId: "team-1",
  ownerId: null,
  name: "项目甲",
  slug: "p1",
  status: "backlog",
  priority: "medium",
  leadId: "u1",
  members: [{ id: "u1", name: "甲", image: null }],
  createdAt: "2026-11-20T00:00:00.000Z",
};

const roster = [
  { id: "u1", name: "甲", image: null },
  { id: "u2", name: "乙", image: null },
];

describe("ProjectPropertiesPanel 成员行", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    mockUpdate.mockResolvedValue({ ok: true, data: project });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.resetAllMocks();
  });

  function click(selector: string) {
    const button = document.body.querySelector<HTMLElement>(selector);
    if (!button) throw new Error(`missing ${selector}`);
    act(() => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  /** Radix DropdownMenuTrigger 由 pointerdown 打开（同 ProjectForm 探针）。 */
  function openMenu(selector: string) {
    const trigger = document.body.querySelector(selector);
    if (!trigger) throw new Error(`missing trigger ${selector}`);
    act(() => {
      trigger.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }),
      );
    });
  }

  it("移除作为负责人的成员：leadId 同步清空", async () => {
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <ProjectPropertiesPanel
            project={project}
            memberPool={roster}
            canManage
            space={{ kind: "team", teamId: "team-1" }}
          />
        </NextIntlClientProvider>,
      );
    });

    openMenu('[data-testid="properties-members-pill"]');
    // 取消勾选 u1（他是负责人）
    click('[data-testid="properties-member-option-u1"]');
    openMenu('[data-testid="properties-members-pill"]');

    await act(async () => {});
    await act(async () => {});

    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        memberIds: [],
        leadId: null,
      }),
    );
  });

  it("负责人 pill 选「未设置」：leadId 清空且成员移除旧负责人", async () => {
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <ProjectPropertiesPanel
            project={project}
            memberPool={roster}
            canManage
            space={{ kind: "team", teamId: "team-1" }}
          />
        </NextIntlClientProvider>,
      );
    });

    openMenu('[data-testid="properties-lead-pill"]');
    click('[data-testid="properties-lead-clear"]');

    await act(async () => {});
    await act(async () => {});

    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        leadId: null,
        memberIds: [],
      }),
    );
  });

  it("成员行按 project.members 渲染头像栈；负责人行展示头像加名称", () => {
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <ProjectPropertiesPanel
            project={project}
            memberPool={roster}
            canManage
            space={{ kind: "team", teamId: "team-1" }}
          />
        </NextIntlClientProvider>,
      );
    });

    // 成员行：成员头像而非「未设置」占位（回归：详情页曾因 project.members
    // 未装载而在保存刷新后永远回显未设置）
    const membersPill = document.body.querySelector('[data-testid="properties-members-pill"]');
    expect(membersPill?.querySelectorAll('[role="img"]')).toHaveLength(1);
    expect(membersPill?.textContent).not.toContain(zh.projects.notSet);

    // 负责人行：头像 + 名称，与成员行可区分
    const leadPill = document.body.querySelector('[data-testid="properties-lead-pill"]');
    expect(leadPill?.querySelector('[role="img"]')).not.toBeNull();
    expect(leadPill?.textContent).toContain("甲");
  });

  it("成员很多时头像栈封顶 4 个并显示 +N（悬停可见全名单）", () => {
    const manyRoster = [
      { id: "u1", name: "甲", image: null },
      { id: "u2", name: "乙", image: null },
      { id: "u3", name: "丙", image: null },
      { id: "u4", name: "丁", image: null },
      { id: "u5", name: "戊", image: null },
      { id: "u6", name: "己", image: null },
      { id: "u7", name: "庚", image: null },
    ];
    const manyProject: Project = {
      ...project,
      leadId: "u1",
      members: manyRoster,
    };

    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <ProjectPropertiesPanel
            project={manyProject}
            memberPool={manyRoster}
            canManage
            space={{ kind: "team", teamId: "team-1" }}
          />
        </NextIntlClientProvider>,
      );
    });

    const membersPill = document.body.querySelector('[data-testid="properties-members-pill"]');
    expect(membersPill?.querySelectorAll('[role="img"]')).toHaveLength(4);
    expect(membersPill?.textContent).toContain("+3");
    // 溢出圆点悬停提示携带完整名单
    const overflow = Array.from(membersPill?.querySelectorAll("[title]") ?? []).find((el) =>
      el.textContent?.includes("+3"),
    );
    expect(overflow?.getAttribute("title")).toContain("庚");
  });

  it("收起属性卡：体内容驻留至退出动画结束（不是瞬时卸载）", async () => {
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <ProjectPropertiesPanel
            project={project}
            memberPool={roster}
            canManage
            space={{ kind: "team", teamId: "team-1" }}
          />
        </NextIntlClientProvider>,
      );
    });

    // 展开态：内容在 DOM
    expect(document.body.querySelector('[data-testid="properties-lead-pill"]')).not.toBeNull();

    click('[data-testid="properties-collapse"]');

    // 点击后立即查询：退出动画进行中，内容应仍驻留（AnimatePresence exit）
    expect(document.body.querySelector('[data-testid="properties-lead-pill"]')).not.toBeNull();

    // 动画结束后卸载
    await vi.waitFor(
      () => {
        expect(document.body.querySelector('[data-testid="properties-lead-pill"]')).toBeNull();
      },
      { timeout: 2_000 },
    );
  });

  it("成员 Popover 勾选名册成员后保存：memberIds 含 lead 自动并入", async () => {
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <ProjectPropertiesPanel
            project={project}
            memberPool={roster}
            canManage
            space={{ kind: "team", teamId: "team-1" }}
          />
        </NextIntlClientProvider>,
      );
    });

    openMenu('[data-testid="properties-members-pill"]');
    click('[data-testid="properties-member-option-u2"]');
    openMenu('[data-testid="properties-members-pill"]'); // 收起

    await act(async () => {});
    await act(async () => {});

    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({
        projectId: "p1",
        memberIds: expect.arrayContaining(["u1", "u2"]),
        leadId: "u1",
      }),
    );
  });

  it("属性行 label 用 12px meta 档", () => {
    act(() => {
      root.render(
        <NextIntlClientProvider locale="zh" messages={zh}>
          <ProjectPropertiesPanel
            project={project}
            memberPool={roster}
            canManage
            space={{ kind: "team", teamId: "team-1" }}
          />
        </NextIntlClientProvider>,
      );
    });

    // 状态行使用与任务详情属性栏一致的固定 label 列和 36px 行节奏。
    const rowEl = document.querySelector(
      '[data-testid="properties-status-row"]',
    )!;
    const label = rowEl.querySelector(":scope > span")!;
    expect(rowEl.className).toContain("grid-cols-[var(--task-detail-label-width)_minmax(0,1fr)]");
    expect(rowEl.className).toContain("min-h-[var(--task-detail-property-row-height)]");
    expect(label.className).toContain("text-[12px]");
    expect(label.className).not.toContain("text-[13px]");
  });
});

describe("ProjectPropertiesPanel 依赖行", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    mockUpdate.mockResolvedValue({ ok: true, data: project });
    mockAddDependency.mockResolvedValue({ ok: true, data: null });
    mockRemoveDependency.mockResolvedValue({ ok: true, data: null });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.resetAllMocks();
  });

  function click(selector: string) {
    const button = document.body.querySelector<HTMLElement>(selector);
    if (!button) throw new Error(`missing ${selector}`);
    act(() => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  /** Radix DropdownMenuTrigger 由 pointerdown 打开（同 ProjectForm 探针）。 */
  function openMenu(selector: string) {
    const trigger = document.body.querySelector(selector);
    if (!trigger) throw new Error(`missing trigger ${selector}`);
    act(() => {
      trigger.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }),
      );
    });
  }

  function setInput(selector: string, value: string) {
    const input = document.body.querySelector<HTMLInputElement>(selector);
    if (!input) throw new Error(`missing input ${selector}`);
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(
        window.HTMLInputElement.prototype,
        "value",
      )!.set!;
      setter.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  function renderPanel(
    overrides: {
      dependencies?: { blocking: ProjectDependencyRef[]; blockedBy: ProjectDependencyRef[] };
      dependencyPool?: ProjectDependencyCandidate[];
      canManage?: boolean;
      spacePath?: string;
      project?: Project;
    } = {},
  ) {
    const {
      dependencies = { blocking: [], blockedBy: [] },
      dependencyPool = [],
      canManage = false,
      spacePath = "/space/team-1",
      project: projectOverride,
    } = overrides;
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <ProjectPropertiesPanel
            project={projectOverride ?? project}
            memberPool={roster}
            canManage={canManage}
            space={{ kind: "team", teamId: "team-1" }}
            dependencies={dependencies}
            dependencyPool={dependencyPool}
            spacePath={spacePath}
          />
        </NextIntlClientProvider>,
      );
    });
  }

  it("blockedBy 非空渲染被阻塞行：chip 名称与跳转 href", () => {
    renderPanel({
      dependencies: {
        blocking: [],
        blockedBy: [{ id: "d1", name: "设计稿", slug: "design" }],
      },
    });

    const row = document.body.querySelector(
      '[data-testid="properties-dependencies-blockedBy-row"]',
    );
    expect(row).not.toBeNull();
    expect(row?.textContent).toContain("设计稿");
    expect(row?.querySelector('a[href="/space/team-1/projects/design"]')).not.toBeNull();
    // 空 blocking 行 + 无管理权 → 不渲染
    expect(
      document.body.querySelector('[data-testid="properties-dependencies-blocking-row"]'),
    ).toBeNull();
  });

  it("canManage：点 × 调团队 remove，+ 勾选调 add", async () => {
    renderPanel({
      canManage: true,
      dependencies: {
        blocking: [],
        blockedBy: [{ id: "d1", name: "设计稿", slug: "design" }],
      },
      dependencyPool: [{ id: "c2", name: "乙项目", slug: "beta", mine: false }],
    });

    click('[data-testid="properties-dependency-remove-blockedBy-d1"]');
    await act(async () => {});
    expect(mockRemoveDependency).toHaveBeenCalledWith({
      teamId: "team-1",
      projectId: "p1",
      direction: "blockedBy",
      targetId: "d1",
    });

    openMenu('[data-testid="properties-dependency-add-blockedBy"]');
    click('[data-testid="properties-dependencies-option-blockedBy-c2"]');
    await act(async () => {});
    await act(async () => {});
    expect(mockAddDependency).toHaveBeenCalledWith({
      teamId: "team-1",
      projectId: "p1",
      direction: "blockedBy",
      targetId: "c2",
    });
  });

  it("canManage=false 且无依赖：两行与 + 均不渲染", () => {
    renderPanel();
    expect(
      document.body.querySelector('[data-testid="properties-dependencies-blockedBy-row"]'),
    ).toBeNull();
    expect(
      document.body.querySelector('[data-testid="properties-dependencies-blocking-row"]'),
    ).toBeNull();
    expect(
      document.body.querySelector('[data-testid="properties-dependency-add-blockedBy"]'),
    ).toBeNull();
  });

  it("+ 勾选以 direction blockedBy 调 add action", async () => {
    renderPanel({
      canManage: true,
      dependencyPool: [{ id: "c2", name: "乙项目", slug: "beta", mine: false }],
    });

    openMenu('[data-testid="properties-dependency-add-blockedBy"]');
    click('[data-testid="properties-dependencies-option-blockedBy-c2"]');
    await act(async () => {});
    await act(async () => {});

    expect(mockAddDependency).toHaveBeenCalledWith({
      teamId: "team-1",
      projectId: "p1",
      direction: "blockedBy",
      targetId: "c2",
    });
  });

  it("起止日期行使用 DatePill 原生 date input：回填并手填保存对应字段", async () => {
    renderPanel({
      canManage: true,
      project: { ...project, startDate: "2026-12-01", endDate: "2026-12-20" },
    });

    const start = document.body.querySelector<HTMLInputElement>(
      '[data-testid="properties-start-pill"]',
    );
    const end = document.body.querySelector<HTMLInputElement>(
      '[data-testid="properties-end-pill"]',
    );
    expect(start?.type).toBe("date");
    expect(start?.value).toBe("2026-12-01");
    expect(end?.type).toBe("date");
    expect(end?.value).toBe("2026-12-20");

    setInput('[data-testid="properties-start-pill"]', "2026-12-02");
    await act(async () => {});
    await act(async () => {});
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ startDate: "2026-12-02" }),
    );

    setInput('[data-testid="properties-end-pill"]', "");
    await act(async () => {});
    await act(async () => {});
    expect(mockUpdate).toHaveBeenLastCalledWith(
      expect.objectContaining({ endDate: null }),
    );
  });
});
