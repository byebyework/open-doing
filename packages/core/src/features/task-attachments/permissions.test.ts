import { describe, expect, it } from "vitest";

import {
  canDeleteTaskAttachment,
  canUploadTaskAttachment,
  type TaskAttachmentContext,
} from "./permissions";

describe("task attachment permissions", () => {
  it("workspace owners and admins can upload and delete other members' attachments", () => {
    for (const role of ["owner", "admin"] as const) {
      const context: TaskAttachmentContext = { kind: "workspace", role };

      expect(canUploadTaskAttachment(context)).toBe(true);
      expect(
        canDeleteTaskAttachment({
          context,
          actorId: "manager-1",
          uploaderId: "member-1",
        }),
      ).toBe(true);
    }
  });

  it("workspace members can upload but only delete their own attachments", () => {
    const context: TaskAttachmentContext = { kind: "workspace", role: "member" };

    expect(canUploadTaskAttachment(context)).toBe(true);
    expect(
      canDeleteTaskAttachment({
        context,
        actorId: "member-1",
        uploaderId: "member-1",
      }),
    ).toBe(true);
    expect(
      canDeleteTaskAttachment({
        context,
        actorId: "member-1",
        uploaderId: "member-2",
      }),
    ).toBe(false);
  });

  it("guests are read-only: cannot upload or delete even their own upload", () => {
    const context: TaskAttachmentContext = { kind: "workspace", role: "guest" };

    expect(canUploadTaskAttachment(context)).toBe(false);
    expect(
      canDeleteTaskAttachment({
        context,
        actorId: "guest-1",
        uploaderId: "guest-1",
      }),
    ).toBe(false);
    expect(
      canDeleteTaskAttachment({
        context,
        actorId: "guest-1",
        uploaderId: "member-1",
      }),
    ).toBe(false);
  });

  it("missing workspace membership cannot upload or delete", () => {
    const context: TaskAttachmentContext = { kind: "workspace", role: null };

    expect(canUploadTaskAttachment(context)).toBe(false);
    expect(
      canDeleteTaskAttachment({
        context,
        actorId: "outsider-1",
        uploaderId: "member-1",
      }),
    ).toBe(false);
  });
});
