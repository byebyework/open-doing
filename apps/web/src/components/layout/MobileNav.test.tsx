/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/navigation", () => ({
  usePathname: () => "/space/personal/dashboard",
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}));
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
vi.mock("@/features/auth/actions", () => ({
  logoutAction: vi.fn().mockResolvedValue({ ok: true, data: null }),
}));
vi.mock("@/features/notifications/components/NotificationBell", () => ({
  NotificationBell: () => <button data-testid="notification-bell-button" />,
}));
vi.mock("./SpaceSwitcher", () => ({
  SpaceSwitcher: () => <div data-testid="space-switcher" />,
}));
vi.mock("./SpaceNavMenu", () => ({
  SpaceNavMenu: () => <nav data-testid="space-nav" />,
}));

import type { AppLocale } from "@open-doing/core/i18n/config";
import zh from "@/i18n/messages/zh.json";
import type { User } from "@open-doing/types";
import type { SpaceNavData } from "./SpaceNavData";
import { MobileNav } from "./MobileNav";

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

const data: SpaceNavData = {
  workspaces: [{ slug: "linxia", name: "林夏的工作空间", role: "owner" }],
  pendingInviteCount: 0,
  loggedIn: true,
  isAdmin: false,
};

describe("MobileNav", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  it("drawer exposes the account menu and notification bell on mobile", () => {
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <MobileNav data={data} user={user} />
        </NextIntlClientProvider>,
      );
    });
    const trigger = container.querySelector<HTMLButtonElement>("button")!;
    expect(trigger.getAttribute("aria-label")).toBe("打开导航");
    act(() => {
      trigger.dispatchEvent(
        new MouseEvent("pointerdown", { bubbles: true, button: 0 }),
      );
      trigger.click();
    });
    expect(
      document.body.querySelector('[data-testid="user-menu-button"]'),
    ).not.toBeNull();
    expect(
      document.body.querySelector('[data-testid="notification-bell-button"]'),
    ).not.toBeNull();
  });
});
