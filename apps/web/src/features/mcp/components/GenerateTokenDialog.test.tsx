/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppLocale } from "@open-doing/core/i18n/config";
import { READ_TOOLS, WRITE_TOOLS } from "@open-doing/core/features/mcp/tool-scope";
import zh from "@/i18n/messages/zh.json";

const { refreshMock, generateActionMock, listProjectOptionsMock, toastSuccessMock } =
  vi.hoisted(() => ({
    refreshMock: vi.fn(),
    generateActionMock: vi.fn(),
    listProjectOptionsMock: vi.fn(),
    toastSuccessMock: vi.fn(),
  }));

vi.mock("next/navigation", () => ({
  useRouter: () => ({
    push: vi.fn(),
    refresh: refreshMock,
    replace: vi.fn(),
  }),
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccessMock, error: vi.fn() },
}));

vi.mock("../actions", () => ({
  generateApiKeyAction: generateActionMock,
  listWorkspaceProjectOptionsAction: listProjectOptionsMock,
}));

const { GenerateTokenDialog } = await import("./GenerateTokenDialog");

const WORKSPACES = [{ id: "workspace-1", name: "Alpha Crew" }];

const READ_TOOL_NAMES = READ_TOOLS;
const WRITE_TOOL_NAMES = WRITE_TOOLS;

/**
 * 仓库 vitest 是 node 环境（无 @testing-library），沿用 create-code-dialog
 * 测试的 jsdom + React 官方 act 最小探针写法：真实挂载组件（Radix Portal 挂在
 * document.body 上），用 vi.useFakeTimers 驱动退出保持窗口。
 */
describe("GenerateTokenDialog", () => {
  let container: HTMLDivElement | null = null;
  let root: ReturnType<typeof createRoot> | null = null;

  beforeEach(() => {
    // WHY: jsdom 不实现 pointer capture / scrollIntoView——Radix Select 的
    // trigger/item 事件与挂载期 effect 会读取它们，缺失即抛 TypeError。
    const elementProto = Element.prototype as unknown as Record<string, unknown>;
    elementProto.hasPointerCapture ??= () => false;
    elementProto.setPointerCapture ??= () => {};
    elementProto.releasePointerCapture ??= () => {};
    elementProto.scrollIntoView ??= () => {};
    vi.useFakeTimers();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    listProjectOptionsMock.mockResolvedValue({ ok: true, data: [] });
  });

  afterEach(() => {
    act(() => {
      root?.unmount();
    });
    container?.remove();
    container = null;
    root = null;
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  function find<T extends Element>(selector: string): T | null {
    return document.body.querySelector<T>(selector);
  }

  function renderDialog(): void {
    act(() => {
      root!.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <GenerateTokenDialog
            open
            onOpenChange={() => {}}
            workspaces={WORKSPACES}
            onGenerated={() => {}}
          />
        </NextIntlClientProvider>,
      );
    });
  }

  // WHY: Radix Checkbox/Radio 渲染为 button（aria-checked 而非原生 checked）。
  function ariaChecked(selector: string): boolean | null {
    const el = document.body.querySelector<HTMLElement>(selector);
    return el?.getAttribute("aria-checked") === "true";
  }

  function checkedTools(): string[] {
    return [
      ...document.body.querySelectorAll<HTMLElement>('[data-testid^="generate-tool-"]'),
    ]
      .filter((box) => box.getAttribute("aria-checked") === "true")
      .map((box) => box.dataset.testid!.replace("generate-tool-", ""));
  }

  async function clickPreset(value: string): Promise<void> {
    const radio = find<HTMLButtonElement>(`[data-testid="generate-preset-${value}"]`);
    if (!radio) throw new Error(`preset radio ${value} missing`);

    await act(async () => {
      radio.click();
    });
  }

  async function clickTool(name: string): Promise<void> {
    const box = find<HTMLButtonElement>(`[data-testid="generate-tool-${name}"]`);
    if (!box) throw new Error(`tool checkbox ${name} missing`);

    await act(async () => {
      box.click();
    });
  }

  // WHY: jsdom 不派发 pointer 事件，Radix Select 的 trigger/item 在
  // pointerType ≠ "mouse" 时回落到 click 路径，click() 即可驱动开合与选中。
  async function selectWorkspace(name: string): Promise<void> {
    const trigger = find<HTMLButtonElement>('[data-testid="generate-workspace-select"]');
    if (!trigger) throw new Error("workspace select missing");

    await act(async () => {
      trigger.click();
    });
    const item = [...document.body.querySelectorAll<HTMLElement>('[role="option"]')].find(
      (option) => option.textContent === name,
    );
    if (!item) throw new Error(`workspace option ${name} missing`);

    await act(async () => {
      item.click();
    });
    // handleWorkspaceChange 是 async（listWorkspaceProjectOptionsAction）——冲刷其 setState。
    await act(async () => {
      await Promise.resolve();
    });
  }

  async function submit(): Promise<void> {
    const button = find<HTMLButtonElement>('[data-testid="generate-submit"]');
    if (!button) throw new Error("submit button missing");

    await act(async () => {
      button.click();
    });
    await act(async () => {
      await Promise.resolve();
    });
  }

  it("渲染在右侧抽屉里：标题与底部按钮在滚动主体之外", () => {
    renderDialog();

    const sheet = find('[data-slot="sheet-content"]');
    expect(sheet).not.toBeNull();
    expect(sheet?.getAttribute("data-testid")).toBe("generate-token-dialog");

    const body = sheet?.querySelector('[data-slot="generate-token-body"]');
    expect(body).not.toBeNull();
    expect(
      body?.querySelector('[data-testid="generate-token-name-input"]'),
    ).not.toBeNull();
    expect(body?.querySelector('[data-testid="generate-submit"]')).toBeNull();

    const title = sheet?.querySelector('[data-slot="sheet-title"]');
    expect(title?.textContent).toBe(zh.mcpPage.generateDialogTitle);
    expect(body?.contains(title ?? null)).toBe(false);
    expect(
      sheet?.querySelector(
        '[data-slot="sheet-footer"] [data-testid="generate-submit"]',
      ),
    ).not.toBeNull();
  });

  it("打开时默认只读：8 个读工具勾选、2 个写工具未勾选", () => {
    renderDialog();

    expect(checkedTools().sort()).toEqual([...READ_TOOL_NAMES].sort());
    for (const name of WRITE_TOOL_NAMES) {
      expect(ariaChecked(`[data-testid="generate-tool-${name}"]`)).toBe(false);
    }
    expect(ariaChecked('[data-testid="generate-preset-readonly"]')).toBe(true);
  });

  it("切换任务协作预填全部 10 个工具", async () => {
    renderDialog();

    await clickPreset("collab");

    expect(checkedTools().sort()).toEqual(
      [...READ_TOOL_NAMES, ...WRITE_TOOL_NAMES].sort(),
    );
    expect(ariaChecked('[data-testid="generate-preset-collab"]')).toBe(true);
  });

  it("手动取消一个勾选后 radio 不再显示选中预设；全部取消后提交聚焦首个 checkbox 并报错", async () => {
    renderDialog();

    await selectWorkspace("Alpha Crew");
    await clickTool("list_my_projects");
    expect(ariaChecked('[data-testid="generate-preset-readonly"]')).toBe(false);

    for (const name of READ_TOOL_NAMES.filter((n) => n !== "list_my_projects")) {
      await clickTool(name);
    }

    await submit();

    expect(generateActionMock).not.toHaveBeenCalled();
    const error = find('[data-testid="generate-error"]');
    expect(error?.getAttribute("role")).toBe("alert");
    expect(error?.textContent).toBe(zh.mcpPage.toolRequired);
    expect(document.activeElement?.id).toBe("generate-tool-list_my_projects");
  });
});
