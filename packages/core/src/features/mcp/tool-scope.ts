export type McpToolName =
  | "list_my_projects"
  | "get_project"
  | "list_my_tasks"
  | "get_task"
  | "get_progress_summary"
  | "update_task"
  | "add_task_comment"
  | "get_task_files"
  | "read_task_file"
  | "get_project_files"
  | "read_project_file";

export const MCP_TOOL_NAMES = [
  "list_my_projects",
  "get_project",
  "list_my_tasks",
  "get_task",
  "get_progress_summary",
  "update_task",
  "add_task_comment",
  "get_task_files",
  "read_task_file",
  "get_project_files",
  "read_project_file",
] as const satisfies readonly McpToolName[];

export const READ_TOOLS: readonly McpToolName[] = [
  "list_my_projects",
  "get_project",
  "list_my_tasks",
  "get_task",
  "get_progress_summary",
  "get_task_files",
  "read_task_file",
  "get_project_files",
  "read_project_file",
];

export const WRITE_TOOLS: readonly McpToolName[] = ["update_task", "add_task_comment"];
