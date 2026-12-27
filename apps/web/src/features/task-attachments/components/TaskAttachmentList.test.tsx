// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import zh from "@/i18n/messages/zh.json";
import type { TaskAttachmentItem } from "@open-doing/types";
import { uploadTaskAttachment } from "../upload-task-attachment";
import { TaskAttachmentList } from "./TaskAttachmentList";

vi.mock("../upload-task-attachment", () => ({
  uploadTaskAttachment: vi.fn(),
}));

const uploadTaskAttachmentMock = vi.mocked(uploadTaskAttachment);

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
class ResizeObserverStub { observe() {} unobserve() {} disconnect() {} }
globalThis.ResizeObserver = globalThis.ResizeObserver ?? (ResizeObserverStub as never);

let container: HTMLDivElement;
let root: Root;

const attachment: TaskAttachmentItem = {
  id: "a1",
  taskId: "t1",
  uploaderId: "u1",
  uploaderName: "林夏",
  fileName: "设计 稿.png",
  mimeType: "image/png",
  sizeBytes: 2048,
  createdAt: "2026-12-26T00:00:00.000Z",
  canDelete: true,
};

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

function render(props: Partial<Parameters<typeof TaskAttachmentList>[0]> = {}) {
  const onDelete = vi.fn(async () => {});
  act(() => {
    root.render(
      <NextIntlClientProvider locale="zh" messages={zh}>
        <TaskAttachmentList attachments={[attachment]} onDeleteAttachment={onDelete} {...props} />
      </NextIntlClientProvider>,
    );
  });
  return onDelete;
}

function click(element: Element | null) {
  if (!element) throw new Error("missing element");
  act(() => element.dispatchEvent(new MouseEvent("click", { bubbles: true })));
}

describe("TaskAttachmentList", () => {
  it("renders nothing for an empty list without a direct upload target", () => {
    render({ attachments: [], taskId: undefined });
    expect(document.body.querySelector('[data-testid="detail-attachments"]')).toBeNull();
  });

  it("renders a direct upload dropzone when an existing task has no attachments", () => {
    render({ attachments: [], taskId: attachment.taskId });

    const region = document.body.querySelector('[data-testid="detail-attachments"]');
    const upload = document.body.querySelector('[data-testid="detail-attachment-upload"]');
    const input = region?.querySelector<HTMLInputElement>('input[type="file"]');

    expect(region).not.toBeNull();
    expect(upload).not.toBeNull();
    expect(input?.accept).toContain(".txt");
  });

  it("renders a compact upload action when attachments already exist", () => {
    render({ taskId: attachment.taskId });

    const upload = document.body.querySelector('[data-testid="detail-attachment-upload"]');
    expect(upload?.getAttribute("aria-label")).toBe(zh.taskAttachments.upload);
  });

  it("uploads a selected valid file directly and invokes refresh", async () => {
    const onUploaded = vi.fn();
    uploadTaskAttachmentMock.mockResolvedValue(attachment);
    render({ attachments: [], taskId: attachment.taskId, onUploaded });

    const input = document.body.querySelector<HTMLInputElement>(`input[aria-label="${zh.taskAttachments.inputLabel}"]`)!;
    const file = new File(["content"], "note.txt", { type: "text/plain" });
    Object.defineProperty(input, "files", { configurable: true, value: [file] });

    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
    });

    expect(uploadTaskAttachmentMock).toHaveBeenCalledWith(
      expect.objectContaining({ taskId: attachment.taskId, file }),
    );
    expect(onUploaded).toHaveBeenCalledTimes(1);
  });

  it("does not upload a blocked file type and shows the validation error", async () => {
    render({ attachments: [], taskId: attachment.taskId });

    const input = document.body.querySelector<HTMLInputElement>(`input[aria-label="${zh.taskAttachments.inputLabel}"]`)!;
    const file = new File(["blocked"], "blocked.exe", { type: "application/x-msdownload" });
    Object.defineProperty(input, "files", { configurable: true, value: [file] });

    await act(async () => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
      await Promise.resolve();
    });

    expect(uploadTaskAttachmentMock).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain(zh.taskAttachments.typeNotAllowed);
  });

  it("renders attachment metadata and download link", () => {
    render();
    const section = document.body.querySelector('[data-testid="detail-attachments"]')!;
    expect(section.textContent).toContain("设计 稿.png");
    expect(section.textContent).toContain("2.0 KB");
    const link = section.querySelector<HTMLAnchorElement>('a[href="/api/task-attachments/a1/download"]');
    expect(link?.download).toBe("设计 稿.png");
  });

  it("confirms before deleting and calls onDelete", async () => {
    const onDelete = render();
    click(document.body.querySelector('[data-testid="task-attachment-list-delete-a1"]'));

    const confirm = document.body.querySelector<HTMLButtonElement>('[data-testid="task-attachment-confirm-delete"]');
    expect(confirm).not.toBeNull();

    await act(async () => {
      confirm!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onDelete).toHaveBeenCalledWith("a1");
  });


  it("keeps the confirmation open when the action result is unsuccessful", async () => {
    const onDelete = vi.fn(async () => ({
      ok: false as const,
      errors: { form: "删除失败" },
    }));
    render({ onDeleteAttachment: onDelete });

    click(document.body.querySelector('[data-testid="task-attachment-list-delete-a1"]'));
    const confirm = document.body.querySelector<HTMLButtonElement>('[data-testid="task-attachment-confirm-delete"]');
    await act(async () => {
      confirm!.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });

    expect(onDelete).toHaveBeenCalledWith("a1");
    expect(document.body.querySelector('[data-testid="task-attachment-confirm-delete"]')).not.toBeNull();
  });

  it("hides delete for read-only attachments", () => {
    render({ attachments: [{ ...attachment, canDelete: false }] });
    expect(document.body.querySelector('[data-testid="task-attachment-list-delete-a1"]')).toBeNull();
  });
});
