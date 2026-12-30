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

function renderSpaceNav(
  workspaces: { slug: string; name: string; role: "owner" | "admin" | "member" | "guest" }[] = [
    { slug: "growth", name: "增长突击队", role: "owner" },
  ],
) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  act(() => {
    root.render(
      <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
        <SpaceNavMenu
          data={{
            workspaces,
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

    act(() => root.unmount());
    container.remove();
  });
});

describe("SpaceNavMenu 统一模块列表", () => {
  beforeEach(() => {
    navigation.pathname = "/space/growth/dashboard";
    navigation.search = "";
  });

  afterEach(() => {
    document.body.innerHTML = "";
  });

  it("渲染七模块：六业务模块 + 工作空间管理（settings 路由）", () => {
    const { container, root } = renderSpaceNav();

    for (const moduleName of ["dashboard", "projects", "tasks", "calendar", "analysis", "tags", "settings"]) {
      expect(
        container.querySelector<HTMLAnchorElement>(
          `a[href="/space/growth/${moduleName}"]`,
        ),
      ).not.toBeNull();
    }

    const settingsLink = container.querySelector<HTMLAnchorElement>(
      'a[href="/space/growth/settings"]',
    )!;
    expect(settingsLink.getAttribute("title")).toBe("工作空间管理");
    expect(settingsLink.textContent).toContain("工作空间管理");

    act(() => root.unmount());
    container.remove();
  });

  it("模块列表不随空间变化：非默认工作空间同样是七模块", () => {
    navigation.pathname = "/space/lab/dashboard";
    const { container, root } = renderSpaceNav([
      { slug: "growth", name: "增长突击队", role: "owner" },
      { slug: "lab", name: "效率工程部", role: "admin" },
    ]);

    expect(
      container.querySelector('a[href="/space/lab/settings"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('a[href="/space/lab/dashboard"]'),
    ).not.toBeNull();

    act(() => root.unmount());
    navigation.pathname = "/space/growth/dashboard";
    container.remove();
  });

  it("当前空间名作为分组标题；未知 slug 回退默认工作空间名", () => {
    navigation.pathname = "/space/growth/dashboard";
    const { container, root } = renderSpaceNav();

    expect(container.textContent).toContain("增长突击队");

    act(() => root.unmount());

    navigation.pathname = "/space/ghost/dashboard";
    const unknown = renderSpaceNav();
    expect(unknown.container.textContent).toContain("增长突击队");

    act(() => unknown.root.unmount());
    navigation.pathname = "/space/growth/dashboard";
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

  it("从工作空间进入文档时携带工作空间 slug", () => {
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <SpaceNavMenu
            data={{
              workspaces: [{ slug: "growth", name: "增长突击队", role: "owner" }],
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

  it("文档编辑页保留 ambient 工作空间时，空间模块仍指向该工作空间", () => {
    navigation.pathname = "/documents/doc-a";
    navigation.search = "space=growth";

    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <SpaceNavMenu
            data={{
              workspaces: [{ slug: "growth", name: "增长突击队", role: "owner" }],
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
