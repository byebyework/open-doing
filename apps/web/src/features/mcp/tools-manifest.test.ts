import { describe, expect, it } from "vitest";

import { MCP_TOOL_NAMES } from "@open-doing/core/features/mcp/tool-scope";

import { MCP_TOOL_MANIFEST } from "./tools-manifest";

describe("MCP_TOOL_MANIFEST", () => {
  it("lists exactly the 11 core tools in core order", () => {
    expect(MCP_TOOL_MANIFEST).toHaveLength(11);
    expect(MCP_TOOL_MANIFEST.map((tool) => tool.name)).toEqual([
      ...MCP_TOOL_NAMES,
    ]);
  });

  it("matches MCP_TOOL_NAMES entry for entry", () => {
    MCP_TOOL_MANIFEST.forEach((tool, index) => {
      expect(tool.name).toBe(MCP_TOOL_NAMES[index]);
    });
  });
});
