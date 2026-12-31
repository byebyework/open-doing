import { isValidElement, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

const {
  requireWorkspaceAccessMock,
  resolveTaskRefMock,
  getTaskDetailMock,
  listTaskAttachmentsMock,
  listWorkspaceProjectsMock,
  listProjectMilestonesMock,
  listTagsMock,
  listMembersMock,
  teamTaskDetailClientMock,
} = vi.hoisted(() => ({
  requireWorkspaceAccessMock: vi.fn(),
  resolveTaskRefMock: vi.fn(),
  getTaskDetailMock: vi.fn(),
  listTaskAttachmentsMock: vi.fn(async () => []),
  listWorkspaceProjectsMock: vi.fn(async (): Promise<unknown[]> => []),
  listProjectMilestonesMock: vi.fn(async () => []),
  listTagsMock: vi.fn(async () => []),
  listMembersMock: vi.fn(async () => [
    {
      membership: { id: "m1", role: "member", userId: "member-1" },
      user: {
        id: "member-1",
        uid: "doing_0002",
        username: "member",
        nickname: "Member",
        gender: null,
        email: "member@example.com",
        phone: null,
      },
    },
  ]),
  teamTaskDetailClientMock: vi.fn(() => null),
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

vi.mock("@open-doing/core/features/tasks/service", () => ({
  resolveTaskRef: resolveTaskRefMock,
  getTaskDetail: getTaskDetailMock,
}));

vi.mock("@open-doing/core/features/task-attachments/service", () => ({
  listTaskAttachments: listTaskAttachmentsMock,
}));

vi.mock("@open-doing/core/features/projects/service", () => ({
  listWorkspaceProjects: listWorkspaceProjectsMock,
  listProjectMilestones: listProjectMilestonesMock,
}));

vi.mock("@open-doing/core/features/tags/service", () => ({
  listTags: listTagsMock,
}));

vi.mock("@open-doing/core/features/workspaces/service", () => ({
  listMembers: listMembersMock,
}));

vi.mock("@/features/tasks/components/TeamTaskDetailClient", () => ({
  TeamTaskDetailClient: teamTaskDetailClientMock,
}));

import WorkspaceTaskDetailPage from "./page";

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

const workspace = {
  id: "11111111-1111-1111-1111-111111111111",
  name: "增长突击队",
  slug: "growth-squad",
  prefix: "GROW",
  ownerId: "22222222-2222-2222-2222-222222222222",
  createdAt: "2026-01-01T00:00:00.000Z",
};

const guest = {
  id: "44444444-4444-4444-4444-444444444444",
  uid: "doing_0004",
  username: "guest",
  nickname: "Guest",
  gender: null,
  email: "guest@example.com",
  phone: null,
  isAdmin: false,
  isDisabled: false,
  createdAt: "2026-01-01T00:00:00.000Z",
};

const project = {
  id: "77777777-7777-7777-7777-777777777777",
  workspaceId: workspace.id,
  name: "增长项目",
  slug: "growth",
  status: "in_progress" as const,
  leadId: null,
  priority: "medium" as const,
  tags: [],
  createdAt: "2026-01-01T00:00:00.000Z",
};

const task = {
  id: "88888888-8888-8888-8888-888888888888",
  identifier: "GROW-1",
  projectId: project.id,
  workspaceId: workspace.id,
  workspaceSlug: workspace.slug,
  title: "整理项目里程碑",
  status: "todo" as const,
  priority: "medium" as const,
  assigneeId: null,
  assigneeName: null,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  projectName: project.name,
  progress: 0,
  subtasks: [],
  comments: [],
};

describe("WorkspaceTaskDetailPage", () => {
  it("guest：不加载成员名册，assigneeOptions 为空且权限全部只读", async () => {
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
      guestProjectIds: [project.id],
    });
    resolveTaskRefMock.mockResolvedValue(task.id);
    getTaskDetailMock.mockResolvedValue(task);
    listWorkspaceProjectsMock.mockResolvedValue([project]);

    const element = await WorkspaceTaskDetailPage({
      params: Promise.resolve({
        workspaceSlug: workspace.slug,
        taskRef: task.identifier,
      }),
      searchParams: Promise.resolve({}),
    });

    expect(resolveTaskRefMock).toHaveBeenCalledWith({
      workspaceId: workspace.id,
      workspacePrefix: workspace.prefix,
      taskRef: task.identifier,
    });

    expect(listMembersMock).not.toHaveBeenCalled();
    const elements = collectElements(element);
    const detail = elements.find((el) => el.type === teamTaskDetailClientMock);
    expect(detail).toBeDefined();
    const props = detail!.props as Record<string, unknown>;
    expect(props.assigneeOptions).toEqual([]);
    expect(props.permissions).toEqual({
      canEdit: false,
      canDelete: false,
      canAssign: false,
    });
    expect(props.projectOptions).toEqual([
      { id: project.id, name: project.name, slug: project.slug },
    ]);
    expect(JSON.stringify(props)).not.toContain("member@example.com");
  });

  it("编号链接命中：taskRef 为 PREFIX-N 时按编号解析后取详情", async () => {
    requireWorkspaceAccessMock.mockResolvedValue({
      user: guest,
      workspace,
      membership: {
        id: "55555555-5555-5555-5555-555555555555",
        workspaceId: workspace.id,
        userId: guest.id,
        role: "owner",
        joinedAt: "2026-01-01T00:00:00.000Z",
      },
      guestProjectIds: [],
    });
    resolveTaskRefMock.mockResolvedValue(task.id);
    getTaskDetailMock.mockResolvedValue(task);
    listWorkspaceProjectsMock.mockResolvedValue([project]);

    await WorkspaceTaskDetailPage({
      params: Promise.resolve({ workspaceSlug: workspace.slug, taskRef: "GROW-1" }),
      searchParams: Promise.resolve({}),
    });

    expect(resolveTaskRefMock).toHaveBeenCalledWith({
      workspaceId: workspace.id,
      workspacePrefix: "GROW",
      taskRef: "GROW-1",
    });
    expect(getTaskDetailMock).toHaveBeenCalledWith({
      workspaceId: workspace.id,
      taskId: task.id,
      actorId: guest.id,
    });
  });

  it("前缀不匹配 / 不存在的编号 / uuid 不在本工作空间：解析失败一律 notFound", async () => {
    requireWorkspaceAccessMock.mockResolvedValue({
      user: guest,
      workspace,
      membership: {
        id: "55555555-5555-5555-5555-555555555555",
        workspaceId: workspace.id,
        userId: guest.id,
        role: "owner",
        joinedAt: "2026-01-01T00:00:00.000Z",
      },
      guestProjectIds: [],
    });

    for (const taskRef of ["OTHER-1", "GROW-999", "00000000-0000-0000-0000-000000000000"]) {
      resolveTaskRefMock.mockResolvedValue(null);
      notFoundMock.mockClear();
      await expect(
        WorkspaceTaskDetailPage({
          params: Promise.resolve({ workspaceSlug: workspace.slug, taskRef }),
          searchParams: Promise.resolve({}),
        }),
      ).rejects.toThrow("NEXT_NOT_FOUND");
      expect(notFoundMock).toHaveBeenCalledTimes(1);
      expect(getTaskDetailMock).not.toHaveBeenCalled();
    }
  });

  it("guest 用编号访问非白名单项目任务：详情为 null 时 notFound", async () => {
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
      guestProjectIds: [],
    });
    resolveTaskRefMock.mockResolvedValue(task.id);
    getTaskDetailMock.mockResolvedValue(null);

    await expect(
      WorkspaceTaskDetailPage({
        params: Promise.resolve({ workspaceSlug: workspace.slug, taskRef: "GROW-1" }),
        searchParams: Promise.resolve({}),
      }),
    ).rejects.toThrow("NEXT_NOT_FOUND");
  });
});
