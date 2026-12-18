import { afterEach, describe, expect, it, vi } from "vitest";

import { getCurrentUser } from "@/features/auth/session";
import {
  AttachmentError,
  deleteAttachment,
} from "@open-doing/core/features/attachments/service";
import {
  createS3Storage,
  resolveStorageConfig,
} from "@open-doing/core/features/attachments/storage";

import { revalidatePath } from "next/cache";

import { deleteAttachmentAction } from "./actions";

/**
 * actions 层只负责 session -> actorId -> service 的衔接与错误映射；
 * 服务层行为在 core service.test.ts 覆盖，这里 mock 掉。
 */
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));

vi.mock("@/features/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/auth/session")>();
  return { ...actual, getCurrentUser: vi.fn() };
});

vi.mock("@open-doing/core/features/attachments/service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@open-doing/core/features/attachments/service")>();
  return { ...actual, deleteAttachment: vi.fn() };
});

vi.mock("@open-doing/core/features/attachments/storage", () => ({
  resolveStorageConfig: vi.fn(() => ({
    endpoint: "http://s3.test",
    bucket: "bucket",
    accessKeyId: "key",
    secretAccessKey: "secret",
  })),
  createS3Storage: vi.fn(() => ({ put: vi.fn(), get: vi.fn(), remove: vi.fn() })),
}));

const mockGetCurrentUser = vi.mocked(getCurrentUser);
const mockDelete = vi.mocked(deleteAttachment);
const mockRevalidatePath = vi.mocked(revalidatePath);

const USER_ID = "00000000-0000-0000-0000-000000000001";
const PROJECT_ID = "00000000-0000-0000-0000-000000000002";
const FILE_ID = "00000000-0000-0000-0000-000000000003";

describe("deleteAttachmentAction", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("未登录返回 { ok: false }", async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    const result = await deleteAttachmentAction(FILE_ID);

    expect(result).toMatchObject({ ok: false, errors: { form: expect.any(String) } });
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it("登录后按 fileId 调 service（带 storage）并返回 projectId", async () => {
    mockGetCurrentUser.mockResolvedValue({
      id: USER_ID,
    } as Awaited<ReturnType<typeof getCurrentUser>>);
    mockDelete.mockResolvedValue({ projectId: PROJECT_ID, fileName: "需求文档.pdf" });

    const result = await deleteAttachmentAction(FILE_ID);

    expect(result).toEqual({ ok: true, data: { projectId: PROJECT_ID } });
    expect(resolveStorageConfig).toHaveBeenCalledTimes(1);
    const storage = vi.mocked(createS3Storage).mock.results[0]?.value;
    expect(createS3Storage).toHaveBeenCalledTimes(1);
    expect(mockDelete).toHaveBeenCalledWith({
      fileId: FILE_ID,
      actorId: USER_ID,
      storage,
    });
    expect(mockRevalidatePath).toHaveBeenCalled();
  });

  it("任务附件（projectId null）不触发 revalidatePath", async () => {
    mockGetCurrentUser.mockResolvedValue({
      id: USER_ID,
    } as Awaited<ReturnType<typeof getCurrentUser>>);
    mockDelete.mockResolvedValue({ projectId: null, fileName: "需求文档.pdf" });

    const result = await deleteAttachmentAction(FILE_ID);

    expect(result).toEqual({ ok: true, data: { projectId: null } });
    expect(mockRevalidatePath).not.toHaveBeenCalled();
  });

  it("AttachmentError 映射为 attachments 命名空间的表单错误", async () => {
    mockGetCurrentUser.mockResolvedValue({
      id: USER_ID,
    } as Awaited<ReturnType<typeof getCurrentUser>>);
    mockDelete.mockRejectedValue(
      new AttachmentError("附件不存在或无权访问", "attachments.notFound"),
    );

    const result = await deleteAttachmentAction(FILE_ID);

    expect(result).toEqual({ ok: false, errors: { form: "附件不存在或无权访问" } });
    expect(mockRevalidatePath).not.toHaveBeenCalled();
  });
});
