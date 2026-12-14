import { MCP_TOOL_NAMES, type McpToolName } from "@open-doing/core/features/mcp/tool-scope";

export const MCP_TOOL_MANIFEST: { name: McpToolName }[] = MCP_TOOL_NAMES.map((name) => ({ name }));
