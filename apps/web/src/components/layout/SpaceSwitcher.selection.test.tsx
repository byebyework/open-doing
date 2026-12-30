/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/space/growth/dashboard",
  useRouter: () => ({ push: pushMock }),
  useSearchParams: () => new URLSearchParams(),
}));

const pushMock = vi.hoisted(() => vi.fn());

import type { AppLocale } from "@open-doing/core/i18n/config";
import zh from "@/i18n/messages/zh.json";
import { SpaceSwitcher } from "./SpaceSwitcher";

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

/** 打开切换器菜单并返回菜单内容根节点。 */
function openMenu(container: HTMLDivElement): void {
  const trigger = container.querySelector<HTMLButtonElement>(
    '[data-testid="space-switcher-trigger"]',
  )!;
  act(() => {
    trigger.dispatchEvent(
      new MouseEvent("pointerdown", { bubbles: true, button: 0 }),
    );
  });
}

function menuItems(): HTMLElement[] {
  return [...document.body.querySelectorAll<HTMLElement>('[data-slot="dropdown-menu-item"]')];
}

describe("SpaceSwitcher 选中态", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    pushMock.mockClear();
    vi.useFakeTimers();
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    document.body.innerHTML = "";
  });

  function render(
    workspaces: { slug: string; name: string; role: "owner" | "admin" | "member" | "guest" }[],
  ): void {
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <SpaceSwitcher workspaces={workspaces} />
        </NextIntlClientProvider>,
      );
    });
  }

  it("当前工作空间项带 data-selected 且显示勾选图标", () => {
    render([{ slug: "growth", name: "增长突击队", role: "owner" }]);
    openMenu(container);

    const selected = document.body.querySelector<HTMLElement>(
      '[data-slot="dropdown-menu-item"][data-selected]',
    );
    expect(selected).not.toBeNull();
    expect(selected?.textContent).toContain("增长突击队");
    expect(selected?.querySelector(".lucide-check")).not.toBeNull();
  });

  it("无个人空间项：菜单不含个人空间文案，也不按个人分组", () => {
    render([{ slug: "growth", name: "增长突击队", role: "owner" }]);
    openMenu(container);

    expect(document.body.textContent).not.toContain("个人空间");
    expect(document.body.textContent).not.toContain("我的团队");
  });

  it("新增工作空间出现在列表中，切换到其仪表盘", () => {
    render([
      { slug: "growth", name: "增长突击队", role: "owner" },
      { slug: "lab", name: "效率工程部", role: "admin" },
    ]);
    openMenu(container);

    const labItem = menuItems().find((item) => item.textContent?.includes("效率工程部"));
    expect(labItem).toBeDefined();
    expect(labItem?.getAttribute("data-selected")).toBeNull();

    act(() => {
      labItem!.click();
    });

    expect(pushMock).toHaveBeenCalledWith("/space/lab/dashboard");
  });

  it("底部入口：新建工作空间与凭码加入", () => {
    render([{ slug: "growth", name: "增长突击队", role: "owner" }]);
    openMenu(container);

    const labels = menuItems().map((item) => item.textContent);
    expect(labels).toContain("新建工作空间");
    expect(labels).toContain("凭码加入");
  });

  it("触发按钮展示当前路由对应的工作空间名", () => {
    render([{ slug: "growth", name: "增长突击队", role: "owner" }]);

    const trigger = container.querySelector<HTMLButtonElement>(
      '[data-testid="space-switcher-trigger"]',
    )!;
    expect(trigger.textContent).toContain("增长突击队");
  });
});
