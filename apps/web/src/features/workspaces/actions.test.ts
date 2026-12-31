import { afterEach, describe, expect, it, vi } from "vitest";

import { getCurrentUser } from "@/features/auth/session";
import { WorkspacePermissionError } from "@open-doing/core/features/workspaces/permissions";
import { WorkspaceError, createWorkspace, renameWorkspace } from "@open-doing/core/features/workspaces/service";
import type { Workspace } from "@open-doing/types";

import { createWorkspaceAction, renameWorkspaceAction } from "./actions";

/**
 * actions 层只负责 session -> actorId -> service 的衔接与错误映射。
 * Server Action 的默认 DB client 在模块作用域解析，无法在测试里
 * 指向测试库，因此 mock service；service 的真实数据库覆盖在
 * core service.test.ts。
 */
vi.mock("@/features/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/auth/session")>();
  return { ...actual, getCurrentUser: vi.fn() };
});

vi.mock("@open-doing/core/features/workspaces/service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@open-doing/core/features/workspaces/service")>();
  return { ...actual, createWorkspace: vi.fn(), renameWorkspace: vi.fn() };
});

const mockGetCurrentUser = vi.mocked(getCurrentUser);
const mockCreateWorkspace = vi.mocked(createWorkspace);
const mockRenameWorkspace = vi.mocked(renameWorkspace);

const fakeWorkspace: Workspace = {
  id: "00000000-0000-0000-0000-000000000001",
  name: "增长突击队",
  slug: "growth-squad",
  prefix: "GROW",
  ownerId: "00000000-0000-0000-0000-000000000002",
  createdAt: "2026-10-23T00:00:00.000Z",
};

const currentUser = {
  id: fakeWorkspace.ownerId,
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

describe("工作空间 actions", () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  it("未登录：返回 form 错误「请先登录」，且不触达 service", async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    const result = await createWorkspaceAction({ name: "增长突击队", prefix: "GROW" });

    expect(result).toEqual({ ok: false, errors: { form: "请先登录" } });
    expect(mockCreateWorkspace).not.toHaveBeenCalled();
  });

  it("已登录：以当前用户为 actorId 调 service，返回 ok:true 与 Workspace", async () => {
    mockGetCurrentUser.mockResolvedValue(currentUser);
    mockCreateWorkspace.mockResolvedValue(fakeWorkspace);

    const result = await createWorkspaceAction({ name: "增长突击队", prefix: "GROW" });

    expect(result).toEqual({ ok: true, data: fakeWorkspace });
    expect(mockCreateWorkspace).toHaveBeenCalledWith({ name: "增长突击队", prefix: "GROW" }, fakeWorkspace.ownerId);
  });

  it("名称非法：WorkspaceError 映射为 name 字段错误", async () => {
    mockGetCurrentUser.mockResolvedValue(currentUser);
    mockCreateWorkspace.mockRejectedValue(
      new WorkspaceError("VALIDATION", "工作空间名称需为 2–30 个字符", "name"),
    );

    const result = await createWorkspaceAction({ name: "团", prefix: "T" });

    expect(result).toEqual({
      ok: false,
      errors: { name: "工作空间名称需为 2–30 个字符" },
    });
  });

  it("WorkspaceError 携带 i18n 时按目录翻译并落对应字段", async () => {
    mockGetCurrentUser.mockResolvedValue(currentUser);
    mockCreateWorkspace.mockRejectedValue(
      new WorkspaceError("VALIDATION", "fallback", "name", {
        key: "nameLength",
        params: { min: 2, max: 30 },
      }),
    );

    const result = await createWorkspaceAction({ name: "团", prefix: "T" });

    expect(result).toEqual({
      ok: false,
      errors: { name: "工作空间名称需为 2–30 个字符" },
    });
  });

  it("renameWorkspaceAction：未登录返回「请先登录」", async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    expect(await renameWorkspaceAction({ workspaceId: fakeWorkspace.id, name: "新名字" })).toEqual({
      ok: false,
      errors: { form: "请先登录" },
    });
  });

  it("renameWorkspaceAction：member 直调被拒（权限错误映射为 form 错误）", async () => {
    mockGetCurrentUser.mockResolvedValue({ ...currentUser, id: "member-id" });
    mockRenameWorkspace.mockRejectedValue(new WorkspacePermissionError("workspace:rename"));

    const result = await renameWorkspaceAction({ workspaceId: fakeWorkspace.id, name: "新名字" });

    expect(result).toEqual({ ok: false, errors: { form: "没有权限执行该操作" } });
  });

  it("renameWorkspaceAction：成功路径以会话用户为 actorId 调 service", async () => {
    mockGetCurrentUser.mockResolvedValue(currentUser);
    mockRenameWorkspace.mockResolvedValue({ ...fakeWorkspace, name: "新名字" });

    const result = await renameWorkspaceAction({ workspaceId: fakeWorkspace.id, name: "新名字" });

    expect(result).toEqual({ ok: true, data: { ...fakeWorkspace, name: "新名字" } });
    expect(mockRenameWorkspace).toHaveBeenCalledWith({
      workspaceId: fakeWorkspace.id,
      actorId: currentUser.id,
      name: "新名字",
    });
  });
});
