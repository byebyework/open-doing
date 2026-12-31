import { afterEach, describe, expect, it, vi } from "vitest";

import { getCurrentUser } from "@/features/auth/session";
import { revalidatePath } from "next/cache";

import { WorkspacePermissionError, getMembership } from "@open-doing/core/features/workspaces/permissions";
import {
  WorkspaceError,
  dissolveWorkspace,
  getWorkspaceBySlug,
  transferWorkspace,
} from "@open-doing/core/features/workspaces/service";
import { changeMemberRole } from "@open-doing/core/features/workspaces/members";

import {
  changeMemberRoleAction,
  dissolveWorkspaceAction,
  leaveWorkspaceAction,
  removeMemberAction,
  transferWorkspaceAction,
} from "./actions";
import { MemberError, WorkspacePolicyError, leaveWorkspace, removeMember } from "./service";

/**
 * actions 层只负责 session -> slug 解析 -> service 的衔接与错误映射
 * （mock service；真实覆盖在 service.test.ts）。
 */
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

vi.mock("@/features/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/auth/session")>();
  return { ...actual, getCurrentUser: vi.fn() };
});

vi.mock("@open-doing/core/features/workspaces/permissions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@open-doing/core/features/workspaces/permissions")>();
  return { ...actual, getMembership: vi.fn() };
});

vi.mock("@open-doing/core/features/workspaces/service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@open-doing/core/features/workspaces/service")>();
  return {
    ...actual,
    getWorkspaceBySlug: vi.fn(),
    transferWorkspace: vi.fn(),
    dissolveWorkspace: vi.fn(),
  };
});

vi.mock("@open-doing/core/features/workspaces/members", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@open-doing/core/features/workspaces/members")>();
  return { ...actual, changeMemberRole: vi.fn() };
});

vi.mock("./service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./service")>();
  return {
    ...actual,
    removeMember: vi.fn(),
    leaveWorkspace: vi.fn(),
  };
});

const mockGetCurrentUser = vi.mocked(getCurrentUser);
const mockGetMembership = vi.mocked(getMembership);
const mockGetWorkspaceBySlug = vi.mocked(getWorkspaceBySlug);
const mockTransferWorkspace = vi.mocked(transferWorkspace);
const mockDissolveWorkspace = vi.mocked(dissolveWorkspace);
const mockChangeMemberRole = vi.mocked(changeMemberRole);
const mockRevalidatePath = vi.mocked(revalidatePath);
const mockRemoveMember = vi.mocked(removeMember);
const mockLeaveWorkspace = vi.mocked(leaveWorkspace);

const currentUser = {
  id: "user-id",
  uid: "doing_x7k2m9",
  username: "admin",
  nickname: null,
  gender: null,
  email: null,
  phone: null,
  isAdmin: false,
  isDisabled: false,
  createdAt: "2026-10-01T00:00:00.000Z",
};

const workspace = {
  id: "workspace-id",
  name: "增长突击队",
  slug: "growth-squad",
  prefix: "GROW",
  ownerId: "owner-id",
  createdAt: "2026-10-01T00:00:00.000Z",
};

const membership = {
  id: "membership-id",
  workspaceId: workspace.id,
  userId: currentUser.id,
  role: "admin" as const,
  joinedAt: "2026-10-01T00:00:00.000Z",
};

function setupActor() {
  mockGetCurrentUser.mockResolvedValue(currentUser);
  mockGetWorkspaceBySlug.mockResolvedValue(workspace);
  mockGetMembership.mockResolvedValue(membership);
}

describe("成员移除 / 主动退出 actions", () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  it("未登录返回「请先登录」", async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    expect(
      await removeMemberAction({ workspaceSlug: workspace.slug, targetUserId: "member-id" }),
    ).toEqual({ ok: false, errors: { form: "请先登录" } });
    expect(await leaveWorkspaceAction({ workspaceSlug: workspace.slug })).toEqual({
      ok: false,
      errors: { form: "请先登录" },
    });
    expect(
      await changeMemberRoleAction({
        workspaceSlug: workspace.slug,
        userId: "member-id",
        role: "member",
      }),
    ).toEqual({ ok: false, errors: { form: "请先登录" } });
    expect(mockGetWorkspaceBySlug).not.toHaveBeenCalled();
  });

  it("工作空间不存在或调用者非成员 → 「工作空间不存在或无权访问」", async () => {
    mockGetCurrentUser.mockResolvedValue(currentUser);
    mockGetWorkspaceBySlug.mockResolvedValue(null);

    expect(
      await removeMemberAction({ workspaceSlug: "missing", targetUserId: "member-id" }),
    ).toEqual({ ok: false, errors: { form: "工作空间不存在或无权访问" } });

    mockGetWorkspaceBySlug.mockResolvedValue(workspace);
    mockGetMembership.mockResolvedValue(null);

    expect(await leaveWorkspaceAction({ workspaceSlug: workspace.slug })).toEqual({
      ok: false,
      errors: { form: "工作空间不存在或无权访问" },
    });
  });

  it("removeMemberAction：以会话用户为 actorId 调 service 并刷新布局", async () => {
    setupActor();

    const result = await removeMemberAction({
      workspaceSlug: workspace.slug,
      targetUserId: "member-id",
    });

    expect(result).toEqual({ ok: true, data: null });
    expect(mockRemoveMember).toHaveBeenCalledWith({
      workspaceId: workspace.id,
      targetUserId: "member-id",
      actorId: currentUser.id,
    });
    expect(mockRevalidatePath).toHaveBeenCalledWith("/", "layout");
  });

  it("removeMemberAction：MemberError 携带 i18n 时按目录翻译", async () => {
    setupActor();
    mockRemoveMember.mockRejectedValue(
      new MemberError("NOT_FOUND", "fallback", { key: "memberNotFound" }),
    );

    expect(
      await removeMemberAction({ workspaceSlug: workspace.slug, targetUserId: "member-id" }),
    ).toEqual({ ok: false, errors: { form: "成员不存在或已退出" } });
  });

  it("leaveWorkspaceAction：成功并刷新布局", async () => {
    setupActor();

    expect(await leaveWorkspaceAction({ workspaceSlug: workspace.slug })).toEqual({
      ok: true,
      data: null,
    });
    expect(mockLeaveWorkspace).toHaveBeenCalledWith({
      workspaceId: workspace.id,
      actorId: currentUser.id,
    });
    expect(mockRevalidatePath).toHaveBeenCalledWith("/", "layout");
  });

  it("leaveWorkspaceAction：owner 策略错误透出 i18n 文案", async () => {
    setupActor();
    mockLeaveWorkspace.mockRejectedValue(
      new WorkspacePolicyError("workspace:leave", "fallback", { key: "leaveOwnerFirst" }),
    );

    expect(await leaveWorkspaceAction({ workspaceSlug: workspace.slug })).toEqual({
      ok: false,
      errors: { form: "请先转让工作空间或解散工作空间" },
    });
  });

  it("权限错误映射为 forbidden", async () => {
    setupActor();
    mockRemoveMember.mockRejectedValue(new WorkspacePermissionError("workspace:remove_member"));

    expect(
      await removeMemberAction({ workspaceSlug: workspace.slug, targetUserId: "member-id" }),
    ).toEqual({ ok: false, errors: { form: "没有权限执行该操作" } });
  });

  it("transferWorkspaceAction：调用 core transferWorkspace 并刷新布局", async () => {
    setupActor();
    mockTransferWorkspace.mockResolvedValue(workspace);

    expect(
      await transferWorkspaceAction({ workspaceSlug: workspace.slug, targetUserId: "member-id" }),
    ).toEqual({ ok: true, data: null });
    expect(mockTransferWorkspace).toHaveBeenCalledWith({
      workspaceId: workspace.id,
      actorId: currentUser.id,
      targetUserId: "member-id",
    });
    expect(mockRevalidatePath).toHaveBeenCalledWith("/", "layout");
  });

  it("dissolveWorkspaceAction：调用 core dissolveWorkspace 并刷新布局", async () => {
    setupActor();
    mockDissolveWorkspace.mockResolvedValue(undefined);

    expect(await dissolveWorkspaceAction({ workspaceSlug: workspace.slug })).toEqual({
      ok: true,
      data: null,
    });
    expect(mockDissolveWorkspace).toHaveBeenCalledWith({
      workspaceId: workspace.id,
      actorId: currentUser.id,
    });
    expect(mockRevalidatePath).toHaveBeenCalledWith("/", "layout");
  });

  it("transfer/dissolve 的 WorkspaceError 透出字段文案", async () => {
    setupActor();
    mockTransferWorkspace.mockRejectedValue(
      new WorkspaceError("VALIDATION", "fallback", "form", { key: "targetNotEligible" }),
    );
    mockDissolveWorkspace.mockRejectedValue(
      new WorkspaceError("VALIDATION", "fallback", "form", { key: "defaultWorkspaceProtected" }),
    );

    expect(
      await transferWorkspaceAction({ workspaceSlug: workspace.slug, targetUserId: "guest-id" }),
    ).toEqual({ ok: false, errors: { form: "只能转让给成员或管理员" } });

    expect(await dissolveWorkspaceAction({ workspaceSlug: workspace.slug })).toEqual({
      ok: false,
      errors: { form: "默认工作空间不可解散" },
    });
  });

  it("changeMemberRoleAction：透传角色/项目并以会话用户为 actorId 调 core service", async () => {
    setupActor();
    mockChangeMemberRole.mockResolvedValue(undefined);

    const result = await changeMemberRoleAction({
      workspaceSlug: workspace.slug,
      userId: "member-id",
      role: "guest",
      projectIds: ["project-1"],
    });

    expect(result).toEqual({ ok: true, data: null });
    expect(mockChangeMemberRole).toHaveBeenCalledWith({
      workspaceId: workspace.id,
      actorId: currentUser.id,
      userId: "member-id",
      role: "guest",
      projectIds: ["project-1"],
    });
    expect(mockRevalidatePath).toHaveBeenCalledWith("/", "layout");
  });

  it("changeMemberRoleAction：WorkspaceError 落 role / projectIds 字段", async () => {
    setupActor();
    mockChangeMemberRole.mockRejectedValueOnce(
      new WorkspaceError("VALIDATION", "fallback", "projectIds", {
        key: "guestProjectsRequired",
      }),
    );

    expect(
      await changeMemberRoleAction({
        workspaceSlug: workspace.slug,
        userId: "member-id",
        role: "guest",
      }),
    ).toEqual({ ok: false, errors: { projectIds: "游客必须选择至少一个项目" } });

    mockChangeMemberRole.mockRejectedValueOnce(
      new WorkspaceError("VALIDATION", "fallback", "role", { key: "roleInvalid" }),
    );

    expect(
      await changeMemberRoleAction({
        workspaceSlug: workspace.slug,
        userId: "member-id",
        role: "owner",
      }),
    ).toEqual({ ok: false, errors: { role: "无效的角色" } });
  });

  it("changeMemberRoleAction：权限边界错误映射为 forbidden", async () => {
    setupActor();
    mockChangeMemberRole.mockRejectedValue(new WorkspacePermissionError("workspace:change_role"));

    expect(
      await changeMemberRoleAction({
        workspaceSlug: workspace.slug,
        userId: "owner-id",
        role: "member",
      }),
    ).toEqual({ ok: false, errors: { form: "没有权限执行该操作" } });
  });
});
