/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/space/growth/dashboard",
  useRouter: () => ({ push: vi.fn() }),
  useSearchParams: () => new URLSearchParams(),
}));

import type { AppLocale } from "@open-doing/core/i18n/config";
import zh from "@/i18n/messages/zh.json";
import { SpaceSwitcher } from "./SpaceSwitcher";

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

describe("SpaceSwitcher 选中态", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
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

  it("当前团队项带 data-selected 且显示勾选图标", () => {
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <SpaceSwitcher teams={[{ slug: "growth", name: "增长突击队" }]} />
        </NextIntlClientProvider>,
      );
    });
    const trigger = container.querySelector<HTMLButtonElement>(
      '[data-testid="space-switcher-trigger"]',
    )!;
    act(() => {
      trigger.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, button: 0 }),
      );
    });

    const selected = document.body.querySelector<HTMLElement>(
      '[data-slot="dropdown-menu-item"][data-selected]',
    );
    expect(selected).not.toBeNull();
    expect(selected?.textContent).toContain("增长突击队");
    expect(selected?.querySelector(".lucide-check")).not.toBeNull();
  });

  it("选中团队项的团队名单行截断，不因勾选图标换行", () => {
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <SpaceSwitcher teams={[{ slug: "growth", name: "增长突击队" }]} />
        </NextIntlClientProvider>,
      );
    });
    const trigger = container.querySelector<HTMLButtonElement>(
      '[data-testid="space-switcher-trigger"]',
    )!;
    act(() => {
      trigger.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, button: 0 }),
      );
    });

    const selected = document.body.querySelector<HTMLElement>(
      '[data-slot="dropdown-menu-item"][data-selected]',
    );
    expect(selected?.querySelector(".truncate")?.textContent).toBe("增长突击队");
  });
});
