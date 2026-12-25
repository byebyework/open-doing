/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TaskDetailModel, TaskDetailPermissions } from "@open-doing/types";
import zh from "@/i18n/messages/zh.json";

const push = vi.fn();
const refresh = vi.fn();
const deleteTask = vi.fn(async () => {});

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, refresh }),
}));

const { TaskDetailView } = await import("./TaskDetailView");

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
globalThis.ResizeObserver = globalThis.ResizeObserver ?? (ResizeObserverStub as never);
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const task: TaskDetailModel = {
  id: "11111111-1111-1111-1111-111111111111",
  projectId: "22222222-2222-2222-2222-222222222222",
  spaceType: "team",
  title: "整理项目里程碑",
  status: "todo",
  priority: "medium",
  assigneeId: "33333333-3333-3333-3333-333333333333",
  assigneeName: "owner_smoke",
  assigneeEmail: "owner@example.com",
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-01T00:00:00.000Z",
  projectName: "一个非常长的项目名称用于验证属性区域可以收缩和换行而不会撑破布局",
  progress: 0,
  subtasks: [],
  comments: [],
  creatorName: "owner_smoke",
};

const canEdit: TaskDetailPermissions = {
  canEdit: true,
  canDelete: true,
  canAssign: true,
};

const readOnly: TaskDetailPermissions = {
  canEdit: false,
  canDelete: false,
  canAssign: false,
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  vi.clearAllMocks();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function render(permissions: TaskDetailPermissions, overrides: Partial<TaskDetailModel> = {}) {
  act(() => {
    root.render(
      <NextIntlClientProvider locale="zh" messages={zh} now={new Date("2026-10-01T00:00:00.000Z")}>
        <TaskDetailView
          task={{ ...task, ...overrides }}
          space="team"
          permissions={permissions}
          onAction={{
            toggleSubtask: async () => {},
            updateStatus: async () => {},
            updateTask: async () => {},
            deleteTask,
            addComment: async () => {},
            deleteComment: async () => {},
            addSubtask: async () => {},
            removeSubtask: async () => {},
          }}
          currentUserId="44444444-4444-4444-4444-444444444444"
          assigneeOptions={[{ id: "33333333-3333-3333-3333-333333333333", name: "owner_smoke", email: "owner@example.com" }]}
          onAssign={async () => {}}
        />
      </NextIntlClientProvider>,
    );
  });
}

function pointerDown(element: Element): void {
  act(() => {
    element.dispatchEvent(new MouseEvent("pointerdown", { bubbles: true, cancelable: true, button: 0 }));
  });
}

function click(element: Element): void {
  act(() => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
  });
}

function moreButton(): HTMLButtonElement | null {
  return document.body.querySelector<HTMLButtonElement>('button[aria-label="更多操作"]');
}

function menuItem(name: string): HTMLElement | null {
  return Array.from(document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')).find(
    (item) => item.textContent?.includes(name),
  ) ?? null;
}

function dialogButton(name: string): HTMLButtonElement | null {
  return Array.from(document.body.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find(
    (button) => button.textContent?.trim() === name,
  ) ?? null;
}

describe("TaskDetailView frameless actions", () => {
  it("opens delete confirmation from the more menu and cancels without deleting", () => {
    render(canEdit);

    const trigger = moreButton();
    expect(trigger).not.toBeNull();
    pointerDown(trigger!);

    const deleteItem = menuItem("删除任务");
    expect(deleteItem).not.toBeNull();
    click(deleteItem!);

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("删除任务");
    const cancel = dialogButton("取消");
    expect(cancel).not.toBeNull();
    click(cancel!);

    expect(deleteTask).not.toHaveBeenCalled();
  });

  it("confirms deletion through the retained modal", async () => {
    render(canEdit);

    pointerDown(moreButton()!);
    click(menuItem("删除任务")!);

    const confirm = dialogButton("删除");
    expect(confirm).not.toBeNull();
    await act(async () => {
      confirm!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
      await Promise.resolve();
    });

    expect(deleteTask).toHaveBeenCalledTimes(1);
  });

  it("hides edit, status, and more actions for read-only users", () => {
    render(readOnly);

    expect(moreButton()).toBeNull();
    expect(document.body.querySelector('[data-testid="task-edit-open"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="task-status-toggle"]')).toBeNull();
  });

  it("keeps comments in the left content flow with the property rail spanning rows", () => {
    render(canEdit);

    const aside = document.body.querySelector("aside");
    const comments = document.body.querySelector("section[aria-labelledby='task-comments-heading']");
    const heading = document.getElementById("task-comments-heading");

    expect(aside?.className).toContain("min-[1180px]:row-span-2");
    expect(aside?.className).toContain("min-[1180px]:self-start");
    expect(comments?.className).toContain("min-[1180px]:col-start-1");
    expect(comments?.className).toContain("min-[1180px]:row-start-2");
    expect(heading?.tagName).toBe("H2");
  });

  it("keeps long content in shrinkable containers", () => {
    const projectName = "项".repeat(120);
    const assigneeEmail = "long-email-address-that-should-wrap@example-domain.test";
    render(canEdit, {
      title: "超".repeat(180),
      projectName,
      assigneeEmail,
    });

    const h1 = document.body.querySelector("h1");
    expect(h1?.textContent).toHaveLength(180);
    expect(h1?.className).toContain("min-w-0");

    const projectLink = Array.from(document.body.querySelectorAll("a")).find((link) =>
      link.textContent?.includes(projectName),
    );
    expect(projectLink?.className).toContain("min-w-0");
    expect(projectLink?.className).toContain("break-words");

    const emailNode = Array.from(document.body.querySelectorAll("span,div")).find(
      (node) => node.textContent === assigneeEmail,
    );
    expect(emailNode?.className).toContain("break-all");
    expect(document.body.textContent).toContain(assigneeEmail);
  });
});
