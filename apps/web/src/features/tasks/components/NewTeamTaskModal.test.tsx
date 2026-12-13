/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppLocale } from "@open-doing/core/i18n/config";
import zh from "@/i18n/messages/zh.json";

import { listTeamProjectMilestonesAction } from "@/features/projects/actions";

vi.mock("@/features/projects/actions", () => ({
  listTeamProjectMilestonesAction: vi.fn(),
}));
vi.mock("../actions", () => ({
  createTeamTaskAction: vi.fn(),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

import { NewTeamTaskModal } from "./NewTeamTaskModal";

/** 空标签池时标签选择区仍渲染（入口常显，空态由选择器承担）。 */
describe("NewTeamTaskModal 空标签池", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    vi.mocked(listTeamProjectMilestonesAction).mockResolvedValue({
      ok: true,
      data: [],
    } as never);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.resetAllMocks();
  });

  function render() {
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <NewTeamTaskModal
            open
            teamId="team-1"
            projects={[{ id: "p1", name: "Proj" }]}
            defaultProjectId="p1"
            members={[{ id: "u1", name: "A" }]}
            defaultAssigneeId="u1"
            onSuccess={() => {}}
            onCancel={() => {}}
            tagPool={[]}
          />
        </NextIntlClientProvider>,
      );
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

  it("空里程碑选项：里程碑下拉仍渲染，展开只有「无里程碑」", () => {
    render();

    const select = document.querySelector('[data-testid="task-milestone-select"]');
    expect(select, "milestone select hidden with empty options").not.toBeNull();

    act(() => {
      select!.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }),
      );
    });
    const items = document.body.querySelectorAll(
      '[data-testid^="task-milestone-option-"]',
    );
    expect(items).toHaveLength(1);
    expect(items[0].textContent).toContain(zh.tasks.milestoneNone);
  });

  it("结构对齐项目弹窗：900px 壳、内联大标题、属性胶囊行、footer 右对齐", () => {
    render();

    const dialog = document.body.querySelector('[role="dialog"]')!;
    expect(dialog.className).toContain("sm:max-w-[900px]");

    const title = document.body.querySelector<HTMLInputElement>(
      '[data-testid="task-title-input"]',
    )!;
    expect(title.className).toContain("text-[22px]");
    expect(title.closest("label")).toBeNull();

    for (const id of [
      "task-project-select",
      "task-assignee-select",
      "task-priority-select",
      "task-milestone-select",
      "task-tag-picker-trigger",
      "task-start-date-input",
      "task-due-date-input",
    ]) {
      expect(document.body.querySelector(`[data-testid="${id}"]`), id).not.toBeNull();
    }

    const submit = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="task-create-submit-button"]',
    )!;
    const footer = submit.closest("div")!;
    expect(footer.className).toContain("justify-end");
    expect(footer.className).toContain("mt-4");

    // 责任人胶囊值镜像旧 Select 的 memberSelf 语义（默认责任人显示「（我）」）。
    const assigneePill = document.body.querySelector(
      '[data-testid="task-assignee-select"]',
    )!;
    expect(assigneePill.textContent).toContain("（我）");
  });

  it("起止日期并入属性胶囊行，与 AttrPill 同风格", () => {
    render();

    const row = document.body.querySelector(
      '[data-testid="task-project-select"]',
    )!.parentElement!;
    for (const id of ["task-start-date-input", "task-due-date-input"]) {
      expect(row.querySelector(`[data-testid="${id}"]`), id).not.toBeNull();
    }

    const startLabel = document.body.querySelector<HTMLLabelElement>(
      'label[for="team-task-start-date"]',
    )!;
    expect(startLabel, "date field lost its label").not.toBeNull();
    expect(startLabel.className).toContain("rounded-full");

    expect(document.body.querySelector(".grid-cols-2")).toBeNull();
  });
});

