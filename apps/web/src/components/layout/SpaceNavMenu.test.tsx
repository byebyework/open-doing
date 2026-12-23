/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppLocale } from "@open-doing/core/i18n/config";
import zh from "@/i18n/messages/zh.json";

const navigation = vi.hoisted(() => ({
  pathname: "/space/growth/dashboard",
  search: "",
}));

vi.mock("next/navigation", () => ({
  usePathname: () => navigation.pathname,
  useSearchParams: () => new URLSearchParams(navigation.search),
}));

vi.mock("next/link", () => ({
  default: ({ href, children }: { href: string; children: React.ReactNode }) => (
    <a href={href}>{children}</a>
  ),
  useLinkStatus: () => ({ pending: false }),
}));

const { SpaceNavMenu } = await import("./SpaceNavMenu");

describe("SpaceNavMenu 系统页空间上下文", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    navigation.pathname = "/space/growth/dashboard";
    navigation.search = "";
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  it("从团队空间进入文档时携带团队 slug", () => {
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <SpaceNavMenu
            data={{
              teams: [{ slug: "growth", name: "增长突击队" }],
              pendingInviteCount: 0,
              loggedIn: true,
              isAdmin: false,
            }}
          />
        </NextIntlClientProvider>,
      );
    });

    expect(container.querySelector('a[href^="/documents"]')?.getAttribute("href")).toBe(
      "/documents?space=growth",
    );
  });

  it("文档编辑页保留 ambient 团队时，空间模块仍指向该团队", () => {
    navigation.pathname = "/documents/doc-a";
    navigation.search = "space=growth";

    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <SpaceNavMenu
            data={{
              teams: [{ slug: "growth", name: "增长突击队" }],
              pendingInviteCount: 0,
              loggedIn: true,
              isAdmin: false,
            }}
          />
        </NextIntlClientProvider>,
      );
    });

    expect(
      container.querySelector('a[href="/space/growth/dashboard"]'),
    ).not.toBeNull();
  });
});
