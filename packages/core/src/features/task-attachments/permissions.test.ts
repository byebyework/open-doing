import { describe, expect, it } from "vitest";

import {
  canDeleteTaskAttachment,
  canUploadTaskAttachment,
  type TaskAttachmentContext,
} from "./permissions";

describe("task attachment permissions", () => {
  it("personal context can upload and delete visible attachments", () => {
    const context: TaskAttachmentContext = { kind: "personal" };

    expect(canUploadTaskAttachment(context)).toBe(true);
    expect(
      canDeleteTaskAttachment({
        context,
        actorId: "owner-1",
        uploaderId: "uploader-1",
      }),
    ).toBe(true);
  });

  it("workspace owners and admins can upload and delete other members' attachments", () => {
    for (const role of ["owner", "admin"] as const) {
      const context: TaskAttachmentContext = { kind: "team", role };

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
    const context: TaskAttachmentContext = { kind: "team", role: "member" };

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
    const context: TaskAttachmentContext = { kind: "team", role: "guest" };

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
    const context: TaskAttachmentContext = { kind: "team", role: null };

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
