/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import zh from "@/i18n/messages/zh.json";

import type {
  TaskDetailModel,
  TaskDetailPermissions,
  TaskDetailViewActions,
} from "@open-doing/types";

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}));

const { TaskDetailView } = await import("./TaskDetailView");

const task: TaskDetailModel = {
  id: "11111111-1111-1111-1111-111111111111",
  projectId: "22222222-2222-2222-2222-222222222222",
  spaceType: "team",
  title: "整理项目里程碑",
  status: "todo",
  priority: "medium",
  assigneeId: "33333333-3333-3333-3333-333333333333",
  assigneeName: "owner_smoke",
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-01T00:00:00.000Z",
  projectName: "官网改版",
  progress: 0,
  subtasks: [],
  comments: [],
  creatorName: "owner_smoke",
};

const editable: TaskDetailPermissions = {
  canEdit: true,
  canDelete: true,
  canAssign: true,
};

const projectOptions = [
  { id: "22222222-2222-2222-2222-222222222222", name: "官网改版", slug: "website" },
  { id: "55555555-5555-5555-5555-555555555555", name: "移动 App", slug: "mobile-app" },
];

describe("EditTaskModal 项目字段", () => {
  let container: HTMLDivElement;
  let root: Root;
  let updateTask: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    updateTask = vi.fn().mockResolvedValue(undefined);
    // WHY: jsdom 无指针捕获 API，Radix Select 打开时同步调用。
    window.HTMLElement.prototype.hasPointerCapture = vi.fn();
    window.HTMLElement.prototype.setPointerCapture = vi.fn();
    window.HTMLElement.prototype.releasePointerCapture = vi.fn();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.resetAllMocks();
  });

  function renderDetail(options: {
    space?: "personal" | "team";
    withProjectOptions?: boolean;
  } = {}): void {
    const onAction: TaskDetailViewActions = {
      toggleSubtask: async () => {},
      updateStatus: async () => {},
      updateTask: updateTask as unknown as TaskDetailViewActions["updateTask"],
      deleteTask: async () => {},
      addComment: async () => {},
      deleteComment: async () => {},
      addSubtask: async () => {},
      removeSubtask: async () => {},
    };
    act(() => {
      root.render(
        <NextIntlClientProvider locale="zh" messages={zh}>
          <TaskDetailView
            task={task}
            space={options.space ?? "team"}
            permissions={editable}
            onAction={onAction}
            currentUserId="44444444-4444-4444-4444-444444444444"
            projectOptions={
              options.withProjectOptions === false ? undefined : projectOptions
            }
          />
        </NextIntlClientProvider>,
      );
    });
  }

  function openModal(): void {
    const openButton = document.querySelector<HTMLButtonElement>(
      '[data-testid="task-edit-open"]',
    );
    if (!openButton) throw new Error("missing task-edit-open");
    act(() => {
      openButton.click();
    });
  }

  function dialogText(): string {
    return document.body.querySelector('[role="dialog"]')?.textContent ?? "";
  }

  it("传 projectOptions 时渲染项目字段，提交携带当前 projectId", async () => {
    renderDetail();
    openModal();

    expect(dialogText()).toContain(zh.tasks.projectLabel);

    const save = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="task-edit-save"]',
    );
    if (!save) throw new Error("missing task-edit-save");
    await act(async () => {
      save.click();
    });

    expect(updateTask).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: task.projectId }),
    );
  });

  it("未传 projectOptions 不渲染项目字段", () => {
    renderDetail({ withProjectOptions: false });
    openModal();

    expect(dialogText()).not.toContain(zh.tasks.projectLabel);
  });

  it("个人态渲染「不属于项目」空选项", () => {
    renderDetail({ space: "personal" });
    openModal();

    const trigger = document.querySelector<HTMLButtonElement>(
      '[data-testid="edit-task-project-select"]',
    );
    if (!trigger) throw new Error("missing edit-task-project-select");
    act(() => {
      trigger.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }),
      );
    });

    expect(document.body.textContent).toContain(zh.tasks.noProjectOption);
  });
});
