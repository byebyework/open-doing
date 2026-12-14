export type McpScope = "read" | "task_write" | "project_admin";

export const SCOPE_VALUES: readonly McpScope[] = ["read", "task_write", "project_admin"];

export type McpToolName =
  | "list_my_projects"
  | "get_project"
  | "list_my_tasks"
  | "get_task"
  | "get_progress_summary"
  | "update_task"
  | "add_task_comment";

// WHY: no tool consumes project_admin yet — the scope exists for future
// admin-only tools, so the map intentionally omits it.
export const TOOL_SCOPES: Record<McpToolName, McpScope> = {
  list_my_projects: "read",
  get_project: "read",
  list_my_tasks: "read",
  get_task: "read",
  get_progress_summary: "read",
  update_task: "task_write",
  add_task_comment: "task_write",
};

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
