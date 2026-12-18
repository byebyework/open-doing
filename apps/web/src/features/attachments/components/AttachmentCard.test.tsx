/**
 * @vitest-environment jsdom
 */
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppLocale } from "@open-doing/core/i18n/config";
import type { Attachment } from "@open-doing/core/features/attachments/service";
import zh from "@/i18n/messages/zh.json";

const routerMock = vi.hoisted(() => ({
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => routerMock,
}));

vi.mock("../actions", () => ({
  deleteAttachmentAction: vi.fn(),
}));

vi.mock("./upload-attachment", () => ({
  uploadAttachment: vi.fn(),
}));

const { deleteAttachmentAction } = await import("../actions");
const { uploadAttachment } = await import("./upload-attachment");
const { AttachmentCard } = await import("./AttachmentCard");

const VIEWER_ID = "00000000-0000-0000-0000-000000000001";
const UPLOADER_SELF = "00000000-0000-0000-0000-000000000001";
const UPLOADER_OTHER = "00000000-0000-0000-0000-000000000002";
const TASK_ID = "00000000-0000-0000-0000-000000000003";

const row = (overrides: Partial<Attachment>): Attachment => ({
  id: "00000000-0000-0000-0000-000000000010",
  taskId: TASK_ID,
  projectId: null,
  uploaderId: UPLOADER_OTHER,
  uploaderName: "林夏",
  fileName: "需求说明.pdf",
  mimeType: "application/pdf",
  sizeBytes: 2048,
  createdAt: "2026-12-18T00:00:00.000Z",
  ...overrides,
});

function Harness(props: {
  attachments: Attachment[];
  canUpload: boolean;
  canDelete: boolean;
}): ReactNode {
  return (
    <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
      <AttachmentCard
        attachments={props.attachments}
        target={{ kind: "task", taskId: TASK_ID }}
        canUpload={props.canUpload}
        canDelete={props.canDelete}
        viewerId={VIEWER_ID}
      />
    </NextIntlClientProvider>
  );
}

describe("AttachmentCard", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    routerMock.refresh.mockClear();
    vi.mocked(deleteAttachmentAction).mockReset();
    vi.mocked(uploadAttachment).mockReset();
    vi.mocked(uploadAttachment).mockResolvedValue(undefined);
  });

  afterEach(() => {
    act(() => {
      root.unmount();
    });
    container.remove();
  });

  function render(props: Parameters<typeof Harness>[0]): void {
    act(() => {
      root.render(<Harness {...props} />);
    });
  }

  function rows(): Element[] {
    return Array.from(
      container.querySelectorAll('[data-testid="attachment-row"]'),
    );
  }

  function deleteButtons(): Element[] {
    return Array.from(
      container.querySelectorAll('[data-testid="attachment-delete"]'),
    );
  }

  function pickFiles(files: File[]): void {
    const input = container.querySelector(
      '[data-testid="attachment-file-input"]',
    ) as HTMLInputElement;
    Object.defineProperty(input, "files", { value: files });
    act(() => {
      input.dispatchEvent(new Event("change", { bubbles: true }));
    });
  }

  it("渲染附件行：文件名 / 大小 / 上传者", () => {
    render({
      attachments: [
        row({ id: "a1", fileName: "需求说明.pdf", sizeBytes: 2048, uploaderName: "林夏" }),
        row({ id: "a2", fileName: "数据.xlsx", sizeBytes: 5 * 1024 * 1024, uploaderName: "陈舟" }),
      ],
      canUpload: true,
      canDelete: false,
    });

    const texts = rows().map((el) => el.textContent);
    expect(texts[0]).toContain("需求说明.pdf");
    expect(texts[0]).toContain("2 KB");
    expect(texts[0]).toContain("林夏");
    expect(texts[1]).toContain("数据.xlsx");
    expect(texts[1]).toContain("5.0 MB");
    expect(texts[1]).toContain("陈舟");
  });

  it("每行渲染下载直链", () => {
    render({
      attachments: [row({ id: "a1" })],
      canUpload: true,
      canDelete: false,
    });

    const link = container.querySelector(
      '[data-testid="attachment-download"]',
    ) as HTMLAnchorElement;
    expect(link).not.toBeNull();
    expect(link.getAttribute("href")).toBe(
      `/api/attachments/a1/download`,
    );
  });

  it("canUpload=false 不渲染上传入口", () => {
    render({ attachments: [], canUpload: false, canDelete: false });

    expect(
      container.querySelector('[data-testid="attachment-upload-button"]'),
    ).toBeNull();
    expect(
      container.querySelector('[data-testid="attachment-file-input"]'),
    ).toBeNull();
  });

  it("无附件时渲染空状态", () => {
    render({ attachments: [], canUpload: true, canDelete: false });

    expect(
      container.querySelector('[data-testid="attachment-empty"]'),
    ).not.toBeNull();
  });

  it("viewer 是上传者时该行可删；非上传者且非管理员不可删", () => {
    render({
      attachments: [
        row({ id: "mine", uploaderId: UPLOADER_SELF }),
        row({ id: "theirs", uploaderId: UPLOADER_OTHER }),
      ],
      canUpload: true,
      canDelete: false,
    });

    const rowsById = new Map(
      rows().map((el) => [el.getAttribute("data-attachment-id"), el]),
    );
    expect(
      rowsById
        .get("mine")
        ?.querySelector('[data-testid="attachment-delete"]'),
    ).not.toBeNull();
    expect(
      rowsById
        .get("theirs")
        ?.querySelector('[data-testid="attachment-delete"]'),
    ).toBeNull();
  });

  it("canDelete=true（owner/admin）任意行可删", () => {
    render({
      attachments: [row({ id: "theirs", uploaderId: UPLOADER_OTHER })],
      canUpload: false,
      canDelete: true,
    });

    expect(deleteButtons()).toHaveLength(1);
  });

  it("多选上传：每个文件各走一次上传回调", () => {
    render({ attachments: [], canUpload: true, canDelete: false });

    pickFiles([
      new File(["a"], "a.pdf"),
      new File(["b"], "b.txt"),
    ]);

    expect(uploadAttachment).toHaveBeenCalledTimes(2);
    const inputs = vi.mocked(uploadAttachment).mock.calls.map(
      (call) => call[0] as { file: File; taskId?: string },
    );
    expect(inputs.map((input) => input.file.name)).toEqual(["a.pdf", "b.txt"]);
    expect(inputs[0]!.taskId).toBe(TASK_ID);
  });

  it("上传中展示进度，完成后移除该行并刷新", async () => {
    let onProgress: ((percent: number) => void) | undefined;
    let resolveUpload: (() => void) | undefined;
    vi.mocked(uploadAttachment).mockImplementation((input) => {
      onProgress = (input as { onProgress?: (percent: number) => void })
        .onProgress;
      return new Promise((resolve) => {
        resolveUpload = () => resolve();
      });
    });

    render({ attachments: [], canUpload: true, canDelete: false });
    pickFiles([new File(["a"], "a.pdf")]);
    await act(async () => {});

    onProgress?.(50);
    await act(async () => {});
    expect(container.textContent).toContain(
      zh.attachments.uploading.replace("{percent}", "50"),
    );

    await act(async () => {
      resolveUpload?.();
    });
    expect(
      container.querySelector('[data-testid="upload-row"]'),
    ).toBeNull();
    expect(routerMock.refresh).toHaveBeenCalled();
  });

  it("上传失败行内显示服务端错误文案，不刷新", async () => {
    vi.mocked(uploadAttachment).mockRejectedValueOnce(
      new Error(zh.attachments.fileTooLarge),
    );

    render({ attachments: [], canUpload: true, canDelete: false });
    pickFiles([new File(["a"], "a.pdf")]);
    await act(async () => {});

    expect(
      container.querySelector('[data-testid="upload-error"]')?.textContent,
    ).toBe(zh.attachments.fileTooLarge);
    expect(routerMock.refresh).not.toHaveBeenCalled();
  });

  it("删除确认后调用 action 并刷新", async () => {
    vi.mocked(deleteAttachmentAction).mockResolvedValue({
      ok: true,
      data: { projectId: null },
    });

    render({
      attachments: [row({ id: "a1", uploaderId: UPLOADER_OTHER })],
      canUpload: true,
      canDelete: true,
    });

    act(() => {
      (deleteButtons()[0] as HTMLButtonElement).click();
    });
    const confirmButton = document.body.querySelector(
      '[data-testid="attachment-delete-confirm"]',
    ) as HTMLButtonElement | null;
    expect(confirmButton).not.toBeNull();

    await act(async () => {
      confirmButton?.click();
    });

    expect(deleteAttachmentAction).toHaveBeenCalledWith("a1");
    expect(routerMock.refresh).toHaveBeenCalled();

    // ConfirmModal 退出保持窗口（~200ms）内内容仍挂载，等退场播完再断言关闭。
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 300));
    });
    expect(
      document.body.querySelector(
        '[data-testid="attachment-delete-confirm"]',
      ),
    ).toBeNull();
  });

  it("删除失败时弹窗保持打开", async () => {
    vi.mocked(deleteAttachmentAction).mockResolvedValue({
      ok: false,
      errors: { form: zh.attachments.deleteDenied },
    });

    render({
      attachments: [row({ id: "a1", uploaderId: UPLOADER_OTHER })],
      canUpload: true,
      canDelete: true,
    });

    act(() => {
      (deleteButtons()[0] as HTMLButtonElement).click();
    });
    await act(async () => {
      (
        document.body.querySelector(
          '[data-testid="attachment-delete-confirm"]',
        ) as HTMLButtonElement
      )?.click();
    });

    expect(routerMock.refresh).not.toHaveBeenCalled();
    expect(
      document.body.querySelector(
        '[data-testid="attachment-delete-confirm"]',
      ),
    ).not.toBeNull();
  });
});
