import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/features/auth/session", () => ({ getCurrentUser: vi.fn() }));
vi.mock("@open-doing/core/features/task-attachments/storage", () => ({
  createS3Storage: vi.fn(() => ({})),
  resolveStorageConfig: vi.fn(() => ({})),
}));
vi.mock("@open-doing/core/features/task-attachments/service", () => ({
  deleteTaskAttachment: vi.fn(),
}));

import { getCurrentUser } from "@/features/auth/session";
import { deleteTaskAttachment } from "@open-doing/core/features/task-attachments/service";
import { DomainError } from "@open-doing/core/lib/domain-error";
import type { User } from "@open-doing/types";
import { deleteTaskAttachmentAction } from "./actions";

const deleteMock = vi.mocked(deleteTaskAttachment);

describe("deleteTaskAttachmentAction", () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("requires a signed-in user", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue(null);
    const result = await deleteTaskAttachmentAction("att-1");
    expect(result.ok).toBe(false);
    expect(deleteMock).not.toHaveBeenCalled();
  });

  it("deletes through core service with session user", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue({ id: "user-1" } as User);
    deleteMock.mockResolvedValue({ id: "att-1" } as never);

    const result = await deleteTaskAttachmentAction("att-1");
    expect(result).toEqual({ ok: true, data: { id: "att-1" } });
    expect(deleteMock).toHaveBeenCalledWith(expect.objectContaining({
      attachmentId: "att-1",
      actorId: "user-1",
    }));
  });

  it("maps domain errors to translated form errors", async () => {
    vi.mocked(getCurrentUser).mockResolvedValue({ id: "user-1" } as User);
    deleteMock.mockRejectedValue(
      new DomainError("denied", undefined, { key: "taskAttachments.deleteDenied" }),
    );

    const result = await deleteTaskAttachmentAction("att-1");
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.errors.form).toBeTruthy();
  });
});
