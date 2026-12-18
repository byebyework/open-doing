import { NextRequest } from "next/server";
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  // The route handler uses the `db` singleton, which reads DATABASE_URL. Point
  // it at the test database before any module loads so downloads never touch
  // the dev database.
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
import {
  createTaskAttachment,
  type UploadFile,
} from "@open-doing/core/features/attachments/service";
import { createS3Storage, type AttachmentStorage } from "@open-doing/core/features/attachments/storage";
import { createPersonalTask } from "@open-doing/core/features/personal/tasks/service";
import { generateUid } from "@open-doing/core/lib/uid";
import type { DbClient } from "@open-doing/core/server/db/client";
import { users } from "@open-doing/core/server/db/schema";
import { closeTestDb, setupTestDb } from "@open-doing/core/server/db/testing";

import { getCurrentUser } from "@/features/auth/session";

import { GET } from "./route";

const mockGetCurrentUser = vi.mocked(getCurrentUser);

/** 与 vi.mock 工厂共享同一内存实例：预置附件并供路由取流。 */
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
    "[download/route.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL 执行 `pnpm test`。",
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

const FILE_BODY = "attachment-bytes";

async function downloadRequest(fileId: string): Promise<Response> {
  return GET(new NextRequest(`http://localhost/api/attachments/${fileId}/download`), {
    params: Promise.resolve({ fileId }),
  });
}

describe.skipIf(!hasTestDatabase)("GET /api/attachments/[fileId]/download", () => {
  let db: DbClient;
  let owner: { id: string };
  let attachmentId: string;

  beforeEach(async () => {
    db = await setupTestDb();
    for (const key of STORAGE_ENV_KEYS) {
      STORAGE_ENV_BACKUP[key] = process.env[key];
      process.env[key] = "test-storage-value";
    }
    mockGetCurrentUser.mockReset();
    owner = await createUser(db, `owner-${crypto.randomUUID().slice(0, 8)}`);
    mockGetCurrentUser.mockResolvedValue({ id: owner.id } as User);

    const task = await createPersonalTask(owner.id, { title: "个人任务" }, db);
    const file: UploadFile = {
      name: "报告.pdf",
      mimeType: "application/pdf",
      size: FILE_BODY.length,
      body: Buffer.from(FILE_BODY),
    };
    const attachment = await createTaskAttachment({
      actorId: owner.id,
      taskId: task.id,
      file,
      storage: memoryStorage(),
      client: db,
    });
    attachmentId = attachment.id;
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

  it("未登录返回 401 且不取流", async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    const response = await downloadRequest(attachmentId);

    expect(response.status).toBe(401);
    expect(await response.json()).toEqual({ ok: false });
  });

  it("附件不存在返回 404", async () => {
    const response = await downloadRequest(crypto.randomUUID());

    expect(response.status).toBe(404);
    expect(await response.json()).toEqual({ ok: false });
  });

  it("下载成功返回文件流与正确的 Content 头", async () => {
    const response = await downloadRequest(attachmentId);

    expect(response.status).toBe(200);
    expect(response.headers.get("content-type")).toBe("application/pdf");
    expect(response.headers.get("content-length")).toBe(String(FILE_BODY.length));
    expect(response.headers.get("x-content-type-options")).toBe("nosniff");
    const disposition = response.headers.get("content-disposition") ?? "";
    expect(disposition).toContain(`filename*=UTF-8''${encodeURIComponent("报告.pdf")}`);
    expect(disposition).toContain('filename="__.pdf"');

    const bytes = new Uint8Array(await response.arrayBuffer());
    expect(new TextDecoder().decode(bytes)).toBe(FILE_BODY);
  });

  it("文件名含引号时 ASCII 兜底转义为合法 quoted-string", async () => {
    const task = await createPersonalTask(owner.id, { title: "个人任务" }, db);
    const attachment = await createTaskAttachment({
      actorId: owner.id,
      taskId: task.id,
      file: {
        name: '报"告.pdf',
        mimeType: "application/pdf",
        size: FILE_BODY.length,
        body: Buffer.from(FILE_BODY),
      },
      storage: memoryStorage(),
      client: db,
    });

    const response = await downloadRequest(attachment.id);

    expect(response.status).toBe(200);
    const disposition = response.headers.get("content-disposition") ?? "";
    expect(disposition).toContain(`filename*=UTF-8''${encodeURIComponent('报"告.pdf')}`);
    expect(disposition).toContain('filename="_\\"_.pdf"');
    expect(disposition).toMatch(/^attachment; filename="(?:[^"\\]|\\.)*"; filename\*=UTF-8''/);
  });
});
