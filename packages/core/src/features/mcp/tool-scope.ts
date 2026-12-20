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
