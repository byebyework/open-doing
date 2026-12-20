import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/auth/session", () => ({
  getCurrentUser: vi.fn(),
}));

vi.mock("@open-doing/core/features/users/service", () => ({
  getUserImage: vi.fn(),
}));

import { getUserImage } from "@open-doing/core/features/users/service";
import type { User } from "@open-doing/types";

import { getCurrentUser } from "@/features/auth/session";

import { GET } from "./route";

const mockGetCurrentUser = vi.mocked(getCurrentUser);
const mockGetUserImage = vi.mocked(getUserImage);

const UUID = "3f1c2a9e-7b6d-4e8f-9a0b-1c2d3e4f5a6b";

async function resolveRequest(userId: string): Promise<Response> {
  return GET(new NextRequest(`http://localhost/api/avatars/u/${userId}`), {
    params: Promise.resolve({ userId }),
  });
}

async function expectTransparentPlaceholder(response: Response): Promise<void> {
  expect(response.status).toBe(200);
  expect(response.headers.get("content-type")).toBe("image/gif");
  expect(response.headers.get("cache-control")).toBe("no-store");
  expect(response.headers.get("x-content-type-options")).toBe("nosniff");
  expect(response.headers.get("location")).toBeNull();
  const bytes = new Uint8Array(await response.arrayBuffer());
  expect(new TextDecoder().decode(bytes.slice(0, 6))).toBe("GIF89a");
}

describe("GET /api/avatars/u/[userId]", () => {
  beforeEach(() => {
    mockGetCurrentUser.mockReset();
    mockGetCurrentUser.mockResolvedValue({ id: "viewer-1" } as User);
    mockGetUserImage.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("未登录返回 401 且不查库", async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    const response = await resolveRequest(UUID);

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ ok: false });
    expect(mockGetUserImage).not.toHaveBeenCalled();
  });

  it("非 UUID 的 userId 返回透明占位图（不触达数据库）", async () => {
    const response = await resolveRequest("team-1");

    await expectTransparentPlaceholder(response);
    expect(mockGetUserImage).not.toHaveBeenCalled();
  });

  it("用户无头像（null）返回透明占位图且 no-store", async () => {
    mockGetUserImage.mockResolvedValue(null);

    const response = await resolveRequest(UUID);

    await expectTransparentPlaceholder(response);
  });

  it("预置头像 302 到静态路径且 no-store", async () => {
    mockGetUserImage.mockResolvedValue("/avatars/presets/cat.svg");

    const response = await resolveRequest(UUID);

    expect(response.status).toBe(302);
    expect(new URL(response.headers.get("location")!).pathname).toBe(
      "/avatars/presets/cat.svg",
    );
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it("上传头像 302 到回源路径且 no-store", async () => {
    const url = `/api/avatars/i/${UUID}.png`;
    mockGetUserImage.mockResolvedValue(url);

    const response = await resolveRequest(UUID);

    expect(response.status).toBe(302);
    expect(new URL(response.headers.get("location")!).pathname).toBe(url);
    expect(response.headers.get("cache-control")).toBe("no-store");
  });

  it.each([
    "https://evil.example/x.png",
    "//evil.example/x.png",
    "/avatars/presets/dragon.svg",
    `/api/avatars/i/${UUID}.svg`,
  ])("被篡改的存储值 %s 返回透明占位图且不重定向", async (stored) => {
    mockGetUserImage.mockResolvedValue(stored);

    const response = await resolveRequest(UUID);

    await expectTransparentPlaceholder(response);
  });

  it("查库异常降级为透明占位图且 no-store", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockGetUserImage.mockRejectedValue(new Error("db down"));

    const response = await resolveRequest(UUID);

    await expectTransparentPlaceholder(response);
  });
});
