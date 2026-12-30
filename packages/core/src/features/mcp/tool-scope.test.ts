import { describe, expect, it } from "vitest";

import { effectiveToolsForRole, isReadOnlyRole } from "./tool-scope";
import { MCP_TOOL_NAMES, READ_TOOLS, WRITE_TOOLS } from "./tool-scope";

describe("tool groups", () => {
  it("READ_TOOLS ∪ WRITE_TOOLS 恰好等于全部 10 个工具且不相交", () => {
    const union = [...READ_TOOLS, ...WRITE_TOOLS].sort();
    expect(union).toEqual([...MCP_TOOL_NAMES].sort());
    expect(READ_TOOLS.filter((t) => WRITE_TOOLS.includes(t))).toEqual([]);
  });

  it("READ_TOOLS 是 8 个读工具、WRITE_TOOLS 是 2 个写工具", () => {
    expect(READ_TOOLS).toEqual([
      "list_my_projects",
      "get_project",
      "list_my_tasks",
      "get_task",
      "get_progress_summary",
      "get_task_documents",
      "get_project_documents",
      "read_document",
    ]);
    expect(WRITE_TOOLS).toEqual(["update_task", "add_task_comment"]);
  });
});

describe("role-scoped tools", () => {
  it("guest 视为只读角色", () => {
    expect(isReadOnlyRole("guest")).toBe(true);
    expect(isReadOnlyRole("owner")).toBe(false);
    expect(isReadOnlyRole("admin")).toBe(false);
    expect(isReadOnlyRole("member")).toBe(false);
  });

  it("guest 仅保留只读工具，写工具被剔除", () => {
    expect(effectiveToolsForRole([...READ_TOOLS, ...WRITE_TOOLS], "guest")).toEqual([
      ...READ_TOOLS,
    ]);
    expect(effectiveToolsForRole(["update_task", "get_task"], "guest")).toEqual([
      "get_task",
    ]);
  });

  it("owner / admin / member 保留全部授权工具", () => {
    const all = [...READ_TOOLS, ...WRITE_TOOLS];
    expect(effectiveToolsForRole(all, "owner")).toEqual(all);
    expect(effectiveToolsForRole(all, "admin")).toEqual(all);
    expect(effectiveToolsForRole(all, "member")).toEqual(all);
  });
});
