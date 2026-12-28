/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { Tag } from "@open-doing/types";
import type { AppLocale } from "@open-doing/core/i18n/config";
import zh from "@/i18n/messages/zh.json";

import type { CrossSpaceProjectOption } from "../service";

const { createPersonalTaskAction, createTeamTaskAction } = vi.hoisted(() => ({
  createPersonalTaskAction: vi.fn(),
  createTeamTaskAction: vi.fn(),
}));

vi.mock("@/features/personal/tasks/actions", () => ({
  createPersonalTaskAction,
}));
vi.mock("@/features/tasks/actions", () => ({
  createTeamTaskAction,
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));

import { NewTaskModal, type NewTaskModalProps } from "./NewTaskModal";

/** Radix Popper 在 layout 阶段无条件 new ResizeObserver（jsdom 未实现）。 */
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
globalThis.ResizeObserver = globalThis.ResizeObserver ?? (ResizeObserverStub as never);

const personalTag: Tag = {
  id: "tag-personal",
  teamId: null,
  ownerId: "u1",
  name: "个人标签",
  color: "sky",
  type: "task",
  createdAt: "",
  updatedAt: "",
};

const teamTag: Tag = {
  id: "tag-team",
  teamId: "team-1",
  ownerId: null,
  name: "团队标签",
  color: "purple",
  type: "task",
  createdAt: "",
  updatedAt: "",
};

const projects: CrossSpaceProjectOption[] = [
  {
    projectId: "p-personal",
    projectName: "个人项目",
    projectSlug: "personal-project",
    teamId: null,
    teamName: null,
  },
  {
    projectId: "p-team",
    projectName: "团队项目",
    projectSlug: "team-project",
    teamId: "team-1",
    teamName: "团队甲",
  },
];

const baseProps: NewTaskModalProps = {
  open: true,
  projects,
  teamOptions: {
    "team-1": {
      members: [{ id: "u1", name: "当前用户" }],
      tagPool: [teamTag],
    },
  },
  tagPool: [personalTag],
  milestoneOptionsByProject: {
    "p-personal": [{ id: "m-personal", name: "个人里程碑" }],
    "p-team": [{ id: "m-team", name: "团队里程碑" }],
  },
  defaultAssigneeId: "u1",
  onSuccess: () => {},
  onCancel: () => {},
};

describe("dashboard NewTaskModal 跨空间", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    createPersonalTaskAction.mockResolvedValue({ ok: true, data: {} });
    createTeamTaskAction.mockResolvedValue({ ok: true, data: {} });
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.resetAllMocks();
  });

  function render(overrides: Partial<NewTaskModalProps> = {}) {
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <NewTaskModal {...baseProps} {...overrides} />
        </NextIntlClientProvider>,
      );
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

  function openMenu(testid: string) {
    const trigger = document.body.querySelector(`[data-testid="${testid}"]`);
    if (!trigger) throw new Error(`missing trigger ${testid}`);
    act(() => {
      trigger.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }),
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

  it("选团队项目显示该团队责任人/标签/里程碑，切回个人项目后隐藏并清空团队字段", async () => {
    render();
    setInput("task-title-input", "跨空间任务");

    // 切到团队项目：责任人 pill 出现在，里程碑/标签来自该团队项目。
    openMenu("task-project-select");
    click("task-project-option-p-team");

    expect(
      document.body.querySelector('[data-testid="task-assignee-select"]'),
    ).not.toBeNull();

    openMenu("task-more-props");
    click("task-more-milestone");

    openMenu("task-milestone-select");
    expect(
      document.body.querySelector('[data-testid="task-milestone-option-m-team"]'),
    ).not.toBeNull();
    expect(
      document.body.querySelector('[data-testid="task-milestone-option-m-personal"]'),
    ).toBeNull();
    // 关闭里程碑菜单，选中团队里程碑。
    click("task-milestone-option-m-team");

    openMenu("task-tag-picker-trigger");
    expect(
      document.body.querySelector('[data-testid="task-tag-option-tag-team"]'),
    ).not.toBeNull();
    expect(
      document.body.querySelector('[data-testid="task-tag-option-tag-personal"]'),
    ).toBeNull();
    click("task-tag-option-tag-team");
    // 关闭标签菜单（再次点击触发器）。
    openMenu("task-tag-picker-trigger");

    // 切回个人项目：责任人 pill 消失，里程碑/标签切到个人池。
    openMenu("task-project-select");
    click("task-project-option-p-personal");

    expect(
      document.body.querySelector('[data-testid="task-assignee-select"]'),
    ).toBeNull();

    openMenu("task-milestone-select");
    expect(
      document.body.querySelector('[data-testid="task-milestone-option-m-personal"]'),
    ).not.toBeNull();
    expect(
      document.body.querySelector('[data-testid="task-milestone-option-m-team"]'),
    ).toBeNull();
    click("task-milestone-option-m-personal");

    openMenu("task-tag-picker-trigger");
    expect(
      document.body.querySelector('[data-testid="task-tag-option-tag-personal"]'),
    ).not.toBeNull();
    expect(
      document.body.querySelector('[data-testid="task-tag-option-tag-team"]'),
    ).toBeNull();
    openMenu("task-tag-picker-trigger");

    await act(async () => {
      click("task-create-submit-button");
    });

    expect(createTeamTaskAction).not.toHaveBeenCalled();
    expect(createPersonalTaskAction).toHaveBeenCalledTimes(1);
    expect(createPersonalTaskAction).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "跨空间任务",
        projectId: "p-personal",
        milestoneId: "m-personal",
        tagIds: undefined,
      }),
    );
  });
});
