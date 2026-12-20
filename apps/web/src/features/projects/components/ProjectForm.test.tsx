/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppLocale } from "@open-doing/core/i18n/config";
import zh from "@/i18n/messages/zh.json";

import { createTeamProjectAction, updateTeamProjectAction } from "../actions";
import {
  createPersonalProjectAction,
  updatePersonalProjectAction,
} from "@/features/personal/projects/actions";
import { ProjectForm, type ProjectFormProps } from "./ProjectForm";

/**
 * 沿用 ProjectStatsCard.test.tsx 的 jsdom + act 最小探针写法。
 *
 * 覆盖:优先级 segmented 缺省与切换、里程碑编辑器添加/移除/空名禁用、
 * 编辑态不含里程碑编辑器、团队/个人 action 分派、退出保持窗口幂等闸。
 */
vi.mock("../actions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../actions")>();
  return {
    ...actual,
    createTeamProjectAction: vi.fn(),
    updateTeamProjectAction: vi.fn(),
  };
});

vi.mock("@/features/personal/projects/actions", async (importOriginal) => {
  const actual =
    await importOriginal<typeof import("@/features/personal/projects/actions")>();
  return {
    ...actual,
    createPersonalProjectAction: vi.fn(),
    updatePersonalProjectAction: vi.fn(),
  };
});

/** Radix Popper 在 layout 阶段无条件 new ResizeObserver（jsdom 未实现）。 */
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
globalThis.ResizeObserver = globalThis.ResizeObserver ?? (ResizeObserverStub as never);

const mockTeamCreate = vi.mocked(createTeamProjectAction);
const mockTeamUpdate = vi.mocked(updateTeamProjectAction);
const mockPersonalCreate = vi.mocked(createPersonalProjectAction);
const mockPersonalUpdate = vi.mocked(updatePersonalProjectAction);

const TEAM_ID = "11111111-1111-1111-1111-111111111111";

function fakeProjectResult() {
  return {
    id: "22222222-2222-2222-2222-222222222222",
    teamId: TEAM_ID,
    ownerId: null,
    name: "X",
    slug: "x",
    priority: "high" as const,
    status: "backlog" as const,
    leadId: null,
    createdAt: "2026-11-20T00:00:00.000Z",
  };
}

describe("ProjectForm", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(new Date(2026, 11, 1));
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  function renderForm(props: Partial<Omit<ProjectFormProps, "onSuccess">> & { onSuccess?: ProjectFormProps["onSuccess"] } = {}) {
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <ProjectForm
            space={{ kind: "team", teamId: TEAM_ID }}
            projectTagPool={[]}
            testIdPrefix="test-project"
            {...props}
            onSuccess={props.onSuccess ?? (() => {})}
          />
        </NextIntlClientProvider>,
      );
    });
  }

  function setInput(testid: string, value: string) {
    const input = document.body.querySelector<HTMLInputElement>(
      `[data-testid="${testid}"]`,
    );
    if (!input) throw new Error(`missing input ${testid}`);
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      "value",
    )!.set!;
    act(() => {
      setter.call(input, value);
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  function setTextarea(testid: string, value: string) {
    const textarea = document.body.querySelector<HTMLTextAreaElement>(
      `[data-testid="${testid}"]`,
    );
    if (!textarea) throw new Error(`missing textarea ${testid}`);
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLTextAreaElement.prototype,
      "value",
    )!.set!;
    act(() => {
      setter.call(textarea, value);
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  function click(testid: string) {
    const button = document.body.querySelector<HTMLButtonElement>(
      `[data-testid="${testid}"]`,
    );
    if (!button) throw new Error(`missing button ${testid}`);
    act(() => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  function pickDay(isoDate: string) {
    const day = document.body.querySelector<HTMLButtonElement>(
      `[data-day="${isoDate}"] button`,
    );
    if (!day) throw new Error(`missing calendar day ${isoDate}`);
    act(() => {
      day.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  function submit() {
    click("test-project-submit-button");
  }

  /** Radix DropdownMenuTrigger 由 pointerdown 打开（同 SpaceTaskTable 探针）。 */
  function openMenu(testid: string) {
    const trigger = document.body.querySelector(`[data-testid="${testid}"]`);
    if (!trigger) throw new Error(`missing trigger ${testid}`);
    act(() => {
      trigger.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }),
      );
    });
  }

  function pillText(testid: string): string {
    const pill = document.body.querySelector(`[data-testid="${testid}"]`);
    if (!pill) throw new Error(`missing pill ${testid}`);
    return pill.textContent ?? "";
  }

  it("默认优先级「中」；属性行 pill 选「高」后随 payload 提交", async () => {
    mockTeamCreate.mockResolvedValue({ ok: true, data: fakeProjectResult() });
    renderForm();

    const pill = () =>
      document.body.querySelector<HTMLButtonElement>('[data-testid="test-project-priority-pill"]')!;
    expect(pill().textContent).toContain("中优先级");

    setInput("test-project-name-input", "Prio Project");
    openMenu("test-project-priority-pill");
    click("test-project-priority-option-high");
    submit();
    await act(async () => {});
    await act(async () => {});

    expect(mockTeamCreate).toHaveBeenCalledTimes(1);
    expect(mockTeamCreate.mock.calls[0]![0]).toMatchObject({
      teamId: TEAM_ID,
      name: "Prio Project",
      priority: "high",
      status: "backlog",
      dependencies: { blocking: [], blockedBy: [] },
    });
  });

  it("团队 memberPool：选负责人/勾成员后 payload 携带且 lead 自动并入", async () => {
    mockTeamCreate.mockResolvedValue({ ok: true, data: fakeProjectResult() });
    renderForm({
      memberPool: [
        { id: "m1", name: "成员一", image: null },
        { id: "m2", name: "成员二", image: null },
      ],
    });

    setInput("test-project-name-input", "Staffed Project");
    openMenu("test-project-lead-pill");
    click("test-project-lead-option-m1");
    openMenu("test-project-members-pill");
    click("test-project-member-option-m2");
    submit();
    await act(async () => {});
    await act(async () => {});

    expect(mockTeamCreate.mock.calls[0]![0]).toMatchObject({
      status: "backlog",
      leadId: "m1",
      memberIds: ["m1", "m2"],
    });
  });

  it("项目起止日期使用 DatePill 原生 date input：缺省为空，payload 携带空起止", async () => {
    mockTeamCreate.mockResolvedValue({ ok: true, data: fakeProjectResult() });
    renderForm();

    const startInput = document.body.querySelector<HTMLInputElement>(
      '[data-testid="test-project-start-pill"]',
    );
    const endInput = document.body.querySelector<HTMLInputElement>(
      '[data-testid="test-project-end-pill"]',
    );
    expect(startInput?.type).toBe("date");
    expect(startInput?.value).toBe("");
    expect(endInput?.type).toBe("date");
    expect(endInput?.value).toBe("");

    expect(
      document.body.querySelector('label[for="test-project-start-date"]')?.textContent,
    ).toContain(zh.projects.startDate);
    expect(
      document.body.querySelector('label[for="test-project-end-date"]')?.textContent,
    ).toContain(zh.projects.endDate);

    setInput("test-project-name-input", "Dates Project");
    submit();
    await act(async () => {});
    await act(async () => {});

    expect(mockTeamCreate.mock.calls[0]![0]).toMatchObject({
      startDate: null,
      endDate: null,
    });
  });

  it("项目起止日期可经原生 date input 输入并随 payload 提交", async () => {
    mockTeamCreate.mockResolvedValue({ ok: true, data: fakeProjectResult() });
    renderForm();

    setInput("test-project-name-input", "Dates Project");
    setInput("test-project-start-pill", "2026-12-01");
    setInput("test-project-end-pill", "2026-12-20");
    submit();
    await act(async () => {});
    await act(async () => {});

    expect(mockTeamCreate.mock.calls[0]![0]).toMatchObject({
      startDate: "2026-12-01",
      endDate: "2026-12-20",
    });
  });

  it("里程碑折叠行：名称必填（日期选填），添加后随表单一次性提交", async () => {
    mockTeamCreate.mockResolvedValue({ ok: true, data: fakeProjectResult() });
    renderForm();

    // 折叠态无编辑器；点「添加」展开。
    expect(
      document.body.querySelector('[data-testid="test-project-milestone-add-button"]'),
    ).toBeNull();
    click("test-project-milestone-add-trigger");

    const add = () =>
      document.body.querySelector<HTMLButtonElement>(
        '[data-testid="test-project-milestone-add-button"]',
      )!;
    expect(add().disabled).toBe(true);

    // 仅名称即可添加（日期选填）。
    setInput("test-project-name-input", "Milestone Project");
    setInput("test-project-milestone-name-input", "上线");
    expect(add().disabled).toBe(false);

    // 打开日期 Popover，点击日历日选择
    click("test-project-milestone-due-date");
    pickDay("2026-12-20");
    expect(add().disabled).toBe(false);

    click("test-project-milestone-add-button");
    expect(
      document.body.querySelectorAll('[data-testid="test-project-milestone-item"]'),
    ).toHaveLength(1);

    submit();
    await act(async () => {});
    await act(async () => {});

    expect(mockTeamCreate.mock.calls[0]![0]).toMatchObject({
      milestones: [{ name: "上线", dueDate: "2026-12-20" }],
    });
  });

  it("里程碑描述随节点提交；移除后 payload 不携带 milestones", async () => {
    mockTeamCreate.mockResolvedValue({ ok: true, data: fakeProjectResult() });
    renderForm();

    click("test-project-milestone-add-trigger");
    setInput("test-project-name-input", "Remove Project");
    setInput("test-project-milestone-name-input", "节点");
    setInput("test-project-milestone-description-input", "首个交付");
    click("test-project-milestone-due-date");
    pickDay("2026-12-05");
    click("test-project-milestone-add-button");

    click("test-project-milestone-remove-0");
    // 移除最后一项触发容器退出动画，等其卸载后再断言。
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 350));
    });
    expect(
      document.body.querySelectorAll('[data-testid="test-project-milestone-item"]'),
    ).toHaveLength(0);

    submit();
    await act(async () => {});
    await act(async () => {});

    const payload = mockTeamCreate.mock.calls[0]![0] as Record<string, unknown>;
    expect(payload.milestones).toBeUndefined();
  });

  it("编辑态：不渲染里程碑编辑器，提交走 update 并带 priority", async () => {
    mockTeamUpdate.mockResolvedValue({ ok: true, data: fakeProjectResult() });
    renderForm({
      project: {
        id: "33333333-3333-3333-3333-333333333333",
        name: "Old",
        priority: "low",
        status: "backlog",
        leadId: null,
        memberIds: [],
      },
      memberPool: [
        { id: "m1", name: "成员一", image: null },
        { id: "m2", name: "成员二", image: null },
      ],
    });

    expect(
      document.body.querySelector('[data-testid="test-project-milestone-add-button"]'),
    ).toBeNull();

    // pill 行布局下优先级是 pill 展示值
    const priorityPill = document.body.querySelector('[data-testid="test-project-priority-pill"]')!;
    expect(priorityPill.textContent).toContain("低优先级");

    setInput("test-project-name-input", "New");
    submit();
    await act(async () => {});
    await act(async () => {});

    expect(mockTeamUpdate).toHaveBeenCalledTimes(1);
    expect(mockTeamUpdate.mock.calls[0]![0]).toMatchObject({
      teamId: TEAM_ID,
      projectId: "33333333-3333-3333-3333-333333333333",
      priority: "low",
      status: "backlog",
      leadId: null,
      memberIds: [],
    });
    expect(mockTeamCreate).not.toHaveBeenCalled();
  });

  it("个人空间分派：走 createPersonalProjectAction", async () => {
    mockPersonalCreate.mockResolvedValue({
      ok: true,
      data: { ...fakeProjectResult(), teamId: null, ownerId: "u1" },
    });
    renderForm({ space: { kind: "personal" } });

    setInput("test-project-name-input", "Personal");
    submit();
    await act(async () => {});
    await act(async () => {});

    expect(mockPersonalCreate).toHaveBeenCalledTimes(1);
    expect(mockTeamCreate).not.toHaveBeenCalled();
    // 个人空间不渲染负责人/成员 pill
    expect(document.body.querySelector('[data-testid="test-project-lead-pill"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="test-project-members-pill"]')).toBeNull();
  });

  it("点击添加后按钮消失、编辑卡拉出；取消回到未添加状态", async () => {
    mockTeamCreate.mockResolvedValue({ ok: true, data: fakeProjectResult() });
    renderForm();

    click("test-project-milestone-add-trigger");
    // 编辑卡打开期间行级「添加」消失（Linear 语义）
    expect(
      document.body.querySelector('[data-testid="test-project-milestone-add-trigger"]'),
    ).toBeNull();
    expect(
      document.body.querySelector('[data-testid="test-project-milestone-add-button"]'),
    ).not.toBeNull();

    // 取消：行级「添加」恢复，编辑器关闭
    const cancel = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="test-project-milestone-cancel"]',
    );
    if (!cancel) throw new Error("missing milestone cancel button");
    act(() => {
      cancel.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(
      document.body.querySelector('[data-testid="test-project-milestone-add-trigger"]'),
    ).not.toBeNull();
  });

  it("里程碑列表折叠切换：展开见已加节点，收起只剩行；添加自动展开", async () => {
    mockTeamCreate.mockResolvedValue({ ok: true, data: fakeProjectResult() });
    renderForm();

    click("test-project-milestone-add-trigger");
    setInput("test-project-name-input", "Toggle Project");
    setInput("test-project-milestone-name-input", "节点一");
    // 打开日期 Popover，点击日历日选择
    click("test-project-milestone-due-date");
    pickDay("2026-12-01");
    click("test-project-milestone-add-button");
    expect(
      document.body.querySelectorAll('[data-testid="test-project-milestone-item"]'),
    ).toHaveLength(1);

    // 收起：列表隐藏，仅剩行；计数徽标保留（退出动画 ~240ms 后卸载）。
    click("test-project-milestone-toggle");
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 350));
    });
    expect(
      document.body.querySelectorAll('[data-testid="test-project-milestone-item"]'),
    ).toHaveLength(0);
    expect(
      document.body.querySelector('[data-testid="test-project-milestone-toggle"]')!.textContent,
    ).toContain("1");

    // 再展开
    click("test-project-milestone-toggle");
    expect(
      document.body.querySelectorAll('[data-testid="test-project-milestone-item"]'),
    ).toHaveLength(1);
  });

  it("点击里程碑行进入编辑态：预填数据，保存后列表更新", async () => {
    mockTeamCreate.mockResolvedValue({ ok: true, data: fakeProjectResult() });
    renderForm();

    click("test-project-milestone-add-trigger");
    setInput("test-project-name-input", "Edit Draft Project");
    setInput("test-project-milestone-name-input", "旧名");
    // 打开日期 Popover，点击日历日选择
    click("test-project-milestone-due-date");
    pickDay("2026-12-01");
    click("test-project-milestone-add-button");

    // 点击行 → 编辑器预填
    click("test-project-milestone-edit-0");
    const nameInput = document.body.querySelector<HTMLInputElement>(
      '[data-testid="test-project-milestone-name-input"]',
    )!;
    expect(nameInput.value).toBe("旧名");
    setInput("test-project-milestone-name-input", "新名");
    click("test-project-milestone-add-button");

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 350));
    });
    const row = document.body.querySelector('[data-testid="test-project-milestone-item"]');
    expect(row?.textContent).toContain("新名");
  });

  it("空标签池：labels 胶囊仍渲染，展开显示空态文案（不再隐藏）", () => {
    renderForm({ projectTagPool: [] });

    const pill = document.body.querySelector(
      '[data-testid="test-project-labels-pill"]',
    );
    expect(pill, "labels pill hidden with empty pool").not.toBeNull();

    openMenu("test-project-labels-pill");
    expect(document.body.textContent).toContain(zh.tags.emptyPool);
  });

  it("编辑态标签池存在但未选任何标签：payload 带 tagIds: []（清空语义，不静默保留）", async () => {
    mockTeamUpdate.mockResolvedValue({ ok: true, data: fakeProjectResult() });
    renderForm({
      project: { id: "33333333-3333-3333-3333-333333333333", name: "NoTags" },
      projectTagPool: [
        { id: "t1", teamId: TEAM_ID, ownerId: null, name: "核心目标", color: "purple", type: "project", updatedAt: "", createdAt: "" },
      ],
    });

    setInput("test-project-name-input", "NoTags");
    submit();
    await act(async () => {});
    await act(async () => {});

    expect(mockTeamUpdate.mock.calls[0]![0]).toMatchObject({ tagIds: [] });
  });

  it("退出保持窗口幂等闸：成功提交后 open=false 再提交不重复调用", async () => {
    mockTeamCreate.mockResolvedValue({ ok: true, data: fakeProjectResult() });
    const onSuccess = vi.fn();

    function rerender(open: boolean) {
      act(() => {
        root.render(
          <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
            <ProjectForm
              space={{ kind: "team", teamId: TEAM_ID }}
              projectTagPool={[]}
              testIdPrefix="test-project"
              open={open}
              onSuccess={onSuccess}
            />
          </NextIntlClientProvider>,
        );
      });
    }

    rerender(true);
    setInput("test-project-name-input", "Gate");
    submit();
    await act(async () => {});
    await act(async () => {});
    expect(mockTeamCreate).toHaveBeenCalledTimes(1);

    // Radix exit-hold：onSuccess 后弹窗关（open=false）但内容仍挂载 ~200ms。
    rerender(false);
    submit();
    await act(async () => {});
    await act(async () => {});
    expect(mockTeamCreate).toHaveBeenCalledTimes(1);
  });

  it("依赖 pill：label「依赖」；project.dependencies 预填时计数 = 两方向总数", () => {
    renderForm({
      project: {
        id: "33333333-3333-3333-3333-333333333333",
        name: "Dep",
        dependencies: {
          blocking: [{ id: "p1", name: "A", slug: "a" }],
          blockedBy: [
            { id: "p2", name: "B", slug: "b" },
            { id: "p3", name: "C", slug: "c" },
          ],
        },
      },
    });

    const text = pillText("test-project-dependencies-trigger");
    expect(text).toContain("依赖");
    expect(text).toContain("3");
  });

  it("依赖子菜单：分组头「我负责的/其他项目」+ 选项；勾选后 pill 计数 +1", () => {
    renderForm({
      dependencyPool: [
        { id: "p1", name: "甲项目", slug: "a", mine: true },
        { id: "p2", name: "乙项目", slug: "b", mine: false },
      ],
    });

    openMenu("test-project-dependencies-trigger");
    click("test-project-dependencies-blocking-sub");

    expect(document.body.textContent).toContain(zh.projects.dependencyGroupMine);
    expect(document.body.textContent).toContain(zh.projects.dependencyGroupOthers);
    expect(
      document.body.querySelector(
        '[data-testid="test-project-dependencies-option-blocking-p1"]',
      ),
    ).not.toBeNull();
    expect(
      document.body.querySelector(
        '[data-testid="test-project-dependencies-option-blocking-p2"]',
      ),
    ).not.toBeNull();

    click("test-project-dependencies-option-blocking-p1");
    expect(pillText("test-project-dependencies-trigger")).toContain("1");
  });

  it("团队编辑态（已装载 dependencies）：勾选后提交，payload 携带 dependencies", async () => {
    mockTeamUpdate.mockResolvedValue({ ok: true, data: fakeProjectResult() });
    renderForm({
      project: {
        id: "33333333-3333-3333-3333-333333333333",
        name: "Dep Edit",
        dependencies: { blocking: [], blockedBy: [] },
      },
      dependencyPool: [{ id: "pA", name: "A", slug: "a", mine: true }],
    });

    openMenu("test-project-dependencies-trigger");
    click("test-project-dependencies-blocking-sub");
    click("test-project-dependencies-option-blocking-pA");
    submit();
    await act(async () => {});
    await act(async () => {});

    expect(mockTeamUpdate).toHaveBeenCalledTimes(1);
    expect(mockTeamUpdate.mock.calls[0]![0]).toMatchObject({
      dependencies: { blocking: ["pA"], blockedBy: [] },
    });
    expect(mockTeamCreate).not.toHaveBeenCalled();
  });

  it("编辑态未装载 project.dependencies：提交不携带 dependencies（不触碰既有边）", async () => {
    mockTeamUpdate.mockResolvedValue({ ok: true, data: fakeProjectResult() });
    renderForm({
      project: { id: "33333333-3333-3333-3333-333333333333", name: "NoDeps" },
      dependencyPool: [{ id: "pA", name: "A", slug: "a", mine: true }],
    });

    setInput("test-project-name-input", "NoDeps");
    submit();
    await act(async () => {});
    await act(async () => {});

    expect(mockTeamUpdate).toHaveBeenCalledTimes(1);
    const payload = mockTeamUpdate.mock.calls[0]![0] as Record<string, unknown>;
    expect(payload.dependencies).toBeUndefined();
  });

  it("Cancel 草稿隔离：勾选后取消，重开表单计数归零且不调用 action", () => {
    const onCancel = vi.fn();
    renderForm({
      dependencyPool: [{ id: "p1", name: "A", slug: "a", mine: true }],
      onCancel,
    });

    openMenu("test-project-dependencies-trigger");
    click("test-project-dependencies-blocking-sub");
    click("test-project-dependencies-option-blocking-p1");
    expect(pillText("test-project-dependencies-trigger")).toContain("1");

    const cancel = Array.from(document.body.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === zh.common.cancel,
    );
    expect(cancel, "cancel button").toBeDefined();
    act(() => {
      cancel!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onCancel).toHaveBeenCalledTimes(1);

    // 重挂载模拟重新打开表单：草稿 state 从初始值重建。
    act(() => {
      root.render(null);
    });
    renderForm({ dependencyPool: [{ id: "p1", name: "A", slug: "a", mine: true }] });
    expect(pillText("test-project-dependencies-trigger")).not.toContain("1");
    expect(mockTeamCreate).not.toHaveBeenCalled();
    expect(mockTeamUpdate).not.toHaveBeenCalled();
  });

  it("空依赖池：子菜单渲染空态文案", () => {
    renderForm({ dependencyPool: [] });

    openMenu("test-project-dependencies-trigger");
    click("test-project-dependencies-blockedby-sub");

    expect(document.body.textContent).toContain(zh.projects.dependenciesEmpty);
  });

  it("footer 按钮顺序：取消(outline) 在左、提交主按钮在右", () => {
    renderForm({ onCancel: () => {} });

    const submitButton = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="test-project-submit-button"]',
    );
    const cancelButton = Array.from(document.body.querySelectorAll("button")).find(
      (button) => button.textContent?.trim() === zh.common.cancel,
    );
    expect(submitButton, "submit button").not.toBeNull();
    expect(cancelButton, "cancel button").toBeDefined();

    expect(
      cancelButton!.compareDocumentPosition(submitButton!) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    expect(cancelButton!.className).toContain("bg-card");
    expect(submitButton!.className).toContain("bg-primary");
  });

  it("表单级错误使用 Alert role=alert（variant=destructive）", async () => {
    mockTeamCreate.mockResolvedValue({
      ok: false,
      errors: { form: "表单级错误" },
    });
    renderForm();

    setInput("test-project-name-input", "Error Project");
    submit();
    await act(async () => {});
    await act(async () => {});

    const alert = document.body.querySelector(
      '[data-testid="test-project-form-error"]',
    );
    expect(alert, "form error alert").not.toBeNull();
    expect(alert!.getAttribute("role")).toBe("alert");
    expect(alert!.getAttribute("data-slot")).toBe("alert");
    expect(alert!.className).toContain("bg-[var(--error-bg)]");
    expect(alert!.textContent).toContain("表单级错误");
  });

  it("描述字段渲染 CharCounter", () => {
    renderForm();

    expect(document.body.textContent).toContain("0 / 500");
    setTextarea("test-project-description-input", "abc");
    expect(document.body.textContent).toContain("3 / 500");
  });
});
