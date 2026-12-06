import { describe, expect, it } from "vitest";

import { SCOPE_VALUES, TOOL_SCOPES } from "./tool-scope";

const MCP_TOOL_NAMES = [
  "add_task_comment",
  "get_progress_summary",
  "get_project",
  "get_task",
  "list_my_projects",
  "list_my_tasks",
  "update_task",
] as const;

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
