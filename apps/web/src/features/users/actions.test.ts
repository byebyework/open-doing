import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import zhMessages from "@/i18n/messages/zh.json";
import { getCurrentUser } from "@/features/auth/session";

import {
  updateAvatarAction,
  updateLanguageAction,
  updateProfileAction,
  updateReminderPrefsAction,
} from "./actions";
import { removeUploadedAvatarObject } from "./avatar-storage";
import {
  updateProfile,
  updateUserImage,
  updateUserLanguage,
  UserError,
  type UserProfile,
} from "@open-doing/core/features/users/service";

/**
 * actions 层只负责 session -> service -> cookie 的衔接与错误映射
 * （mock service / session / cookies；真实数据库覆盖在 service.test.ts）。
 */
const cookieSet = vi.fn();

vi.mock("next/headers", () => ({
  cookies: vi.fn(async () => ({
    set: cookieSet,
    get: vi.fn(),
  })),
}));

vi.mock("@/features/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/auth/session")>();
  return { ...actual, getCurrentUser: vi.fn() };
});

vi.mock("@open-doing/core/features/users/service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@open-doing/core/features/users/service")>();
  return {
    ...actual,
    updateUserLanguage: vi.fn(),
    updateProfile: vi.fn(),
    updateUserImage: vi.fn(),
  };
});

vi.mock("./avatar-storage", () => ({
  removeUploadedAvatarObject: vi.fn(async () => {}),
}));

const mockGetCurrentUser = vi.mocked(getCurrentUser);
const mockUpdateUserLanguage = vi.mocked(updateUserLanguage);
const mockUpdateProfile = vi.mocked(updateProfile);
const mockUpdateUserImage = vi.mocked(updateUserImage);
const mockRemoveUploadedAvatarObject = vi.mocked(removeUploadedAvatarObject);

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

describe("切换界面语言 action", () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  it("未登录：返回「请先登录」，不触达 service / 不写 cookie", async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    expect(await updateLanguageAction({ language: "en" })).toEqual({
      ok: false,
      errors: { form: "请先登录" },
    });
    expect(mockUpdateUserLanguage).not.toHaveBeenCalled();
    expect(cookieSet).not.toHaveBeenCalled();
  });

  it("已登录：更新 DB 并把 od_locale cookie 写为对应语言", async () => {
    mockGetCurrentUser.mockResolvedValue(currentUser);
    mockUpdateUserLanguage.mockResolvedValue("en");

    expect(await updateLanguageAction({ language: "en" })).toEqual({
      ok: true,
      data: undefined,
    });
    expect(mockUpdateUserLanguage).toHaveBeenCalledWith({
      userId: currentUser.id,
      language: "en",
    });
    expect(cookieSet).toHaveBeenCalledWith(
      "od_locale",
      "en",
      expect.objectContaining({ path: "/" }),
    );
  });

  it("非法语言值：返回表单错误，不触达 service", async () => {
    mockGetCurrentUser.mockResolvedValue(currentUser);

    const result = await updateLanguageAction({ language: "fr" });
    expect(result).toMatchObject({
      ok: false,
      errors: { form: expect.any(String) },
    });
    expect(mockUpdateUserLanguage).not.toHaveBeenCalled();
    expect(cookieSet).not.toHaveBeenCalled();
  });
});

const updatedProfile: UserProfile = {
  nickname: "阿岚",
  gender: "female",
  email: "lan@example.com",
  phone: "13800138000",
  image: null,
};

describe("更新个人资料 action", () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  it("未登录：返回「请先登录」，不触达 service（userId 只能来自会话）", async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    expect(await updateProfileAction({ nickname: "阿岚" })).toEqual({
      ok: false,
      errors: { form: "请先登录" },
    });
    expect(mockUpdateProfile).not.toHaveBeenCalled();
  });

  it("已登录：userId 取自会话，trim 后转发，返回更新后的资料", async () => {
    mockGetCurrentUser.mockResolvedValue(currentUser);
    mockUpdateProfile.mockResolvedValue(updatedProfile);

    expect(
      await updateProfileAction({
        nickname: "  阿岚  ",
        gender: "female",
        email: "  LAN@example.com ",
        phone: " 13800138000 ",
      }),
    ).toEqual({ ok: true, data: updatedProfile });
    expect(mockUpdateProfile).toHaveBeenCalledWith({
      userId: currentUser.id,
      nickname: "阿岚",
      gender: "female",
      email: "LAN@example.com",
      phone: "13800138000",
    });
  });

  it("空字符串：昵称省略（保持现状），其它资料显式传 null（清空）", async () => {
    mockGetCurrentUser.mockResolvedValue(currentUser);
    mockUpdateProfile.mockResolvedValue(updatedProfile);

    await updateProfileAction({ nickname: "", gender: "", email: "", phone: "" });
    expect(mockUpdateProfile).toHaveBeenCalledWith({
      userId: currentUser.id,
      gender: null,
      email: null,
      phone: null,
    });
  });

  it("service 抛 UserError：按字段与 users.profile 命名空间 key 映射错误", async () => {
    mockGetCurrentUser.mockResolvedValue(currentUser);
    mockUpdateProfile.mockRejectedValue(
      new UserError("邮箱已被使用", "email", { key: "emailTaken" }),
    );

    expect(await updateProfileAction({ email: "taken@example.com" })).toEqual({
      ok: false,
      errors: { email: "邮箱已被使用" },
    });
  });
});

describe("更新头像 action", () => {
  const previousUpload = "/api/avatars/i/11111111-2222-4333-8444-555555555555.png";

  beforeEach(() => {
    mockRemoveUploadedAvatarObject.mockResolvedValue(undefined);
  });

  afterEach(() => {
    vi.resetAllMocks();
    vi.restoreAllMocks();
  });

  it("未登录：返回「请先登录」，不触达 service", async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    expect(await updateAvatarAction({ presetId: "cat" })).toEqual({
      ok: false,
      errors: { form: "请先登录" },
    });
    expect(mockUpdateUserImage).not.toHaveBeenCalled();
  });

  it("非法 presetId：拒绝且不触达 service", async () => {
    mockGetCurrentUser.mockResolvedValue(currentUser);

    expect(await updateAvatarAction({ presetId: "../evil" })).toEqual({
      ok: false,
      errors: { form: zhMessages.users.avatar.saveFailed },
    });
    expect(mockUpdateUserImage).not.toHaveBeenCalled();
  });

  it("选择预置头像：写入预置 URL 并清理 previous", async () => {
    mockGetCurrentUser.mockResolvedValue(currentUser);
    mockUpdateUserImage.mockResolvedValue({ previous: null });

    expect(await updateAvatarAction({ presetId: "cat" })).toEqual({
      ok: true,
      data: { image: "/avatars/presets/cat.svg" },
    });
    expect(mockUpdateUserImage).toHaveBeenCalledWith({
      userId: currentUser.id,
      image: "/avatars/presets/cat.svg",
    });
    expect(mockRemoveUploadedAvatarObject).toHaveBeenCalledWith(null);
  });

  it("恢复默认头像：写入 null 并用 previous 清理旧上传对象", async () => {
    mockGetCurrentUser.mockResolvedValue(currentUser);
    mockUpdateUserImage.mockResolvedValue({ previous: previousUpload });

    expect(await updateAvatarAction({ presetId: null })).toEqual({
      ok: true,
      data: { image: null },
    });
    expect(mockUpdateUserImage).toHaveBeenCalledWith({
      userId: currentUser.id,
      image: null,
    });
    expect(mockRemoveUploadedAvatarObject).toHaveBeenCalledWith(previousUpload);
  });

  it("service 失败：返回 saveFailed 文案", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockGetCurrentUser.mockResolvedValue(currentUser);
    mockUpdateUserImage.mockRejectedValue(new Error("db down"));

    expect(await updateAvatarAction({ presetId: "cat" })).toEqual({
      ok: false,
      errors: { form: zhMessages.users.avatar.saveFailed },
    });
    expect(mockRemoveUploadedAvatarObject).not.toHaveBeenCalled();
  });
});
