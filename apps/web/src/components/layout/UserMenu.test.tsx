/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...rest
  }: {
    href: string;
    children: React.ReactNode;
  } & React.AnchorHTMLAttributes<HTMLAnchorElement>) => (
    <a href={href} {...rest}>
      {children}
    </a>
  ),
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { toast } from "sonner";
import type { AppLocale } from "@open-doing/core/i18n/config";
import zh from "@/i18n/messages/zh.json";
import type { User } from "@open-doing/types";
import { UserAccountCard, UserMenu } from "./UserMenu";

const user: User = {
  id: "u1",
  uid: "doing_x7k2m9",
  username: "linxia",
  nickname: "林夏",
  gender: null,
  email: null,
  phone: null,
  isAdmin: false,
  isDisabled: false,
  createdAt: "2026-01-01T00:00:00.000Z",
};

describe("UserAccountCard", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  const writeText = vi.fn().mockResolvedValue(undefined);

  beforeEach(() => {
    vi.useFakeTimers();
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    writeText.mockClear();
    vi.mocked(toast.success).mockClear();
    vi.mocked(toast.error).mockClear();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.useRealTimers();
  });

  function render(onLogout = vi.fn(), loggingOut = false) {
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <UserAccountCard
            user={user}
            loggingOut={loggingOut}
            onLogout={onLogout}
          />
        </NextIntlClientProvider>,
      );
    });
    return onLogout;
  }

  it("渲染昵称、帐号、Doing ID 与个人设置链接", () => {
    render();
    expect(container.textContent).toContain("林夏");
    expect(container.textContent).toContain("帐号 linxia");
    expect(container.textContent).toContain("Doing ID");
    expect(
      container.querySelector('[data-testid="user-menu-uid-value"]')?.textContent,
    ).toBe("doing_x7k2m9");
    expect(
      container
        .querySelector('[data-testid="user-menu-settings"]')
        ?.getAttribute("href"),
    ).toBe("/settings");
  });

  it("点击复制按钮：写入剪贴板、toast 成功、图标切为 ✓，2 秒后复位", async () => {
    render();
    const btn = container.querySelector<HTMLButtonElement>(
      '[data-testid="user-menu-uid-copy"]',
    )!;
    expect(btn.getAttribute("aria-label")).toBe("复制 Doing ID");
    expect(btn.querySelector(".lucide-copy")).not.toBeNull();

    await act(async () => {
      btn.click();
    });
    expect(writeText).toHaveBeenCalledWith("doing_x7k2m9");
    expect(toast.success).toHaveBeenCalledWith("已复制");
    expect(btn.querySelector(".lucide-check")).not.toBeNull();

    act(() => vi.advanceTimersByTime(2000));
    expect(btn.querySelector(".lucide-copy")).not.toBeNull();
  });

  it("昵称与帐号相同时不重复显示帐号行", () => {
    const sameNameUser = { ...user, username: "林夏" };
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <UserAccountCard
            user={sameNameUser}
            loggingOut={false}
            onLogout={vi.fn()}
          />
        </NextIntlClientProvider>,
      );
    });
    expect(container.textContent).not.toContain("帐号 林夏");
    expect(container.textContent).toContain("林夏");
  });

  it("剪贴板失败时 toast 错误，不抛异常", async () => {
    writeText.mockRejectedValueOnce(new Error("denied"));
    render();
    const btn = container.querySelector<HTMLButtonElement>(
      '[data-testid="user-menu-uid-copy"]',
    )!;
    await act(async () => {
      btn.click();
    });
    expect(toast.error).toHaveBeenCalledWith("复制失败，请手动复制");
    expect(btn.querySelector(".lucide-copy")).not.toBeNull();
  });

  it("点击退出登录调用 onLogout，loggingOut 时按钮禁用", () => {
    const onLogout = render(vi.fn(), true);
    const btn = container.querySelector<HTMLButtonElement>(
      '[data-testid="user-menu-logout"]',
    )!;
    expect(btn.disabled).toBe(true);
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <UserAccountCard
            user={user}
            loggingOut={false}
            onLogout={onLogout}
          />
        </NextIntlClientProvider>,
      );
    });
    act(() => btn.click());
    expect(onLogout).toHaveBeenCalledTimes(1);
  });
});

describe("UserMenu popover", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    globalThis.ResizeObserver ??= class {
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  function openMenu() {
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <UserMenu user={user} loggingOut={false} onLogout={vi.fn()} />
        </NextIntlClientProvider>,
      );
    });
    const trigger = container.querySelector<HTMLButtonElement>(
      '[data-testid="user-menu-button"]',
    )!;
    act(() => {
      trigger.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, button: 0 }),
      );
      trigger.click();
    });
  }

  it("trigger shows avatar, display name and username", () => {
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <UserMenu user={user} loggingOut={false} onLogout={vi.fn()} />
        </NextIntlClientProvider>,
      );
    });
    const trigger = container.querySelector<HTMLButtonElement>(
      '[data-testid="user-menu-button"]',
    )!;
    expect(trigger.textContent).toContain("林夏");
    expect(trigger.textContent).toContain("linxia");
  });

  it("点击个人设置后关闭账户卡片", () => {
    openMenu();
    const trigger = container.querySelector<HTMLButtonElement>(
      '[data-testid="user-menu-button"]',
    )!;
    expect(trigger.getAttribute("aria-expanded")).toBe("true");
    const link = document.querySelector<HTMLAnchorElement>(
      '[data-testid="user-menu-settings"]',
    )!;
    expect(link).not.toBeNull();
    expect(document.querySelector('[data-testid="user-menu-uid"]')).not.toBeNull();

    const preventNav = (event: Event) => event.preventDefault();
    document.addEventListener("click", preventNav);
    act(() => link.click());
    document.removeEventListener("click", preventNav);

    expect(trigger.getAttribute("aria-expanded")).toBe("false");
  });
});
