import { describe, expect, it } from "vitest";

import { TOOL_SCOPES } from "@open-doing/core/features/mcp/tool-scope";

import { MCP_TOOL_MANIFEST } from "./tools-manifest";

describe("MCP_TOOL_MANIFEST", () => {
  it("lists exactly the 7 core tools with the core scope mapping", () => {
    expect(MCP_TOOL_MANIFEST).toHaveLength(7);
    expect(MCP_TOOL_MANIFEST.map((tool) => tool.name).sort()).toEqual(
      Object.keys(TOOL_SCOPES).sort(),
    );
    for (const { name, scope } of MCP_TOOL_MANIFEST) {
      expect(scope).toBe(TOOL_SCOPES[name]);
    }
  });

  it("follows TOOL_SCOPES insertion order", () => {
    expect(MCP_TOOL_MANIFEST.map((tool) => tool.name)).toEqual(
      Object.keys(TOOL_SCOPES),
    );
  });
});
