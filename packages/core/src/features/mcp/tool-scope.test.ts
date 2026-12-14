import { describe, expect, it } from "vitest";

import { MCP_TOOL_NAMES, READ_TOOLS, SCOPE_VALUES, TOOL_SCOPES, WRITE_TOOLS } from "./tool-scope";

describe("TOOL_SCOPES", () => {
  it("has exactly the 7 registered MCP tool names as keys", () => {
    expect(Object.keys(TOOL_SCOPES).sort()).toEqual([...MCP_TOOL_NAMES].sort());
  });

  it("maps every tool to a declared scope value", () => {
    for (const scope of Object.values(TOOL_SCOPES)) {
      expect(SCOPE_VALUES).toContain(scope);
    }
  });
});

describe("tool groups", () => {
  it("READ_TOOLS ∪ WRITE_TOOLS 恰好等于全部 7 个工具且不相交", () => {
    const union = [...READ_TOOLS, ...WRITE_TOOLS].sort();
    expect(union).toEqual([...MCP_TOOL_NAMES].sort());
    expect(READ_TOOLS.filter((t) => WRITE_TOOLS.includes(t))).toEqual([]);
  });

  it("READ_TOOLS 是 5 个读工具、WRITE_TOOLS 是 2 个写工具", () => {
    expect(READ_TOOLS).toEqual([
      "list_my_projects",
      "get_project",
      "list_my_tasks",
      "get_task",
      "get_progress_summary",
    ]);
    expect(WRITE_TOOLS).toEqual(["update_task", "add_task_comment"]);
  });
});
