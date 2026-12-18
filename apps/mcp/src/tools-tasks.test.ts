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
import { createPersonalTask } from "@open-doing/core/features/personal/tasks/service";
import { createTeamProject } from "@open-doing/core/features/projects/service";
import { createTag } from "@open-doing/core/features/tags/service";
import {
  addTeamComment,
  addTeamSubtask,
  createTeamTask,
  setTeamTaskTags,
  updateTeamTask,
} from "@open-doing/core/features/tasks/service";
import { createTeam } from "@open-doing/core/features/teams/service";
import { todayInShanghai } from "@open-doing/core/lib/today";
import { generateUid } from "@open-doing/core/lib/uid";
import type { DbClient } from "@open-doing/core/server/db/client";
import { users } from "@open-doing/core/server/db/schema";
import { closeTestDb, setupTestDb } from "@open-doing/core/server/db/testing";

import { translatorForUser, type LocalizedUser } from "./i18n";
import { memoryStorage } from "./memory-storage";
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

function apiKeyFor(teamId: string): ResolvedApiKey {
  return {
    id: crypto.randomUUID(),
    teamId,
    tools: [...MCP_TOOL_NAMES],
    projectIds: null,
  };
}

async function connect(user: LocalizedUser, apiKey: ResolvedApiKey): Promise<ConnectedClient> {
  const server = createMcpServer(user, apiKey, () => memoryStorage());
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
  let actorTeam: { id: string; slug: string };
  const opened: ConnectedClient[] = [];

  beforeEach(async () => {
    db = await setupTestDb();
    actor = await createUser(db, "mcp17-actor");
    actorTeam = await createTeam({ name: "MCP17 Fixtures" }, actor.id, db);
  });

  afterAll(async () => {
    await Promise.all(opened.splice(0).map((connection) => connection.close()));
    await closeTestDb();
  });

  async function connectActor(teamId: string = actorTeam.id): Promise<ConnectedClient> {
    const connection = await connect(localizedUser(actor.id), apiKeyFor(teamId));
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
      "List the authenticated user's tasks in their bound team; overdue and due_soon filter only when true (false or omitted means no filter)",
    );
    const getTool = tools.find((tool) => tool.name === "get_task")!;
    expect(getTool.description).toBeTruthy();
    expect(getTool.description).toMatch(/^[\x20-\x7e]+$/);
  });

  it("get_task with a valid id returns title, description, subtasks, comments, tags, and spaceRef", async () => {
    const project = await createTeamProject(
      { teamId: actorTeam.id, actorId: actor.id, name: "Reading List" },
      db,
    );
    const task = await createTeamTask(
      {
        teamId: actorTeam.id,
        projectId: project.id,
        actorId: actor.id,
        title: "Write report",
        description: "Quarterly numbers for the board",
      },
      db,
    );
    await addTeamSubtask(
      { teamId: actorTeam.id, taskId: task.id, actorId: actor.id, title: "Collect data" },
      db,
    );
    await addTeamComment(
      { teamId: actorTeam.id, taskId: task.id, actorId: actor.id, content: "Starting now" },
      db,
    );
    const tag = await createTag(
      { teamId: actorTeam.id, actorId: actor.id, name: "urgent", color: "coral" },
      db,
    );
    await setTeamTaskTags(
      { teamId: actorTeam.id, taskId: task.id, actorId: actor.id, tagIds: [tag.id] },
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
    expect(body.spaceKind).toBe("team");
    expect(body.spaceRef).toBe(actorTeam.slug);
    expect(body.projectName).toBe("Reading List");
    expect(body.subtasks).toHaveLength(1);
    expect(body.comments).toHaveLength(1);
    expect(body.tags).toHaveLength(1);
  });

  it("get_task team branch returns team spaceRef with subtasks, comments, and tags", async () => {
    const team = await createTeam({ name: "Squad Alpha" }, actor.id, db);
    const project = await createTeamProject(
      { teamId: team.id, actorId: actor.id, name: "Launch" },
      db,
    );
    const task = await createTeamTask(
      {
        teamId: team.id,
        projectId: project.id,
        actorId: actor.id,
        title: "Ship the feature",
        description: "End-to-end delivery",
      },
      db,
    );
    await addTeamSubtask({ teamId: team.id, taskId: task.id, actorId: actor.id, title: "Code review" }, db);
    await addTeamComment({ teamId: team.id, taskId: task.id, actorId: actor.id, content: "On it" }, db);
    const tag = await createTag(
      { teamId: team.id, actorId: actor.id, name: "backend", color: "mint" },
      db,
    );
    await setTeamTaskTags(
      { teamId: team.id, taskId: task.id, actorId: actor.id, tagIds: [tag.id] },
      db,
    );

    const { client } = await connectActor(team.id);
    const result = await callTool(client, "get_task", { task_id: task.id });

    expect(result.isError).toBeFalsy();
    const body = payload(result);
    expect(body.title).toBe("Ship the feature");
    expect(body.description).toBe("End-to-end delivery");
    expect(body.spaceKind).toBe("team");
    expect(body.spaceRef).toBe(team.slug);
    expect(body.subtasks).toHaveLength(1);
    expect(body.comments).toHaveLength(1);
    expect(body.tags).toHaveLength(1);
  });

  it("get_task answers other's personal / non-member team / random uuid with the same error code", async () => {
    const stranger = await createUser(db, "mcp17-stranger");
    const strangerTask = await createPersonalTask(stranger.id, { title: "Secret" }, db);

    const otherTeam = await createTeam({ name: "Foreign Squad" }, stranger.id, db);
    const otherProject = await createTeamProject(
      { teamId: otherTeam.id, actorId: stranger.id, name: "Foreign Work" },
      db,
    );
    const otherTask = await createTeamTask(
      { teamId: otherTeam.id, projectId: otherProject.id, actorId: stranger.id, title: "Foreign task" },
      db,
    );

    const { client } = await connectActor();
    const results = await Promise.all(
      [strangerTask.id, otherTask.id, crypto.randomUUID()].map((taskId) =>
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
    expect(codes[2]).toBe(codes[0]);
  });

  it("list_my_tasks returns only bound-team tasks with exact MyTaskItem fields", async () => {
    const personal = await createPersonalTask(actor.id, { title: "Personal chore" }, db);
    const teamProject = await createTeamProject(
      { teamId: actorTeam.id, actorId: actor.id, name: "Operations" },
      db,
    );
    const teamTask = await createTeamTask(
      { teamId: actorTeam.id, projectId: teamProject.id, actorId: actor.id, title: "Team chore" },
      db,
    );
    const stranger = await createUser(db, "mcp17-other");
    const strangerTask = await createPersonalTask(stranger.id, { title: "Not mine" }, db);

    const { client } = await connectActor();
    const result = await callTool(client, "list_my_tasks", {});

    expect(result.isError).toBeFalsy();
    const items = payload(result) as unknown as Array<Record<string, unknown>>;
    expect(items).toHaveLength(1);
    expect(items[0]!.id).toBe(teamTask.id);
    expect(items.map((item) => item.id)).not.toContain(personal.id);
    expect(items.map((item) => item.id)).not.toContain(strangerTask.id);

    expect(Object.keys(items[0]!).sort()).toEqual([
      "assigneeId",
      "completedAt",
      "description",
      "dueDate",
      "id",
      "priority",
      "projectSlug",
      "spaceKind",
      "spaceRef",
      "startDate",
      "status",
      "title",
      "updatedAt",
    ]);

    expect(items[0]).toMatchObject({
      spaceKind: "team",
      spaceRef: actorTeam.slug,
      projectSlug: teamProject.slug,
      assigneeId: actor.id,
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

    const project = await createTeamProject(
      { teamId: actorTeam.id, actorId: actor.id, name: "Summary Work" },
      db,
    );
    const taskFor = (title: string, extra?: { dueDate?: string }) =>
      createTeamTask(
        {
          teamId: actorTeam.id,
          projectId: project.id,
          actorId: actor.id,
          title,
          ...extra,
        },
        db,
      );

    const done = await taskFor("Shipped");
    await updateTeamTask(
      { teamId: actorTeam.id, taskId: done.id, actorId: actor.id, status: "done" },
      db,
    );
    const wip = await taskFor("Writing");
    await updateTeamTask(
      { teamId: actorTeam.id, taskId: wip.id, actorId: actor.id, status: "in_progress" },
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
    expect(body.completed[0]).toMatchObject({ spaceKind: "team", spaceRef: actorTeam.slug });
  });
});
