import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";
import { z } from "zod";

import type { TranslateFn } from "@open-doing/core/i18n/translate";
import {
  getPersonalProjectBySlug,
  getPersonalProjectListWithStats,
} from "@open-doing/core/features/personal/projects/service";
import {
  getProjectProgress,
  getTeamProjectBySlug,
  getTeamProjectListWithStats,
  listTeamProjectMembers,
  resolveVisibleProject,
  type ProjectListItem,
} from "@open-doing/core/features/projects/service";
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
}
