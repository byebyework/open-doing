import { describe, expect, it } from "vitest";

import { canCreateDocument, canDeleteDocument, canEditDocument } from "./permissions";

const ACTOR = "user-actor";
const OTHER = "user-other";

const roles = ["owner", "admin", "member"] as const;

describe("文档权限", () => {
  it("团队成员都能建文档，非成员不能", () => {
    for (const role of roles) {
      expect(canCreateDocument(role)).toBe(true);
    }
    expect(canCreateDocument(null)).toBe(false);
  });

  it("private 文档仅作者可编辑", () => {
    expect(canEditDocument({ locationType: "private", ownerId: ACTOR, actorId: ACTOR, role: null })).toBe(true);
    expect(canEditDocument({ locationType: "private", ownerId: OTHER, actorId: ACTOR, role: null })).toBe(false);
    expect(canEditDocument({ locationType: "private", ownerId: OTHER, actorId: ACTOR, role: "owner" })).toBe(false);
    expect(canEditDocument({ locationType: "private", ownerId: OTHER, actorId: ACTOR, role: "admin" })).toBe(false);
  });

  it("team/project 文档成员均可编辑（可见即可编辑），非成员不能", () => {
    for (const role of roles) {
      expect(canEditDocument({ locationType: "team", ownerId: null, actorId: OTHER, role })).toBe(true);
      expect(canEditDocument({ locationType: "project", ownerId: null, actorId: OTHER, role })).toBe(true);
    }
    expect(canEditDocument({ locationType: "team", ownerId: null, actorId: ACTOR, role: null })).toBe(false);
    expect(canEditDocument({ locationType: "project", ownerId: null, actorId: ACTOR, role: null })).toBe(false);
  });

  it("删除：owner/admin 任意，作者本人可删，非作者成员不能", () => {
    for (const role of ["owner", "admin"] as const) {
      expect(canDeleteDocument({ role, actorId: ACTOR, createdById: OTHER })).toBe(true);
    }
    expect(canDeleteDocument({ role: "member", actorId: ACTOR, createdById: ACTOR })).toBe(true);
    expect(canDeleteDocument({ role: null, actorId: ACTOR, createdById: ACTOR })).toBe(true);
    expect(canDeleteDocument({ role: "member", actorId: ACTOR, createdById: OTHER })).toBe(false);
    expect(canDeleteDocument({ role: null, actorId: ACTOR, createdById: OTHER })).toBe(false);
  });
});
