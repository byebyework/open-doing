import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  // WHY: the core db singleton binds DATABASE_URL at import time; repoint it at
  // the test database before server.ts (and therefore tools.ts) loads, so tool
  // handlers never read development data (same pattern as endpoint.test.ts).
  if (process.env.TEST_DATABASE_URL) {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  }
});

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import type { ResolvedApiKey } from "@open-doing/core/features/mcp/api-keys";
import { MCP_TOOL_NAMES } from "@open-doing/core/features/mcp/tool-scope";
import { createProject } from "@open-doing/core/features/projects/service";
import { createWorkspace } from "@open-doing/core/features/workspaces/service";
import { workspaceProjectHref } from "@open-doing/core/lib/routes";
import { generateUid } from "@open-doing/core/lib/uid";
import type { DbClient } from "@open-doing/core/server/db/client";
import { users, workspaceMemberships } from "@open-doing/core/server/db/schema";
import { closeTestDb, setupTestDb } from "@open-doing/core/server/db/testing";

import type { LocalizedUser } from "./i18n";
import { createMcpServer } from "./server";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[mcp/tools-projects.test] TEST_DATABASE_URL not set; database-backed cases skipped. Run `docker compose up -d --wait`, source apps/web/.env.local, then `pnpm test`.",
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
  const client = new Client({ name: "tools-projects-test", version: "0.0.0" });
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
    uid: "doing_mcp16",
    username: "mcp16-actor",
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

describe.skipIf(!hasTestDatabase)("mcp project tools", () => {
  let db: DbClient;
  let actor: { id: string };
  let actorWorkspace: { id: string; slug: string };
  const opened: ConnectedClient[] = [];

  beforeEach(async () => {
    db = await setupTestDb();
    actor = await createUser(db, "mcp16-actor");
    actorWorkspace = await createWorkspace({ prefix: nextTestPrefix(), name: "MCP16 Fixtures" }, actor.id, db);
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

  it("tools/list exposes list_my_projects and get_project with English descriptions", async () => {
    const { client } = await connectActor();
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name);

    expect(names).toContain("list_my_projects");
    expect(names).toContain("get_project");

    const listTool = tools.find((tool) => tool.name === "list_my_projects")!;
    expect(listTool.description).toBe(
      "List projects in the authenticated user's bound workspace with progress stats",
    );
    const getTool = tools.find((tool) => tool.name === "get_project")!;
    expect(getTool.description).toBeTruthy();
    expect(getTool.description).toMatch(/^[\x20-\x7e]+$/);
  });

  it("get_project with a valid id returns description, progress, and the workspace link", async () => {
    const project = await createProject(
      {
        workspaceId: actorWorkspace.id,
        actorId: actor.id,
        name: "Reading List",
        description: "Books to read this year",
      },
      db,
    );
    const { client } = await connectActor();

    const result = await callTool(client, "get_project", { project_id: project.id });

    expect(result.isError).toBeFalsy();
    const body = payload(result);
    expect(body.id).toBe(project.id);
    expect(body.description).toBe("Books to read this year");
    expect(typeof body.progress).toBe("number");
    expect(body.workspaceId).toBe(actorWorkspace.id);
    expect(body.workspaceSlug).toBe(actorWorkspace.slug);
    expect(body.href).toBe(workspaceProjectHref(actorWorkspace.slug, project.slug));
  });

  it("list_my_projects returns only the bound workspace's projects with workspace identity", async () => {
    const workspaceProject = await createProject(
      { workspaceId: actorWorkspace.id, actorId: actor.id, name: "Ours" },
      db,
    );
    const stranger = await createUser(db, "mcp16-stranger");
    const otherWorkspace = await createWorkspace({ prefix: nextTestPrefix(), name: "Foreign Squad" }, stranger.id, db);
    const foreignProject = await createProject(
      { workspaceId: otherWorkspace.id, actorId: stranger.id, name: "Theirs" },
      db,
    );
    const { client } = await connectActor();

    const result = await callTool(client, "list_my_projects", {});
    expect(result.isError).toBeFalsy();

    const items = payload(result) as unknown as Array<{
      project: { id: string; slug: string };
      workspaceId: string;
      workspaceSlug: string;
      href: string;
      stats: { progress: number };
    }>;
    expect(items).toHaveLength(1);
    expect(items[0]!.project.id).toBe(workspaceProject.id);
    expect(items[0]).toMatchObject({
      workspaceId: actorWorkspace.id,
      workspaceSlug: actorWorkspace.slug,
      href: workspaceProjectHref(actorWorkspace.slug, workspaceProject.slug),
    });
    expect(items.map((item) => item.project.id)).not.toContain(foreignProject.id);
  });

  it("get_project returns members with their real workspace roles", async () => {
    const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: "Role Crew" }, actor.id, db);
    const teammate = await createUser(db, "mcp16-teammate");
    await db.insert(workspaceMemberships).values({
      workspaceId: workspace.id,
      userId: teammate.id,
      role: "member",
    });
    const project = await createProject(
      {
        workspaceId: workspace.id,
        actorId: actor.id,
        name: "Shared Work",
        leadId: actor.id,
        memberIds: [teammate.id],
      },
      db,
    );

    const { client } = await connectActor(workspace.id);
    const result = await callTool(client, "get_project", { project_id: project.id });

    expect(result.isError).toBeFalsy();
    const body = payload(result);
    expect(body.workspaceId).toBe(workspace.id);
    expect(body.workspaceSlug).toBe(workspace.slug);
    expect(typeof body.progress).toBe("number");

    const members = body.members as Array<{ userId: string; name: string; role: string }>;
    expect(members).toHaveLength(2);
    expect(members).toEqual(
      expect.arrayContaining([
        { userId: actor.id, name: "mcp16-actor", role: "owner" },
        { userId: teammate.id, name: "mcp16-teammate", role: "member" },
      ]),
    );
  });

  it("get_project answers a non-member workspace's project and a random uuid with the same error code", async () => {
    const stranger = await createUser(db, "mcp16-stranger");
    const otherWorkspace = await createWorkspace({ prefix: nextTestPrefix(), name: "Foreign Squad" }, stranger.id, db);
    const otherProject = await createProject(
      { workspaceId: otherWorkspace.id, actorId: stranger.id, name: "Foreign Work" },
      db,
    );

    const { client } = await connectActor();
    const results = await Promise.all(
      [otherProject.id, crypto.randomUUID()].map((projectId) =>
        callTool(client, "get_project", { project_id: projectId }),
      ),
    );

    for (const result of results) {
      expect(result.isError).toBe(true);
      expect(result.content).toHaveLength(2);
    }
    const codes = results.map((result) => result.content[1]!.text);
    expect(codes[0]).toBe("projects.projectNotFound");
    expect(codes[1]).toBe(codes[0]);
  });
});

let testPrefixSeq = 0;
function nextTestPrefix(): string {
  testPrefixSeq += 1;
  return `P${testPrefixSeq.toString(36).toUpperCase().padStart(2, "0")}`;
}
