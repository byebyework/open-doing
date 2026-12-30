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
 * ShareDialog 探针：location 三选迁移（private/workspace/project + 项目下拉）、
 * Copy link 容错、迁移调用 migrateLocationAction 后刷新。
 */

const { refresh, migrateLocationAction, toastError, toastSuccess, writeText } = vi.hoisted(() => ({
  refresh: vi.fn(),
  migrateLocationAction: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
  writeText: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh }),
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

vi.mock("@/features/documents/actions", () => ({
  migrateLocationAction,
}));

const { ShareDialog } = await import("./ShareDialog");

const PROJECT_ID = "00000000-0000-0000-0000-000000000001";
const OTHER_PROJECT_ID = "00000000-0000-0000-0000-000000000002";

function doc(overrides: Partial<Document> & { id: string }): Document {
  return {
    parentId: null,
    locationType: "private",
    workspaceId: null,
    ownerId: "u1",
    locationProjectId: null,
    title: "Alpha",
    content: "",
    createdById: "u1",
    createdByName: "林夏",
    createdAt: "2026-12-19T02:00:00.000Z",
    updatedAt: "2026-12-19T02:00:00.000Z",
    ...overrides,
  };
}

const privateDoc = doc({ id: "doc-a" });
const workspaceDoc = doc({
  id: "doc-b",
  locationType: "workspace",
  workspaceId: "workspace-1",
  ownerId: null,
});

function renderShareDialog(
  props: Partial<Parameters<typeof ShareDialog>[0]> = {},
): void {
  act(() => {
    root!.render(
      <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
        <ShareDialog
          doc={privateDoc}
          projectOptions={[
            { id: PROJECT_ID, name: "官网改版" },
            { id: OTHER_PROJECT_ID, name: "增长实验" },
          ]}
          open={true}
          onOpenChange={() => {}}
          trigger={<button type="button">Share</button>}
          {...props}
        />
      </NextIntlClientProvider>,
    );
  });
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  Object.defineProperty(window.navigator, "clipboard", {
    value: { writeText },
    configurable: true,
  });
  writeText.mockResolvedValue(undefined);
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
    await Promise.resolve();
  });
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

describe("ShareDialog", () => {
  it("私有文档：无工作空间选项；迁移按钮在未变更时禁用", async () => {
    renderShareDialog();

    const panel = await waitForPortal('[data-testid="doc-share-panel"]');
    expect(q('[data-testid="share-option-private"]')).not.toBeNull();
    expect(q('[data-testid="share-option-project"]')).not.toBeNull();
    expect(q('[data-testid="share-option-workspace"]')).toBeNull();
    expect(panel.textContent).toContain("私有");
    expect(q('[data-testid="share-option-private"]')?.getAttribute("aria-checked")).toBe("true");
    expect((q('[data-testid="share-migrate"]') as HTMLButtonElement).disabled).toBe(true);
  });

  it("工作空间文档：出现工作空间选项且当前高亮", async () => {
    renderShareDialog({ doc: workspaceDoc });

    await waitForPortal('[data-testid="doc-share-panel"]');
    expect(q('[data-testid="share-option-workspace"]')?.getAttribute("aria-checked")).toBe("true");
    expect(q('[data-testid="share-option-private"]')?.getAttribute("aria-checked")).toBe("false");
  });

  it("迁移到项目：默认选中第一个项目，调用 migrateLocationAction 后刷新并关弹窗", async () => {
    const onOpenChange = vi.fn();
    renderShareDialog({ onOpenChange });
    migrateLocationAction.mockResolvedValue({ ok: true, data: privateDoc });

    await waitForPortal('[data-testid="doc-share-panel"]');
    await clickAsync(q('[data-testid="share-option-project"]')!);
    await clickAsync(q('[data-testid="share-migrate"]')!);

    expect(migrateLocationAction).toHaveBeenCalledWith({
      documentId: "doc-a",
      locationType: "project",
      locationProjectId: PROJECT_ID,
    });
    expect(refresh).toHaveBeenCalled();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it("迁移失败：报错 toast，弹窗保持打开", async () => {
    renderShareDialog();
    migrateLocationAction.mockResolvedValue({ ok: false, errors: { form: "没有权限" } });

    await waitForPortal('[data-testid="doc-share-panel"]');
    await clickAsync(q('[data-testid="share-option-project"]')!);
    await clickAsync(q('[data-testid="share-migrate"]')!);

    expect(toastError).toHaveBeenCalledWith("没有权限");
    expect(refresh).not.toHaveBeenCalled();
  });

  it("Copy link：写入编辑页绝对地址；失败容错报 toast", async () => {
    renderShareDialog();

    await waitForPortal('[data-testid="doc-share-panel"]');
    await clickAsync(q('[data-testid="share-copy"]')!);

    expect(writeText).toHaveBeenCalledWith("http://localhost:3000/documents/doc-a");
    expect(toastSuccess).toHaveBeenCalled();

    Object.defineProperty(window.navigator, "clipboard", { value: undefined, configurable: true });
    await clickAsync(q('[data-testid="share-copy"]')!);
    expect(toastError).toHaveBeenCalled();
  });
});
