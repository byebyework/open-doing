import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  // The route handler uses the `db` singleton, which reads DATABASE_URL. Point
  // it at the test database before any module loads so uploads never touch the
  // dev database.
  if (process.env.TEST_DATABASE_URL) {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  }
});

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

vi.mock("@open-doing/core/features/attachments/storage", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("@open-doing/core/features/attachments/storage")
  >();
  const store = new Map<string, Buffer>();
  const memory: import("@open-doing/core/features/attachments/storage").AttachmentStorage & {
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

import type { User } from "@open-doing/types";
import { createS3Storage, type AttachmentStorage } from "@open-doing/core/features/attachments/storage";
import { MAX_FILE_SIZE } from "@open-doing/core/features/attachments/service";
import { createPersonalProject } from "@open-doing/core/features/personal/projects/service";
import { createPersonalTask } from "@open-doing/core/features/personal/tasks/service";
import { generateUid } from "@open-doing/core/lib/uid";
import type { DbClient } from "@open-doing/core/server/db/client";
import { users } from "@open-doing/core/server/db/schema";
import { closeTestDb, setupTestDb } from "@open-doing/core/server/db/testing";

import { getCurrentUser } from "@/features/auth/session";

import { POST } from "./route";

const mockGetCurrentUser = vi.mocked(getCurrentUser);

/** 与 vi.mock 工厂共享同一内存实例：测试里用它预置/断言对象存储内容。 */
function memoryStorage(): AttachmentStorage & { store: Map<string, Buffer> } {
  return createS3Storage({ endpoint: "", bucket: "", accessKeyId: "", secretAccessKey: "" }) as
    AttachmentStorage & { store: Map<string, Buffer> };
}

const STORAGE_ENV_KEYS = [
  "S3_ENDPOINT",
  "S3_BUCKET",
  "S3_ACCESS_KEY_ID",
  "S3_SECRET_ACCESS_KEY",
] as const;

const STORAGE_ENV_BACKUP: Record<string, string | undefined> = {};

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[api/attachments/route.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL 执行 `pnpm test`。",
  );
}

/** 直插用户，避免 better-auth 密码哈希。 */
async function createUser(db: DbClient, username: string): Promise<{ id: string }> {
  const id = crypto.randomUUID();
  await db.insert(users).values({
    id,
    uid: generateUid(),
    username,
    name: `nick-${username}`,
    email: `${id}@test.local`,
    displayUsername: username,
  });
  return { id };
}

function uploadRequest(
  fields: Record<string, string>,
  file?: { name: string; type: string; bytes: string },
  headers?: Record<string, string>,
): NextRequest {
  const form = new FormData();
  for (const [key, value] of Object.entries(fields)) {
    form.set(key, value);
  }
  if (file) {
    form.set("file", new File([file.bytes], file.name, { type: file.type }));
  }
  return new NextRequest("http://localhost/api/attachments", {
    method: "POST",
    body: form,
    headers,
  });
}

describe.skipIf(!hasTestDatabase)("POST /api/attachments", () => {
  let db: DbClient;
  let user: { id: string };

  beforeEach(async () => {
    db = await setupTestDb();
    for (const key of STORAGE_ENV_KEYS) {
      STORAGE_ENV_BACKUP[key] = process.env[key];
      process.env[key] = "test-storage-value";
    }
    mockGetCurrentUser.mockReset();
    user = await createUser(db, `uploader-${crypto.randomUUID().slice(0, 8)}`);
    mockGetCurrentUser.mockResolvedValue({ id: user.id } as User);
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

  afterAll(async () => {
    await closeTestDb();
  });

  it("未登录返回 401 且不创建附件", async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    const response = await POST(
      uploadRequest({ taskId: crypto.randomUUID() }, { name: "a.pdf", type: "application/pdf", bytes: "pdf" }),
    );

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ ok: false });
    expect(memoryStorage().store.size).toBe(0);
  });

  it("缺少 file 字段返回 400 且 errors.form 非空", async () => {
    const response = await POST(uploadRequest({ taskId: crypto.randomUUID() }));

    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.ok).toBe(false);
    expect(body.errors.form.length).toBeGreaterThan(0);
  });

  it("content-length 超过请求体上限返回 400 且不解析表单、不留对象", async () => {
    const response = await POST(
      uploadRequest(
        { taskId: crypto.randomUUID() },
        { name: "big.pdf", type: "application/pdf", bytes: "pdf" },
        { "content-length": String(MAX_FILE_SIZE + 6 * 1024 * 1024 + 1) },
      ),
    );

    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.ok).toBe(false);
    expect(body.errors.form.length).toBeGreaterThan(0);
    expect(memoryStorage().store.size).toBe(0);
  });

  it("taskId 与 projectId 同时提供返回 400 且 errors.form 非空", async () => {
    const response = await POST(
      uploadRequest(
        { taskId: crypto.randomUUID(), projectId: crypto.randomUUID() },
        { name: "a.pdf", type: "application/pdf", bytes: "pdf" },
      ),
    );

    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.ok).toBe(false);
    expect(body.errors.form.length).toBeGreaterThan(0);
  });

  it("类型不在白名单返回 400 且 errors.form 非空、不留对象", async () => {
    const task = await createPersonalTask(user.id, { title: "个人任务" }, db);

    const response = await POST(
      uploadRequest(
        { taskId: task.id },
        { name: "evil.exe", type: "application/x-msdownload", bytes: "exe" },
      ),
    );

    expect(response.status).toBe(400);
    const body = await response.json();
    expect(body.ok).toBe(false);
    expect(body.errors.form.length).toBeGreaterThan(0);
    expect(memoryStorage().store.size).toBe(0);
  });

  it("上传任务附件成功返回 200 与 data.fileName", async () => {
    const task = await createPersonalTask(user.id, { title: "个人任务" }, db);

    const response = await POST(
      uploadRequest(
        { taskId: task.id },
        { name: "需求文档.pdf", type: "application/pdf", bytes: "attachment-bytes" },
      ),
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.data).toMatchObject({
      taskId: task.id,
      fileName: "需求文档.pdf",
      mimeType: "application/pdf",
      sizeBytes: "attachment-bytes".length,
    });
    expect(memoryStorage().store.size).toBe(1);
  });

  it("上传项目附件成功返回 200", async () => {
    const project = await createPersonalProject(user.id, { name: "个人项目" }, db);

    const response = await POST(
      uploadRequest(
        { projectId: project.id },
        { name: "设计稿.png", type: "image/png", bytes: "png-bytes" },
      ),
    );

    expect(response.status).toBe(200);
    const body = await response.json();
    expect(body.ok).toBe(true);
    expect(body.data.projectId).toBe(project.id);
    expect(body.data.fileName).toBe("设计稿.png");
  });
});
