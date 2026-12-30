import { describe, expect, it, vi } from "vitest";

const {
  requireWorkspaceAccessMock,
  getWorkspaceProjectBySlugMock,
  listProjectTasksMock,
  listWorkspaceProjectsMock,
  listProjectMilestonesWithProgressMock,
  listProjectMembersMock,
  listProjectMilestonesMock,
  listTagsMock,
  listMembersMock,
  listProjectDependenciesMock,
} = vi.hoisted(() => ({
  requireWorkspaceAccessMock: vi.fn(),
  getWorkspaceProjectBySlugMock: vi.fn(),
  listProjectTasksMock: vi.fn(),
  listWorkspaceProjectsMock: vi.fn(),
  listProjectMilestonesWithProgressMock: vi.fn(),
  listProjectMembersMock: vi.fn(),
  listProjectMilestonesMock: vi.fn(),
  listTagsMock: vi.fn(),
  listMembersMock: vi.fn(),
  listProjectDependenciesMock: vi.fn(),
}));

const notFoundMock = vi.hoisted(() =>
  vi.fn(() => {
    throw new Error("NEXT_NOT_FOUND");
  }),
);

vi.mock("next/navigation", () => ({
  notFound: notFoundMock,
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

vi.mock("@open-doing/core/features/projects/service", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@open-doing/core/features/projects/service")
    >();
  return {
    ...actual,
    getWorkspaceProjectBySlug: getWorkspaceProjectBySlugMock,
    listWorkspaceProjects: listWorkspaceProjectsMock,
    listProjectMilestonesWithProgress: listProjectMilestonesWithProgressMock,
    listProjectMembers: listProjectMembersMock,
    listProjectMilestones: listProjectMilestonesMock,
  };
});

vi.mock("@open-doing/core/features/tasks/service", () => ({
  listProjectTasks: listProjectTasksMock,
}));

vi.mock("@open-doing/core/features/tags/service", () => ({
  listTags: listTagsMock,
}));

vi.mock("@open-doing/core/features/workspaces/service", () => ({
  listMembers: listMembersMock,
}));

vi.mock("@open-doing/core/features/projects/dependencies", () => ({
  listProjectDependencies: listProjectDependenciesMock,
}));

vi.mock("@open-doing/core/features/projects/activities", () => ({
  listProjectTimeline: vi.fn(async () => []),
}));

vi.mock("@open-doing/core/features/documents/service", () => ({
  listProjectDocuments: vi.fn(async () => []),
}));

vi.mock("@/features/projects/components/ProjectDetailLayout", () => ({
  ProjectDetailLayout: () => null,
}));
vi.mock("@/features/projects/components/ProjectDetailTabs", () => ({
  ProjectDetailTabs: () => null,
}));
vi.mock("@/features/projects/components/ProjectTimeline", () => ({
  ProjectTimeline: () => null,
}));
vi.mock("@/features/projects/components/ProjectMilestonesPanel", () => ({
  ProjectMilestonesPanel: () => null,
}));
vi.mock("@/features/projects/components/ProjectProgressPanel", () => ({
  ProjectProgressPanel: () => null,
}));
vi.mock("@/features/projects/components/ProjectOverviewPanel", () => ({
  ProjectOverviewPanel: () => null,
}));
vi.mock("@/features/projects/components/ProjectPropertiesPanel", () => ({
  ProjectPropertiesPanel: () => null,
}));
vi.mock("@/features/projects/components/ProjectTasksList", () => ({
  ProjectTasksList: () => null,
}));
vi.mock("@/features/tasks/components/TeamProjectHeader", () => ({
  TeamProjectHeader: () => null,
}));
vi.mock("@/features/kanban/components/SpaceTaskTable", () => ({
  SpaceTaskTable: () => null,
}));
vi.mock("@/features/documents/components/DocumentsCard", () => ({
  DocumentsCard: () => null,
}));

import WorkspaceProjectPage from "./page";

const workspace = {
  id: "11111111-1111-1111-1111-111111111111",
  name: "增长突击队",
  slug: "growth-squad",
  ownerId: "22222222-2222-2222-2222-222222222222",
  createdAt: "2026-01-01T00:00:00.000Z",
};

const guest = {
  id: "44444444-4444-4444-4444-444444444444",
  uid: "doing_0004",
  username: "guest",
  nickname: "Guest",
  gender: null,
  email: null,
  phone: null,
  isAdmin: false,
  isDisabled: false,
  createdAt: "2026-01-01T00:00:00.000Z",
};

describe("WorkspaceProjectPage", () => {
  it("guest 访问非白名单项目（服务层返回 null）一律 notFound，不继续取数", async () => {
    requireWorkspaceAccessMock.mockResolvedValue({
      user: guest,
      workspace,
      membership: {
        id: "55555555-5555-5555-5555-555555555555",
        workspaceId: workspace.id,
        userId: guest.id,
        role: "guest",
        joinedAt: "2026-01-01T00:00:00.000Z",
      },
      guestProjectIds: ["66666666-6666-6666-6666-666666666666"],
    });
    getWorkspaceProjectBySlugMock.mockResolvedValue(null);

    await expect(
      WorkspaceProjectPage({
        params: Promise.resolve({
          workspaceSlug: workspace.slug,
          projectSlug: "secret-project",
        }),
        searchParams: Promise.resolve({}),
      }),
    ).rejects.toThrow("NEXT_NOT_FOUND");

    expect(getWorkspaceProjectBySlugMock).toHaveBeenCalledWith(
      workspace.id,
      "secret-project",
      guest.id,
    );
    expect(listProjectTasksMock).not.toHaveBeenCalled();
    expect(notFoundMock).toHaveBeenCalled();
  });
});
