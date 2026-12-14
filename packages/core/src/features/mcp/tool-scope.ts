export type McpToolName =
  | "list_my_projects"
  | "get_project"
  | "list_my_tasks"
  | "get_task"
  | "get_progress_summary"
  | "update_task"
  | "add_task_comment";

export const MCP_TOOL_NAMES = [
  "list_my_projects",
  "get_project",
  "list_my_tasks",
  "get_task",
  "get_progress_summary",
  "update_task",
  "add_task_comment",
] as const satisfies readonly McpToolName[];

export const READ_TOOLS: readonly McpToolName[] = [
  "list_my_projects",
  "get_project",
  "list_my_tasks",
  "get_task",
  "get_progress_summary",
];

export const WRITE_TOOLS: readonly McpToolName[] = ["update_task", "add_task_comment"];
