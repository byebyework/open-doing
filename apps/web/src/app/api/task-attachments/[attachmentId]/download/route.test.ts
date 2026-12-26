import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/auth/session", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@open-doing/core/features/task-attachments/storage", () => ({
  createS3Storage: vi.fn(),
  resolveStorageConfig: vi.fn(() => ({})),
}));
vi.mock("@open-doing/core/features/task-attachments/service", () => ({
  getTaskAttachmentForDownload: vi.fn(),
}));

import { getCurrentUser } from "@/features/auth/session";
import { createS3Storage } from "@open-doing/core/features/task-attachments/storage";
import { getTaskAttachmentForDownload } from "@open-doing/core/features/task-attachments/service";
import { DomainError } from "@open-doing/core/lib/domain-error";
import type { User } from "@open-doing/types";
import { GET } from "./route";

const getMock = vi.mocked(getTaskAttachmentForDownload);
const storageMock = {
  get: vi.fn(async () => ({
    stream: new ReadableStream({
      start(controller) {
        controller.enqueue(new TextEncoder().encode("bytes"));
        controller.close();
      },
    }),
    contentType: "text/plain",
    contentLength: 5,
  })),
};

describe("GET /api/task-attachments/[id]/download", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getCurrentUser).mockResolvedValue({ id: "user-1" } as User);
    vi.mocked(createS3Storage).mockReturnValue(storageMock as never);
  });

  it("returns 401 when signed out", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(null);
    const res = await GET(new Request("http://x") as never, { params: Promise.resolve({ attachmentId: "a1" }) });
    expect(res.status).toBe(401);
  });

  it("returns 404 for a domain not-found error", async () => {
    getMock.mockRejectedValue(
      new DomainError("missing", undefined, { key: "taskAttachments.notFound" }),
    );
    const res = await GET(new Request("http://x") as never, { params: Promise.resolve({ attachmentId: "a1" }) });
    expect(res.status).toBe(404);
  });

  it("streams the file with RFC 5987 filename and nosniff", async () => {
    getMock.mockResolvedValue({
      objectKey: "task-attachments/a1/需求.txt",
      contentType: "text/plain",
      sizeBytes: 5,
      meta: { fileName: "需求.txt" },
    } as never);

    const res = await GET(new Request("http://x") as never, { params: Promise.resolve({ attachmentId: "a1" }) });
    expect(res.status).toBe(200);
    expect(res.headers.get("x-content-type-options")).toBe("nosniff");
    expect(res.headers.get("content-type")).toBe("text/plain");
    expect(res.headers.get("content-disposition")).toContain('filename="__.txt"');
    expect(res.headers.get("content-disposition")).toContain("filename*=UTF-8''%E9%9C%80%E6%B1%82.txt");
    expect(await res.text()).toBe("bytes");
  });
});
