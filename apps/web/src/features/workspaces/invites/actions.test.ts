import { afterEach, describe, expect, it, vi } from "vitest";

import { getCurrentUser } from "@/features/auth/session";
import { WorkspacePermissionError } from "@open-doing/core/features/workspaces/permissions";
import { WorkspaceError } from "@open-doing/core/features/workspaces/service";
import type { WorkspaceInvite } from "@open-doing/types";

import { inviteMemberAction, rescindInviteAction, respondToInviteAction } from "./actions";
import { InviteError, inviteMember, rescindInvite, respondToInvite } from "./service";

/**
 * actions 层只负责 session -> actorId -> service 的衔接与错误映射
 * （mock service；service 真实覆盖在 service.test.ts）。
 */
vi.mock("@/features/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/auth/session")>();
  return { ...actual, getCurrentUser: vi.fn() };
});

vi.mock("./service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./service")>();
  return { ...actual, inviteMember: vi.fn(), rescindInvite: vi.fn(), respondToInvite: vi.fn() };
});

const mockGetCurrentUser = vi.mocked(getCurrentUser);
const mockInviteMember = vi.mocked(inviteMember);
const mockRescindInvite = vi.mocked(rescindInvite);
const mockRespondToInvite = vi.mocked(respondToInvite);

const fakeInvite: WorkspaceInvite = {
  id: "00000000-0000-0000-0000-000000000003",
  workspaceId: "00000000-0000-0000-0000-000000000001",
  inviteeId: "00000000-0000-0000-0000-000000000002",
  invitedById: "00000000-0000-0000-0000-000000000004",
  status: "pending",
  role: "member",
  projectIds: [],
  createdAt: "2026-10-23T00:00:00.000Z",
  respondedAt: null,
};

const owner = {
  id: "owner-id",
  uid: "doing_x7k2m9",
  username: "owner",
  nickname: null,
  gender: null,
  email: null,
  phone: null,
  isAdmin: false,
  isDisabled: false,
  createdAt: "2026-10-01T00:00:00.000Z",
};

describe("邀请 actions", () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  it("inviteMemberAction：未登录返回「请先登录」", async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    expect(
      await inviteMemberAction({
        workspaceId: fakeInvite.workspaceId,
        uid: "doing_x7k2m9",
        role: "member",
      }),
    ).toEqual({ ok: false, errors: { form: "请先登录" } });
    expect(mockInviteMember).not.toHaveBeenCalled();
  });

  it("inviteMemberAction：member 直调被拒（权限错误映射为 form 错误）", async () => {
    mockGetCurrentUser.mockResolvedValue({ ...owner, id: "member-id" });
    mockInviteMember.mockRejectedValue(new WorkspacePermissionError("workspace:invite"));

    expect(
      await inviteMemberAction({
        workspaceId: fakeInvite.workspaceId,
        uid: "doing_9ar45e",
        role: "member",
      }),
    ).toEqual({ ok: false, errors: { form: "没有权限执行该操作" } });
  });

  it("inviteMemberAction：UID 无效映射为 uid 字段错误", async () => {
    mockGetCurrentUser.mockResolvedValue(owner);
    mockInviteMember.mockRejectedValue(new InviteError("UID_NOT_FOUND", "UID 无效", "uid"));

    expect(
      await inviteMemberAction({
        workspaceId: fakeInvite.workspaceId,
        uid: "doing_zzzzzz",
        role: "member",
      }),
    ).toEqual({ ok: false, errors: { uid: "UID 无效" } });
  });

  it("inviteMemberAction：guest 项目字段错误按 i18n 目录翻译", async () => {
    mockGetCurrentUser.mockResolvedValue(owner);
    mockInviteMember.mockRejectedValue(
      new InviteError("VALIDATION", "fallback", "projectIds", { key: "guestProjectsRequired" }),
    );

    expect(
      await inviteMemberAction({
        workspaceId: fakeInvite.workspaceId,
        uid: "doing_9ar45e",
        role: "guest",
      }),
    ).toEqual({ ok: false, errors: { projectIds: "游客必须选择至少一个项目" } });
  });

  it("inviteMemberAction：WorkspaceError 也映射到字段错误", async () => {
    mockGetCurrentUser.mockResolvedValue(owner);
    mockInviteMember.mockRejectedValue(
      new WorkspaceError("VALIDATION", "fallback", "projectIds", {
        key: "guestProjectsInvalid",
      }),
    );

    expect(
      await inviteMemberAction({
        workspaceId: fakeInvite.workspaceId,
        uid: "doing_9ar45e",
        role: "guest",
        projectIds: ["project-1"],
      }),
    ).toEqual({ ok: false, errors: { projectIds: "所选项目不属于该工作空间" } });
  });

  it("inviteMemberAction：成功路径以会话用户为 actorId 调 service 并透传角色/项目", async () => {
    mockGetCurrentUser.mockResolvedValue(owner);
    mockInviteMember.mockResolvedValue(fakeInvite);

    const result = await inviteMemberAction({
      workspaceId: fakeInvite.workspaceId,
      uid: "doing_9ar45e",
      role: "guest",
      projectIds: ["project-1"],
    });

    expect(result).toEqual({ ok: true, data: fakeInvite });
    expect(mockInviteMember).toHaveBeenCalledWith({
      workspaceId: fakeInvite.workspaceId,
      actorId: owner.id,
      uid: "doing_9ar45e",
      role: "guest",
      projectIds: ["project-1"],
    });
  });

  it("rescindInviteAction：以会话用户为 actorId 调 service", async () => {
    mockGetCurrentUser.mockResolvedValue(owner);
    mockRescindInvite.mockResolvedValue({ ...fakeInvite, status: "rescinded" });

    const result = await rescindInviteAction({
      inviteId: fakeInvite.id,
      workspaceId: fakeInvite.workspaceId,
    });

    expect(result).toMatchObject({ ok: true, data: { status: "rescinded" } });
    expect(mockRescindInvite).toHaveBeenCalledWith({
      inviteId: fakeInvite.id,
      workspaceId: fakeInvite.workspaceId,
      actorId: owner.id,
    });
  });

  it("respondToInviteAction：以会话用户为 actorId 调 service", async () => {
    mockGetCurrentUser.mockResolvedValue({ ...owner, id: "invitee-id" });
    mockRespondToInvite.mockResolvedValue({
      id: fakeInvite.workspaceId,
      name: "效率工程部",
      slug: "team",
      prefix: "TEAM",
      ownerId: "owner-id",
      createdAt: "2026-10-01T00:00:00.000Z",
    });

    const result = await respondToInviteAction({ inviteId: fakeInvite.id, accept: true });

    expect(result).toMatchObject({ ok: true, data: { slug: "team" } });
    expect(mockRespondToInvite).toHaveBeenCalledWith({
      inviteId: fakeInvite.id,
      actorId: "invitee-id",
      accept: true,
    });
  });
});
