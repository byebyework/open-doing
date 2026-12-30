import { isValidElement, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

const {
  requireWorkspaceAccessMock,
  getWorkspaceOverviewMock,
  listWorkspaceProjectsMock,
} = vi.hoisted(() => ({
  requireWorkspaceAccessMock: vi.fn(),
  getWorkspaceOverviewMock: vi.fn(),
  listWorkspaceProjectsMock: vi.fn(),
}));

vi.mock("next-intl/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl/server")>();
  const { createTranslator } = await import("next-intl");
  const { default: zhMessages } = await import("@/i18n/messages/zh.json");

  return {
    ...actual,
    getTranslations: async (namespace: string) =>
      createTranslator({
        locale: "zh",
        messages: zhMessages as never,
        namespace: namespace as never,
      }),
  };
});

vi.mock("@/features/workspaces/access", () => ({
  requireWorkspaceAccess: requireWorkspaceAccessMock,
}));

vi.mock(
  "@open-doing/core/features/dashboard/team-overview/service",
  async (importOriginal) => {
    const actual =
      await importOriginal<
        typeof import("@open-doing/core/features/dashboard/team-overview/service")
      >();
    return { ...actual, getWorkspaceOverview: getWorkspaceOverviewMock };
  },
);

vi.mock("@open-doing/core/features/projects/service", () => ({
  listWorkspaceProjects: listWorkspaceProjectsMock,
}));

vi.mock("@/features/dashboard/team-dashboard/components/MilestoneList", () => ({
  MilestoneList: () => null,
}));

vi.mock(
  "@/features/dashboard/team-overview/components/MemberLoadList",
  () => ({
    MemberLoadList: () => null,
  }),
);

import WorkspaceDashboardPage from "./page";

function collectElements(
  node: unknown,
  out: ReactElement[] = [],
): ReactElement[] {
  if (Array.isArray(node)) {
    for (const child of node) collectElements(child, out);
    return out;
  }
  if (!isValidElement(node)) return out;

  out.push(node);
  collectElements((node.props as { children?: unknown }).children, out);
  return out;
}

function collectText(node: unknown, out: string[] = []): string[] {
  if (Array.isArray(node)) {
    for (const child of node) collectText(child, out);
    return out;
  }
  if (typeof node === "string" || typeof node === "number") {
    out.push(String(node));
    return out;
  }
  if (!isValidElement(node)) return out;
  const props = node.props as Record<string, unknown>;
  for (const key of ["title", "label", "summary", "description"]) {
    if (typeof props[key] === "string") out.push(props[key] as string);
  }
  collectText(props.children, out);
  return out;
}

const workspace = {
  id: "11111111-1111-1111-1111-111111111111",
  name: "增长突击队",
  slug: "growth-squad",
  ownerId: "22222222-2222-2222-2222-222222222222",
  createdAt: "2026-01-01T00:00:00.000Z",
};

const user = {
  id: "22222222-2222-2222-2222-222222222222",
  uid: "doing_0001",
  username: "tester",
  nickname: "Tester",
  gender: null,
  email: null,
  phone: null,
  isAdmin: false,
  isDisabled: false,
  createdAt: "2026-01-01T00:00:00.000Z",
};

function accessFor(role: "member" | "guest", guestProjectIds: string[] = []) {
  return {
    user,
    workspace,
    membership: {
      id: "33333333-3333-3333-3333-333333333333",
      workspaceId: workspace.id,
      userId: user.id,
      role,
      joinedAt: "2026-01-01T00:00:00.000Z",
    },
    guestProjectIds,
  };
}

describe("WorkspaceDashboardPage", () => {
  it("成员：渲染工作空间概览与当前工作空间「我的任务」", async () => {
    requireWorkspaceAccessMock.mockResolvedValue(accessFor("member"));
    getWorkspaceOverviewMock.mockResolvedValue({
      projects: [],
      riskTasks: [],
      milestoneTasks: [],
      members: [
        {
          userId: user.id,
          username: user.username,
          nickname: user.nickname,
          email: null,
          inProgress: 1,
          dueSoon: 0,
          overdue: 0,
          tasks: [
            {
              id: "task-1",
              title: "整理项目里程碑",
              status: "in_progress",
              dueDate: "2026-12-31",
              projectName: "官网改版",
              href: "/space/growth-squad/tasks/task-1",
            },
            {
              id: "task-done",
              title: "已完成的任务",
              status: "done",
              dueDate: null,
              projectName: "",
              href: "/space/growth-squad/tasks/task-done",
            },
          ],
        },
      ],
      unassigned: [],
      stats: {
        projectCount: 0,
        avgProgress: 0,
        dueSoonCount: 0,
        overdueCount: 0,
      },
    });

    const element = await WorkspaceDashboardPage({
      params: Promise.resolve({ workspaceSlug: workspace.slug }),
      searchParams: Promise.resolve({}),
    });
    const texts = collectText(element).join(" ");

    expect(getWorkspaceOverviewMock).toHaveBeenCalledWith(
      expect.objectContaining({
        workspaceId: workspace.id,
        workspaceSlug: workspace.slug,
        viewerId: user.id,
      }),
    );
    expect(listWorkspaceProjectsMock).not.toHaveBeenCalled();
    expect(texts).toContain("我的任务");
    expect(texts).toContain("整理项目里程碑");
    expect(texts).not.toContain("已完成的任务");
  });

  it("guest：只显示授权项目列表，不加载工作空间概览与成员负载", async () => {
    requireWorkspaceAccessMock.mockResolvedValue(
      accessFor("guest", ["project-a"]),
    );
    listWorkspaceProjectsMock.mockResolvedValue([
      {
        id: "project-a",
        workspaceId: workspace.id,
        name: "增长项目",
        slug: "growth",
        status: "in_progress",
        priority: "medium",
        createdAt: "2026-01-01T00:00:00.000Z",
      },
    ]);

    const element = await WorkspaceDashboardPage({
      params: Promise.resolve({ workspaceSlug: workspace.slug }),
      searchParams: Promise.resolve({}),
    });
    const texts = collectText(element).join(" ");
    const elements = collectElements(element);

    expect(getWorkspaceOverviewMock).not.toHaveBeenCalled();
    expect(listWorkspaceProjectsMock).toHaveBeenCalledWith(
      workspace.id,
      user.id,
    );
    expect(texts).toContain("增长项目");
    expect(texts).not.toContain("我的任务");
    expect(
      elements.some(
        (el) =>
          typeof el.props === "object" &&
          el.props !== null &&
          "members" in el.props,
      ),
    ).toBe(false);
  });
});
