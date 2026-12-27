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
 * DocsIndex 探针：jsdom + React 官方 act 的最小探针写法（仓库 vitest 是
 * node 环境、无 @testing-library）。actions 与 sonner 走 vi.hoisted mock，
 * 断言入参形状、URL 写回与列表过滤行为。
 */

const { push, refresh, createDocumentAction, toggleDocumentPinAction, toastError, toastSuccess } =
  vi.hoisted(() => ({
    push: vi.fn(),
    refresh: vi.fn(),
    createDocumentAction: vi.fn(),
    toggleDocumentPinAction: vi.fn(),
    toastError: vi.fn(),
    toastSuccess: vi.fn(),
  }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push, replace: vi.fn(), refresh }),
  usePathname: () => "/documents",
  useSearchParams: () => new URLSearchParams(window.location.search),
}));

vi.mock("next/link", () => ({
  default: (props: { href: string; children: React.ReactNode }) => <a {...props} />,
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

vi.mock("@/features/documents/actions", () => ({
  createDocumentAction,
  toggleDocumentPinAction,
}));

const { DocsIndex } = await import("./DocsIndex");

const VIEWER = "u1";
const OTHER = "u2";
const PROJECT_ID = "00000000-0000-0000-0000-000000000001";
const TODAY = "2026-12-19";

function doc(overrides: Partial<Document> & { id: string }): Document {
  return {
    parentId: null,
    locationType: "private",
    teamId: null,
    ownerId: VIEWER,
    locationProjectId: null,
    title: "",
    content: "",
    createdById: VIEWER,
    createdByName: "林夏",
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-17T00:00:00.000Z",
    ...overrides,
  };
}

/** 默认夹具：A 本人私有（今天编辑）、B 他人项目文档、C 他人团队文档、D 为 A 的子文档。 */
const docA = doc({ id: "doc-a", title: "Alpha", updatedAt: "2026-12-19T02:00:00.000Z" });
const docB = doc({
  id: "doc-b",
  title: "Beta",
  locationType: "project",
  teamId: "team-1",
  ownerId: null,
  locationProjectId: PROJECT_ID,
  createdById: OTHER,
  createdByName: "陈默",
  updatedAt: "2026-12-17T00:00:00.000Z",
});
const docC = doc({
  id: "doc-c",
  title: "Gamma",
  locationType: "team",
  teamId: "team-1",
  ownerId: null,
  createdById: OTHER,
  createdByName: "陈默",
  updatedAt: "2026-12-18T00:00:00.000Z",
});
const docChild = doc({ id: "doc-child", title: "Child", parentId: "doc-a" });

const projects = [{ id: PROJECT_ID, name: "官网改版" }];

function renderDocsIndex(
  props: Partial<Parameters<typeof DocsIndex>[0]> = {},
): void {
  act(() => {
    root!.render(
      <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
        <DocsIndex
          documents={[docA, docB, docC, docChild]}
          pinnedDocuments={[]}
          viewerId={VIEWER}
          space={{ kind: "personal" }}
          projects={projects}
          today={TODAY}
          {...props}
        />
      </NextIntlClientProvider>,
    );
  });
}

let container: HTMLDivElement | null = null;
let root: Root | null = null;
let replaceStateSpy: ReturnType<typeof vi.spyOn> | null = null;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  window.history.replaceState(null, "", "/documents");
  replaceStateSpy = vi.spyOn(window.history, "replaceState");
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
  container = null;
  root = null;
  replaceStateSpy?.mockRestore();
  replaceStateSpy = null;
  vi.clearAllMocks();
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

async function clickPortal(selector: string): Promise<void> {
  await clickAsync(await waitForPortal(selector));
}

function rowIds(): string[] {
  return all('[data-testid^="docs-row-"]').map(
    (row) => row.getAttribute("data-testid")!.replace("docs-row-", ""),
  );
}

function lastSyncedUrl(): URL {
  const calls = replaceStateSpy!.mock.calls;
  const last = calls[calls.length - 1];
  if (!last) throw new Error("replaceState was not called");
  return new URL(String(last[2]));
}

async function typeSearch(value: string): Promise<void> {
  const input = q<HTMLInputElement>('[data-testid="docs-search"]');
  if (!input) throw new Error("search input missing");
  const setValue = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )?.set;
  await act(async () => {
    setValue?.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

describe("DocsIndex", () => {
  it("最近 tab：只列根文档（子文档不出现），默认今天/更早分组", () => {
    renderDocsIndex();

    expect(rowIds()).toEqual(["doc-a", "doc-c", "doc-b"]);
    const groups = all('[data-testid="docs-group-row"]').map((row) => row.textContent);
    expect(groups).toEqual(["今天 1", "更早 2"]);

    const table = q<HTMLTableElement>('[data-testid="docs-table"]')!;
    const tablePanel = table.closest("section");
    expect(tablePanel?.className).toContain("rounded-xl");
    expect(tablePanel?.className).toContain("border-[var(--border-default)]");
    expect(tablePanel?.className).not.toContain("shadow-[var(--shadow-rest)]");
    expect(tablePanel?.querySelector(".border-b")?.className).toContain(
      "border-[var(--border-subtle)]",
    );
  });

  it("我的文档 / 共享给我 tab 按创建人过滤并写回 URL", async () => {
    renderDocsIndex();

    click(q('[data-testid="docs-tab-mine"]')!);
    expect(rowIds()).toEqual(["doc-a"]);
    expect(lastSyncedUrl().searchParams.get("tab")).toBe("mine");

    click(q('[data-testid="docs-tab-shared"]')!);
    expect(rowIds()).toEqual(["doc-c", "doc-b"]);

    click(q('[data-testid="docs-tab-recent"]')!);
    expect(rowIds()).toEqual(["doc-a", "doc-c", "doc-b"]);
    expect(lastSyncedUrl().searchParams.get("tab")).toBe(null);
  });

  it("初始 URL 参数：?tab=shared&group=location&cols=location,lastEdited,created 直接生效", () => {
    window.history.replaceState(
      null,
      "",
      "/documents?tab=shared&group=location&cols=location,lastEdited,created",
    );
    renderDocsIndex();

    expect(rowIds()).toEqual(["doc-c", "doc-b"]);
    const groups = all('[data-testid="docs-group-row"]').map((row) => row.textContent);
    expect(groups).toEqual(["团队 1", "项目 官网改版 1"]);
    expect(q('[data-testid="docs-col-header-created"]')).not.toBeNull();
  });

  it("搜索按标题过滤", async () => {
    renderDocsIndex();

    await typeSearch("alp");
    expect(rowIds()).toEqual(["doc-a"]);

    await typeSearch("");
    expect(rowIds()).toEqual(["doc-a", "doc-c", "doc-b"]);
  });

  it("新建文档：点击立即创建空标题文档并跳编辑页", async () => {
    renderDocsIndex();
    createDocumentAction.mockResolvedValue({ ok: true, data: docA });

    await clickAsync(q('[data-testid="docs-new-button"]')!);

    expect(createDocumentAction).toHaveBeenCalledWith({ space: { kind: "personal" } });
    expect(push).toHaveBeenCalledWith("/documents/doc-a");
  });

  it("ambient 团队空间：打开和新建文档时保留 ?space=", async () => {
    window.history.replaceState(null, "", "/documents?space=growth");
    renderDocsIndex();

    expect(q('[data-testid="docs-row-doc-a"] a')?.getAttribute("href")).toBe(
      "/documents/doc-a?space=growth",
    );

    createDocumentAction.mockResolvedValue({ ok: true, data: docA });
    await clickAsync(q('[data-testid="docs-new-button"]')!);

    expect(createDocumentAction).toHaveBeenCalledWith({
      space: { kind: "personal" },
    });
    expect(push).toHaveBeenCalledWith("/documents/doc-a?space=growth");
  });

  it("新建文档失败：toast 报错，不跳转", async () => {
    renderDocsIndex();
    createDocumentAction.mockResolvedValue({ ok: false, errors: { form: "请先登录" } });

    await clickAsync(q('[data-testid="docs-new-button"]')!);

    expect(push).not.toHaveBeenCalled();
    expect(toastError).toHaveBeenCalledWith("请先登录");
  });

  it("置顶卡片区：卡片渲染，取消置顶按钮 hover / 键盘聚焦卡内元素均可达并刷新", async () => {
    renderDocsIndex({ pinnedDocuments: [docC] });

    const remove = q('[data-testid="docs-pin-remove-doc-c"]')!;
    expect(remove).not.toBeNull();
    // 显隐由 Tailwind 类切换（jsdom 不加载样式表，按类断言）：
    // hover 与 focus-within 两条路径都揭示按钮，键盘可达。
    expect(remove.className).toContain("opacity-0");
    expect(remove.className).toContain("group-hover:opacity-100");
    expect(remove.className).toContain("group-focus-within:opacity-100");
    expect(remove.className).toContain("size-8");

    toggleDocumentPinAction.mockResolvedValue({ ok: true, data: { pinned: false } });

    await clickAsync(remove);

    expect(toggleDocumentPinAction).toHaveBeenCalledWith("doc-c");
    expect(refresh).toHaveBeenCalled();
  });

  it("置顶卡片展示位置、标题和 Markdown 纯文本摘要", () => {
    const pinnedDoc = {
      ...docC,
      content: "# Gamma\n\n**团队规范**：统一使用公共 DataTable。",
    };

    renderDocsIndex({ pinnedDocuments: [pinnedDoc] });

    const card = q<HTMLElement>('[data-testid="docs-pin-card-doc-c"]')!;
    expect(card.className).toContain("rounded-xl");
    expect(card.className).toContain("border-[var(--border-default)]");
    expect(card.className).not.toContain("shadow-[var(--shadow-rest)]");
    expect(card.className).not.toContain("shadow-[var(--shadow-card-hover)]");
    expect(card.textContent).toContain("团队");
    expect(
      card.querySelector('[data-testid="docs-pin-excerpt-doc-c"]')?.textContent,
    ).toBe("团队规范：统一使用公共 DataTable。");
    expect(card.querySelector('a[href="/documents/doc-c"]')).not.toBeNull();
  });

  it("置顶文档没有正文摘要时不渲染摘要节点", () => {
    renderDocsIndex({ pinnedDocuments: [docA] });

    expect(q('[data-testid="docs-pin-excerpt-doc-a"]')).toBeNull();
  });

  it("置顶空态：虚线引导 + 选择文档弹窗，确认后对选中项逐个置顶", async () => {
    renderDocsIndex();

    expect(q('[data-testid="docs-pin-empty"]')).not.toBeNull();
    toggleDocumentPinAction.mockResolvedValue({ ok: true, data: { pinned: true } });

    await clickAsync(q('[data-testid="docs-pin-choose"]')!);
    await clickPortal('[data-testid="docs-pick-option-doc-a"]');
    await clickPortal('[data-testid="docs-pick-confirm"]');

    expect(toggleDocumentPinAction).toHaveBeenCalledTimes(1);
    expect(toggleDocumentPinAction).toHaveBeenCalledWith("doc-a");
    expect(toastSuccess).toHaveBeenCalledWith("已置顶");
    expect(refresh).toHaveBeenCalled();
  });

  it("选择文档弹窗回填当前置顶：确认只对变化项调用 action；仅取消时提示取消文案", async () => {
    renderDocsIndex({ pinnedDocuments: [docA] });

    await clickAsync(q('[data-testid="docs-pin-choose"]')!);
    expect(q('[data-testid="docs-pick-option-doc-a"]')!.getAttribute("aria-checked")).toBe(
      "true",
    );

    toggleDocumentPinAction.mockResolvedValue({ ok: true, data: { pinned: false } });
    await clickPortal('[data-testid="docs-pick-option-doc-a"]');
    await clickPortal('[data-testid="docs-pick-confirm"]');

    expect(toggleDocumentPinAction).toHaveBeenCalledTimes(1);
    expect(toggleDocumentPinAction).toHaveBeenCalledWith("doc-a");
    expect(toastSuccess).toHaveBeenCalledWith("已取消置顶");
  });

  it("退出保持窗口内重复点击确认不重复置顶", async () => {
    renderDocsIndex();
    toggleDocumentPinAction.mockResolvedValue({ ok: true, data: { pinned: true } });

    await clickAsync(q('[data-testid="docs-pin-choose"]')!);
    await clickPortal('[data-testid="docs-pick-option-doc-a"]');
    await clickPortal('[data-testid="docs-pick-confirm"]');
    expect(toggleDocumentPinAction).toHaveBeenCalledTimes(1);

    const confirm = q('[data-testid="docs-pick-confirm"]');
    expect(confirm, "pick dialog kept mounted during exit hold").not.toBeNull();
    await clickAsync(confirm!);
    expect(toggleDocumentPinAction).toHaveBeenCalledTimes(1);
  });

  it("齿轮：分组切到按位置重算分组行；排序切名称 + 升序首行变化", async () => {
    renderDocsIndex();

    await clickAsync(q('[data-testid="docs-settings-trigger"]')!);
    await clickPortal('[data-testid="docs-group-location"]');

    const groups = all('[data-testid="docs-group-row"]').map((row) => row.textContent);
    expect(groups).toEqual(["私有 1", "团队 1", "项目 官网改版 1"]);
    expect(lastSyncedUrl().searchParams.get("group")).toBe("location");

    // 分组回到「无」后行序才反映排序（按位置分组时每组至多一篇，行序恒定）。
    await clickPortal('[data-testid="docs-group-none"]');
    await clickPortal('[data-testid="docs-order-name"]');
    expect(rowIds()).toEqual(["doc-c", "doc-b", "doc-a"]);

    await clickPortal('[data-testid="docs-dir-toggle"]');
    expect(rowIds()).toEqual(["doc-a", "doc-b", "doc-c"]);
    expect(lastSyncedUrl().searchParams.get("dir")).toBe("asc");
  });

  it("齿轮：显示列开关增减表头列", async () => {
    renderDocsIndex();

    expect(q('[data-testid="docs-col-header-created"]')).toBeNull();
    expect(q('[data-testid="docs-col-header-lastEdited"]')).not.toBeNull();

    await clickAsync(q('[data-testid="docs-settings-trigger"]')!);
    await clickPortal('[data-testid="docs-col-created"]');
    expect(q('[data-testid="docs-col-header-created"]')).not.toBeNull();
    expect(lastSyncedUrl().searchParams.get("cols")).toBe("location,lastEdited,created");

    await clickPortal('[data-testid="docs-col-lastEdited"]');
    expect(q('[data-testid="docs-col-header-lastEdited"]')).toBeNull();
    expect(q('[data-testid="docs-col-header-created"]')).not.toBeNull();
    expect(lastSyncedUrl().searchParams.get("cols")).toBe("location,created");
  });

  it("漏斗：按位置筛选生效高亮，清除筛选复位", async () => {
    renderDocsIndex();

    const trigger = q('[data-testid="docs-filter-trigger"]')!;
    await clickAsync(trigger);
    await clickPortal('[data-testid="docs-filter-option-private"]');

    expect(rowIds()).toEqual(["doc-a"]);
    expect(trigger.getAttribute("data-active")).toBe("true");
    expect(lastSyncedUrl().searchParams.get("loc")).toBe("private");

    await clickPortal('[data-testid="docs-filter-clear"]');
    expect(rowIds()).toEqual(["doc-a", "doc-c", "doc-b"]);
    expect(trigger.getAttribute("data-active")).toBe("false");
    expect(lastSyncedUrl().searchParams.get("loc")).toBe(null);
  });
});
