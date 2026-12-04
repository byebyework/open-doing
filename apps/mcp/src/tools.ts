import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import type { TranslateFn } from "@open-doing/core/i18n/translate";
import { getWorkSummary } from "@open-doing/core/features/analysis/service";
import type { ResolvedApiKey } from "@open-doing/core/features/mcp/api-keys";
import type { McpToolName } from "@open-doing/core/features/mcp/tool-scope";
import {
  getProjectProgress,
  getTeamProjectBySlug,
  getTeamProjectListWithStats,
  listTeamProjectMembers,
  resolveVisibleProject,
  type ProjectListItem,
} from "@open-doing/core/features/projects/service";
import { TaskPermissionError } from "@open-doing/core/features/tasks/permissions";
import {
  addTeamComment,
  getTeamTaskDetail,
  listMyTasks,
  resolveVisibleTask,
  updateTeamTask,
} from "@open-doing/core/features/tasks/service";
import { listMembers, listTeamsForUser } from "@open-doing/core/features/teams/service";
import { DomainError } from "@open-doing/core/lib/domain-error";
import { todayInShanghai } from "@open-doing/core/lib/today";

import { toToolError } from "./errors";
import { assertProjectInScope, requireScope } from "./guard";
import { translatorForUser, type LocalizedUser } from "./i18n";

type VisibleProjectListRow = ProjectListItem & {
  spaceKind: "personal" | "team";
  spaceRef: string;
};

async function respond(t: TranslateFn, run: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return { content: [{ type: "text", text: JSON.stringify(await run()) }] };
  } catch (error) {
    return toToolError(normalizeToolError(error), t);
  }
}

// WHY: core task services throw bare i18n keys (taskNotFound, dueDateFormat, …)
// meant for the action layer's `tasks.` prefixing (features/*/actions.ts); the
// MCP translator resolves full catalog paths only, so bare keys are namespaced
// here before translation. TaskPermissionError carries no i18n channel — map it
// to errors.forbidden the same way the web actions do. Task services are the
// only bare-key throwers reachable from these tools; other read paths return
// null instead of throwing.
function normalizeToolError(error: unknown): unknown {
  if (error instanceof TaskPermissionError) {
    return new DomainError(error.message, undefined, { key: "errors.forbidden" });
  }
  if (error instanceof DomainError && error.i18n && !error.i18n.key.includes(".")) {
    return new DomainError(error.message, error.field, {
      key: `tasks.${error.i18n.key}`,
      params: error.i18n.params,
    });
  }
  return error;
}

// WHY: 未命中与无权限必须同码同文（防存在性探测）。key 是消息目录全路径——
// TranslateFn 按点号取词、不补命名空间，裸 key 会直接抛 missing key。
function projectNotFound(): DomainError {
  return new DomainError("项目不存在或无权访问", undefined, { key: "projects.projectNotFound" });
}

// WHY: exported as the single anti-oracle reference — every task tool (read and
// write) must answer with this exact code, and the tests assert against the same
// constant so the write path cannot drift from get_task.
export const TASK_NOT_FOUND_KEY = "tasks.taskNotFound";

function taskNotFound(): DomainError {
  return new DomainError("任务不存在或无权访问", undefined, { key: TASK_NOT_FOUND_KEY });
}

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

// WHY: 校验必须在工具边界给出 keyed 错误——否则坏值漏进窗口比较后只能落进
// internalError 兜底，调用方无法区分参数错误与服务故障。
function assertDateRange(from: string, to: string): void {
  const valid =
    DATE_ONLY.test(from) &&
    DATE_ONLY.test(to) &&
    isRealDate(from) &&
    isRealDate(to) &&
    from <= to;
  if (!valid) {
    throw new DomainError("日期范围无效", undefined, {
      key: "errors.invalidDateRange",
    });
  }
}

function isRealDate(value: string): boolean {
  const [year, month, day] = value.split("-").map(Number);
  if (year === undefined || month === undefined || day === undefined) {
    return false;
  }
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

// WHY: token 强绑单一团队（spec D3）——个人空间分支整体不可达，仅列出绑定团队
// 且通过 listTeamsForUser 复用成员判定（非成员按空列表，与「团队无项目」同码）。
async function listVisibleProjects(
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
): Promise<VisibleProjectListRow[]> {
  const today = todayInShanghai();
  const team = (await listTeamsForUser(user.id)).find((entry) => entry.id === apiKey.teamId);
  if (!team) return [];

  const rows = (await getTeamProjectListWithStats(team.id, today)).map(
    (item): VisibleProjectListRow => ({ ...item, spaceKind: "team", spaceRef: team.slug }),
  );
  const { projectIds } = apiKey;
  return projectIds === null ? rows : rows.filter((row) => projectIds.includes(row.project.id));
}

async function getVisibleProject(
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
  projectId: string,
) {
  const context = await resolveVisibleProject(user.id, projectId);
  if (!context || context.kind !== "team" || context.teamId !== apiKey.teamId) {
    throw projectNotFound();
  }
  assertProjectInScope(apiKey, projectId, projectNotFound);

  const project = await getTeamProjectBySlug(context.teamId, context.projectSlug);
  if (!project) throw projectNotFound();

  const progress = await getProjectProgress(projectId);
  const memberRefs = await listTeamProjectMembers(context.teamId, project.id);
  const rolesByUser = new Map(
    (await listMembers(context.teamId)).map((member) => [member.user.id, member.membership.role]),
  );
  return {
    ...project,
    spaceKind: "team",
    spaceRef: context.teamSlug,
    progress,
    members: memberRefs.map((ref) => ({
      userId: ref.id,
      name: ref.name,
      role: rolesByUser.get(ref.id) ?? "member",
    })),
  };
}

async function getVisibleTask(user: LocalizedUser, apiKey: ResolvedApiKey, taskId: string) {
  const context = await resolveVisibleTask(user.id, taskId);
  if (!context || context.kind !== "team" || context.teamId !== apiKey.teamId) {
    throw taskNotFound();
  }

  const detail = await getTeamTaskDetail({ teamId: context.teamId, taskId, actorId: user.id });
  if (!detail) throw taskNotFound();
  assertProjectInScope(apiKey, detail.projectId, taskNotFound);

  return { ...detail, spaceKind: "team", spaceRef: context.teamSlug };
}

// WHY: 白名单校验必须发生在写入之前；读回 projectId 只在设置了白名单时发生
// （null = 无项目绑定，省一次查询），出界与不存在同码（anti-oracle）。
async function assertTaskProjectInScope(
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
  teamId: string,
  taskId: string,
): Promise<void> {
  if (apiKey.projectIds === null) return;
  const detail = await getTeamTaskDetail({ teamId, taskId, actorId: user.id });
  if (!detail) throw taskNotFound();
  assertProjectInScope(apiKey, detail.projectId, taskNotFound);
}

async function updateVisibleTask(
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
  args: {
    task_id: string;
    title?: string;
    description?: string | null;
    status?: "todo" | "in_progress" | "done";
    due_date?: string | null;
  },
) {
  const context = await resolveVisibleTask(user.id, args.task_id);
  if (!context || context.kind !== "team" || context.teamId !== apiKey.teamId) {
    throw taskNotFound();
  }
  await assertTaskProjectInScope(user, apiKey, context.teamId, args.task_id);

  const input: {
    title?: string;
    description?: string;
    status?: "todo" | "in_progress" | "done";
    dueDate?: string | null;
  } = {};
  if (args.title !== undefined) input.title = args.title;
  // WHY: the tool contract admits null (clear), but the service input types
  // description as string — "" validates to null exactly like null would.
  if (args.description !== undefined) input.description = args.description ?? "";
  if (args.status !== undefined) input.status = args.status;
  if (args.due_date !== undefined) input.dueDate = args.due_date;

  const task = await updateTeamTask({
    teamId: context.teamId,
    taskId: args.task_id,
    actorId: user.id,
    ...input,
  });

  return {
    id: task.id,
    title: task.title,
    status: task.status,
    updatedAt: task.updatedAt,
    completedAt: task.completedAt,
  };
}

async function addVisibleTaskComment(
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
  args: { task_id: string; content: string },
) {
  const context = await resolveVisibleTask(user.id, args.task_id);
  if (!context || context.kind !== "team" || context.teamId !== apiKey.teamId) {
    throw taskNotFound();
  }
  await assertTaskProjectInScope(user, apiKey, context.teamId, args.task_id);

  const comment = await addTeamComment({
    teamId: context.teamId,
    taskId: args.task_id,
    actorId: user.id,
    content: args.content,
  });

  return { id: comment.id, content: comment.content, createdAt: comment.createdAt };
}

export function registerTools(
  server: McpServer,
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
): void {
  const t = translatorForUser(user);

  // WHY: scope 校验必须发生在 respond 的 try 内才能落成 keyed tool error；
  // 单一入口让 7 个 handler 共用同一份 guard，而不是各抄一行。
  const handle = (tool: McpToolName, run: () => Promise<unknown>): Promise<CallToolResult> =>
    respond(t, async () => {
      requireScope(apiKey, tool);
      return run();
    });

  server.registerTool(
    "list_my_projects",
    {
      description: "List projects visible to the authenticated user with progress stats",
      inputSchema: {},
    },
    async () => handle("list_my_projects", () => listVisibleProjects(user, apiKey)),
  );

  server.registerTool(
    "get_project",
    {
      description: "Get a project by id with its status, progress, and members",
      inputSchema: { project_id: z.string().uuid() },
    },
    async ({ project_id }) => handle("get_project", () => getVisibleProject(user, apiKey, project_id)),
  );

  server.registerTool(
    "list_my_tasks",
    {
      description:
        "List tasks assigned to the authenticated user across personal and team spaces; overdue and due_soon filter only when true (false or omitted means no filter)",
      inputSchema: {
        status: z.enum(["todo", "in_progress", "done"]).optional(),
        overdue: z.boolean().optional(),
        due_soon: z.boolean().optional(),
        from: z.string().optional(),
        to: z.string().optional(),
        project_id: z.string().uuid().optional(),
      },
    },
    async (args) =>
      handle("list_my_tasks", () =>
        listMyTasks(user.id, {
          status: args.status,
          overdue: args.overdue,
          dueSoon: args.due_soon,
          from: args.from,
          to: args.to,
          projectId: args.project_id,
          teamId: apiKey.teamId,
          projectIds: apiKey.projectIds ?? undefined,
        }),
      ),
  );

  server.registerTool(
    "get_task",
    {
      description: "Get a task by id with its description, subtasks, comments, and tags",
      inputSchema: { task_id: z.string().uuid() },
    },
    async ({ task_id }) => handle("get_task", () => getVisibleTask(user, apiKey, task_id)),
  );

  server.registerTool(
    "get_progress_summary",
    {
      description:
        "Summarize tasks assigned to the user for a date window: completed in range, overdue as of the end date, in progress (current status, as of now), and updated in range",
      inputSchema: { from: z.string(), to: z.string() },
    },
    async ({ from, to }) =>
      handle("get_progress_summary", async () => {
        assertDateRange(from, to);
        return getWorkSummary(user.id, from, to, {
          teamId: apiKey.teamId,
          projectIds: apiKey.projectIds,
        });
      }),
  );

  server.registerTool(
    "update_task",
    {
      description:
        "Update a task's title, description, status, or due date; only provided fields change",
      inputSchema: {
        task_id: z.string().uuid(),
        title: z.string().optional(),
        description: z.string().nullable().optional(),
        status: z.enum(["todo", "in_progress", "done"]).optional(),
        due_date: z.string().nullable().optional(),
      },
    },
    async (args) => handle("update_task", () => updateVisibleTask(user, apiKey, args)),
  );

  server.registerTool(
    "add_task_comment",
    {
      description: "Add a comment to a task visible to the authenticated user",
      inputSchema: {
        task_id: z.string().uuid(),
        content: z.string(),
      },
    },
    async (args) => handle("add_task_comment", () => addVisibleTaskComment(user, apiKey, args)),
  );
}
