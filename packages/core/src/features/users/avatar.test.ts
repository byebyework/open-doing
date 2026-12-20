import { describe, expect, it } from "vitest";

import {
  AVATAR_PRESETS,
  MAX_AVATAR_BYTES,
  avatarExtensionOf,
  isAvatarPresetId,
  parseUploadedAvatarKey,
  presetImageUrl,
  safeAvatarPath,
  uploadedAvatarUrl,
} from "./avatar";

const UUID = "3f1c2a9e-7b6d-4e8f-9a0b-1c2d3e4f5a6b";

describe("头像常量与路径纯函数", () => {
  it("12 个预置 id 唯一，URL 为 /avatars/presets/{id}.svg", () => {
    expect(AVATAR_PRESETS).toHaveLength(12);
    expect(new Set(AVATAR_PRESETS).size).toBe(12);
    expect(presetImageUrl("cat")).toBe("/avatars/presets/cat.svg");
    expect(isAvatarPresetId("cat")).toBe(true);
    expect(isAvatarPresetId("dragon")).toBe(false);
  });

  it("扩展名取最后一段并转小写；2MB 上限常量", () => {
    expect(avatarExtensionOf("a.b.JPG")).toBe("jpg");
    expect(avatarExtensionOf("noext")).toBe("");
    expect(MAX_AVATAR_BYTES).toBe(2 * 1024 * 1024);
  });

  it("parseUploadedAvatarKey 只认合法上传 URL，返回 avatars/ 存储 key", () => {
    const url = uploadedAvatarUrl(`${UUID}.png`);
    expect(url).toBe(`/api/avatars/i/${UUID}.png`);
    expect(parseUploadedAvatarKey(url)).toBe(`avatars/${UUID}.png`);
    expect(parseUploadedAvatarKey("/api/avatars/i/x.svg")).toBeNull();
    expect(parseUploadedAvatarKey("/avatars/presets/cat.svg")).toBeNull();
    expect(parseUploadedAvatarKey(null)).toBeNull();
  });

  it("safeAvatarPath 拒绝任意外部 URL 与非白名单值", () => {
    expect(safeAvatarPath(presetImageUrl("cat"))).toBe("/avatars/presets/cat.svg");
    expect(safeAvatarPath(`/api/avatars/i/${UUID}.webp`)).toBe(
      `/api/avatars/i/${UUID}.webp`,
    );
    expect(safeAvatarPath("https://evil.example/x.png")).toBeNull();
    expect(safeAvatarPath("//evil.example/x.png")).toBeNull();
    expect(safeAvatarPath("/avatars/presets/dragon.svg")).toBeNull();
    expect(safeAvatarPath(`/api/avatars/i/${UUID}.svg`)).toBeNull();
    expect(safeAvatarPath(null)).toBeNull();
  });
});
