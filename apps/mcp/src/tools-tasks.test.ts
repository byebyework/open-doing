import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  // WHY: the core db singleton binds DATABASE_URL at import time; repoint it at
  // the test database before server.ts (and therefore tools.ts) loads, so tool
  // handlers never read development data (same pattern as tools-projects.test.ts).
  if (process.env.TEST_DATABASE_URL) {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  }
});

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { addDays } from "@open-doing/types";
import type { ResolvedApiKey } from "@open-doing/core/features/mcp/api-keys";
import { MCP_TOOL_NAMES } from "@open-doing/core/features/mcp/tool-scope";
import { createProject } from "@open-doing/core/features/projects/service";
import { createTag } from "@open-doing/core/features/tags/service";
import {
  addComment,
  addSubtask,
  createTask,
  setTaskTags,
  updateTask,
} from "@open-doing/core/features/tasks/service";
import { createWorkspace } from "@open-doing/core/features/workspaces/service";
import { workspaceTaskHref } from "@open-doing/core/lib/routes";
import { todayInShanghai } from "@open-doing/core/lib/today";
import { generateUid } from "@open-doing/core/lib/uid";
import type { DbClient } from "@open-doing/core/server/db/client";
import { users } from "@open-doing/core/server/db/schema";
import { closeTestDb, setupTestDb } from "@open-doing/core/server/db/testing";

import { translatorForUser, type LocalizedUser } from "./i18n";
import { createMcpServer } from "./server";
import { TASK_NOT_FOUND_KEY } from "./tools";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[mcp/tools-tasks.test] TEST_DATABASE_URL not set; database-backed cases skipped. Run `docker compose up -d --wait`, source apps/web/.env.local, then `pnpm test`.",
  );
}

interface ToolCallResult {
  content: Array<{ type: string; text?: string }>;
  isError?: boolean;
}

interface ConnectedClient {
  client: Client;
  close(): Promise<void>;
}

function apiKeyFor(workspaceId: string): ResolvedApiKey {
  return {
    id: crypto.randomUUID(),
    workspaceId,
    role: "owner",
    tools: [...MCP_TOOL_NAMES],
    projectIds: null,
  };
}

async function connect(user: LocalizedUser, apiKey: ResolvedApiKey): Promise<ConnectedClient> {
  const server = createMcpServer(user, apiKey);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "tools-tasks-test", version: "0.0.0" });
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

function payload(result: ToolCallResult): Record<string, unknown> {
  const [first] = textBlocks(result);
  return JSON.parse(first!) as Record<string, unknown>;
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
    uid: "doing_mcp17",
    username: "mcp17-actor",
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

describe.skipIf(!hasTestDatabase)("mcp task tools", () => {
  let db: DbClient;
  let actor: { id: string };
  let actorWorkspace: { id: string; slug: string };
  const opened: ConnectedClient[] = [];

  beforeEach(async () => {
    db = await setupTestDb();
    actor = await createUser(db, "mcp17-actor");
    actorWorkspace = await createWorkspace({ prefix: nextTestPrefix(), name: "MCP17 Fixtures" }, actor.id, db);
  });

  afterAll(async () => {
    await Promise.all(opened.splice(0).map((connection) => connection.close()));
    await closeTestDb();
  });

  async function connectActor(workspaceId: string = actorWorkspace.id): Promise<ConnectedClient> {
    const connection = await connect(localizedUser(actor.id), apiKeyFor(workspaceId));
    opened.push(connection);
    return connection;
  }

  it("tools/list exposes list_my_tasks and get_task with English descriptions", async () => {
    const { client } = await connectActor();
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name);

    expect(names).toContain("list_my_tasks");
    expect(names).toContain("get_task");

    const listTool = tools.find((tool) => tool.name === "list_my_tasks")!;
    expect(listTool.description).toBe(
      "List the authenticated user's tasks in their bound workspace; overdue and due_soon filter only when true (false or omitted means no filter)",
    );
    const getTool = tools.find((tool) => tool.name === "get_task")!;
    expect(getTool.description).toBeTruthy();
    expect(getTool.description).toMatch(/^[\x20-\x7e]+$/);
  });

  it("get_task with a valid id returns title, description, subtasks, comments, tags, and the workspace link", async () => {
    const project = await createProject(
      { workspaceId: actorWorkspace.id, actorId: actor.id, name: "Reading List" },
      db,
    );
    const task = await createTask(
      {
        workspaceId: actorWorkspace.id,
        projectId: project.id,
        actorId: actor.id,
        title: "Write report",
        description: "Quarterly numbers for the board",
      },
      db,
    );
    await addSubtask(
      { workspaceId: actorWorkspace.id, taskId: task.id, actorId: actor.id, title: "Collect data" },
      db,
    );
    await addComment(
      { workspaceId: actorWorkspace.id, taskId: task.id, actorId: actor.id, content: "Starting now" },
      db,
    );
    const tag = await createTag(
      { workspaceId: actorWorkspace.id, actorId: actor.id, name: "urgent", color: "coral" },
      db,
    );
    await setTaskTags(
      { workspaceId: actorWorkspace.id, taskId: task.id, actorId: actor.id, tagIds: [tag.id] },
      db,
    );

    const { client } = await connectActor();
    const result = await callTool(client, "get_task", { task_id: task.id });

    expect(result.isError).toBeFalsy();
    const body = payload(result);
    expect(body.id).toBe(task.id);
    expect(body.title).toBe("Write report");
    expect(body.description).toBe("Quarterly numbers for the board");
    expect(body.status).toBe("todo");
    expect(body.workspaceId).toBe(actorWorkspace.id);
    expect(body.workspaceSlug).toBe(actorWorkspace.slug);
    expect(body.identifier).toBe(`${actorWorkspace.prefix}-${task.number}`);
    expect(body.href).toBe(
      workspaceTaskHref(actorWorkspace.slug, `${actorWorkspace.prefix}-${task.number}`),
    );
    expect(body.projectName).toBe("Reading List");
    expect(body.subtasks).toHaveLength(1);
    expect(body.comments).toHaveLength(1);
    expect(body.tags).toHaveLength(1);
  });

  it("get_task answers a non-member workspace's task and a random uuid with the same error code", async () => {
    const stranger = await createUser(db, "mcp17-stranger");
    const otherWorkspace = await createWorkspace({ prefix: nextTestPrefix(), name: "Foreign Squad" }, stranger.id, db);
    const otherProject = await createProject(
      { workspaceId: otherWorkspace.id, actorId: stranger.id, name: "Foreign Work" },
      db,
    );
    const otherTask = await createTask(
      {
        workspaceId: otherWorkspace.id,
        projectId: otherProject.id,
        actorId: stranger.id,
        title: "Foreign task",
      },
      db,
    );

    const { client } = await connectActor();
    const results = await Promise.all(
      [otherTask.id, crypto.randomUUID()].map((taskId) =>
        callTool(client, "get_task", { task_id: taskId }),
      ),
    );

    for (const result of results) {
      expect(result.isError).toBe(true);
      expect(result.content).toHaveLength(2);
    }
    const codes = results.map((result) => result.content[1]!.text);
    expect(codes[0]).toBe(TASK_NOT_FOUND_KEY);
    expect(codes[1]).toBe(codes[0]);
  });

  it("list_my_tasks returns only bound-workspace tasks with exact item fields", async () => {
    const workspaceProject = await createProject(
      { workspaceId: actorWorkspace.id, actorId: actor.id, name: "Operations" },
      db,
    );
    const workspaceTask = await createTask(
      {
        workspaceId: actorWorkspace.id,
        projectId: workspaceProject.id,
        actorId: actor.id,
        title: "Workspace chore",
      },
      db,
    );
    const stranger = await createUser(db, "mcp17-other");
    const otherWorkspace = await createWorkspace({ prefix: nextTestPrefix(), name: "Not Mine" }, stranger.id, db);
    const strangerTask = await createTask(
      { workspaceId: otherWorkspace.id, actorId: stranger.id, title: "Not mine" },
      db,
    );

    const { client } = await connectActor();
    const result = await callTool(client, "list_my_tasks", {});

    expect(result.isError).toBeFalsy();
    const items = payload(result) as unknown as Array<Record<string, unknown>>;
    expect(items).toHaveLength(1);
    expect(items[0]!.id).toBe(workspaceTask.id);
    expect(items.map((item) => item.id)).not.toContain(strangerTask.id);

    expect(Object.keys(items[0]!).sort()).toEqual([
      "assigneeId",
      "completedAt",
      "description",
      "dueDate",
      "href",
      "id",
      "identifier",
      "number",
      "priority",
      "projectSlug",
      "startDate",
      "status",
      "title",
      "updatedAt",
      "workspaceSlug",
    ]);

    expect(items[0]).toMatchObject({
      workspaceSlug: actorWorkspace.slug,
      projectSlug: workspaceProject.slug,
      assigneeId: actor.id,
      identifier: `${actorWorkspace.prefix}-${workspaceTask.number}`,
      href: workspaceTaskHref(
        actorWorkspace.slug,
        `${actorWorkspace.prefix}-${workspaceTask.number}`,
      ),
    });
  });

  it("tools/list exposes get_progress_summary whose description notes in-progress is as-of-now", async () => {
    const { client } = await connectActor();
    const { tools } = await client.listTools();
    const tool = tools.find((entry) => entry.name === "get_progress_summary");

    expect(tool).toBeDefined();
    expect(tool!.description).toMatch(/as of now/i);
    expect(tool!.description).toMatch(/^[\x20-\x7e]+$/);
  });

  it("get_progress_summary rejects malformed or reversed ranges with a keyed validation error", async () => {
    const { client } = await connectActor();
    const t = translatorForUser({ language: "zh" });
    const invalidRanges = [
      { from: "2026-1-1", to: "2026-10-30" },
      { from: "20261020", to: "2026-10-30" },
      { from: "2026-10-30", to: "2026-10-20" },
      { from: "2026-02-30", to: "2026-10-30" },
    ];

    for (const range of invalidRanges) {
      const result = await callTool(client, "get_progress_summary", range);
      expect(result.isError).toBe(true);
      expect(result.content).toHaveLength(2);
      expect(result.content[1]!.text).toBe("errors.invalidDateRange");
      expect(result.content[0]!.text).toBe(t("errors.invalidDateRange"));
    }
  });

  it("get_progress_summary aggregates completed / overdue / in-progress / updated counts", async () => {
    const today = todayInShanghai();
    const window = { from: addDays(today, -1), to: today };

    const project = await createProject(
      { workspaceId: actorWorkspace.id, actorId: actor.id, name: "Summary Work" },
      db,
    );
    const taskFor = (title: string, extra?: { dueDate?: string }) =>
      createTask(
        {
          workspaceId: actorWorkspace.id,
          projectId: project.id,
          actorId: actor.id,
          title,
          ...extra,
        },
        db,
      );

    const done = await taskFor("Shipped");
    await updateTask(
      { workspaceId: actorWorkspace.id, taskId: done.id, actorId: actor.id, status: "done" },
      db,
    );
    const wip = await taskFor("Writing");
    await updateTask(
      { workspaceId: actorWorkspace.id, taskId: wip.id, actorId: actor.id, status: "in_progress" },
      db,
    );
    const overdue = await taskFor("Late", { dueDate: addDays(today, -3) });

    const { client } = await connectActor();
    const result = await callTool(client, "get_progress_summary", window);

    expect(result.isError).toBeFalsy();
    const body = payload(result) as unknown as {
      from: string;
      to: string;
      counts: { completed: number; overdue: number; inProgress: number; updated: number };
      completed: Array<Record<string, unknown>>;
      overdue: Array<Record<string, unknown>>;
      inProgress: Array<Record<string, unknown>>;
      updated: Array<Record<string, unknown>>;
    };

    expect(body.from).toBe(window.from);
    expect(body.to).toBe(window.to);
    expect(body.counts).toEqual({ completed: 1, overdue: 1, inProgress: 1, updated: 3 });
    expect(body.completed.map((item) => item.id)).toEqual([done.id]);
    expect(body.overdue.map((item) => item.id)).toEqual([overdue.id]);
    expect(body.inProgress.map((item) => item.id)).toEqual([wip.id]);
    expect(body.updated).toHaveLength(3);
    expect(body.completed[0]).toMatchObject({
      workspaceSlug: actorWorkspace.slug,
      identifier: `${actorWorkspace.prefix}-${done.number}`,
      href: workspaceTaskHref(
        actorWorkspace.slug,
        `${actorWorkspace.prefix}-${done.number}`,
      ),
    });
  });
});

let testPrefixSeq = 0;
function nextTestPrefix(): string {
  testPrefixSeq += 1;
  return `P${testPrefixSeq.toString(36).toUpperCase().padStart(2, "0")}`;
}
