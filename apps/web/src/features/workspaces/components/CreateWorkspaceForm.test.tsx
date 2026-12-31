/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppLocale } from "@open-doing/core/i18n/config";
import zh from "@/i18n/messages/zh.json";

const { createWorkspaceAction, push } = vi.hoisted(() => ({
  createWorkspaceAction: vi.fn(),
  push: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push }),
}));

vi.mock("../actions", () => ({ createWorkspaceAction }));

const { CreateWorkspaceForm } = await import("./CreateWorkspaceForm");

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
  vi.mocked(createWorkspaceAction).mockReset();
  push.mockReset();
});

function render(takenPrefixes: string[] = []): void {
  act(() => {
    root.render(
      <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
        <CreateWorkspaceForm takenPrefixes={takenPrefixes} />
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
    find<HTMLButtonElement>('[data-testid="create-workspace-button"]').click();
  });
  await act(async () => {
    await Promise.resolve();
  });
}

describe("CreateWorkspaceForm 前缀", () => {
  it("按名称自动建议前缀（大写字母数字，截 5 位）", () => {
    render();

    type('[data-testid="workspace-name-input"]', "Growth Squad");

    const prefix = find<HTMLInputElement>('[data-testid="workspace-prefix-input"]');
    expect(prefix.value).toBe("GROWT");
  });

  it("建议前缀跳过同 owner 已占用的前缀", () => {
    render(["E2ECA"]);

    type('[data-testid="workspace-name-input"]', "E2E cal team");

    const prefix = find<HTMLInputElement>('[data-testid="workspace-prefix-input"]');
    expect(prefix.value).toBe("E2EC2");
  });

  it("手动编辑前缀后不再跟随名称变化", () => {
    render();

    type('[data-testid="workspace-name-input"]', "Growth Squad");
    type('[data-testid="workspace-prefix-input"]', "ENG");
    type('[data-testid="workspace-name-input"]', "Growth Squad Two");

    const prefix = find<HTMLInputElement>('[data-testid="workspace-prefix-input"]');
    expect(prefix.value).toBe("ENG");
  });

  it("非法前缀提交被拦截：展示格式错误且不调 action", async () => {
    render();
    type('[data-testid="workspace-name-input"]', "Growth Squad");
    type('[data-testid="workspace-prefix-input"]', "E");

    await submit();

    expect(createWorkspaceAction).not.toHaveBeenCalled();
    expect(container.textContent).toContain(zh.teams.prefixInvalid);
  });

  it("服务端前缀冲突错误映射到前缀字段", async () => {
    vi.mocked(createWorkspaceAction).mockResolvedValue({
      ok: false,
      errors: { prefix: zh.teams.prefixTaken },
    });
    render();
    type('[data-testid="workspace-name-input"]', "Growth Squad");

    await submit();

    expect(container.textContent).toContain(zh.teams.prefixTaken);
  });

  it("提交携带大写前缀并跳转设置页", async () => {
    vi.mocked(createWorkspaceAction).mockResolvedValue({
      ok: true,
      data: {
        id: "ws-1",
        name: "Growth Squad",
        slug: "growth-squad",
        prefix: "GROWT",
        ownerId: "owner-1",
        createdAt: "2026-12-31T00:00:00.000Z",
      } as never,
    });
    render();
    type('[data-testid="workspace-name-input"]', "Growth Squad");
    type('[data-testid="workspace-prefix-input"]', "growt");

    await submit();

    expect(createWorkspaceAction).toHaveBeenCalledWith({ name: "Growth Squad", prefix: "GROWT" });
    expect(push).toHaveBeenCalledWith("/space/growth-squad/settings");
  });
});
