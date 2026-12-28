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

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

import { TaskFormDialog, type TaskFormDialogProps } from "./TaskFormDialog";
import { uploadTaskAttachment } from "@/features/task-attachments/upload-task-attachment";

vi.mock("@/features/task-attachments/upload-task-attachment", () => ({
  uploadTaskAttachment: vi.fn(),
}));

/** Radix Popper 在 layout 阶段无条件 new ResizeObserver（jsdom 未实现）。 */
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
globalThis.ResizeObserver = globalThis.ResizeObserver ?? (ResizeObserverStub as never);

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

const baseProps: TaskFormDialogProps = {
  open: true,
  onOpenChange: () => {},
  mode: "create",
  space: "team",
  teamId: "team-1",
  projects: [
    { id: "p1", name: "项目一" },
    { id: "p2", name: "项目二" },
  ],
  allowNoProject: false,
  defaultProjectId: "p1",
  defaultAssigneeId: "u1",
  members: [
    { id: "u1", name: "甲" },
    { id: "u2", name: "乙" },
  ],
  tagPool: [teamTag],
  milestoneOptionsByProject: {
    p1: [{ id: "m1", name: "里程碑一" }],
    p2: [{ id: "m2", name: "里程碑二" }],
  },
  onSubmit: vi.fn(),
  onSuccess: vi.fn(),
};

describe("TaskFormDialog", () => {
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

  function render(overrides: Partial<TaskFormDialogProps> = {}) {
    const props = { ...baseProps, ...overrides };
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <TaskFormDialog {...props} />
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

  it("表单顺序：标题 → 描述 → 属性 pill 行（新建与编辑一致）", () => {
    for (const mode of ["create", "edit"] as const) {
      render({ mode, initialValues: { title: "标题" } });

      const title = document.body.querySelector('[data-testid="task-title-input"]');
      const description = document.body.querySelector("textarea");
      const project = document.body.querySelector('[data-testid="task-project-select"]');
      expect(title, mode).not.toBeNull();
      expect(description, mode).not.toBeNull();
      expect(project, mode).not.toBeNull();

      expect(
        title!.compareDocumentPosition(description!) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
      expect(
        description!.compareDocumentPosition(project!) & Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();

      act(() => root.unmount());
      root = createRoot(container);
    }
  });

  it("默认紧凑尺寸，点击展开按钮切换为展开态并可收起", () => {
    render();
    const content = () =>
      document.body.querySelector('[data-slot="dialog-content"]');
    const toggle = () =>
      document.body.querySelector<HTMLButtonElement>(
        '[data-testid="task-dialog-expand-toggle"]',
      );

    expect(content()?.className).toContain("sm:max-w-[680px]");
    expect(content()?.className).not.toContain("h-[min(90dvh,880px)]");
    expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
    expect(toggle()?.getAttribute("aria-label")).toBe(zh.tasks.expandDialog);

    click("task-dialog-expand-toggle");

    expect(content()?.className).toContain("sm:max-w-[900px]");
    expect(content()?.className).toContain("h-[min(90dvh,880px)]");
    expect(toggle()?.getAttribute("aria-expanded")).toBe("true");
    expect(toggle()?.getAttribute("aria-label")).toBe(zh.tasks.collapseDialog);

    click("task-dialog-expand-toggle");

    expect(content()?.className).toContain("sm:max-w-[680px]");
    expect(toggle()?.getAttribute("aria-expanded")).toBe("false");
  });

  it("团队形态渲染责任人 pill，个人形态不渲染", () => {
    render();
    expect(
      document.body.querySelector('[data-testid="task-assignee-select"]'),
    ).not.toBeNull();

    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <TaskFormDialog
            {...baseProps}
            space="personal"
            teamId={undefined}
            allowNoProject
            members={[]}
            projects={[{ id: "p1", name: "项目一" }]}
          />
        </NextIntlClientProvider>,
      );
    });
    expect(
      document.body.querySelector('[data-testid="task-assignee-select"]'),
    ).toBeNull();
  });

  it("提交成功回调 onSuccess 一次；退出保持窗口内再次提交被忽略", async () => {
    const onSubmit = vi.fn().mockResolvedValue({ ok: true, data: null });
    const onSuccess = vi.fn();
    render({ initialValues: { title: "已有标题" }, onSubmit, onSuccess });

    await act(async () => {
      click("task-submit-button");
    });

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({
        title: "已有标题",
        projectId: "p1",
        assigneeId: "u1",
        milestoneId: null,
      }),
    );
    expect(onSuccess).toHaveBeenCalledTimes(1);

    // 退出保持窗口：open=false 后内容仍在 DOM，迟到提交必须被忽略。
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <TaskFormDialog
            {...baseProps}
            open={false}
            initialValues={{ title: "已有标题" }}
            onSubmit={onSubmit}
            onSuccess={onSuccess}
          />
        </NextIntlClientProvider>,
      );
    });
    const form = document.body.querySelector<HTMLFormElement>(
      '[role="dialog"] form',
    );
    expect(form).not.toBeNull();
    await act(async () => {
      form!.dispatchEvent(
        new Event("submit", { bubbles: true, cancelable: true }),
      );
    });

    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSuccess).toHaveBeenCalledTimes(1);
  });

  it("Server Action 返回字段错误时错误内联到对应字段且弹窗保持打开", async () => {
    const onSubmit = vi.fn().mockResolvedValue({
      ok: false,
      errors: {
        title: "标题校验失败",
        description: "描述校验失败",
        form: "整体失败",
      },
    });
    render({ initialValues: { title: "标题" }, onSubmit });

    await act(async () => {
      click("task-submit-button");
    });

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain("标题校验失败");
    expect(dialog!.textContent).toContain("描述校验失败");
    expect(dialog!.textContent).toContain("整体失败");
    expect(
      document.body.querySelector('[role="alert"]')?.textContent,
    ).toContain("整体失败");
  });

  it("编辑态初始责任人不属于成员集合时不提交过期 assigneeId", async () => {
    const onSubmit = vi.fn().mockResolvedValue({ ok: true, data: null });
    render({
      mode: "edit",
      initialValues: { title: "已有标题", assigneeId: "gone-user" },
      onSubmit,
    });

    await act(async () => {
      click("task-submit-button");
    });

    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ assigneeId: null }),
    );
  });

  it("切换项目时重置 milestoneId 并回调 onProjectChange", async () => {
    const onSubmit = vi.fn().mockResolvedValue({ ok: true, data: null });
    const onProjectChange = vi.fn();
    render({
      initialValues: { title: "带里程碑", milestoneId: "m1" },
      onSubmit,
      onProjectChange,
    });

    openMenu("task-project-select");
    click("task-project-option-p2");

    expect(onProjectChange).toHaveBeenCalledWith("p2");
    const milestonePill = document.body.querySelector(
      '[data-testid="task-milestone-select"]',
    );
    expect(milestonePill?.textContent).toContain(zh.tasks.milestoneNone);

    await act(async () => {
      click("task-submit-button");
    });
    expect(onSubmit).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: "p2", milestoneId: null }),
    );
  });

  it("低频属性默认收进更多菜单，主 pill 顺序为优先级→责任人→项目→标签", () => {
    render();

    const primaryIds = [
      "task-priority-select",
      "task-assignee-select",
      "task-project-select",
      "task-tag-picker-trigger",
    ];
    const nodes = primaryIds.map((id) =>
      document.body.querySelector(`[data-testid="${id}"]`),
    );
    nodes.forEach((node, index) => {
      expect(node, primaryIds[index]).not.toBeNull();
    });
    for (let index = 1; index < nodes.length; index += 1) {
      expect(
        nodes[index - 1]!.compareDocumentPosition(nodes[index]!) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }

    expect(document.body.querySelector('[data-testid="task-milestone-select"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="task-start-date-input"]')).toBeNull();
    expect(document.body.querySelector('[data-testid="task-due-date-input"]')).toBeNull();

    const more = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="task-more-props"]',
    );
    expect(more).not.toBeNull();
    expect(more?.getAttribute("aria-label")).toBe(zh.tasks.moreProperties);

    openMenu("task-more-props");
    expect(document.body.querySelector('[data-testid="task-more-milestone"]')).not.toBeNull();
    expect(document.body.querySelector('[data-testid="task-more-start-date"]')).not.toBeNull();
    expect(document.body.querySelector('[data-testid="task-more-due-date"]')).not.toBeNull();

    click("task-more-due-date");
    expect(document.body.querySelector('[data-testid="task-due-date-input"]')).not.toBeNull();
    expect(document.body.querySelector('[data-testid="task-start-date-input"]')).toBeNull();

    openMenu("task-more-props");
    expect(document.body.querySelector('[data-testid="task-more-due-date"]')).toBeNull();
    click("task-more-start-date");
    expect(document.body.querySelector('[data-testid="task-start-date-input"]')).not.toBeNull();
  });

  it("展开低频属性后 pill 顺序：主属性在前，里程碑/开始/截止依次在后", () => {
    render();
    openMenu("task-more-props");
    click("task-more-milestone");
    openMenu("task-more-props");
    click("task-more-start-date");
    openMenu("task-more-props");
    click("task-more-due-date");

    const ids = [
      "task-priority-select",
      "task-assignee-select",
      "task-project-select",
      "task-tag-picker-trigger",
      "task-milestone-select",
      "task-start-date-input",
      "task-due-date-input",
    ];
    const nodes = ids.map((id) =>
      document.body.querySelector(`[data-testid="${id}"]`),
    );
    nodes.forEach((node, index) => {
      expect(node, ids[index]).not.toBeNull();
    });
    for (let index = 1; index < nodes.length; index += 1) {
      expect(
        nodes[index - 1]!.compareDocumentPosition(nodes[index]!) &
          Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    }
  });

  it("里程碑选项为空时隐藏里程碑 pill", () => {
    render({ milestoneOptionsByProject: {} });

    expect(
      document.body.querySelector('[data-testid="task-milestone-select"]'),
    ).toBeNull();
  });

  it("编辑态已有里程碑值：选项为空时仍保留里程碑 pill", () => {
    render({
      mode: "edit",
      initialValues: { title: "带里程碑", projectId: "p1", milestoneId: "m1" },
      milestoneOptionsByProject: {},
    });

    expect(
      document.body.querySelector('[data-testid="task-milestone-select"]'),
    ).not.toBeNull();
  });
});


describe("TaskFormDialog attachments orchestration", () => {
  let container: HTMLDivElement;
  let root: Root;
  const uploadMock = vi.mocked(uploadTaskAttachment);

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    uploadMock.mockReset();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.clearAllMocks();
  });

  function renderDialog(overrides: Partial<TaskFormDialogProps> = {}) {
    const props: TaskFormDialogProps = {
      ...baseProps,
      ...overrides,
    };
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <TaskFormDialog {...props} />
        </NextIntlClientProvider>,
      );
    });
    return props;
  }

  async function selectFile(name = "需求.txt") {
    const input = document.body.querySelector<HTMLInputElement>('input[type="file"]')!;
    const file = new File(["hello"], name, { type: "text/plain" });
    Object.defineProperty(input, "files", { value: [file], configurable: true });
    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }

  async function submit() {
    await act(async () => {
      const button = document.body.querySelector<HTMLButtonElement>('[data-testid="task-submit-button"]')!;
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  it("creates the task first and uploads staged files with the returned id", async () => {
    const onSubmit = vi.fn().mockResolvedValue({ ok: true, data: { id: "task-new" } });
    const onSuccess = vi.fn();
    const onAttachmentsCommitted = vi.fn();
    uploadMock.mockResolvedValue({ id: "att-1" } as never);
    renderDialog({
      mode: "create",
      initialValues: { title: "新任务" },
      onSubmit,
      onSuccess,
      onAttachmentsCommitted,
    });

    await selectFile();
    await submit();

    expect(onSubmit).toHaveBeenCalledOnce();
    expect(uploadMock).toHaveBeenCalledWith(expect.objectContaining({ taskId: "task-new" }));
    expect(onAttachmentsCommitted).toHaveBeenCalledOnce();
    expect(onSuccess).toHaveBeenCalledOnce();
  });

  it("keeps the created task when an upload fails and retries only the failed upload", async () => {
    const onSubmit = vi.fn().mockResolvedValue({ ok: true, data: { id: "task-new" } });
    const onSuccess = vi.fn();
    uploadMock
      .mockRejectedValueOnce(new Error("upload failed"))
      .mockResolvedValueOnce({ id: "att-1" } as never);
    renderDialog({ initialValues: { title: "新任务" }, onSubmit, onSuccess });

    await selectFile();
    await submit();

    expect(onSubmit).toHaveBeenCalledOnce();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(document.body.querySelector('[data-testid^="task-attachment-retry-"]')).not.toBeNull();

    await act(async () => {
      document.body
        .querySelector<HTMLButtonElement>('[data-testid^="task-attachment-retry-"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(uploadMock).toHaveBeenCalledTimes(2);
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(onSuccess).toHaveBeenCalledOnce();
  });

  it("defers existing attachment deletion until task update succeeds", async () => {
    const onDeleteAttachment = vi.fn().mockResolvedValue({ ok: true, data: { id: "a1" } });
    const onSubmit = vi.fn().mockResolvedValue({ ok: true, data: null });
    const onSuccess = vi.fn();
    renderDialog({
      mode: "edit",
      initialValues: { title: "编辑任务" },
      attachmentTaskId: "task-existing",
      attachments: [
        {
          id: "a1",
          taskId: "task-existing",
          uploaderId: "u1",
          uploaderName: "林夏",
          fileName: "old.txt",
          mimeType: "text/plain",
          sizeBytes: 10,
          createdAt: "2026-12-26T00:00:00.000Z",
          canDelete: true,
        },
      ],
      onDeleteAttachment,
      onSubmit,
      onSuccess,
    });

    await act(async () => {
      document.body
        .querySelector<HTMLButtonElement>('[data-testid="task-attachment-delete-a1"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    expect(onDeleteAttachment).not.toHaveBeenCalled();

    await submit();
    expect(onSubmit).toHaveBeenCalledOnce();
    expect(onDeleteAttachment).toHaveBeenCalledWith("a1");
    expect(onSuccess).toHaveBeenCalledOnce();
  });

  it("does not sync attachments when task field submission fails", async () => {
    const onDeleteAttachment = vi.fn();
    const onSubmit = vi.fn().mockResolvedValue({ ok: false, errors: { title: "required" } });
    const onSuccess = vi.fn();
    renderDialog({
      mode: "edit",
      initialValues: { title: "编辑任务" },
      attachmentTaskId: "task-existing",
      attachments: [
        {
          id: "a1",
          taskId: "task-existing",
          uploaderId: "u1",
          uploaderName: "林夏",
          fileName: "old.txt",
          mimeType: "text/plain",
          sizeBytes: 10,
          createdAt: "2026-12-26T00:00:00.000Z",
          canDelete: true,
        },
      ],
      onDeleteAttachment,
      onSubmit,
      onSuccess,
    });

    await act(async () => {
      document.body
        .querySelector<HTMLButtonElement>('[data-testid="task-attachment-delete-a1"]')!
        .dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await submit();

    expect(onDeleteAttachment).not.toHaveBeenCalled();
    expect(uploadMock).not.toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });
});
