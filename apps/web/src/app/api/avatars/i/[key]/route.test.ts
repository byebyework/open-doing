import { NextRequest } from "next/server";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/auth/session", () => ({
  getCurrentUser: vi.fn(),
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

import { createS3Storage, type ObjectStorage } from "@open-doing/core/features/documents/storage";
import type { User } from "@open-doing/types";

import { getCurrentUser } from "@/features/auth/session";

import { GET } from "./route";

const mockGetCurrentUser = vi.mocked(getCurrentUser);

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

const IMAGE_BODY = "png-avatar-bytes";

async function serveRequest(key: string, headers?: Record<string, string>): Promise<Response> {
  return GET(new NextRequest(`http://localhost/api/avatars/i/${key}`, { headers }), {
    params: Promise.resolve({ key }),
  });
}

describe("GET /api/avatars/i/[key]", () => {
  beforeEach(() => {
    for (const key of STORAGE_ENV_KEYS) {
      STORAGE_ENV_BACKUP[key] = process.env[key];
      process.env[key] = "test-storage-value";
    }
    memoryStorage().store.clear();
    mockGetCurrentUser.mockReset();
    mockGetCurrentUser.mockResolvedValue({ id: "user-1" } as User);
    memoryStorage().store.set("avatars/pic.png", Buffer.from(IMAGE_BODY));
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

  it("未登录返回 401（带 Bearer API key 的请求同理）", async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    const response = await serveRequest("pic.png", {
      authorization: "Bearer od_examplekey123",
    });

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ ok: false });
  });

  it("未知 key 返回 404", async () => {
    const response = await serveRequest("missing.png");

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ ok: false });
  });

  it("非白名单扩展名（如 svg）返回 404", async () => {
    memoryStorage().store.set("avatars/evil.svg", Buffer.from("<svg/>"));

    const response = await serveRequest("evil.svg");

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ ok: false });
  });

  it("成功回源：Content-Type 按扩展名映射 + private immutable 缓存与 nosniff 头 + 字节一致", async () => {
    const response = await serveRequest("pic.png");

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("image/png");
    expect(response.headers.get("cache-control")).toBe(
      "private, max-age=31536000, immutable",
    );
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(new TextDecoder().decode(bytes)).toBe(IMAGE_BODY);
  });

  it.each([
    ["jpg", "image/jpeg"],
    ["jpeg", "image/jpeg"],
    ["gif", "image/gif"],
    ["webp", "image/webp"],
  ])("%s 回源 Content-Type 为 %s", async (extension, contentType) => {
    memoryStorage().store.set(`avatars/pic.${extension}`, Buffer.from(IMAGE_BODY));

    const response = await serveRequest(`pic.${extension}`);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe(contentType);
  });
});
