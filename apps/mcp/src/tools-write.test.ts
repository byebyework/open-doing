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
import type { ResolvedApiKey } from "@open-doing/core/features/mcp/api-keys";
import { MCP_TOOL_NAMES } from "@open-doing/core/features/mcp/tool-scope";
import { createProject } from "@open-doing/core/features/projects/service";
import { createTask } from "@open-doing/core/features/tasks/service";
import { createWorkspace } from "@open-doing/core/features/workspaces/service";
import { generateUid } from "@open-doing/core/lib/uid";
import type { DbClient } from "@open-doing/core/server/db/client";
import { users, workspaceMemberships } from "@open-doing/core/server/db/schema";
import { closeTestDb, setupTestDb } from "@open-doing/core/server/db/testing";

import { translatorForUser, type LocalizedUser } from "./i18n";
import { createMcpServer } from "./server";
import { TASK_NOT_FOUND_KEY } from "./tools";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[mcp/tools-write.test] TEST_DATABASE_URL not set; database-backed cases skipped. Run `docker compose up -d --wait`, source apps/web/.env.local, then `pnpm test`.",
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
  const client = new Client({ name: "tools-write-test", version: "0.0.0" });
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
    uid: "doing_mcp19",
    username: "mcp19-actor",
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

describe.skipIf(!hasTestDatabase)("mcp write tools", () => {
  let db: DbClient;
  let actor: { id: string };
  let actorWorkspace: { id: string; slug: string };
  const opened: ConnectedClient[] = [];

  beforeEach(async () => {
    db = await setupTestDb();
    actor = await createUser(db, "mcp19-actor");
    actorWorkspace = await createWorkspace({ prefix: nextTestPrefix(), name: "MCP19 Fixtures" }, actor.id, db);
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

  it("tools/list returns exactly the ten registered tools", async () => {
    const { client } = await connectActor();
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name);

    expect(names).toHaveLength(10);
    expect([...names].sort()).toEqual([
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
    ]);
  });

  it("update_task changes a workspace task description and get_task reads it back", async () => {
    const project = await createProject(
      { workspaceId: actorWorkspace.id, actorId: actor.id, name: "Drafts" },
      db,
    );
    const task = await createTask(
      {
        workspaceId: actorWorkspace.id,
        projectId: project.id,
        actorId: actor.id,
        title: "Draft",
        description: "old text",
      },
      db,
    );
    const { client } = await connectActor();

    const updated = await callTool(client, "update_task", {
      task_id: task.id,
      description: "new text from MCP",
    });

    expect(updated.isError).toBeFalsy();
    const summary = payload(updated);
    expect(Object.keys(summary).sort()).toEqual([
      "completedAt",
      "id",
      "identifier",
      "status",
      "title",
      "updatedAt",
    ]);
    expect(summary.id).toBe(task.id);
    expect(summary.title).toBe("Draft");

    const reread = await callTool(client, "get_task", { task_id: task.id });
    expect(reread.isError).toBeFalsy();
    expect(payload(reread).description).toBe("new text from MCP");

    const cleared = await callTool(client, "update_task", { task_id: task.id, description: null });
    expect(cleared.isError).toBeFalsy();
    const rereadCleared = await callTool(client, "get_task", { task_id: task.id });
    expect(payload(rereadCleared).description).toBeUndefined();
  });

  it("add_task_comment returns id, content, and createdAt on my workspace task", async () => {
    const project = await createProject(
      { workspaceId: actorWorkspace.id, actorId: actor.id, name: "Discussion" },
      db,
    );
    const task = await createTask(
      {
        workspaceId: actorWorkspace.id,
        projectId: project.id,
        actorId: actor.id,
        title: "Discuss",
      },
      db,
    );
    const { client } = await connectActor();

    const result = await callTool(client, "add_task_comment", {
      task_id: task.id,
      content: "A note from the agent",
    });

    expect(result.isError).toBeFalsy();
    const comment = payload(result);
    expect(Object.keys(comment).sort()).toEqual(["content", "createdAt", "id"]);
    expect(comment.content).toBe("A note from the agent");

    const reread = await callTool(client, "get_task", { task_id: task.id });
    expect(payload(reread).comments).toHaveLength(1);
  });

  it("update_task and add_task_comment refuse other workspaces' tasks with the same taskNotFound code as get_task", async () => {
    const stranger = await createUser(db, "mcp19-stranger");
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
    const taskIds = [otherTask.id, crypto.randomUUID()];

    for (const name of ["update_task", "add_task_comment"] as const) {
      const results = await Promise.all(
        taskIds.map((task_id) =>
          callTool(
            client,
            name,
            name === "update_task" ? { task_id, title: "hijack" } : { task_id, content: "hi" },
          ),
        ),
      );

      for (const result of results) {
        expect(result.isError).toBe(true);
        expect(result.content).toHaveLength(2);
      }
      expect(results.map((result) => result.content[1]!.text)).toEqual([
        TASK_NOT_FOUND_KEY,
        TASK_NOT_FOUND_KEY,
      ]);
    }
  });

  it("update_task marks my workspace task done and completedAt persists into list_my_tasks", async () => {
    const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: "Ship Crew" }, actor.id, db);
    const project = await createProject(
      { workspaceId: workspace.id, actorId: actor.id, name: "Launch" },
      db,
    );
    const task = await createTask(
      {
        workspaceId: workspace.id,
        projectId: project.id,
        actorId: actor.id,
        title: "Deploy",
      },
      db,
    );
    const { client } = await connectActor(workspace.id);

    const result = await callTool(client, "update_task", { task_id: task.id, status: "done" });

    expect(result.isError).toBeFalsy();
    const summary = payload(result);
    expect(summary.status).toBe("done");
    expect(summary.completedAt).toBeTruthy();

    const listed = await callTool(client, "list_my_tasks", {});
    const item = (payload(listed) as unknown as Array<Record<string, unknown>>).find(
      (entry) => entry.id === task.id,
    );
    expect(item?.status).toBe("done");
    expect(item?.completedAt).toBeTruthy();
  });

  it("update_task with only task_id is a no-op returning the current summary", async () => {
    const project = await createProject(
      { workspaceId: actorWorkspace.id, actorId: actor.id, name: "Untouched" },
      db,
    );
    const task = await createTask(
      {
        workspaceId: actorWorkspace.id,
        projectId: project.id,
        actorId: actor.id,
        title: "Untouched",
      },
      db,
    );
    const { client } = await connectActor();
    const before = payload(await callTool(client, "get_task", { task_id: task.id }));

    const result = await callTool(client, "update_task", { task_id: task.id });

    expect(result.isError).toBeFalsy();
    const summary = payload(result);
    expect(Object.keys(summary).sort()).toEqual([
      "completedAt",
      "id",
      "identifier",
      "status",
      "title",
      "updatedAt",
    ]);
    expect(summary).toMatchObject({
      id: task.id,
      title: "Untouched",
      status: "todo",
      completedAt: null,
    });
    expect(summary.updatedAt).toBe(before.updatedAt);
  });

  it("update_task maps the service task:edit denial to keyed errors.forbidden", async () => {
    const owner = await createUser(db, "mcp19-owner");
    const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: "Member Crew" }, owner.id, db);
    await db.insert(workspaceMemberships).values({
      workspaceId: workspace.id,
      userId: actor.id,
      role: "member",
    });
    const project = await createProject(
      { workspaceId: workspace.id, actorId: owner.id, name: "Owner Work" },
      db,
    );
    const task = await createTask(
      {
        workspaceId: workspace.id,
        projectId: project.id,
        actorId: owner.id,
        title: "Owner's task",
      },
      db,
    );
    const { client } = await connectActor(workspace.id);

    const result = await callTool(client, "update_task", { task_id: task.id, status: "done" });

    expect(result.isError).toBe(true);
    const t = translatorForUser({ language: "zh" });
    expect(result.content).toHaveLength(2);
    expect(result.content[1]!.text).toBe("errors.forbidden");
    expect(result.content[0]!.text).toBe(t("errors.forbidden"));
  });

  it("update_task surfaces service date validation under the tasks namespace", async () => {
    const project = await createProject(
      { workspaceId: actorWorkspace.id, actorId: actor.id, name: "Dated" },
      db,
    );
    const task = await createTask(
      {
        workspaceId: actorWorkspace.id,
        projectId: project.id,
        actorId: actor.id,
        title: "Dated",
      },
      db,
    );
    const { client } = await connectActor();

    const result = await callTool(client, "update_task", {
      task_id: task.id,
      due_date: "20260101",
    });

    expect(result.isError).toBe(true);
    const t = translatorForUser({ language: "zh" });
    expect(result.content).toHaveLength(2);
    expect(result.content[1]!.text).toBe("tasks.dueDateFormat");
    expect(result.content[0]!.text).toBe(t("tasks.dueDateFormat"));
  });
});

let testPrefixSeq = 0;
function nextTestPrefix(): string {
  testPrefixSeq += 1;
  return `P${testPrefixSeq.toString(36).toUpperCase().padStart(2, "0")}`;
}
