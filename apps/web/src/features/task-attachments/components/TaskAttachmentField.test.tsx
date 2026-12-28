// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import zh from "@/i18n/messages/zh.json";
import { TaskAttachmentField, type TaskAttachmentFieldProps } from "./TaskAttachmentField";

class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
globalThis.ResizeObserver = globalThis.ResizeObserver ?? (ResizeObserverStub as never);
(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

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
  vi.clearAllMocks();
});

function render(props: Partial<TaskAttachmentFieldProps> = {}) {
  const merged: TaskAttachmentFieldProps = {
    existing: [],
    drafts: [],
    onSelectFiles: vi.fn(),
    onRemoveDraft: vi.fn(),
    onRetryDraft: vi.fn(),
    onMarkExistingForDelete: vi.fn(),
    onUndoExistingDelete: vi.fn(),
    ...props,
  };
  act(() => {
    root.render(
      <NextIntlClientProvider locale="zh" messages={zh}>
        <TaskAttachmentField {...merged} />
      </NextIntlClientProvider>,
    );
  });
  return merged;
}

function click(element: Element | null) {
  if (!element) throw new Error("missing element");
  act(() => element.dispatchEvent(new MouseEvent("click", { bubbles: true })));
}

describe("TaskAttachmentField", () => {
  it("opens the file picker and accepts multiple whitelisted files", () => {
    render();
    const input = document.body.querySelector<HTMLInputElement>('input[type="file"]');
    expect(input).not.toBeNull();
    expect(input?.multiple).toBe(true);
    expect(input?.accept).toContain(".pdf");
    expect(input?.accept).toContain(".zip");

    const clickSpy = vi.spyOn(input!, "click").mockImplementation(() => {});
    click(document.body.querySelector('[data-testid="task-attachment-pick"]'));
    expect(clickSpy).toHaveBeenCalledOnce();
  });

  it("renders the attach trigger as a compact icon-only button", () => {
    render();
    const pick = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="task-attachment-pick"]',
    );
    expect(pick).not.toBeNull();
    expect(pick?.tagName).toBe("BUTTON");
    expect(pick?.textContent?.trim()).toBe("");
    expect(pick?.getAttribute("aria-label")).toBe(zh.taskAttachments.add);
    expect(pick?.className).toContain("rounded-full");
    expect(pick?.className).toContain("size-8");
    expect(pick?.querySelector("svg")).not.toBeNull();
    expect(document.body.textContent).not.toContain(zh.taskAttachments.dropzone);
  });

  it("renders existing attachments and marks pending deletion with undo", () => {
    const onMark = vi.fn();
    const onUndo = vi.fn();
    render({
      existing: [
        {
          id: "a1",
          taskId: "t1",
          uploaderId: "u1",
          uploaderName: "林夏",
          fileName: "需求 文档.pdf",
          mimeType: "application/pdf",
          sizeBytes: 2048,
          createdAt: "2026-12-26T00:00:00.000Z",
          canDelete: true,
          pendingDelete: false,
        },
        {
          id: "a2",
          taskId: "t1",
          uploaderId: "u1",
          uploaderName: "林夏",
          fileName: "old.zip",
          mimeType: "application/zip",
          sizeBytes: 10,
          createdAt: "2026-12-26T00:00:00.000Z",
          canDelete: true,
          pendingDelete: true,
        },
      ],
      onMarkExistingForDelete: onMark,
      onUndoExistingDelete: onUndo,
    });

    expect(document.body.textContent).toContain("需求 文档.pdf");
    expect(document.body.textContent).toContain("2.0 KB");
    const download = document.body.querySelector<HTMLAnchorElement>('a[href="/api/task-attachments/a1/download"]');
    expect(download).not.toBeNull();
    expect(download?.getAttribute("download")).toBe("需求 文档.pdf");

    click(document.body.querySelector('[data-testid="task-attachment-delete-a1"]'));
    expect(onMark).toHaveBeenCalledWith("a1");

    click(document.body.querySelector('[data-testid="task-attachment-undo-a2"]'));
    expect(onUndo).toHaveBeenCalledWith("a2");
  });

  it("renders draft progress, errors, retry and remove actions", () => {
    const onRetry = vi.fn();
    const onRemove = vi.fn();
    render({
      drafts: [
        {
          clientId: "d1",
          file: new File(["12345"], "long-name.png"),
          status: "uploading",
          progress: 42,
        },
        {
          clientId: "d2",
          file: new File(["x"], "blocked.exe"),
          status: "error",
          progress: 0,
          error: "不支持的文件类型",
        },
      ],
      onRetryDraft: onRetry,
      onRemoveDraft: onRemove,
    });

    expect(document.body.textContent).toContain("long-name.png");
    expect(document.body.querySelector('[role="progressbar"]')?.getAttribute("aria-valuenow")).toBe("42");
    expect(document.body.textContent).toContain("不支持的文件类型");

    click(document.body.querySelector('[data-testid="task-attachment-retry-d2"]'));
    expect(onRetry).toHaveBeenCalledWith("d2");
    click(document.body.querySelector('[data-testid="task-attachment-remove-d2"]'));
    expect(onRemove).toHaveBeenCalledWith("d2");
  });

  it("supports drag and drop as an alternative input path", () => {
    const onSelect = vi.fn();
    render({ onSelectFiles: onSelect });
    const zone = document.body.querySelector('[data-testid="task-attachment-dropzone"]')!;
    const file = new File(["x"], "dropped.txt");

    act(() => {
      zone.dispatchEvent(new Event("dragover", { bubbles: true, cancelable: true }));
    });
    act(() => {
      const event = new Event("drop", { bubbles: true, cancelable: true });
      Object.defineProperty(event, "dataTransfer", {
        value: { files: [file], types: ["Files"] },
      });
      zone.dispatchEvent(event);
    });

    expect(onSelect).toHaveBeenCalledWith([file]);
  });
});
