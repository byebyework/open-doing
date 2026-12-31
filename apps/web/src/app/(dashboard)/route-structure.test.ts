import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const dashboardDir = fileURLToPath(new URL(".", import.meta.url));

function exists(relativePath: string): boolean {
  return existsSync(`${dashboardDir}${relativePath}`);
}

describe("dashboard route structure", () => {
  it("移除 /space/personal 与 /teams/* 路由目录", () => {
    expect(exists("space/personal")).toBe(false);
    expect(exists("teams")).toBe(false);
    expect(exists("space/[teamSlug]")).toBe(false);
  });

  it("工作空间路由统一挂载在 /space/[workspaceSlug] 下", () => {
    expect(exists("space/[workspaceSlug]/layout.tsx")).toBe(true);
    for (const page of [
      "dashboard",
      "projects",
      "projects/new",
      "projects/[projectSlug]",
      "tasks",
      "tasks/[taskRef]",
      "calendar",
      "analysis",
      "tags",
      "settings",
    ]) {
      expect(exists(`space/[workspaceSlug]/${page}/page.tsx`)).toBe(true);
    }
    expect(exists("space/[workspaceSlug]/projects/[projectSlug]/tasks")).toBe(
      false,
    );
  });

  it("新建/加入入口迁移到 /workspaces/new 与 /workspaces/join", () => {
    expect(exists("workspaces/new/page.tsx")).toBe(true);
    expect(exists("workspaces/join/page.tsx")).toBe(true);
  });
});
