/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppLocale } from "@open-doing/core/i18n/config";
import zh from "@/i18n/messages/zh.json";

vi.mock("../actions", () => ({
  createPersonalTaskAction: vi.fn(),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { NewTaskModal } from "./NewTaskModal";

/** 空标签池时标签选择区仍渲染（入口常显，空态由选择器承担）。 */
describe("NewTaskModal（个人）空标签池", () => {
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
    vi.resetAllMocks();
  });

  function render(
    milestoneOptionsByProject: Record<string, { id: string; name: string }[]> = {},
  ) {
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <NewTaskModal
            open
            projects={[{ id: "p1", name: "Proj" }]}
            defaultProjectId="p1"
            onSuccess={() => {}}
            onCancel={() => {}}
            tagPool={[]}
            milestoneOptionsByProject={milestoneOptionsByProject}
          />
        </NextIntlClientProvider>,
      );
    });
  }

  function openMenu(testid: string) {
    const trigger = document.querySelector(`[data-testid="${testid}"]`);
    if (!trigger) throw new Error(`missing trigger ${testid}`);
    act(() => {
      trigger.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }),
      );
    });
  }

  function click(testid: string) {
    const target = document.body.querySelector(`[data-testid="${testid}"]`);
    if (!target) throw new Error(`missing target ${testid}`);
    act(() => {
      target.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  it("空标签池：标签选择区仍渲染，打开显示空态文案", () => {
    render();

    // 胶囊行内 TaskTagPicker 自带触发器（独立 Label 已随结构移植移除）。
    const trigger = document.querySelector<HTMLButtonElement>(
      "[data-testid='task-tag-picker-trigger']",
    );
    expect(trigger, "tag picker hidden with empty pool").not.toBeNull();
    act(() => {
      trigger!.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }),
      );
    });
    expect(document.body.textContent).toContain(zh.tags.emptyPool);
  });

  it("空里程碑选项：不渲染里程碑下拉", () => {
    render();

    expect(
      document.querySelector('[data-testid="task-milestone-select"]'),
      "milestone select shown with empty options",
    ).toBeNull();
  });

  it("无项目时隐藏里程碑 pill（即使项目有选项）", () => {
    render({ p1: [{ id: "m1", name: "里程碑一" }] });

    openMenu("task-more-props");
    click("task-more-milestone");
    expect(document.querySelector('[data-testid="task-milestone-select"]')).not.toBeNull();

    openMenu("task-project-select");
    click("task-project-option-__none__");

    expect(document.querySelector('[data-testid="task-milestone-select"]')).toBeNull();
  });

  it("结构对齐项目弹窗：默认紧凑壳（680px，可展开 900px）、内联大标题、属性胶囊行、footer 右对齐", () => {
    render();

    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog.className).toContain("sm:max-w-[680px]");
    expect(
      document.body.querySelector('[data-testid="task-dialog-expand-toggle"]'),
    ).not.toBeNull();

    const title = document.body.querySelector<HTMLInputElement>(
      '[data-testid="task-title-input"]',
    )!;
    expect(title.className).toContain("text-[22px]");
    expect(title.closest("label")).toBeNull();

    for (const id of [
      "task-priority-select",
      "task-project-select",
      "task-tag-picker-trigger",
      "task-more-props",
    ]) {
      expect(document.body.querySelector(`[data-testid="${id}"]`), id).not.toBeNull();
    }

    const submit = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="task-create-submit-button"]',
    )!;
    const footer = submit.closest("div")!;
    expect(footer.className).toContain("justify-end");
  });

  it("起止日期可从更多菜单展开到属性胶囊行，与 AttrPill 同风格", () => {
    render();

    openMenu("task-more-props");
    click("task-more-start-date");
    openMenu("task-more-props");
    click("task-more-due-date");

    const row = document.body.querySelector(
      '[data-testid="task-project-select"]',
    )!.parentElement!;
    for (const id of ["task-start-date-input", "task-due-date-input"]) {
      expect(row.querySelector(`[data-testid="${id}"]`), id).not.toBeNull();
    }

    const startLabel = document.body.querySelector<HTMLLabelElement>(
      'label[for="personal-task-start-date"]',
    )!;
    expect(startLabel, "date field lost its label").not.toBeNull();
    expect(startLabel.className).toContain("rounded-full");

    expect(document.body.querySelector(".grid-cols-2")).toBeNull();
  });
});

