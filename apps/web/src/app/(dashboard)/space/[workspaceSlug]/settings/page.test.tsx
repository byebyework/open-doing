import { isValidElement, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

const {
  requireWorkspaceAccessMock,
  listMembersMock,
  leaveTeamButtonMock,
  listPendingSentInvitesMock,
  getWorkspaceJoinSettingsMock,
  listWorkspaceJoinRequestsMock,
  memberListMock,
  inviteMemberFormMock,
} = vi.hoisted(() => ({
  requireWorkspaceAccessMock: vi.fn(),
  listMembersMock: vi.fn(async () => []),
  leaveTeamButtonMock: vi.fn(() => null),
  listPendingSentInvitesMock: vi.fn(async () => []),
  getWorkspaceJoinSettingsMock: vi.fn(async () => ({
    joinCode: "ABCDEFGH",
    joinCodeEnabled: true,
  })),
  listWorkspaceJoinRequestsMock: vi.fn(async () => []),
  memberListMock: vi.fn(() => null),
  inviteMemberFormMock: vi.fn(() => null),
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

vi.mock("@open-doing/core/features/workspaces/service", async (importOriginal) => {
  const actual =
    await importOriginal<
      typeof import("@open-doing/core/features/workspaces/service")
    >();
  return { ...actual, listMembers: listMembersMock };
});

vi.mock("@/features/workspaces/invites/service", () => ({
  listPendingSentInvites: listPendingSentInvitesMock,
}));

vi.mock("@/features/workspaces/joins/service", () => ({
  getWorkspaceJoinSettings: getWorkspaceJoinSettingsMock,
  listWorkspaceJoinRequests: listWorkspaceJoinRequestsMock,
}));

vi.mock("@/features/workspaces/components/InviteMemberForm", () => ({
  InviteMemberForm: inviteMemberFormMock,
}));
vi.mock("@/features/workspaces/components/MemberList", () => ({
  MemberList: memberListMock,
}));
vi.mock("@/features/workspaces/components/RenameTeamForm", () => ({
  RenameTeamForm: () => null,
}));
vi.mock("@/features/workspaces/components/RescindInviteButton", () => ({
  RescindInviteButton: () => null,
}));
vi.mock("@/features/workspaces/members/components/DissolveTeamButton", () => ({
  DissolveTeamButton: () => null,
}));
vi.mock("@/features/workspaces/members/components/LeaveTeamButton", () => ({
  LeaveTeamButton: leaveTeamButtonMock,
}));
vi.mock("@/features/workspaces/members/components/TransferTeamButton", () => ({
  TransferTeamButton: () => null,
}));
vi.mock("@/features/workspaces/joins/components/JoinCodeSettings", () => ({
  JoinCodeSettings: () => null,
}));
vi.mock("@/features/workspaces/joins/components/JoinRequestList", () => ({
  JoinRequestList: () => null,
}));

import WorkspaceSettingsPage from "./page";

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

describe("WorkspaceSettingsPage", () => {
  it("guest 仅渲染工作空间名称与退出入口，不加载成员名册/管理区块", async () => {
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

    const element = await WorkspaceSettingsPage({
      params: Promise.resolve({ workspaceSlug: workspace.slug }),
      searchParams: Promise.resolve({}),
    });
    const texts = collectText(element).join(" ");
    const elements = collectElements(element);

    expect(listMembersMock).not.toHaveBeenCalled();
    expect(listPendingSentInvitesMock).not.toHaveBeenCalled();
    expect(getWorkspaceJoinSettingsMock).not.toHaveBeenCalled();
    expect(listWorkspaceJoinRequestsMock).not.toHaveBeenCalled();
    expect(memberListMock).not.toHaveBeenCalled();
    expect(inviteMemberFormMock).not.toHaveBeenCalled();

    const leaveButton = elements.find((el) => el.type === leaveTeamButtonMock);
    expect(leaveButton).toBeDefined();
    expect(leaveButton!.props).toEqual({ teamSlug: workspace.slug });
    expect(texts).toContain(workspace.name);
    expect(texts).toContain("退出团队");
    expect(texts).not.toContain("成员（");
    expect(texts).not.toContain("邀请成员");
    expect(texts).not.toContain("凭码加入");
    expect(texts).not.toContain("团队信息");
  });
});
