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
 * DocumentsCard 探针：已挂文档行（标题 / 私有锁图标 / 时间 / 直达链接）、
 * 解除（× 直接调用，无二次确认）、「新建并挂靠」按空间创建后挂靠、
 * canLink=false 隐藏全部入口。
 */

const { refresh, unlinkDocumentAction, createDocumentAction, linkDocumentAction, listLinkableDocumentsAction, toastSuccess, toastError } =
  vi.hoisted(() => ({
    refresh: vi.fn(),
    unlinkDocumentAction: vi.fn(),
    createDocumentAction: vi.fn(),
    linkDocumentAction: vi.fn(),
    listLinkableDocumentsAction: vi.fn(),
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
  unlinkDocumentAction,
  createDocumentAction,
  linkDocumentAction,
  listLinkableDocumentsAction,
}));

const { DocumentsCard } = await import("./DocumentsCard");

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

const workspaceDoc = doc({ id: "doc-a", title: "Alpha" });
const privateDoc = doc({
  id: "doc-b",
  title: "Beta",
  locationType: "private",
  workspaceId: null,
  ownerId: "u1",
});

const baseProps = {
  documents: [workspaceDoc, privateDoc],
  target: { kind: "task", taskId: "task-1" } as const,
  space: { workspaceId: "workspace-1", workspaceSlug: "eng" },
  canLink: true,
  viewerId: "u1",
};

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  listLinkableDocumentsAction.mockResolvedValue({ ok: true, data: [] });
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

function renderDocumentsCard(
  props: Partial<Parameters<typeof DocumentsCard>[0]> = {},
): void {
  act(() => {
    root!.render(
      <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
        <DocumentsCard {...baseProps} {...props} />
      </NextIntlClientProvider>,
    );
  });
}

describe("DocumentsCard", () => {
  it("渲染已挂文档行：标题、私有锁图标、更新时间、直达链接", () => {
    renderDocumentsCard();

    const card = q('section[aria-label="文档"]');
    expect(card?.textContent).toContain("更新于");
    const linkA = q('[data-testid="documents-row-doc-a"]');
    expect(linkA?.getAttribute("href")).toBe("/documents/doc-a");
    expect(linkA?.textContent).toContain("Alpha");
    expect(q('[data-testid="documents-row-lock-doc-b"]')).not.toBeNull();
    expect(q('[data-testid="documents-row-lock-doc-a"]')).toBeNull();
    expect(q('[data-testid="documents-row-doc-b"]')?.textContent).toContain("Beta");
  });

  it("默认保留项目详情使用的卡片外壳", () => {
    renderDocumentsCard();

    const card = q('section[aria-label="文档"]');
    expect(card?.className).toContain("rounded-xl");
    expect(card?.className).toContain("shadow-[var(--shadow-rest)]");
    expect(q('[data-testid="documents-link-open"]')).not.toBeNull();
    expect(q('[data-testid="documents-create-link"]')).not.toBeNull();
    expect(q('[data-testid="documents-unlink-doc-a"]')).not.toBeNull();
  });

  it("bare 变体使用无框 section，但保留全部文档操作契约", () => {
    renderDocumentsCard({ variant: "bare" });

    const card = q('section[aria-label="文档"]');
    expect(card).not.toBeNull();
    expect(card?.className).not.toContain("rounded-xl");
    expect(card?.className).not.toContain("shadow-[var(--shadow-rest)]");
    expect(card?.className).not.toContain("border-[var(--border-default)]");
    expect(q('[data-testid="documents-row-doc-a"]')).not.toBeNull();
    expect(q('[data-testid="documents-row-lock-doc-b"]')).not.toBeNull();
    expect(q('[data-testid="documents-link-open"]')).not.toBeNull();
    expect(q('[data-testid="documents-create-link"]')).not.toBeNull();
    expect(q('[data-testid="documents-unlink-doc-a"]')).not.toBeNull();
  });

  it("解除：× 直接调用 unlinkDocumentAction 后刷新，无二次确认", async () => {
    renderDocumentsCard();
    unlinkDocumentAction.mockResolvedValue({ ok: true, data: true });

    await clickAsync(q('[data-testid="documents-unlink-doc-a"]')!);

    expect(unlinkDocumentAction).toHaveBeenCalledWith({
      documentId: "doc-a",
      target: { taskId: "task-1" },
    });
    expect(refresh).toHaveBeenCalled();
    expect(document.body.querySelector('[role="alertdialog"]')).toBeNull();
  });

  it("解除目标为项目时传 projectId", async () => {
    renderDocumentsCard({
      target: { kind: "project", projectId: "proj-1" },
    });
    unlinkDocumentAction.mockResolvedValue({ ok: true, data: true });

    await clickAsync(q('[data-testid="documents-unlink-doc-a"]')!);

    expect(unlinkDocumentAction).toHaveBeenCalledWith({
      documentId: "doc-a",
      target: { projectId: "proj-1" },
    });
  });

  it("canLink=false：隐藏选取 / 新建入口与解除按钮，行仍渲染", () => {
    renderDocumentsCard({ canLink: false });

    expect(q('[data-testid="documents-link-open"]')).toBeNull();
    expect(q('[data-testid="documents-create-link"]')).toBeNull();
    expect(q('[data-testid="documents-unlink-doc-a"]')).toBeNull();
    expect(q('[data-testid="documents-row-doc-a"]')).not.toBeNull();
  });

  it("新建并挂靠：先创建后挂靠，随后刷新", async () => {
    renderDocumentsCard();
    const created = doc({ id: "doc-new", title: "" });
    createDocumentAction.mockResolvedValue({ ok: true, data: created });
    linkDocumentAction.mockResolvedValue({ ok: true, data: true });

    await clickAsync(q('[data-testid="documents-create-link"]')!);

    expect(createDocumentAction).toHaveBeenCalledWith({
      space: { workspaceId: "workspace-1" },
      locationType: "workspace",
    });
    expect(linkDocumentAction).toHaveBeenCalledWith({
      documentId: "doc-new",
      target: { taskId: "task-1" },
    });
    expect(refresh).toHaveBeenCalled();
    expect(toastSuccess).toHaveBeenCalled();
  });

  it("新建并挂靠（工作空间）：以工作空间位置创建，无需升级挂靠", async () => {
    renderDocumentsCard({
      space: { workspaceId: "workspace-1", workspaceSlug: "eng" },
    });
    const created = doc({ id: "doc-new", title: "" });
    createDocumentAction.mockResolvedValue({ ok: true, data: created });
    linkDocumentAction.mockResolvedValue({ ok: true, data: true });

    await clickAsync(q('[data-testid="documents-create-link"]')!);

    expect(createDocumentAction).toHaveBeenCalledWith({
      space: { workspaceId: "workspace-1" },
      locationType: "workspace",
    });
    expect(linkDocumentAction).toHaveBeenCalledWith({
      documentId: "doc-new",
      target: { taskId: "task-1" },
    });
    expect(refresh).toHaveBeenCalled();
  });
});
