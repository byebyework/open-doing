/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppLocale } from "@open-doing/core/i18n/config";
import type { Document } from "@open-doing/core/features/documents/service";
import zh from "@/i18n/messages/zh.json";

/**
 * LinkDocumentDialog 探针：打开时取数（listLinkableDocumentsAction）、
 * 搜索过滤、多选排除已挂、私有文档走升级确认
 * （确认后带 allowShareUpgrade 重调）、工作空间文档无需升级。
 */

const { refresh, listLinkableDocumentsAction, linkDocumentAction, toastSuccess, toastError } =
  vi.hoisted(() => ({
    refresh: vi.fn(),
    listLinkableDocumentsAction: vi.fn(),
    linkDocumentAction: vi.fn(),
    toastSuccess: vi.fn(),
    toastError: vi.fn(),
  }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh }),
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

vi.mock("@/features/documents/actions", () => ({
  listLinkableDocumentsAction,
  linkDocumentAction,
}));

const { LinkDocumentDialog } = await import("./LinkDocumentDialog");

function doc(overrides: Partial<Document> & { id: string }): Document {
  return {
    parentId: null,
    locationType: "workspace",
    workspaceId: "workspace-1",
    ownerId: null,
    locationProjectId: null,
    title: "Alpha",
    content: "",
    createdById: "u1",
    createdByName: "林夏",
    createdAt: "2026-12-18T02:00:00.000Z",
    updatedAt: "2026-12-19T02:00:00.000Z",
    ...overrides,
  };
}

const workspaceDocA = doc({ id: "doc-a", title: "Alpha" });
const privateDocB = doc({
  id: "doc-b",
  title: "Beta",
  locationType: "private",
  workspaceId: null,
  ownerId: "u1",
});
const workspaceDocC = doc({ id: "doc-c", title: "Gamma" });

const baseProps = {
  target: { taskId: "task-1" } as const,
  space: { workspaceId: "workspace-1" } as const,
  linkedIds: [],
  trigger: <button type="button" data-testid="link-dialog-trigger">选取文档</button>,
};

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  listLinkableDocumentsAction.mockResolvedValue({
    ok: true,
    data: [workspaceDocA, privateDocB, workspaceDocC],
  });
  linkDocumentAction.mockResolvedValue({ ok: true, data: true });
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
  container = null;
  root = null;
  vi.clearAllMocks();
});

function q<T extends Element = Element>(selector: string): T | null {
  return document.body.querySelector<T>(selector);
}

async function clickAsync(element: Element): Promise<void> {
  await act(async () => {
    (element as HTMLElement).click();
  });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
}

/** React 受控输入：走原型 setter + input 事件才能触发 onChange。 */
function typeInput(element: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(element, value);
  element.dispatchEvent(new Event("input", { bubbles: true }));
}

/** 浮层内容（Radix Portal 挂在 body）异步挂载，轮询到出现再交互。 */
async function waitForPortal(selector: string): Promise<HTMLElement> {
  for (let i = 0; i < 25; i++) {
    const element = document.body.querySelector<HTMLElement>(selector);
    if (element) return element;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
  throw new Error(`portal element not found: ${selector}`);
}

function renderLinkDocumentDialog(
  props: Partial<Parameters<typeof LinkDocumentDialog>[0]> = {},
): void {
  act(() => {
    root!.render(
      <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
        <LinkDocumentDialog {...baseProps} {...props} />
      </NextIntlClientProvider>,
    );
  });
}

describe("LinkDocumentDialog", () => {
  it("打开时取数：space 与 excludeTarget 透传，选项排除已挂文档", async () => {
    renderLinkDocumentDialog({
      linkedIds: ["doc-a"],
      space: { workspaceId: "workspace-1" },
    });

    await clickAsync(q('[data-testid="link-dialog-trigger"]')!);

    expect(listLinkableDocumentsAction).toHaveBeenCalledWith({
      space: { workspaceId: "workspace-1" },
      excludeTarget: { taskId: "task-1" },
    });
    await waitForPortal('[data-testid="link-doc-option-doc-c"]');
    expect(q('[data-testid="link-doc-option-doc-a"]')).toBeNull();
    expect(q('[data-testid="link-doc-option-doc-b"]')).not.toBeNull();
  });

  it("搜索过滤：只保留标题命中的选项", async () => {
    renderLinkDocumentDialog();

    await clickAsync(q('[data-testid="link-dialog-trigger"]')!);
    await waitForPortal('[data-testid="link-doc-option-doc-a"]');

    typeInput(q<HTMLInputElement>('[data-testid="link-doc-search"]')!, "Gam");
    await act(async () => {
      await Promise.resolve();
    });

    expect(q('[data-testid="link-doc-option-doc-a"]')).toBeNull();
    expect(q('[data-testid="link-doc-option-doc-c"]')).not.toBeNull();
  });

  it("多选确认：逐个调用 linkDocumentAction（无升级标记）后刷新", async () => {
    renderLinkDocumentDialog();

    await clickAsync(q('[data-testid="link-dialog-trigger"]')!);
    await waitForPortal('[data-testid="link-doc-option-doc-a"]');
    await clickAsync(q('[data-testid="link-doc-option-doc-a"]')!);
    await clickAsync(q('[data-testid="link-doc-option-doc-c"]')!);
    await clickAsync(q('[data-testid="link-doc-confirm"]')!);

    expect(linkDocumentAction).toHaveBeenCalledTimes(2);
    expect(linkDocumentAction).toHaveBeenCalledWith({
      documentId: "doc-a",
      target: { taskId: "task-1" },
    });
    expect(linkDocumentAction).toHaveBeenCalledWith({
      documentId: "doc-c",
      target: { taskId: "task-1" },
    });
    expect(refresh).toHaveBeenCalled();
    expect(toastSuccess).toHaveBeenCalled();
  });

  it("选中私有文档：先弹升级确认，确认后带 allowShareUpgrade 挂靠", async () => {
    renderLinkDocumentDialog({ space: { workspaceId: "workspace-1" } });

    await clickAsync(q('[data-testid="link-dialog-trigger"]')!);
    await waitForPortal('[data-testid="link-doc-option-doc-b"]');
    await clickAsync(q('[data-testid="link-doc-option-doc-b"]')!);
    await clickAsync(q('[data-testid="link-doc-confirm"]')!);

    expect(linkDocumentAction).not.toHaveBeenCalled();
    await waitForPortal('[data-testid="link-upgrade-confirm"]');
    // ConfirmModal 显式覆盖 Radix role 为通用 dialog；按内容在浮层里找升级确认。
    const modal = [...document.body.querySelectorAll('[role="dialog"]')].find(
      (element) => element.textContent?.includes("该文档当前为私有"),
    );
    expect(modal).not.toBeNull();

    await clickAsync(q('[data-testid="link-upgrade-confirm"]')!);

    expect(linkDocumentAction).toHaveBeenCalledWith({
      documentId: "doc-b",
      target: { taskId: "task-1" },
      allowShareUpgrade: true,
    });
    expect(refresh).toHaveBeenCalled();
  });

  it("工作空间文档：无需升级，直接挂靠", async () => {
    renderLinkDocumentDialog();

    await clickAsync(q('[data-testid="link-dialog-trigger"]')!);
    await waitForPortal('[data-testid="link-doc-option-doc-a"]');
    await clickAsync(q('[data-testid="link-doc-option-doc-a"]')!);
    await clickAsync(q('[data-testid="link-doc-confirm"]')!);

    expect(linkDocumentAction).toHaveBeenCalledWith({
      documentId: "doc-a",
      target: { taskId: "task-1" },
    });
    expect(document.body.querySelector('[data-testid="link-upgrade-confirm"]')).toBeNull();
  });

  it("退出保持窗口内重复点击确认不重复挂靠", async () => {
    renderLinkDocumentDialog();

    await clickAsync(q('[data-testid="link-dialog-trigger"]')!);
    await waitForPortal('[data-testid="link-doc-option-doc-a"]');
    await clickAsync(q('[data-testid="link-doc-option-doc-a"]')!);
    await clickAsync(q('[data-testid="link-doc-confirm"]')!);
    expect(linkDocumentAction).toHaveBeenCalledTimes(1);

    const confirm = q('[data-testid="link-doc-confirm"]');
    expect(confirm, "link dialog kept mounted during exit hold").not.toBeNull();
    await clickAsync(confirm!);
    expect(linkDocumentAction).toHaveBeenCalledTimes(1);
  });
});
