import { describe, expect, it } from "vitest";

import { TAG_COLORS, isTagColor } from "./tags";

describe("TAG_COLORS", () => {
  it("exposes exactly the six token palette keys", () => {
    expect([...TAG_COLORS]).toEqual([
      "purple",
      "coral",
      "tangerine",
      "mint",
      "sky",
      "lavender",
    ]);
  });
});

describe("isTagColor", () => {
  it("accepts every palette key", () => {
    for (const color of TAG_COLORS) {
      expect(isTagColor(color)).toBe(true);
    }
  });

  it("rejects a non palette string", () => {
    expect(isTagColor("blue")).toBe(false);
  });

  it("rejects a non string value", () => {
    expect(isTagColor(42)).toBe(false);
    expect(isTagColor(null)).toBe(false);
    expect(isTagColor(undefined)).toBe(false);
  });
});

import { TAG_TYPES, isTagType, type Tag } from "./tags";

describe("Tag", () => {
  it("按 workspaceId 归属工作空间，不再携带 teamId / ownerId", () => {
    const tag: Tag = {
      id: "tag-1",
      workspaceId: "w1",
      name: "bug",
      color: "coral",
      type: "task",
      updatedAt: "2026-01-01T00:00:00.000Z",
      createdAt: "2026-01-01T00:00:00.000Z",
    };
    expect(tag.workspaceId).toBe("w1");
    // @ts-expect-error teamId 已从 Tag 移除
    expect(tag.teamId).toBeUndefined();
    // @ts-expect-error ownerId 已从 Tag 移除
    expect(tag.ownerId).toBeUndefined();
  });
});

describe("TAG_TYPES", () => {
  it("exposes exactly the two tag kinds", () => {
    expect([...TAG_TYPES]).toEqual(["project", "task"]);
  });
});

describe("isTagType", () => {
  it("accepts both kinds", () => {
    expect(isTagType("project")).toBe(true);
    expect(isTagType("task")).toBe(true);
  });
  it("rejects other values", () => {
    expect(isTagType("x")).toBe(false);
    expect(isTagType(1)).toBe(false);
    expect(isTagColor("purple")).toBe(true); // 色板判定不受影响
  });
});
