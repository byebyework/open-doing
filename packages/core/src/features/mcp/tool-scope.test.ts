import { describe, expect, it } from "vitest";

import { MCP_TOOL_NAMES, READ_TOOLS, WRITE_TOOLS } from "./tool-scope";

describe("tool groups", () => {
  it("READ_TOOLS ∪ WRITE_TOOLS 恰好等于全部 11 个工具且不相交", () => {
    const union = [...READ_TOOLS, ...WRITE_TOOLS].sort();
    expect(union).toEqual([...MCP_TOOL_NAMES].sort());
    expect(READ_TOOLS.filter((t) => WRITE_TOOLS.includes(t))).toEqual([]);
  });

  it("READ_TOOLS 是 9 个读工具、WRITE_TOOLS 是 2 个写工具", () => {
    expect(READ_TOOLS).toEqual([
      "list_my_projects",
      "get_project",
      "list_my_tasks",
      "get_task",
      "get_progress_summary",
      "get_task_files",
      "read_task_file",
      "get_project_files",
      "read_project_file",
    ]);
    expect(WRITE_TOOLS).toEqual(["update_task", "add_task_comment"]);
  });
});
