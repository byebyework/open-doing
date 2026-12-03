import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import type { TranslateFn } from "@open-doing/core/i18n/translate";
import { getWorkSummary } from "@open-doing/core/features/analysis/service";
import {
  getPersonalProjectBySlug,
  getPersonalProjectListWithStats,
} from "@open-doing/core/features/personal/projects/service";
import { getPersonalTaskDetail } from "@open-doing/core/features/personal/tasks/service";
import {
  getProjectProgress,
  getTeamProjectBySlug,
  getTeamProjectListWithStats,
  listTeamProjectMembers,
  resolveVisibleProject,
  type ProjectListItem,
} from "@open-doing/core/features/projects/service";
import {
  getTeamTaskDetail,
  listMyTasks,
  resolveVisibleTask,
} from "@open-doing/core/features/tasks/service";
import { listMembers, listTeamsForUser } from "@open-doing/core/features/teams/service";
import { DomainError } from "@open-doing/core/lib/domain-error";
import { todayInShanghai } from "@open-doing/core/lib/today";

import { toToolError } from "./errors";
import { translatorForUser, type LocalizedUser } from "./i18n";

type VisibleProjectListRow = ProjectListItem & {
  spaceKind: "personal" | "team";
  spaceRef: string;
};

async function respond(t: TranslateFn, run: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return { content: [{ type: "text", text: JSON.stringify(await run()) }] };
  } catch (error) {
    return toToolError(error, t);
  }
}

// WHY: 未命中与无权限必须同码同文（防存在性探测）。key 是消息目录全路径——
// TranslateFn 按点号取词、不补命名空间，裸 key 会直接抛 missing key。
function projectNotFound(): DomainError {
  return new DomainError("项目不存在或无权访问", undefined, { key: "projects.projectNotFound" });
}

function taskNotFound(): DomainError {
  return new DomainError("任务不存在或无权访问", undefined, { key: "tasks.taskNotFound" });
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

async function listVisibleProjects(user: LocalizedUser): Promise<VisibleProjectListRow[]> {
  const today = todayInShanghai();
  const rows: VisibleProjectListRow[] = (
    await getPersonalProjectListWithStats(user.id, today)
  ).map((item) => ({ ...item, spaceKind: "personal", spaceRef: "personal" }));

  for (const team of await listTeamsForUser(user.id)) {
    const teamItems = await getTeamProjectListWithStats(team.id, today);
    rows.push(
      ...teamItems.map(
        (item): VisibleProjectListRow => ({ ...item, spaceKind: "team", spaceRef: team.slug }),
      ),
    );
  }
  return rows;
}

async function getVisibleProject(user: LocalizedUser, projectId: string) {
  const context = await resolveVisibleProject(user.id, projectId);
  if (!context) throw projectNotFound();

  const project =
    context.kind === "personal"
      ? await getPersonalProjectBySlug(user.id, context.projectSlug)
      : await getTeamProjectBySlug(context.teamId, context.projectSlug);
  if (!project) throw projectNotFound();

  const progress = await getProjectProgress(projectId);
  const spaceKind = context.kind;
  const spaceRef = context.kind === "personal" ? "personal" : context.teamSlug;

  if (context.kind === "personal") {
    return { ...project, spaceKind, spaceRef, progress };
  }

  const memberRefs = await listTeamProjectMembers(context.teamId, project.id);
  const rolesByUser = new Map(
    (await listMembers(context.teamId)).map((member) => [member.user.id, member.membership.role]),
  );
  return {
    ...project,
    spaceKind,
    spaceRef,
    progress,
    members: memberRefs.map((ref) => ({
      userId: ref.id,
      name: ref.name,
      role: rolesByUser.get(ref.id) ?? "member",
    })),
  };
}

async function getVisibleTask(user: LocalizedUser, taskId: string) {
  const context = await resolveVisibleTask(user.id, taskId);
  if (!context) throw taskNotFound();

  const detail =
    context.kind === "personal"
      ? await getPersonalTaskDetail(user.id, taskId)
      : await getTeamTaskDetail({ teamId: context.teamId, taskId, actorId: user.id });
  if (!detail) throw taskNotFound();

  const spaceKind = context.kind;
  const spaceRef = context.kind === "personal" ? "personal" : context.teamSlug;
  return { ...detail, spaceKind, spaceRef };
}

export function registerTools(server: McpServer, user: LocalizedUser): void {
  const t = translatorForUser(user);

  server.registerTool(
    "list_my_projects",
    {
      description: "List projects visible to the authenticated user with progress stats",
      inputSchema: {},
    },
    async () => respond(t, () => listVisibleProjects(user)),
  );

  server.registerTool(
    "get_project",
    {
      description: "Get a project by id with its status, progress, and members",
      inputSchema: { project_id: z.string().uuid() },
    },
    async ({ project_id }) => respond(t, () => getVisibleProject(user, project_id)),
  );

  server.registerTool(
    "list_my_tasks",
    {
      description: "List tasks assigned to the authenticated user across personal and team spaces",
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
      respond(t, () =>
        listMyTasks(user.id, {
          status: args.status,
          overdue: args.overdue,
          dueSoon: args.due_soon,
          from: args.from,
          to: args.to,
          projectId: args.project_id,
        }),
      ),
  );

  server.registerTool(
    "get_task",
    {
      description: "Get a task by id with its description, subtasks, comments, and tags",
      inputSchema: { task_id: z.string().uuid() },
    },
    async ({ task_id }) => respond(t, () => getVisibleTask(user, task_id)),
  );

  server.registerTool(
    "get_progress_summary",
    {
      description:
        "Summarize tasks assigned to the user for a date window: completed in range, overdue as of the end date, in progress (current status, as of now), and updated in range",
      inputSchema: { from: z.string(), to: z.string() },
    },
    async ({ from, to }) =>
      respond(t, () => {
        assertDateRange(from, to);
        return getWorkSummary(user.id, from, to);
      }),
  );
}
