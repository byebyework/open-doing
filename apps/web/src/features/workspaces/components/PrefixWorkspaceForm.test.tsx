/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppLocale } from "@open-doing/core/i18n/config";
import zh from "@/i18n/messages/zh.json";

const { updateWorkspacePrefixAction, refresh, toastSuccess } = vi.hoisted(() => ({
  updateWorkspacePrefixAction: vi.fn(),
  refresh: vi.fn(),
  toastSuccess: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: vi.fn() },
}));

vi.mock("../actions", () => ({ updateWorkspacePrefixAction }));

const { PrefixWorkspaceForm } = await import("./PrefixWorkspaceForm");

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
  document.body.innerHTML = "";
  vi.mocked(updateWorkspacePrefixAction).mockReset();
  toastSuccess.mockReset();
  refresh.mockReset();
});

function render(prefix = "GROW"): void {
  act(() => {
    root.render(
      <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
        <PrefixWorkspaceForm workspaceId="ws-1" prefix={prefix} />
      </NextIntlClientProvider>,
    );
  });
}

function find<T extends HTMLElement>(selector: string): T {
  const el = document.body.querySelector<T>(selector);
  if (!el) throw new Error(`missing ${selector}`);
  return el;
}

function type(selector: string, value: string): void {
  const input = find<HTMLInputElement>(selector);
  // WHY: React 受控 input 需经原生 setter 赋值，值追踪器才会放行 input 事件。
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function submit(): Promise<void> {
  await act(async () => {
    find<HTMLButtonElement>('[data-testid="workspace-prefix-save"]').click();
  });
  await act(async () => {
    await Promise.resolve();
  });
}

describe("PrefixWorkspaceForm 前缀编辑", () => {
  it("渲染修改前缀会改变任务编号的提示", () => {
    render();

    expect(container.textContent).toContain(zh.teams.prefixChangeHint);
  });

  it("小写输入规范为大写后提交，成功后提示并刷新", async () => {
    vi.mocked(updateWorkspacePrefixAction).mockResolvedValue({
      ok: true,
      data: {
        id: "ws-1",
        name: "WS",
        slug: "ws",
        prefix: "ENG",
        ownerId: "owner-1",
        createdAt: "2026-12-31T00:00:00.000Z",
      } as never,
    });
    render();
    type('[data-testid="workspace-prefix-input"]', "eng");

    await submit();

    expect(updateWorkspacePrefixAction).toHaveBeenCalledWith({ workspaceId: "ws-1", prefix: "ENG" });
    expect(toastSuccess).toHaveBeenCalledWith(zh.teams.prefixSaved);
    expect(refresh).toHaveBeenCalled();
  });

  it("服务端前缀冲突错误映射到前缀字段", async () => {
    vi.mocked(updateWorkspacePrefixAction).mockResolvedValue({
      ok: false,
      errors: { prefix: zh.teams.prefixTaken },
    });
    render();
    type('[data-testid="workspace-prefix-input"]', "TAKEN");

    await submit();

    expect(toastSuccess).not.toHaveBeenCalled();
    expect(container.textContent).toContain(zh.teams.prefixTaken);
  });
});
