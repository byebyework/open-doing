import {
  TOOL_SCOPES,
  type McpScope,
  type McpToolName,
} from "@open-doing/core/features/mcp/tool-scope";

export const MCP_TOOL_MANIFEST: { name: McpToolName; scope: McpScope }[] = (
  Object.keys(TOOL_SCOPES) as McpToolName[]
).map((name) => ({ name, scope: TOOL_SCOPES[name] }));
