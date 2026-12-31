/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type {
  TaskAttachmentItem,
  TaskDetailModel,
  TaskDetailPermissions,
} from "@open-doing/types";
import zh from "@/i18n/messages/zh.json";
import type { TaskDetailViewProps } from "./types";

const push = vi.fn();
const refresh = vi.fn();
const deleteTask = vi.fn(async () => {});
const updateTask = vi.fn(async () => {});
const updateStatus = vi.fn(async () => {});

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
  identifier: "TEAM-1",
  id: "11111111-1111-1111-1111-111111111111",
  projectId: "22222222-2222-2222-2222-222222222222",
  workspaceId: "00000000-0000-0000-0000-00000000000a",
  workspaceSlug: "team-a",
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

const attachment: TaskAttachmentItem = {
  id: "55555555-5555-5555-5555-555555555555",
  taskId: task.id,
  uploaderId: "44444444-4444-4444-4444-444444444444",
  uploaderName: "林夏",
  fileName: "需求说明.txt",
  mimeType: "text/plain",
  sizeBytes: 2048,
  createdAt: "2026-12-26T00:00:00.000Z",
  canDelete: true,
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
  document.body.querySelector("[data-app-topbar-context]")?.remove();
});

function render(
  permissions: TaskDetailPermissions,
  overrides: Partial<TaskDetailModel> = {},
  viewProps: Partial<TaskDetailViewProps> = {},
) {
  act(() => {
    root.render(
      <NextIntlClientProvider locale="zh" messages={zh} now={new Date("2026-10-01T00:00:00.000Z")}>
        <TaskDetailView
          task={{ ...task, ...overrides }}
          workspaceId={task.workspaceId}
          permissions={permissions}
          breadcrumbAriaLabel="面包屑"
          breadcrumbItems={[
            { label: "增长突击队" },
            { label: "任务", href: "/space/team-a/tasks" },
            { label: task.title },
          ]}
          onAction={{
            toggleSubtask: async () => {},
            updateStatus,
            updateTask,
            deleteTask,
            addComment: async () => {},
            deleteComment: async () => {},
            addSubtask: async () => {},
            removeSubtask: async () => {},
          }}
          currentUserId="44444444-4444-4444-4444-444444444444"
          assigneeOptions={[{ id: "33333333-3333-3333-3333-333333333333", name: "owner_smoke", email: "owner@example.com" }]}
          onAssign={async () => {}}
          {...viewProps}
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
  it("portals the breadcrumb into the app topbar context slot", () => {
    const topbarContext = document.createElement("div");
    topbarContext.setAttribute("data-app-topbar-context", "");
    document.body.appendChild(topbarContext);

    render(canEdit);

    expect(
      topbarContext.querySelector("nav[aria-label='面包屑']"),
    ).not.toBeNull();
    expect(
      container.querySelector("nav[aria-label='面包屑']"),
    ).toBeNull();
  });

  it("does not render a task-level documents attachment region", () => {
    render(canEdit);

    expect(container.querySelector("[data-testid='detail-documents-slot']")).toBeNull();
    expect(document.body.querySelector("[data-testid='documents-link-open']")).toBeNull();
  });

  it("renders prefetched task attachments as an open content region", () => {
    render(canEdit, {}, { attachments: [attachment] });

    const region = container.querySelector("[data-testid='detail-attachments']");
    expect(region).not.toBeNull();
    expect(region?.textContent).toContain("1 个附件");
    expect(region?.textContent).toContain("需求说明.txt");
    expect(region?.querySelector("a[href='/api/task-attachments/55555555-5555-5555-5555-555555555555/download']")).not.toBeNull();
  });

  it("renders an empty attachment region with a direct upload target", () => {
    render(canEdit, {}, { attachments: [] });

    const region = container.querySelector("[data-testid='detail-attachments']");
    expect(region).not.toBeNull();
    expect(
      region?.querySelector("[data-testid='detail-attachment-upload']"),
    ).not.toBeNull();
  });

  it("passes existing attachments and task id into the edit dialog", () => {
    render(canEdit, {}, { attachments: [attachment] });

    click(document.body.querySelector("[data-testid='task-edit-open']")!);

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog?.textContent).toContain("需求说明.txt");
    expect(dialog?.querySelector("[data-testid='task-attachment-dropzone']")).not.toBeNull();
  });

  it("confirms attachment deletion through the optional detail callback", async () => {
    const onDeleteAttachment = vi.fn(async () => ({ ok: true as const, data: undefined }));
    render(canEdit, {}, { attachments: [attachment], onDeleteAttachment });

    click(document.body.querySelector("[data-testid='task-attachment-list-delete-55555555-5555-5555-5555-555555555555']")!);
    const confirm = document.body.querySelector<HTMLButtonElement>("[data-testid='task-attachment-confirm-delete']");
    expect(confirm).not.toBeNull();

    await act(async () => {
      confirm!.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
      await Promise.resolve();
    });

    expect(onDeleteAttachment).toHaveBeenCalledWith(attachment.id);
  });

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

  it("uses the status pill as the single accessible status menu trigger", async () => {
    render(canEdit);

    const trigger = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="detail-status-menu"]',
    );
    expect(trigger).not.toBeNull();
    expect(trigger?.textContent).toContain("未开始");
    expect(trigger?.getAttribute("aria-haspopup")).toBe("menu");
    expect(trigger?.getAttribute("aria-label")).toContain("更改");

    pointerDown(trigger!);
    click(trigger!);
    const inProgress = menuItem("进行中");
    expect(inProgress).not.toBeNull();

    click(inProgress!);
    await flushAct();

    expect(updateStatus).toHaveBeenCalledWith("in_progress");
  });

  it("does not render the status menu trigger for read-only users", () => {
    render(readOnly);

    expect(document.body.querySelector('[data-testid="detail-status-menu"]')).toBeNull();
  });

  async function flushAct(): Promise<void> {
    await act(async () => {
      await Promise.resolve();
    });
  }

  function titleView(): HTMLButtonElement {
    return document.body.querySelector<HTMLButtonElement>('[data-testid="task-title-inline"]')!;
  }

  function descriptionView(): HTMLButtonElement {
    return document.body.querySelector<HTMLButtonElement>('[data-testid="task-description-inline"]')!;
  }

  function activeTextarea(testId: string): HTMLTextAreaElement {
    return document.body.querySelector<HTMLTextAreaElement>(`[data-testid="${testId}-input"]`)!;
  }

  function setTextareaValue(textarea: HTMLTextAreaElement, value: string): void {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")?.set;
    act(() => {
      setter?.call(textarea, value);
      textarea.dispatchEvent(new Event("input", { bubbles: true }));
    });
  }

  function pressKey(textarea: HTMLTextAreaElement, init: KeyboardEventInit): void {
    act(() => {
      textarea.dispatchEvent(new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }));
    });
  }

  it("keeps title and description editors on the same typographic baseline", () => {
    render(canEdit, { description: "原始描述" });

    const titleButton = titleView();
    expect(titleButton.className).toContain("text-[30px]");
    expect(titleButton.className).toContain("leading-[1.15]");
    expect(titleButton.className).toContain("w-fit");
    expect(titleButton.className).toContain("-mx-2");
    expect(titleButton.className).toContain("px-2");

    click(titleButton);
    const titleInput = activeTextarea("task-title-inline");
    expect(titleInput.className).toContain("text-[30px]");
    expect(titleInput.className).toContain("-mx-2");
    expect(titleInput.className).toContain("px-2");
    expect(titleInput.className).toContain("[field-sizing:content]");
    expect(titleInput.className).toContain("md:text-[30px]");
    expect(titleInput.className).toContain("leading-[1.15]");
    expect(titleInput.className).toContain("min-h-0");
    expect(titleInput.className).toContain("p-0");
    expect(titleInput.className).toContain("border-0");
    expect(titleInput.className).toContain("resize-none");

    pressKey(titleInput, { key: "Escape" });

    click(descriptionView());
    const descriptionInput = activeTextarea("task-description-inline");
    expect(descriptionInput.className).toContain("text-[15px]");
    expect(descriptionInput.className).toContain("md:text-[15px]");
    expect(descriptionInput.className).toContain("leading-[1.75]");
    expect(descriptionInput.className).toContain("min-h-0");
    expect(descriptionInput.className).toContain("p-0");
  });

  it("saves title with Enter through the existing updateTask action", async () => {
    render(canEdit);
    expect(titleView()).toBeTruthy();

    click(titleView());
    const input = activeTextarea("task-title-inline");
    expect(input.value).toBe(task.title);

    setTextareaValue(input, "整理项目里程碑（修订）");
    pressKey(input, { key: "Enter" });
    await flushAct();

    expect(updateTask).toHaveBeenCalledWith({ title: "整理项目里程碑（修订）" });
    expect(document.body.querySelector('[data-testid="task-title-inline-input"]')).toBeNull();
    expect(titleView().textContent).toContain("整理项目里程碑（修订）");
  });

  it("saves description with Cmd/Ctrl+Enter and cancels with Escape", async () => {
    render(canEdit, { description: "原始描述" });

    click(descriptionView());
    const input = activeTextarea("task-description-inline");
    setTextareaValue(input, "新的文档式描述");
    pressKey(input, { key: "Enter", metaKey: true });
    await flushAct();

    expect(updateTask).toHaveBeenCalledWith({ description: "新的文档式描述" });
    expect(document.body.querySelector('[data-testid="task-description-inline-input"]')).toBeNull();

    click(descriptionView());
    const reopened = activeTextarea("task-description-inline");
    setTextareaValue(reopened, "不应保存的内容");
    pressKey(reopened, { key: "Escape" });
    await flushAct();

    expect(updateTask).not.toHaveBeenCalledWith({ description: "不应保存的内容" });
    expect(document.body.querySelector('[data-testid="task-description-inline-input"]')).toBeNull();
    expect(descriptionView().textContent).toContain("新的文档式描述");
  });

  it("does not save Enter while an IME is composing", async () => {
    render(canEdit);
    click(titleView());
    const input = activeTextarea("task-title-inline");
    setTextareaValue(input, "组词中的标题");
    pressKey(input, { key: "Enter", isComposing: true });
    await flushAct();

    expect(updateTask).not.toHaveBeenCalledWith({ title: "组词中的标题" });
    expect(document.body.querySelector('[data-testid="task-title-inline-input"]')).not.toBeNull();
  });

  it("edits an empty start date inline through the existing updateTask action", async () => {
    render(canEdit);

    const setStartDate = Array.from(document.body.querySelectorAll<HTMLButtonElement>("button")).find(
      (button) => button.textContent?.includes("设置日期"),
    );
    expect(setStartDate).toBeTruthy();

    click(setStartDate!);
    const input = document.body.querySelector<HTMLInputElement>('[data-testid="detail-start-date"]');
    expect(input).toBeTruthy();

    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    act(() => {
      setter?.call(input!, "2026-12-25");
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await flushAct();

    expect(updateTask).toHaveBeenCalledWith({ startDate: "2026-12-25" });
  });

  it("rolls back an inline date change when the existing action fails", async () => {
    updateTask.mockRejectedValueOnce(new Error("network failed"));
    render(canEdit, { dueDate: "2026-10-31" });

    const input = document.body.querySelector<HTMLInputElement>('[data-testid="detail-due-date"]');
    expect(input).toBeTruthy();

    const setter = Object.getOwnPropertyDescriptor(window.HTMLInputElement.prototype, "value")?.set;
    act(() => {
      setter?.call(input!, "2026-12-25");
      input!.dispatchEvent(new Event("input", { bubbles: true }));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    expect(updateTask).toHaveBeenCalledWith({ dueDate: "2026-12-25" });
    const reverted = document.body.querySelector<HTMLInputElement>('[data-testid="detail-due-date"]');
    expect(reverted?.value).toBe("2026-10-31");
  });

  it("does not insert a line break into the single-line title on Shift+Enter", async () => {
    render(canEdit);
    click(titleView());
    const input = activeTextarea("task-title-inline");
    setTextareaValue(input, "单行标题");
    pressKey(input, { key: "Enter", shiftKey: true });
    await flushAct();

    expect(updateTask).toHaveBeenCalledWith({ title: "单行标题" });
    expect(document.body.querySelector('[data-testid="task-title-inline-input"]')).toBeNull();
  });

  it("renders inline title and description as read-only content without edit controls", () => {
    render(readOnly, { description: "只读描述" });

    expect(document.body.querySelector('[data-testid="task-title-inline"]')?.tagName).toBe("DIV");
    expect(document.body.querySelector('[data-testid="task-description-inline"]')?.tagName).toBe("DIV");
    expect(document.body.querySelector('[data-testid="task-title-inline-input"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="task-description-inline-input"]')).toBeNull();
  });

  it("renders the top breadcrumb with the task as current page", () => {
    render(canEdit);

    const breadcrumb = document.body.querySelector("nav[aria-label='面包屑']");
    expect(breadcrumb).toBeTruthy();
    expect(breadcrumb?.querySelector("a[href='/space/team-a/tasks']")?.textContent).toBe("任务");
    expect(breadcrumb?.querySelector("strong[aria-current='page']")?.textContent).toBe(task.title);
    expect(document.body.querySelector("a.mb-6.inline-block")).toBeNull();
  });

  it("keeps the unassigned assignee trigger and placeholder on one baseline", () => {
    render(canEdit, { assigneeId: null });

    const assigneeSelect = document.body.querySelector<HTMLButtonElement>(
      "[data-testid='detail-assignee-select']",
    );
    expect(assigneeSelect).not.toBeNull();
    expect(assigneeSelect?.textContent).toContain("未指派");

    const stackedControl = assigneeSelect?.parentElement;
    expect(stackedControl?.className).toContain("w-full");
    expect(stackedControl?.className).toContain("min-w-0");
  });

  it("uses one value baseline for padded property controls", () => {
    render(canEdit);

    const aside = document.body.querySelector("aside")!;
    const statusMenu = document.body.querySelector<HTMLButtonElement>("[data-testid='detail-status-menu']");
    const prioritySelect = document.body.querySelector<HTMLButtonElement>("[data-testid='detail-priority-select']");
    const startDateButton = Array.from(aside.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("设置日期"),
    );

    expect(statusMenu?.className).toContain("-ml-2");
    expect(statusMenu?.className).toContain("px-2");
    expect(prioritySelect?.className).toContain("-ml-2");
    expect(prioritySelect?.className).toContain("px-2");
    expect(startDateButton?.className).toContain("-ml-2");
    expect(startDateButton?.className).toContain("px-2");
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
