import { describe, expect, it } from "vitest";

import { canCreateDocument, canDeleteDocument, canEditDocument } from "./permissions";

const ACTOR = "user-actor";
const OTHER = "user-other";

const memberRoles = ["owner", "admin", "member"] as const;

describe("文档权限", () => {
  it("owner / admin / member 能建文档，guest 与非成员不能", () => {
    for (const role of memberRoles) {
      expect(canCreateDocument(role)).toBe(true);
    }
    expect(canCreateDocument("guest")).toBe(false);
    expect(canCreateDocument(null)).toBe(false);
  });

  it("private 文档仅作者可编辑（与角色无关）", () => {
    for (const role of [...memberRoles, "guest", null] as const) {
      expect(
        canEditDocument({ locationType: "private", ownerId: ACTOR, actorId: ACTOR, role }),
        `作者 x ${role}`,
      ).toBe(true);
      expect(
        canEditDocument({ locationType: "private", ownerId: OTHER, actorId: ACTOR, role }),
        `非作者 x ${role}`,
      ).toBe(false);
    }
  });

  it("workspace / project 文档 owner/admin/member 可编辑，guest 与非成员不能", () => {
    for (const role of memberRoles) {
      expect(canEditDocument({ locationType: "workspace", ownerId: null, actorId: OTHER, role })).toBe(true);
      expect(canEditDocument({ locationType: "project", ownerId: null, actorId: OTHER, role })).toBe(true);
    }
    expect(canEditDocument({ locationType: "workspace", ownerId: null, actorId: ACTOR, role: "guest" })).toBe(false);
    expect(canEditDocument({ locationType: "project", ownerId: null, actorId: ACTOR, role: "guest" })).toBe(false);
    expect(canEditDocument({ locationType: "workspace", ownerId: null, actorId: ACTOR, role: null })).toBe(false);
    expect(canEditDocument({ locationType: "project", ownerId: null, actorId: ACTOR, role: null })).toBe(false);
  });

  it("删除：owner/admin 任意，作者本人可删，其他成员与 guest 不能", () => {
    for (const role of ["owner", "admin"] as const) {
      expect(canDeleteDocument({ role, actorId: ACTOR, createdById: OTHER })).toBe(true);
    }
    expect(canDeleteDocument({ role: "member", actorId: ACTOR, createdById: ACTOR })).toBe(true);
    expect(canDeleteDocument({ role: "guest", actorId: ACTOR, createdById: ACTOR })).toBe(true);
    expect(canDeleteDocument({ role: null, actorId: ACTOR, createdById: ACTOR })).toBe(true);
    expect(canDeleteDocument({ role: "member", actorId: ACTOR, createdById: OTHER })).toBe(false);
    expect(canDeleteDocument({ role: "guest", actorId: ACTOR, createdById: OTHER })).toBe(false);
    expect(canDeleteDocument({ role: null, actorId: ACTOR, createdById: OTHER })).toBe(false);
  });
});
