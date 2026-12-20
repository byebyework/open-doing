import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("next/headers", () => ({
  headers: vi.fn(async () => new Headers()),
  cookies: vi.fn(async () => ({
    get: () => undefined,
    set: () => {},
    delete: () => {},
  })),
}));

vi.mock("@/features/auth/session", () => ({
  getCurrentUser: vi.fn(),
}));

vi.mock("@open-doing/core/features/users/service", () => ({
  getUserLanguage: vi.fn(async () => null),
  updateUserImage: vi.fn(),
}));

vi.mock("@open-doing/core/features/documents/storage", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("@open-doing/core/features/documents/storage")
  >();
  const store = new Map<string, Buffer>();
  const memory: import("@open-doing/core/features/documents/storage").ObjectStorage & {
    store: Map<string, Buffer>;
  } = {
    store,
    async put({ key, body }) {
      store.set(key, Buffer.isBuffer(body) ? body : Buffer.from(String(body)));
    },
    async get(key) {
      const buffer = store.get(key);
      if (!buffer) throw new Error(`对象不存在: ${key}`);
      return {
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue(new Uint8Array(buffer));
            controller.close();
          },
        }),
        contentType: "application/octet-stream",
        contentLength: buffer.length,
      };
    },
    async remove(key) {
      store.delete(key);
    },
  };
  return { ...actual, createS3Storage: vi.fn(() => memory) };
});

import zhMessages from "@/i18n/messages/zh.json";
import { createS3Storage, type ObjectStorage } from "@open-doing/core/features/documents/storage";
import { MAX_AVATAR_BYTES } from "@open-doing/core/features/users/avatar";
import { updateUserImage } from "@open-doing/core/features/users/service";
import type { User } from "@open-doing/types";

import { getCurrentUser } from "@/features/auth/session";

import { POST } from "./route";

const mockGetCurrentUser = vi.mocked(getCurrentUser);
const mockUpdateUserImage = vi.mocked(updateUserImage);

function memoryStorage(): ObjectStorage & { store: Map<string, Buffer> } {
  return createS3Storage({ endpoint: "", bucket: "", accessKeyId: "", secretAccessKey: "" }) as
    ObjectStorage & { store: Map<string, Buffer> };
}

const STORAGE_ENV_KEYS = [
  "S3_ENDPOINT",
  "S3_BUCKET",
  "S3_ACCESS_KEY_ID",
  "S3_SECRET_ACCESS_KEY",
] as const;

const STORAGE_ENV_BACKUP: Record<string, string | undefined> = {};

function uploadRequest(
  file?: { name: string; type: string; bytes: BlobPart },
  rawField?: string,
): NextRequest {
  const form = new FormData();
  if (file) {
    form.set("file", new File([file.bytes], file.name, { type: file.type }));
  }
  if (rawField !== undefined) {
    form.set("file", rawField);
  }
  return new NextRequest("http://localhost/api/avatars", {
    method: "POST",
    body: form,
  });
}

describe("POST /api/avatars", () => {
  beforeEach(() => {
    for (const key of STORAGE_ENV_KEYS) {
      STORAGE_ENV_BACKUP[key] = process.env[key];
      process.env[key] = "test-storage-value";
    }
    memoryStorage().store.clear();
    mockGetCurrentUser.mockReset();
    mockGetCurrentUser.mockResolvedValue({ id: "user-1" } as User);
    mockUpdateUserImage.mockReset();
    mockUpdateUserImage.mockResolvedValue({ previous: null });
  });

  afterEach(() => {
    for (const key of STORAGE_ENV_KEYS) {
      const backup = STORAGE_ENV_BACKUP[key];
      if (backup === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = backup;
      }
    }
  });

  it("未登录返回 401 且不写对象、不写库", async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    const response = await POST(
      uploadRequest({ name: "a.png", type: "image/png", bytes: "png" }),
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ ok: false });
    expect(memoryStorage().store.size).toBe(0);
    expect(mockUpdateUserImage).not.toHaveBeenCalled();
  });

  it("缺少 file 字段 / 零字节 / 非 File 返回 400 required，不留对象", async () => {
    for (const request of [
      uploadRequest(),
      uploadRequest({ name: "empty.png", type: "image/png", bytes: new Uint8Array(0) }),
      uploadRequest(undefined, "text"),
    ]) {
      const response = await POST(request);
      expect(response.status).toBe(400);
      const body = await response.json();
      expect(body.ok).toBe(false);
      expect(body.errors.form).toBe(zhMessages.users.avatar.required);
    }
    expect(memoryStorage().store.size).toBe(0);
  });

  it("超过 2MB 返回 400 tooLarge，不留对象", async () => {
    const response = await POST(
      uploadRequest({
        name: "big.png",
        type: "image/png",
        bytes: new Uint8Array(MAX_AVATAR_BYTES + 1),
      }),
    );

    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.ok).toBe(false);
    expect(body.errors.form).toBe(zhMessages.users.avatar.tooLarge);
    expect(memoryStorage().store.size).toBe(0);
  });

  it(".svg / .txt 返回 400 typeNotAllowed，不留对象", async () => {
    for (const name of ["evil.svg", "note.txt"]) {
      const response = await POST(
        uploadRequest({ name, type: "image/svg+xml", bytes: "<svg/>" }),
      );
      expect(response.status).toBe(400);
      const body = await response.json();
      expect(body.ok).toBe(false);
      expect(body.errors.form).toBe(zhMessages.users.avatar.typeNotAllowed);
    }
    expect(memoryStorage().store.size).toBe(0);
  });

  it("大写扩展名 Photo.PNG 被接受，key 规范化为小写 .png 并写入 users.image", async () => {
    const bytes = "png-avatar-bytes";
    const response = await POST(
      uploadRequest({ name: "Photo.PNG", type: "image/png", bytes }),
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.data.image).toMatch(/^\/api\/avatars\/i\/[0-9a-f-]{36}\.png$/);
    expect(mockUpdateUserImage).toHaveBeenCalledWith({
      userId: "user-1",
      image: body.data.image,
    });

    const key = body.data.image.replace("/api/avatars/i/", "");
    const stored = memoryStorage().store.get(`avatars/${key}`);
    expect(stored?.toString()).toBe(bytes);
  });

  it("替换旧上传头像时删除旧对象；旧值为预置/空时不误删", async () => {
    const oldKey = "11111111-2222-4333-8444-555555555555.png";
    memoryStorage().store.set(`avatars/${oldKey}`, Buffer.from("old"));
    mockUpdateUserImage.mockResolvedValue({
      previous: `/api/avatars/i/${oldKey}`,
    });

    const first = await POST(
      uploadRequest({ name: "new.png", type: "image/png", bytes: "new" }),
    );
    expect(first.status).toBe(200);
    expect(memoryStorage().store.has(`avatars/${oldKey}`)).toBe(false);
    expect(memoryStorage().store.size).toBe(1);

    memoryStorage().store.clear();
    memoryStorage().store.set("avatars/other.png", Buffer.from("keep"));
    mockUpdateUserImage.mockResolvedValue({ previous: "/avatars/presets/cat.svg" });
    const second = await POST(
      uploadRequest({ name: "b.png", type: "image/png", bytes: "b" }),
    );
    expect(second.status).toBe(200);
    expect(memoryStorage().store.has("avatars/other.png")).toBe(true);
  });

  it("写库失败返回 500 且删除刚上传的新对象", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockUpdateUserImage.mockRejectedValue(new Error("db down"));

    const response = await POST(
      uploadRequest({ name: "a.png", type: "image/png", bytes: "png" }),
    );

    expect(response.status).toBe(500);
    expect(await response.json()).toEqual({ ok: false });
    expect(memoryStorage().store.size).toBe(0);
  });
});
