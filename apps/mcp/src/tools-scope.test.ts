import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  // WHY: the core db singleton binds DATABASE_URL at import time; repoint it at
  // the test database before server.ts (and therefore tools.ts) loads, so tool
  // handlers never read development data (same pattern as tools-tasks.test.ts).
  if (process.env.TEST_DATABASE_URL) {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  }
});

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { addDays } from "@open-doing/types";
import type { ResolvedApiKey } from "@open-doing/core/features/mcp/api-keys";
import { MCP_TOOL_NAMES, READ_TOOLS, WRITE_TOOLS } from "@open-doing/core/features/mcp/tool-scope";
import { createProject } from "@open-doing/core/features/projects/service";
import { createTask } from "@open-doing/core/features/tasks/service";
import { createWorkspace } from "@open-doing/core/features/workspaces/service";
import { todayInShanghai } from "@open-doing/core/lib/today";
import { generateUid } from "@open-doing/core/lib/uid";
import type { DbClient } from "@open-doing/core/server/db/client";
import {
  users,
  workspaceGuestProjects,
  workspaceMemberships,
} from "@open-doing/core/server/db/schema";
import { closeTestDb, setupTestDb } from "@open-doing/core/server/db/testing";

import { translatorForUser, type LocalizedUser } from "./i18n";
import { createMcpServer } from "./server";
import { TASK_NOT_FOUND_KEY } from "./tools";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[mcp/tools-scope.test] TEST_DATABASE_URL not set; database-backed cases skipped. Run `docker compose up -d --wait`, source apps/web/.env.local, then `pnpm test`.",
  );
}

const TOOLS_DENIED_KEY = "errors.mcpToolDenied";
const PROJECT_NOT_FOUND_KEY = "projects.projectNotFound";

const ALL_TOOLS = [
  "add_task_comment",
  "get_progress_summary",
  "get_project",
  "get_project_documents",
  "get_task",
  "get_task_documents",
  "list_my_projects",
  "list_my_tasks",
  "read_document",
  "update_task",
];

interface ToolCallResult {
  content: Array<{ type: string; text?: string }>;
  isError?: boolean;
}

interface ConnectedClient {
  client: Client;
  close(): Promise<void>;
}

async function connect(user: LocalizedUser, apiKey: ResolvedApiKey): Promise<ConnectedClient> {
  const server = createMcpServer(user, apiKey);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "tools-scope-test", version: "0.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

async function callTool(
  client: Client,
  name: string,
  args: Record<string, unknown>,
): Promise<ToolCallResult> {
  return (await client.callTool({ name, arguments: args })) as unknown as ToolCallResult;
}

function textBlocks(result: ToolCallResult): string[] {
  return result.content
    .filter((block) => block.type === "text")
    .map((block) => block.text ?? "");
}

function payload(result: ToolCallResult): unknown {
  const [first] = textBlocks(result);
  return JSON.parse(first!) as unknown;
}

async function createUser(db: DbClient, username: string): Promise<{ id: string }> {
  const id = crypto.randomUUID();
  await db.insert(users).values({
    id,
    uid: generateUid(),
    username,
    name: username,
    email: `${id}@test.local`,
    displayUsername: username,
  });
  return { id };
}

function localizedUser(id: string): LocalizedUser {
  return {
    id,
    uid: "doing_mcp20",
    username: "mcp20-actor",
    nickname: null,
    gender: null,
    email: null,
    phone: null,
    isAdmin: false,
    isDisabled: false,
    createdAt: new Date().toISOString(),
    language: "zh",
  };
}

function errorCode(result: ToolCallResult): string | undefined {
  return result.content[1]?.text;
}

describe.skipIf(!hasTestDatabase)("mcp token tool grants and data bounds", () => {
  let db: DbClient;
  let actor: { id: string };
  let guest: { id: string };
  let boundWorkspace: { id: string; slug: string };
  let p1: { id: string };
  let p2: { id: string };
  let taskP1: { id: string };
  let taskP2: { id: string };
  let otherProject: { id: string };
  let otherTask: { id: string };
  const opened: ConnectedClient[] = [];

  function token(overrides?: Partial<ResolvedApiKey>): ResolvedApiKey {
    return {
      id: crypto.randomUUID(),
      workspaceId: boundWorkspace.id,
      role: "owner",
      tools: [...MCP_TOOL_NAMES],
      projectIds: null,
      ...overrides,
    };
  }

  async function connectAs(userId: string, apiKey: ResolvedApiKey): Promise<ConnectedClient> {
    const connection = await connect(localizedUser(userId), apiKey);
    opened.push(connection);
    return connection;
  }

  async function connectWith(apiKey: ResolvedApiKey): Promise<ConnectedClient> {
    return connectAs(actor.id, apiKey);
  }

  beforeEach(async () => {
    db = await setupTestDb();
    actor = await createUser(db, "mcp20-actor");
    boundWorkspace = await createWorkspace({ prefix: nextTestPrefix(), name: "Bound Crew" }, actor.id, db);
    p1 = await createProject({ workspaceId: boundWorkspace.id, actorId: actor.id, name: "Alpha" }, db);
    p2 = await createProject({ workspaceId: boundWorkspace.id, actorId: actor.id, name: "Beta" }, db);

    const yesterday = addDays(todayInShanghai(), -1);
    taskP1 = await createTask(
      {
        workspaceId: boundWorkspace.id,
        projectId: p1.id,
        actorId: actor.id,
        title: "In Alpha",
        dueDate: yesterday,
      },
      db,
    );
    taskP2 = await createTask(
      {
        workspaceId: boundWorkspace.id,
        projectId: p2.id,
        actorId: actor.id,
        title: "In Beta",
        dueDate: yesterday,
      },
      db,
    );

    guest = await createUser(db, "mcp20-guest");
    const [guestMembership] = await db
      .insert(workspaceMemberships)
      .values({ workspaceId: boundWorkspace.id, userId: guest.id, role: "guest" })
      .returning();
    await db.insert(workspaceGuestProjects).values({
      membershipId: guestMembership!.id,
      projectId: p1.id,
    });

    const otherOwner = await createUser(db, "mcp20-other-owner");
    const otherWorkspace = await createWorkspace({ prefix: nextTestPrefix(), name: "Foreign Crew" }, otherOwner.id, db);
    await db.insert(workspaceMemberships).values({
      workspaceId: otherWorkspace.id,
      userId: actor.id,
      role: "member",
    });
    otherProject = await createProject(
      { workspaceId: otherWorkspace.id, actorId: otherOwner.id, name: "Foreign" },
      db,
    );
    otherTask = await createTask(
      {
        workspaceId: otherWorkspace.id,
        projectId: otherProject.id,
        actorId: otherOwner.id,
        assigneeId: actor.id,
        title: "Foreign assigned",
        dueDate: yesterday,
      },
      db,
    );
  });

  afterAll(async () => {
    await Promise.all(opened.splice(0).map((connection) => connection.close()));
    await closeTestDb();
  });

  it("read-only token is denied update_task and add_task_comment with the shared tool code", async () => {
    const { client } = await connectWith(token({ tools: [...READ_TOOLS] }));
    const t = translatorForUser({ language: "zh" });

    const update = await callTool(client, "update_task", {
      task_id: taskP1.id,
      title: "Hijack",
    });
    const comment = await callTool(client, "add_task_comment", {
      task_id: taskP1.id,
      content: "hi",
    });

    for (const result of [update, comment]) {
      expect(result.isError).toBe(true);
      expect(result.content).toHaveLength(2);
      expect(errorCode(result)).toBe(TOOLS_DENIED_KEY);
    }
    // WHY: one catalog value for every missing bit — the message itself cannot
    // reveal which tool the token lacks.
    expect(update.content[0]!.text).toBe(t(TOOLS_DENIED_KEY));
    expect(comment.content[0]!.text).toBe(update.content[0]!.text);
  });

  it("write-only token is denied get_task (read tools are not implied)", async () => {
    const { client } = await connectWith(token({ tools: [...WRITE_TOOLS] }));
    const t = translatorForUser({ language: "zh" });

    const result = await callTool(client, "get_task", { task_id: taskP1.id });

    expect(result.isError).toBe(true);
    expect(errorCode(result)).toBe(TOOLS_DENIED_KEY);
    expect(result.content[0]!.text).toBe(t(TOOLS_DENIED_KEY));
  });

  it("empty tools token is denied every tool with the shared code", async () => {
    const { client } = await connectWith(token({ tools: [] }));
    for (const name of ALL_TOOLS) {
      const result = await callTool(client, name, name === "update_task"
        ? { task_id: taskP1.id, title: "Hijack" }
        : name === "add_task_comment"
          ? { task_id: taskP1.id, content: "hi" }
          : name === "get_project" || name === "get_project_documents"
            ? { project_id: p1.id }
            : name === "get_task" || name === "get_task_documents"
              ? { task_id: taskP1.id }
              : name === "read_document"
                ? { document_id: crypto.randomUUID() }
                : name === "get_progress_summary"
                  ? { from: todayInShanghai(), to: todayInShanghai() }
                  : {});
      expect(result.isError).toBe(true);
      expect(errorCode(result)).toBe(TOOLS_DENIED_KEY);
    }
  });

  it("guest key is denied every write tool even when the key grants it", async () => {
    const { client } = await connectAs(guest.id, token({ role: "guest" }));
    const t = translatorForUser({ language: "zh" });

    const update = await callTool(client, "update_task", {
      task_id: taskP1.id,
      title: "Hijack",
    });
    const comment = await callTool(client, "add_task_comment", {
      task_id: taskP1.id,
      content: "hi",
    });

    for (const result of [update, comment]) {
      expect(result.isError).toBe(true);
      expect(result.content).toHaveLength(2);
      expect(errorCode(result)).toBe(TOOLS_DENIED_KEY);
      expect(result.content[0]!.text).toBe(t(TOOLS_DENIED_KEY));
    }

    const { client: owner } = await connectWith(token());
    const reread = await callTool(owner, "get_task", { task_id: taskP1.id });
    expect(payload(reread)).toMatchObject({ id: taskP1.id, title: "In Alpha" });
    expect((payload(reread) as { comments: unknown[] }).comments).toHaveLength(0);
  });

  it("guest key answers not-found for projects and tasks outside the guest whitelist", async () => {
    const { client } = await connectAs(guest.id, token({ role: "guest" }));

    const inScopeProject = await callTool(client, "get_project", { project_id: p1.id });
    const inScopeTask = await callTool(client, "get_task", { task_id: taskP1.id });
    expect(inScopeProject.isError).toBeFalsy();
    expect(inScopeTask.isError).toBeFalsy();

    const projectResults = await Promise.all([
      callTool(client, "get_project", { project_id: p2.id }),
      callTool(client, "get_project", { project_id: crypto.randomUUID() }),
      callTool(client, "get_project_documents", { project_id: p2.id }),
    ]);
    for (const result of projectResults) {
      expect(result.isError).toBe(true);
      expect(errorCode(result)).toBe(PROJECT_NOT_FOUND_KEY);
    }

    const taskResults = await Promise.all([
      callTool(client, "get_task", { task_id: taskP2.id }),
      callTool(client, "get_task", { task_id: crypto.randomUUID() }),
      callTool(client, "get_task_documents", { task_id: taskP2.id }),
    ]);
    for (const result of taskResults) {
      expect(result.isError).toBe(true);
      expect(errorCode(result)).toBe(TASK_NOT_FOUND_KEY);
    }

    // WHY: a key whose own whitelist is wider than the guest whitelist must
    // still be narrowed per call — the process never trusts the stored bounds.
    const { client: widened } = await connectAs(
      guest.id,
      token({ role: "guest", projectIds: [p1.id, p2.id] }),
    );
    const widenedProject = await callTool(widened, "get_project", { project_id: p2.id });
    const widenedTask = await callTool(widened, "get_task", { task_id: taskP2.id });
    expect(errorCode(widenedProject)).toBe(PROJECT_NOT_FOUND_KEY);
    expect(errorCode(widenedTask)).toBe(TASK_NOT_FOUND_KEY);
  });

  it("whitelist-out project and task answer with the byte-identical not-found codes", async () => {
    const fullAccess = token();
    const scoped = token({ projectIds: [p1.id] });
    const { client } = await connectWith(scoped);

    const inScopeProject = await callTool(client, "get_project", { project_id: p1.id });
    const inScopeTask = await callTool(client, "get_task", { task_id: taskP1.id });
    expect(inScopeProject.isError).toBeFalsy();
    expect(inScopeTask.isError).toBeFalsy();

    const inScopeUpdate = await callTool(client, "update_task", {
      task_id: taskP1.id,
      title: "Renamed in scope",
    });
    expect(inScopeUpdate.isError).toBeFalsy();
    expect(payload(inScopeUpdate)).toMatchObject({ id: taskP1.id, title: "Renamed in scope" });

    const projectResults = await Promise.all([
      callTool(client, "get_project", { project_id: p2.id }),
      callTool(client, "get_project", { project_id: crypto.randomUUID() }),
    ]);
    for (const result of projectResults) {
      expect(result.isError).toBe(true);
      expect(errorCode(result)).toBe(PROJECT_NOT_FOUND_KEY);
    }

    const taskResults = await Promise.all([
      callTool(client, "get_task", { task_id: taskP2.id }),
      callTool(client, "get_task", { task_id: crypto.randomUUID() }),
    ]);
    for (const result of taskResults) {
      expect(result.isError).toBe(true);
      expect(errorCode(result)).toBe(TASK_NOT_FOUND_KEY);
    }

    const writeTargets = [taskP2.id, crypto.randomUUID()];
    for (const name of ["update_task", "add_task_comment"] as const) {
      const results = await Promise.all(
        writeTargets.map((task_id) =>
          callTool(
            client,
            name,
            name === "update_task" ? { task_id, title: "Hijack" } : { task_id, content: "hi" },
          ),
        ),
      );
      for (const result of results) {
        expect(result.isError).toBe(true);
        expect(errorCode(result)).toBe(TASK_NOT_FOUND_KEY);
      }
    }

    const { client: reader } = await connectWith(fullAccess);
    const reread = await callTool(reader, "get_task", { task_id: taskP2.id });
    expect(payload(reread)).toMatchObject({ id: taskP2.id, title: "In Beta" });
  });

  it("list_my_tasks hides whitelist-out tasks and returns empty for a whitelist-out project_id", async () => {
    const { client } = await connectWith(token({ projectIds: [p1.id] }));

    const listed = await callTool(client, "list_my_tasks", {});
    const items = payload(listed) as Array<{ id: string }>;
    expect(items.map((item) => item.id)).toEqual([taskP1.id]);

    const byP2 = await callTool(client, "list_my_tasks", { project_id: p2.id });
    expect(payload(byP2)).toEqual([]);

    const byP1 = await callTool(client, "list_my_tasks", { project_id: p1.id });
    expect((payload(byP1) as Array<{ id: string }>).map((item) => item.id)).toEqual([taskP1.id]);
  });

  it("list_my_projects and get_progress_summary only carry in-whitelist data", async () => {
    const today = todayInShanghai();
    const window = { from: addDays(today, -7), to: today };

    const { client } = await connectWith(token({ projectIds: [p1.id] }));
    const projects = payload(await callTool(client, "list_my_projects", {})) as Array<{
      project: { id: string };
    }>;
    expect(projects.map((entry) => entry.project.id)).toEqual([p1.id]);

    const scopedSummary = payload(
      await callTool(client, "get_progress_summary", window),
    ) as { counts: { overdue: number }; overdue: Array<{ id: string }> };
    expect(scopedSummary.counts.overdue).toBe(1);
    expect(scopedSummary.overdue.map((item) => item.id)).toEqual([taskP1.id]);

    const { client: fullClient } = await connectWith(token());
    const allProjects = payload(await callTool(fullClient, "list_my_projects", {})) as Array<{
      project: { id: string };
      workspaceSlug: string;
    }>;
    expect(allProjects.map((entry) => entry.project.id).sort()).toEqual([p1.id, p2.id].sort());
    expect(allProjects.every((entry) => entry.workspaceSlug === boundWorkspace.slug)).toBe(true);

    const fullSummary = payload(
      await callTool(fullClient, "get_progress_summary", window),
    ) as { counts: { overdue: number }; overdue: Array<{ id: string }> };
    expect(fullSummary.counts.overdue).toBe(2);
    expect(fullSummary.overdue.map((item) => item.id).sort()).toEqual(
      [taskP1.id, taskP2.id].sort(),
    );
    expect(fullSummary.overdue.map((item) => item.id)).not.toContain(otherTask.id);
  });

  it("other-workspace data answers with the not-found codes across tools", async () => {
    const { client } = await connectWith(token());

    const taskTargets = [otherTask.id, crypto.randomUUID()];
    for (const name of ["get_task", "update_task", "add_task_comment"] as const) {
      const results = await Promise.all(
        taskTargets.map((task_id) =>
          callTool(
            client,
            name,
            name === "get_task"
              ? { task_id }
              : name === "update_task"
                ? { task_id, title: "x" }
                : { task_id, content: "x" },
          ),
        ),
      );
      for (const result of results) {
        expect(result.isError).toBe(true);
        expect(errorCode(result)).toBe(TASK_NOT_FOUND_KEY);
      }
    }

    const projectTargets = [otherProject.id, crypto.randomUUID()];
    const projectResults = await Promise.all(
      projectTargets.map((project_id) => callTool(client, "get_project", { project_id })),
    );
    for (const result of projectResults) {
      expect(result.isError).toBe(true);
      expect(errorCode(result)).toBe(PROJECT_NOT_FOUND_KEY);
    }

    const listed = payload(await callTool(client, "list_my_tasks", {})) as Array<{ id: string }>;
    expect(listed.map((item) => item.id).sort()).toEqual([taskP1.id, taskP2.id].sort());
  });

  it("tools/list still returns exactly ten tools regardless of granted tools", async () => {
    const { client } = await connectWith(token({ tools: [...READ_TOOLS] }));
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name);

    expect(names).toHaveLength(10);
    expect([...names].sort()).toEqual(ALL_TOOLS);
  });
});

let testPrefixSeq = 0;
function nextTestPrefix(): string {
  testPrefixSeq += 1;
  return `P${testPrefixSeq.toString(36).toUpperCase().padStart(2, "0")}`;
}
