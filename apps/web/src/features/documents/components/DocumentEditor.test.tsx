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
 * DocumentEditor 探针：jsdom + React 官方 act 的最小探针写法。actions 与
 * sonner 走 vi.hoisted mock；编辑器行为细节（往返/工具栏/slash/图片流）
 * 由 document-editor-model.test.ts 用真实 Editor 覆盖，本文件验证组件装配：
 * 标题占位、添加子页面、子页面区块、保存防抖三档、只读态、⋯ 菜单与 Share 入口。
 */

const navigation = vi.hoisted(() => ({ space: "" }));

const {
  push,
  refresh,
  updateDocumentAction,
  createDocumentAction,
  deleteDocumentAction,
  toggleDocumentPinAction,
  migrateLocationAction,
  toastError,
  toastSuccess,
} = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
  updateDocumentAction: vi.fn(),
  createDocumentAction: vi.fn(),
  deleteDocumentAction: vi.fn(),
  toggleDocumentPinAction: vi.fn(),
  migrateLocationAction: vi.fn(),
  toastError: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh }),
  usePathname: () => "/documents/doc-a",
  useSearchParams: () => new URLSearchParams(`space=${navigation.space}`),
}));

vi.mock("next/link", () => ({
  default: (props: { href: string; children: React.ReactNode }) => <a {...props} />,
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

vi.mock("@/features/documents/actions", () => ({
  updateDocumentAction,
  createDocumentAction,
  deleteDocumentAction,
  toggleDocumentPinAction,
  migrateLocationAction,
}));

const { DocumentEditor } = await import("./DocumentEditor");

const VIEWER = "u1";
const PROJECT_ID = "00000000-0000-0000-0000-000000000001";

function doc(overrides: Partial<Document> & { id: string }): Document {
  return {
    parentId: null,
    locationType: "private",
    workspaceId: null,
    ownerId: VIEWER,
    locationProjectId: null,
    title: "",
    content: "段落内容",
    createdById: VIEWER,
    createdByName: "林夏",
    createdAt: "2026-12-19T02:00:00.000Z",
    updatedAt: "2026-12-19T02:00:00.000Z",
    ...overrides,
  };
}

const docA = doc({ id: "doc-a", title: "Alpha" });
const docUntitled = doc({ id: "doc-a", title: "" });
const docChild = doc({ id: "doc-child", title: "Child", parentId: "doc-a" });

function renderDocumentEditor(
  props: Partial<Parameters<typeof DocumentEditor>[0]> = {},
): void {
  act(() => {
    root!.render(
      <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
        <DocumentEditor
          doc={docA}
          canEdit={true}
          parentChain={[]}
          childDocuments={[]}
          projectOptions={[{ id: PROJECT_ID, name: "官网改版" }]}
          pinned={false}
          {...props}
        />
      </NextIntlClientProvider>,
    );
  });
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;

beforeEach(() => {
  navigation.space = "";
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
  document.body.querySelector("[data-app-topbar-context]")?.remove();
  container = null;
  root = null;
  vi.clearAllMocks();
  vi.useRealTimers();
});

function q<T extends Element = Element>(selector: string): T | null {
  return document.body.querySelector<T>(selector);
}

function all(selector: string): Element[] {
  return Array.from(document.body.querySelectorAll(selector));
}

function click(element: Element): void {
  act(() => {
    (element as HTMLElement).click();
  });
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

/** 按谓词等 portal 元素（页面可能同时挂着多个 role=dialog 浮层）。 */
async function waitForPortalWhere(
  selector: string,
  predicate: (element: HTMLElement) => boolean,
): Promise<HTMLElement> {
  for (let i = 0; i < 25; i++) {
    const element = Array.from(document.body.querySelectorAll<HTMLElement>(selector)).find(
      predicate,
    );
    if (element) return element;
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });
  }
  throw new Error(`portal element not found: ${selector}`);
}

/** Radix 菜单在 jsdom 里响应键盘开启（click 不派发 pointerdown）。 */
async function openMoreMenu(): Promise<void> {
  const trigger = q<HTMLElement>('[data-testid="doc-more"]');
  if (!trigger) throw new Error("more trigger missing");
  await act(async () => {
    trigger.focus();
    trigger.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
    await Promise.resolve();
  });
}

async function typeTitle(value: string): Promise<void> {
  const input = q<HTMLInputElement>('[data-testid="doc-title-input"]');
  if (!input) throw new Error("title input missing");
  const setValue = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  await act(async () => {
    setValue?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("DocumentEditor", () => {
  it("存在 Topbar 上下文插槽时把面包屑与头部操作传送至顶栏，与任务模块对齐", () => {
    const slot = document.createElement("div");
    slot.setAttribute("data-app-topbar-context", "");
    document.body.appendChild(slot);

    renderDocumentEditor({ doc: docUntitled });

    expect(slot.querySelector('nav[aria-label="Breadcrumb"]')).not.toBeNull();
    expect(slot.querySelector('[data-testid="doc-crumb-current"]')?.textContent).toBe(
      "无标题文档",
    );
    expect(slot.querySelector('[data-testid="doc-save-chip"]')).not.toBeNull();
    expect(slot.querySelector('[data-testid="doc-share-trigger"]')).not.toBeNull();
    expect(container?.querySelector('nav[aria-label="Breadcrumb"]')).toBeNull();
    expect(container?.querySelector("header")).toBeNull();
  });

  it("空标题：标题占位「无标题文档」+ byline 与私有标记；面包屑含文档与位置段", () => {
    renderDocumentEditor({ doc: docUntitled });

    expect(q<HTMLInputElement>('[data-testid="doc-title-input"]')?.placeholder).toBe(
      "无标题文档",
    );
    const byline = q('[data-testid="doc-byline"]');
    expect(byline?.textContent).toContain("林夏");
    expect(byline?.textContent).toContain("刚刚创建");
    expect(byline?.textContent).toContain("私有");

    const crumbs = all('[data-testid="doc-crumb"]');
    expect(crumbs.map((c) => c.textContent)).toEqual(["文档", "我的文档"]);
    expect(q('[data-testid="doc-crumb-current"]')?.textContent).toBe("无标题文档");
  });

  it("子页面区块渲染 props 传入的子文档并直达；私有文档添加子页面创建后跳转", async () => {
    renderDocumentEditor({ childDocuments: [docChild] });

    const row = q('[data-testid="doc-child-row-doc-child"]');
    expect(row?.textContent).toContain("Child");
    expect(row?.getAttribute("href")).toBe("/documents/doc-child");

    createDocumentAction.mockResolvedValue({ ok: true, data: doc({ id: "doc-new" }) });
    await clickAsync(q('[data-testid="doc-add-child"]')!);

    expect(createDocumentAction).toHaveBeenCalledWith({
      parentId: "doc-a",
    });
    expect(push).toHaveBeenCalledWith("/documents/doc-new");
  });

  it("工作空间文档：添加子页面带 workspaceId 声明空间", async () => {
    const workspaceDoc = doc({
      id: "doc-ws",
      title: "Workspace",
      locationType: "workspace",
      workspaceId: "workspace-1",
      ownerId: null,
    });
    renderDocumentEditor({ doc: workspaceDoc, childDocuments: [docChild] });

    createDocumentAction.mockResolvedValue({ ok: true, data: doc({ id: "doc-new" }) });
    await clickAsync(q('[data-testid="doc-add-child"]')!);

    expect(createDocumentAction).toHaveBeenCalledWith({
      space: { workspaceId: "workspace-1" },
      parentId: "doc-ws",
    });
  });

  it("ambient 工作空间：返回索引、子文档与新建子页面链接保留 ?space=", async () => {
    navigation.space = "growth";
    renderDocumentEditor({ childDocuments: [docChild] });

    expect(q('a[data-testid="doc-crumb"]')?.getAttribute("href")).toBe(
      "/documents?space=growth",
    );
    expect(q('[data-testid="doc-child-row-doc-child"]')?.getAttribute("href")).toBe(
      "/documents/doc-child?space=growth",
    );

    createDocumentAction.mockResolvedValue({
      ok: true,
      data: doc({ id: "doc-new" }),
    });
    await clickAsync(q('[data-testid="doc-add-child"]')!);

    expect(push).toHaveBeenCalledWith("/documents/doc-new?space=growth");
  });

  it("防抖 2s 自动保存一次，保存态走 编辑中 → 已保存", async () => {
    renderDocumentEditor();
    await act(async () => {
      await Promise.resolve();
    });

    vi.useFakeTimers();
    updateDocumentAction.mockResolvedValue({ ok: true, data: docA });

    await typeTitle("新标题");
    expect(q('[data-testid="doc-save-chip"]')?.textContent).toContain("编辑中");
    expect(updateDocumentAction).not.toHaveBeenCalled();

    await act(async () => {
      vi.advanceTimersByTime(2000);
      await Promise.resolve();
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(updateDocumentAction).toHaveBeenCalledTimes(1);
    expect(updateDocumentAction).toHaveBeenCalledWith("doc-a", {
      title: "新标题",
      content: "段落内容",
    });
    expect(q('[data-testid="doc-save-chip"]')?.textContent).toContain("已保存");

    vi.useRealTimers();
    await act(async () => {
      await Promise.resolve();
    });
  });

  it("只读态：编辑器不可编辑、标题禁用、无添加子页面按钮", async () => {
    renderDocumentEditor({ canEdit: false });
    await act(async () => {
      await Promise.resolve();
    });

    const prosemirror = document.body.querySelector<HTMLElement>(".docs-editor-area");
    expect(prosemirror?.getAttribute("contenteditable")).toBe("false");
    expect(
      (q<HTMLInputElement>('[data-testid="doc-title-input"]') as HTMLInputElement).disabled,
    ).toBe(true);
    expect(q('[data-testid="doc-add-child"]')).toBeNull();
  });

  it("表格文档显示上下文工具条；只读态隐藏", async () => {
    const tableDoc = doc({
      id: "doc-table",
      title: "Table",
      content: "| A | B |\n| --- | --- |\n| 1 | 2 |",
    });
    renderDocumentEditor({ doc: tableDoc });

    await vi.waitFor(() => {
      expect(q('[data-testid="doc-table-toolbar"]')).not.toBeNull();
    });
    expect(q('[data-testid="doc-table-addRowAfter"]')).not.toBeNull();
  });

  it("只读表格文档不显示表格工具条", async () => {
    const tableDoc = doc({
      id: "doc-table-readonly",
      title: "Table",
      content: "| A | B |\n| --- | --- |\n| 1 | 2 |",
    });
    renderDocumentEditor({ doc: tableDoc, canEdit: false });
    await act(async () => {
      await Promise.resolve();
      await Promise.resolve();
    });

    expect(q('[data-testid="doc-table-toolbar"]')).toBeNull();
  });

  it("⋯ 菜单四项：重命名聚焦标题；移动到… 打开 Share；置顶调用并刷新；删除确认含级联提示后跳索引页", async () => {
    renderDocumentEditor({ childDocuments: [docChild] });

    await openMoreMenu();
    await waitForPortal('[data-testid="doc-menu-rename"]');

    click(q('[data-testid="doc-menu-rename"]')!);
    // 重命名延迟一拍聚焦（Radix 关菜单先归还焦点）。
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 10));
    });
    expect(document.activeElement).toBe(q('[data-testid="doc-title-input"]'));

    await openMoreMenu();
    click(await waitForPortal('[data-testid="doc-menu-move"]'));
    await waitForPortal('[data-testid="doc-share-panel"]');

    await openMoreMenu();
    toggleDocumentPinAction.mockResolvedValue({ ok: true, data: { pinned: true } });
    click(await waitForPortal('[data-testid="doc-menu-pin"]'));
    await act(async () => {
      await Promise.resolve();
    });
    expect(toggleDocumentPinAction).toHaveBeenCalledWith("doc-a");
    expect(refresh).toHaveBeenCalled();

    await openMoreMenu();
    await waitForPortal('[data-testid="doc-menu-delete"]');
    click(q('[data-testid="doc-menu-delete"]')!);
    const dialog = await waitForPortalWhere(
      '[role="dialog"]',
      (element) => (element.textContent ?? "").includes("子页面"),
    );
    expect(dialog.textContent).toContain("子页面");

    deleteDocumentAction.mockResolvedValue({ ok: true, data: true });
    await clickAsync(q('[data-testid="doc-delete-confirm"]')!);
    expect(deleteDocumentAction).toHaveBeenCalledWith("doc-a");
    expect(push).toHaveBeenCalledWith("/documents");
  });

  it("Share 按钮：根文档显示，子文档隐藏", () => {
    renderDocumentEditor();
    expect(q('[data-testid="doc-share-trigger"]')).not.toBeNull();

    act(() => {
      root!.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <DocumentEditor
            doc={docChild}
            canEdit={true}
            parentChain={[docA]}
            childDocuments={[]}
            projectOptions={[]}
            pinned={false}
          />
        </NextIntlClientProvider>,
      );
    });
    expect(q('[data-testid="doc-share-trigger"]')).toBeNull();
  });
});
