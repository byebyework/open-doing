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
import type { User } from "@open-doing/types";

import { getCurrentUser } from "@/features/auth/session";

import { POST } from "./route";

const mockGetCurrentUser = vi.mocked(getCurrentUser);

/** 与 vi.mock 工厂共享同一内存实例：测试里用它断言对象存储内容。 */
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

function uploadRequest(file?: { name: string; type: string; bytes: BlobPart }): NextRequest {
  const form = new FormData();
  if (file) {
    form.set("file", new File([file.bytes], file.name, { type: file.type }));
  }
  return new NextRequest("http://localhost/api/documents/images", {
    method: "POST",
    body: form,
  });
}

describe("POST /api/documents/images", () => {
  beforeEach(() => {
    for (const key of STORAGE_ENV_KEYS) {
      STORAGE_ENV_BACKUP[key] = process.env[key];
      process.env[key] = "test-storage-value";
    }
    mockGetCurrentUser.mockReset();
    mockGetCurrentUser.mockResolvedValue({ id: "user-1" } as User);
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

  it("未登录返回 401 且不写对象", async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    const response = await POST(
      uploadRequest({ name: "a.png", type: "image/png", bytes: "png" }),
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ ok: false });
    expect(memoryStorage().store.size).toBe(0);
  });

  it("缺少 file 字段返回 400 且 errors.form 非空", async () => {
    const response = await POST(uploadRequest());

    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.ok).toBe(false);
    expect(body.errors.form.length).toBeGreaterThan(0);
    expect(memoryStorage().store.size).toBe(0);
  });

  it("超过 10MB 返回 400 且 errors.form 为 documents.imageTooLarge、不留对象", async () => {
    const response = await POST(
      uploadRequest({
        name: "big.png",
        type: "image/png",
        bytes: new Uint8Array(10 * 1024 * 1024 + 1),
      }),
    );

    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.ok).toBe(false);
    expect(body.errors.form).toBe(zhMessages.documents.imageTooLarge);
    expect(memoryStorage().store.size).toBe(0);
  });

  it(".svg 扩展名返回 400 且 errors.form 为 documents.imageTypeNotAllowed、不留对象", async () => {
    const response = await POST(
      uploadRequest({ name: "evil.svg", type: "image/svg+xml", bytes: "<svg/>" }),
    );

    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.ok).toBe(false);
    expect(body.errors.form).toBe(zhMessages.documents.imageTypeNotAllowed);
    expect(memoryStorage().store.size).toBe(0);
  });

  it("上传成功返回 200 与 key/url，对象落在 document-images/ 前缀下", async () => {
    const bytes = "png-image-bytes";
    const response = await POST(
      uploadRequest({ name: "设计稿.png", type: "image/png", bytes }),
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.data.key).toMatch(/^[0-9a-f-]{36}\.png$/);
    expect(body.data.url).toBe(`/api/documents/images/${body.data.key}`);

    const store = memoryStorage().store;
    expect(store.size).toBe(1);
    const stored = store.get(`document-images/${body.data.key}`);
    expect(stored?.toString()).toBe(bytes);
  });
});
