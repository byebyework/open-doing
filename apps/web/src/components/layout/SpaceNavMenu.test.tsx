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
  useLinkStatus: () => ({ pending: false }),
}));

const { SpaceNavMenu, resolveActiveSpaceModule } = await import("./SpaceNavMenu");

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

function renderSpaceNav() {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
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
  return { container, root };
}

describe("SpaceNavMenu 任务详情来源高亮", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("从任务模块进入项目下任务详情时高亮任务导航", () => {
    navigation.pathname =
      "/space/growth/projects/website-redesign/tasks/task-1";
    navigation.search = "from=tasks&view=list&page=2";

    expect(
      resolveActiveSpaceModule(
        navigation.pathname,
        new URLSearchParams(navigation.search),
      ),
    ).toBe("tasks");

    const { container, root } = renderSpaceNav();
    const tasksLink = container.querySelector<HTMLAnchorElement>(
      'a[href="/space/growth/tasks"]',
    );
    const projectsLink = container.querySelector<HTMLAnchorElement>(
      'a[href="/space/growth/projects"]',
    );

    expect(tasksLink?.getAttribute("aria-current")).toBe("page");
    expect(tasksLink?.className).toContain("text-[var(--purple-600)]");
    expect(projectsLink?.getAttribute("aria-current")).toBeNull();

    act(() => root.unmount());
    container.remove();
  });

  it("从项目上下文进入任务详情时保持项目导航高亮", () => {
    navigation.pathname =
      "/space/growth/projects/website-redesign/tasks/task-1";
    navigation.search = "from=project&tab=tasks";

    const { container, root } = renderSpaceNav();
    const tasksLink = container.querySelector<HTMLAnchorElement>(
      'a[href="/space/growth/tasks"]',
    );
    const projectsLink = container.querySelector<HTMLAnchorElement>(
      'a[href="/space/growth/projects"]',
    );

    expect(projectsLink?.getAttribute("aria-current")).toBe("page");
    expect(tasksLink?.getAttribute("aria-current")).toBeNull();

    act(() => root.unmount());
    container.remove();
  });

  it("无来源参数的项目任务详情保持项目导航高亮", () => {
    navigation.pathname =
      "/space/growth/projects/website-redesign/tasks/task-1";
    navigation.search = "";

    const { container, root } = renderSpaceNav();
    const tasksLink = container.querySelector<HTMLAnchorElement>(
      'a[href="/space/growth/tasks"]',
    );
    const projectsLink = container.querySelector<HTMLAnchorElement>(
      'a[href="/space/growth/projects"]',
    );

    expect(projectsLink?.getAttribute("aria-current")).toBe("page");
    expect(tasksLink?.getAttribute("aria-current")).toBeNull();

    act(() => root.unmount());
    container.remove();
  });
});

describe("SpaceNavMenu 时刻顶级入口", () => {
  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("renders top-level moments link in account group on workspace routes", () => {
    navigation.pathname = "/space/growth/tasks";
    navigation.search = "";

    const { container, root } = renderSpaceNav();
    const momentsLink = container.querySelector<HTMLAnchorElement>(
      'a[href="/moments"]',
    );

    expect(momentsLink).not.toBeNull();
    expect(momentsLink?.getAttribute("aria-current")).toBeNull();

    act(() => root.unmount());
    container.remove();
  });

  it("marks moments link active on /moments and its subpaths", () => {
    navigation.pathname = "/moments";
    navigation.search = "";

    const { container, root } = renderSpaceNav();
    const momentsLink = container.querySelector<HTMLAnchorElement>(
      'a[href="/moments"]',
    );

    expect(momentsLink?.getAttribute("aria-current")).toBe("page");

    act(() => root.unmount());
    container.remove();
  });

  it("does not render moments inside the space module list", () => {
    navigation.pathname = "/space/growth/tasks";
    navigation.search = "";

    const { container, root } = renderSpaceNav();

    expect(
      container.querySelector('a[href="/space/growth/moments"]'),
    ).toBeNull();
    expect(
      container.querySelector('a[href="/space/personal/moments"]'),
    ).toBeNull();

    act(() => root.unmount());
    container.remove();
  });
});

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
