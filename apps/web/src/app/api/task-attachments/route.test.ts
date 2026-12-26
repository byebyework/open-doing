import { NextRequest } from "next/server";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/auth/session", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@open-doing/core/features/task-attachments/storage", () => ({
  createS3Storage: vi.fn(() => ({})),
  resolveStorageConfig: vi.fn(() => ({})),
}));
vi.mock("@open-doing/core/features/task-attachments/service", () => ({
  MAX_TASK_ATTACHMENT_FILE_SIZE: 20 * 1024 * 1024,
  createTaskAttachment: vi.fn(),
}));

import { getCurrentUser } from "@/features/auth/session";
import { createTaskAttachment } from "@open-doing/core/features/task-attachments/service";
import type { User } from "@open-doing/types";
import zh from "@/i18n/messages/zh.json";
import { POST } from "./route";

const user = { id: "user-1" } as User;
const createMock = vi.mocked(createTaskAttachment);

function request(form?: FormData, contentLength?: number) {
  const headers = new Headers();
  if (contentLength !== undefined) headers.set("content-length", String(contentLength));
  return new NextRequest("http://localhost/api/task-attachments", {
    method: "POST",
    body: form,
    headers,
  });
}

function formWith(file?: File, taskId = "task-1") {
  const form = new FormData();
  if (file) form.set("file", file);
  form.set("taskId", taskId);
  return form;
}

describe("POST /api/task-attachments", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(getCurrentUser).mockResolvedValue(user);
  });

  it("returns 401 when signed out", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(null);
    const res = await POST(request(formWith(new File(["x"], "a.txt"))));
    expect(res.status).toBe(401);
  });

  it("requires a file and task id", async () => {
    const noFile = new FormData();
    noFile.set("taskId", "task-1");
    let res = await POST(request(noFile));
    expect(res.status).toBe(400);
    expect((await res.json()).errors.form).toBe(zh.taskAttachments.fileRequired);

    const noTask = new FormData();
    noTask.set("file", new File(["x"], "a.txt"));
    res = await POST(request(noTask));
    expect(res.status).toBe(400);
    expect((await res.json()).errors.form).toBe(zh.taskAttachments.invalidTarget);
  });

  it("rejects oversized request before parsing", async () => {
    const res = await POST(request(new FormData(), 20 * 1024 * 1024 + 7 * 1024 * 1024));
    expect(res.status).toBe(400);
    expect((await res.json()).errors.form).toBe(zh.taskAttachments.fileTooLarge);
    expect(createMock).not.toHaveBeenCalled();
  });

  it("passes validated upload to core service", async () => {
    const file = new File(["bytes"], "需求.txt", { type: "text/plain" });
    createMock.mockResolvedValue({ id: "att-1" } as never);

    const res = await POST(request(formWith(file, "task-1")));
    const body = await res.json();

    expect(res.status).toBe(200);
    expect(body.ok).toBe(true);
    expect(body.data.id).toBe("att-1");
    expect(createMock).toHaveBeenCalledWith(expect.objectContaining({
      actorId: "user-1",
      taskId: "task-1",
      file: expect.objectContaining({ name: "需求.txt", size: 5 }),
    }));
  });
});
