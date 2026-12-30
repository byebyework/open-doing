import type { WorkspaceRole } from "@open-doing/types";

export type McpToolName =
  | "list_my_projects"
  | "get_project"
  | "list_my_tasks"
  | "get_task"
  | "get_progress_summary"
  | "update_task"
  | "add_task_comment"
  | "get_task_documents"
  | "get_project_documents"
  | "read_document";

export const MCP_TOOL_NAMES = [
  "list_my_projects",
  "get_project",
  "list_my_tasks",
  "get_task",
  "get_progress_summary",
  "update_task",
  "add_task_comment",
  "get_task_documents",
  "get_project_documents",
  "read_document",
] as const satisfies readonly McpToolName[];

export const READ_TOOLS: readonly McpToolName[] = [
  "list_my_projects",
  "get_project",
  "list_my_tasks",
  "get_task",
  "get_progress_summary",
  "get_task_documents",
  "get_project_documents",
  "read_document",
];

export const WRITE_TOOLS: readonly McpToolName[] = ["update_task", "add_task_comment"];

/** guest 是只读角色：只允许调用读工具。 */
export function isReadOnlyRole(role: WorkspaceRole): boolean {
  return role === "guest";
}

/** 按工作空间角色收窄已授权的 MCP 工具列表：guest 剔除全部写工具。 */
export function effectiveToolsForRole(
  tools: readonly McpToolName[],
  role: WorkspaceRole,
): McpToolName[] {
  if (!isReadOnlyRole(role)) return [...tools];
  return tools.filter((tool) => !WRITE_TOOLS.includes(tool));
}
