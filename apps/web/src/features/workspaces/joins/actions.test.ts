import { afterEach, describe, expect, it, vi } from "vitest";

import { getCurrentUser } from "@/features/auth/session";
import { WorkspacePermissionError } from "@open-doing/core/features/workspaces/permissions";
import type { WorkspaceJoinRequest } from "@open-doing/types";
import { revalidatePath } from "next/cache";

import {
  approveJoinRequestAction,
  cancelJoinRequestAction,
  createJoinRequestAction,
  declineJoinRequestAction,
  resetJoinCodeAction,
  setJoinCodeEnabledAction,
} from "./actions";
import {
  JoinError,
  approveJoinRequest,
  cancelJoinRequest,
  createJoinRequest,
  declineJoinRequest,
  resetJoinCode,
  setJoinCodeEnabled,
} from "./service";

/**
 * actions 层只负责 session -> actorId -> service 的衔接与错误映射
 * （mock service；真实数据库覆盖在 service.test.ts）。
 */
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

vi.mock("@/features/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/auth/session")>();
  return { ...actual, getCurrentUser: vi.fn() };
});

vi.mock("./service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("./service")>();
  return {
    ...actual,
    createJoinRequest: vi.fn(),
    approveJoinRequest: vi.fn(),
    declineJoinRequest: vi.fn(),
    cancelJoinRequest: vi.fn(),
    resetJoinCode: vi.fn(),
    setJoinCodeEnabled: vi.fn(),
  };
});

const mockGetCurrentUser = vi.mocked(getCurrentUser);
const mockRevalidatePath = vi.mocked(revalidatePath);
const mockCreateJoinRequest = vi.mocked(createJoinRequest);
const mockApproveJoinRequest = vi.mocked(approveJoinRequest);
const mockDeclineJoinRequest = vi.mocked(declineJoinRequest);
const mockCancelJoinRequest = vi.mocked(cancelJoinRequest);
const mockResetJoinCode = vi.mocked(resetJoinCode);
const mockSetJoinCodeEnabled = vi.mocked(setJoinCodeEnabled);

const currentUser = {
  id: "user-id",
  uid: "doing_x7k2m9",
  username: "alice",
  nickname: null,
  gender: null,
  email: null,
  phone: null,
  isAdmin: false,
  isDisabled: false,
  createdAt: "2026-10-01T00:00:00.000Z",
};

const fakeJoinRequest: WorkspaceJoinRequest = {
  id: "00000000-0000-0000-0000-000000000003",
  workspaceId: "00000000-0000-0000-0000-000000000001",
  userId: currentUser.id,
  status: "pending",
  role: "member",
  projectIds: [],
  createdAt: "2026-10-23T00:00:00.000Z",
  respondedAt: null,
  respondedById: null,
};

describe("凭码加入 actions", () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  it("未登录：每个 action 都返回「请先登录」，且不触达 service / 不刷新缓存", async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    expect(await createJoinRequestAction({ code: "K7M29XQ4" })).toEqual({
      ok: false,
      errors: { form: "请先登录" },
    });
    expect(
      await approveJoinRequestAction({ requestId: fakeJoinRequest.id, role: "member" }),
    ).toEqual({ ok: false, errors: { form: "请先登录" } });
    expect(await declineJoinRequestAction({ requestId: fakeJoinRequest.id })).toEqual({
      ok: false,
      errors: { form: "请先登录" },
    });
    expect(await cancelJoinRequestAction({ requestId: fakeJoinRequest.id })).toEqual({
      ok: false,
      errors: { form: "请先登录" },
    });
    expect(await resetJoinCodeAction({ workspaceId: fakeJoinRequest.workspaceId })).toEqual({
      ok: false,
      errors: { form: "请先登录" },
    });
    expect(
      await setJoinCodeEnabledAction({ workspaceId: fakeJoinRequest.workspaceId, enabled: false }),
    ).toEqual({ ok: false, errors: { form: "请先登录" } });

    expect(mockCreateJoinRequest).not.toHaveBeenCalled();
    expect(mockApproveJoinRequest).not.toHaveBeenCalled();
    expect(mockDeclineJoinRequest).not.toHaveBeenCalled();
    expect(mockCancelJoinRequest).not.toHaveBeenCalled();
    expect(mockResetJoinCode).not.toHaveBeenCalled();
    expect(mockSetJoinCodeEnabled).not.toHaveBeenCalled();
    expect(mockRevalidatePath).not.toHaveBeenCalled();
  });

  describe("createJoinRequestAction", () => {
    it("成功：以会话用户为 actorId 调 service，透传申请并刷新布局", async () => {
      mockGetCurrentUser.mockResolvedValue(currentUser);
      mockCreateJoinRequest.mockResolvedValue(fakeJoinRequest);

      const result = await createJoinRequestAction({ code: "K7M29XQ4" });

      expect(result).toEqual({ ok: true, data: fakeJoinRequest });
      expect(mockCreateJoinRequest).toHaveBeenCalledWith({
        code: "K7M29XQ4",
        actorId: currentUser.id,
      });
      expect(mockRevalidatePath).toHaveBeenCalledWith("/", "layout");
    });

    it("JoinError(field=code) 映射为 code 字段错误，不刷新缓存", async () => {
      mockGetCurrentUser.mockResolvedValue(currentUser);
      mockCreateJoinRequest.mockRejectedValue(new JoinError("CODE_INVALID", "入群码无效", "code"));

      const result = await createJoinRequestAction({ code: "BADCODE1" });

      expect(result).toEqual({ ok: false, errors: { code: "入群码无效" } });
      expect(mockRevalidatePath).not.toHaveBeenCalled();
    });
  });

  describe("approveJoinRequestAction", () => {
    it("成功：透传角色与项目并刷新布局", async () => {
      mockGetCurrentUser.mockResolvedValue(currentUser);
      mockApproveJoinRequest.mockResolvedValue({
        ...fakeJoinRequest,
        status: "approved",
        role: "guest",
        projectIds: ["project-1"],
      });

      const result = await approveJoinRequestAction({
        requestId: fakeJoinRequest.id,
        role: "guest",
        projectIds: ["project-1"],
      });

      expect(result).toMatchObject({ ok: true, data: { status: "approved", role: "guest" } });
      expect(mockApproveJoinRequest).toHaveBeenCalledWith({
        requestId: fakeJoinRequest.id,
        actorId: currentUser.id,
        role: "guest",
        projectIds: ["project-1"],
      });
      expect(mockRevalidatePath).toHaveBeenCalledWith("/", "layout");
    });

    it("权限错误映射为 forbidden", async () => {
      mockGetCurrentUser.mockResolvedValue(currentUser);
      mockApproveJoinRequest.mockRejectedValue(new WorkspacePermissionError("workspace:invite"));

      const result = await approveJoinRequestAction({
        requestId: fakeJoinRequest.id,
        role: "member",
      });

      expect(result).toEqual({ ok: false, errors: { form: "没有权限执行该操作" } });
    });

    it("JoinError 的 projectIds 字段错误按 i18n 目录翻译", async () => {
      mockGetCurrentUser.mockResolvedValue(currentUser);
      mockApproveJoinRequest.mockRejectedValue(
        new JoinError("VALIDATION", "fallback", "projectIds", { key: "guestProjectsRequired" }),
      );

      const result = await approveJoinRequestAction({
        requestId: fakeJoinRequest.id,
        role: "guest",
      });

      expect(result).toEqual({ ok: false, errors: { projectIds: "游客必须选择至少一个项目" } });
    });
  });

  describe("declineJoinRequestAction", () => {
    it("成功：以会话用户为 actorId 调 service 并刷新布局", async () => {
      mockGetCurrentUser.mockResolvedValue(currentUser);
      mockDeclineJoinRequest.mockResolvedValue({
        ...fakeJoinRequest,
        status: "declined",
        respondedAt: "2026-10-23T01:00:00.000Z",
        respondedById: currentUser.id,
      });

      const result = await declineJoinRequestAction({ requestId: fakeJoinRequest.id });

      expect(result).toMatchObject({ ok: true, data: { status: "declined" } });
      expect(mockDeclineJoinRequest).toHaveBeenCalledWith({
        requestId: fakeJoinRequest.id,
        actorId: currentUser.id,
      });
      expect(mockRevalidatePath).toHaveBeenCalledWith("/", "layout");
    });
  });

  describe("cancelJoinRequestAction", () => {
    it("成功：以会话用户为 actorId 调 service 并刷新布局", async () => {
      mockGetCurrentUser.mockResolvedValue(currentUser);
      mockCancelJoinRequest.mockResolvedValue({
        ...fakeJoinRequest,
        status: "cancelled",
      });

      const result = await cancelJoinRequestAction({ requestId: fakeJoinRequest.id });

      expect(result).toMatchObject({ ok: true, data: { status: "cancelled" } });
      expect(mockCancelJoinRequest).toHaveBeenCalledWith({
        requestId: fakeJoinRequest.id,
        actorId: currentUser.id,
      });
    });
  });

  describe("resetJoinCodeAction / setJoinCodeEnabledAction", () => {
    it("resetJoinCodeAction：以会话用户为 actorId 调 service 并返回新码", async () => {
      mockGetCurrentUser.mockResolvedValue(currentUser);
      mockResetJoinCode.mockResolvedValue("K7M29XQ4");

      const result = await resetJoinCodeAction({ workspaceId: fakeJoinRequest.workspaceId });

      expect(result).toEqual({ ok: true, data: { joinCode: "K7M29XQ4" } });
      expect(mockResetJoinCode).toHaveBeenCalledWith({
        workspaceId: fakeJoinRequest.workspaceId,
        actorId: currentUser.id,
      });
    });

    it("setJoinCodeEnabledAction：以会话用户为 actorId 调 service 并回传开关值", async () => {
      mockGetCurrentUser.mockResolvedValue(currentUser);
      mockSetJoinCodeEnabled.mockResolvedValue(undefined);

      const result = await setJoinCodeEnabledAction({
        workspaceId: fakeJoinRequest.workspaceId,
        enabled: false,
      });

      expect(result).toEqual({ ok: true, data: { joinCodeEnabled: false } });
      expect(mockSetJoinCodeEnabled).toHaveBeenCalledWith({
        workspaceId: fakeJoinRequest.workspaceId,
        actorId: currentUser.id,
        enabled: false,
      });
    });
  });
});
