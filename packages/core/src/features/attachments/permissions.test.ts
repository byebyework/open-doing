import { describe, expect, it } from "vitest";

import { canDeleteAttachment, canUploadAttachment } from "./permissions";

describe("canUploadAttachment", () => {
  it("团队成员（含 member）可上传", () => {
    expect(canUploadAttachment("owner")).toBe(true);
    expect(canUploadAttachment("admin")).toBe(true);
    expect(canUploadAttachment("member")).toBe(true);
  });

  it("非成员（null）不可上传", () => {
    expect(canUploadAttachment(null)).toBe(false);
  });
});

describe("canDeleteAttachment", () => {
  it("上传者本人可删除自己的附件", () => {
    expect(
      canDeleteAttachment({ role: "member", actorId: "u1", uploaderId: "u1" }),
    ).toBe(true);
  });

  it("member 不能删除他人的附件", () => {
    expect(
      canDeleteAttachment({ role: "member", actorId: "u1", uploaderId: "u2" }),
    ).toBe(false);
  });

  it("admin / owner 可删除他人的附件", () => {
    expect(
      canDeleteAttachment({ role: "admin", actorId: "u1", uploaderId: "u2" }),
    ).toBe(true);
    expect(
      canDeleteAttachment({ role: "owner", actorId: "u1", uploaderId: "u2" }),
    ).toBe(true);
  });

  it("非成员（null）一律不可删除", () => {
    expect(
      canDeleteAttachment({ role: null, actorId: "u1", uploaderId: "u2" }),
    ).toBe(false);
  });
});
