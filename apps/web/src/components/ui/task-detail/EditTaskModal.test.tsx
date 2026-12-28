/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi, type Mock } from "vitest";

import { OD_MS } from "@/components/ui/overlay-motion";
import type { ActionResult } from "@/features/auth/actions";
import type { TaskFormSubmitValues } from "@/features/tasks/components/TaskFormDialog";
import zh from "@/i18n/messages/zh.json";

import type {
  Tag,
  TaskDetailModel,
  TaskDetailPermissions,
  TaskDetailViewActions,
} from "@open-doing/types";

const { toastErrorMock } = vi.hoisted(() => ({
  toastErrorMock: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn(), replace: vi.fn() }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: toastErrorMock },
}));

const { TaskDetailView } = await import("./TaskDetailView");

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
globalThis.ResizeObserver = globalThis.ResizeObserver ?? (ResizeObserverStub as never);

const tag: Tag = {
  id: "66666666-6666-6666-6666-666666666666",
  teamId: "77777777-7777-7777-7777-777777777777",
  ownerId: null,
  name: "后端",
  color: "purple",
  type: "task",
  createdAt: "",
  updatedAt: "",
};

const task: TaskDetailModel = {
  id: "11111111-1111-1111-1111-111111111111",
  projectId: "22222222-2222-2222-2222-222222222222",
  spaceType: "team",
  title: "整理项目里程碑",
  description: "梳理里程碑范围",
  status: "todo",
  milestoneId: "88888888-8888-8888-8888-888888888888",
  priority: "high",
  assigneeId: "33333333-3333-3333-3333-333333333333",
  assigneeName: "乙",
  startDate: "2026-10-02",
  dueDate: "2026-10-09",
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-01T00:00:00.000Z",
  projectName: "官网改版",
  progress: 0,
  subtasks: [],
  comments: [],
  creatorName: "owner_smoke",
  tags: [tag],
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

const assigneeOptions = [
  { id: "99999999-9999-9999-9999-999999999999", name: "甲" },
  { id: "33333333-3333-3333-3333-333333333333", name: "乙", email: "b@example.com" },
];

const milestoneOptionsByProject = {
  "22222222-2222-2222-2222-222222222222": [
    { id: "88888888-8888-8888-8888-888888888888", name: "里程碑一" },
  ],
};

describe("编辑任务弹窗", () => {
  let container: HTMLDivElement;
  let root: Root;
  let saveTask: Mock<
    (values: TaskFormSubmitValues) => Promise<ActionResult<unknown>>
  >;

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    saveTask = vi
      .fn<(values: TaskFormSubmitValues) => Promise<ActionResult<unknown>>>()
      .mockResolvedValue({ ok: true, data: null });
    window.HTMLElement.prototype.hasPointerCapture = vi.fn();
    window.HTMLElement.prototype.setPointerCapture = vi.fn();
    window.HTMLElement.prototype.releasePointerCapture = vi.fn();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.resetAllMocks();
  });

  function renderDetail(space: "personal" | "team" = "team"): void {
    const onAction: TaskDetailViewActions = {
      toggleSubtask: async () => {},
      updateStatus: async () => {},
      updateTask: vi.fn().mockResolvedValue(undefined),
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
            task={space === "personal" ? { ...task, spaceType: "personal" } : task}
            space={space}
            teamId="77777777-7777-7777-7777-777777777777"
            permissions={editable}
            onAction={onAction}
            onSaveTask={saveTask}
            currentUserId="44444444-4444-4444-4444-444444444444"
            projectOptions={projectOptions}
            assigneeOptions={assigneeOptions}
            tagPool={[tag]}
            milestoneOptionsByProject={milestoneOptionsByProject}
          />
        </NextIntlClientProvider>,
      );
    });
  }

  function openModal(): void {
    const openButton = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="task-edit-open"]',
    );
    if (!openButton) throw new Error("missing task-edit-open");
    act(() => {
      openButton.click();
    });
  }

  function find<T extends Element>(selector: string): T | null {
    return document.body.querySelector<T>(selector);
  }

  async function submit(): Promise<void> {
    const save = find<HTMLButtonElement>('[data-testid="task-edit-save"]');
    if (!save) throw new Error("missing task-edit-save");
    await act(async () => {
      save.click();
    });
    await act(async () => {
      await Promise.resolve();
    });
  }

  it("编辑弹窗默认紧凑壳（可展开 900px）、含项目/里程碑/责任人/优先级/标签/起止/描述字段并预填 task 当前值", () => {
    renderDetail();
    openModal();

    const dialog = find<HTMLElement>('[role="dialog"]');
    if (!dialog) throw new Error("missing dialog");
    expect(dialog.className).toContain("sm:max-w-[680px]");
    expect(dialog.textContent).toContain(zh.tasks.editTask);

    expect(find<HTMLInputElement>('[data-testid="task-edit-title"]')?.value).toBe(
      task.title,
    );
    expect(
      find('[data-testid="task-project-select"]')?.textContent,
    ).toContain("官网改版");
    expect(
      find('[data-testid="task-milestone-select"]')?.textContent,
    ).toContain("里程碑一");
    expect(
      find('[data-testid="task-assignee-select"]')?.textContent,
    ).toContain("乙");
    expect(
      find('[data-testid="task-priority-select"]')?.textContent,
    ).toContain(zh.tasks.priorityHigh);
    expect(
      find('[data-testid="task-tag-picker-trigger"]')?.textContent,
    ).toContain(tag.name);
    expect(
      find<HTMLInputElement>('[data-testid="task-start-date-input"]')?.value,
    ).toBe(task.startDate);
    expect(
      find<HTMLInputElement>('[data-testid="task-due-date-input"]')?.value,
    ).toBe(task.dueDate);
    expect(find<HTMLTextAreaElement>('[role="dialog"] textarea')?.value).toBe(
      task.description,
    );
  });

  it("提交全部字段到 saveTask；成功后关闭弹窗", async () => {
    renderDetail();
    openModal();
    await submit();

    expect(saveTask).toHaveBeenCalledTimes(1);
    expect(saveTask).toHaveBeenCalledWith({
      title: task.title,
      projectId: task.projectId,
      milestoneId: task.milestoneId,
      assigneeId: task.assigneeId,
      priority: task.priority,
      tagIds: [tag.id],
      startDate: task.startDate,
      dueDate: task.dueDate,
      description: task.description,
    });

    act(() => {
      vi.advanceTimersByTime(OD_MS.modalOut + 50);
    });
    expect(find('[data-slot="dialog-content"]')).toBeNull();
  });

  it("saveTask 返回字段错误：错误内联显示、弹窗保持打开、不出现 toast", async () => {
    saveTask.mockResolvedValue({
      ok: false,
      errors: {
        title: "标题校验失败",
        description: "描述校验失败",
        form: "整体失败",
      },
    });
    renderDetail();
    openModal();
    await submit();

    const dialog = find<HTMLElement>('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain("标题校验失败");
    expect(dialog!.textContent).toContain("描述校验失败");
    expect(dialog!.textContent).toContain("整体失败");
    expect(find('[role="alert"]')?.textContent).toContain("整体失败");
    expect(toastErrorMock).not.toHaveBeenCalled();
  });
});
