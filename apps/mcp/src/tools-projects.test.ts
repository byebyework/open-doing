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
import { createPersonalProject } from "@open-doing/core/features/personal/projects/service";
import { createTeamProject } from "@open-doing/core/features/projects/service";
import { createTeam } from "@open-doing/core/features/teams/service";
import { generateUid } from "@open-doing/core/lib/uid";
import type { DbClient } from "@open-doing/core/server/db/client";
import { teamMemberships, users } from "@open-doing/core/server/db/schema";
import { closeTestDb, setupTestDb } from "@open-doing/core/server/db/testing";

import type { LocalizedUser } from "./i18n";
import { memoryStorage } from "./memory-storage";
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
  let actorTeam: { id: string; slug: string };
  const opened: ConnectedClient[] = [];

  beforeEach(async () => {
    db = await setupTestDb();
    actor = await createUser(db, "mcp16-actor");
    actorTeam = await createTeam({ name: "MCP16 Fixtures" }, actor.id, db);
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

  it("tools/list exposes list_my_projects and get_project with English descriptions", async () => {
    const { client } = await connectActor();
    const { tools } = await client.listTools();
    const names = tools.map((tool) => tool.name);

    expect(names).toContain("list_my_projects");
    expect(names).toContain("get_project");

    const listTool = tools.find((tool) => tool.name === "list_my_projects")!;
    expect(listTool.description).toBe(
      "List projects in the authenticated user's bound team with progress stats",
    );
    const getTool = tools.find((tool) => tool.name === "get_project")!;
    expect(getTool.description).toBeTruthy();
    expect(getTool.description).toMatch(/^[\x20-\x7e]+$/);
  });

  it("get_project with a valid id returns description and a numeric progress", async () => {
    const project = await createTeamProject(
      {
        teamId: actorTeam.id,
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
    expect(body.spaceKind).toBe("team");
    expect(body.spaceRef).toBe(actorTeam.slug);
  });

  it("list_my_projects returns only the bound team's projects with spaceKind/spaceRef", async () => {
    const personal = await createPersonalProject(actor.id, { name: "Mine" }, db);
    const teamProject = await createTeamProject(
      { teamId: actorTeam.id, actorId: actor.id, name: "Ours" },
      db,
    );
    const { client } = await connectActor();

    const result = await callTool(client, "list_my_projects", {});
    expect(result.isError).toBeFalsy();

    const items = payload(result) as unknown as Array<{
      project: { id: string };
      spaceKind: string;
      spaceRef: string;
      stats: { progress: number };
    }>;
    expect(items).toHaveLength(1);
    expect(items[0]!.project.id).toBe(teamProject.id);
    expect(items[0]).toMatchObject({
      spaceKind: "team",
      spaceRef: actorTeam.slug,
    });
    expect(items.map((item) => item.project.id)).not.toContain(personal.id);
  });

  it("get_project team branch returns members with their real team roles", async () => {
    const team = await createTeam({ name: "Role Crew" }, actor.id, db);
    const teammate = await createUser(db, "mcp16-teammate");
    await db.insert(teamMemberships).values({
      teamId: team.id,
      userId: teammate.id,
      role: "member",
    });
    const project = await createTeamProject(
      {
        teamId: team.id,
        actorId: actor.id,
        name: "Shared Work",
        leadId: actor.id,
        memberIds: [teammate.id],
      },
      db,
    );

    const { client } = await connectActor(team.id);
    const result = await callTool(client, "get_project", { project_id: project.id });

    expect(result.isError).toBeFalsy();
    const body = payload(result);
    expect(body.spaceKind).toBe("team");
    expect(body.spaceRef).toBe(team.slug);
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

  it("get_project answers other's personal / non-member team / random uuid with the same error code", async () => {
    const stranger = await createUser(db, "mcp16-stranger");
    const strangerProject = await createPersonalProject(stranger.id, { name: "Secret" }, db);

    const otherTeam = await createTeam({ name: "Foreign Squad" }, stranger.id, db);
    const otherTeamProject = await createTeamProject(
      { teamId: otherTeam.id, actorId: stranger.id, name: "Foreign Work" },
      db,
    );

    const { client } = await connectActor();
    const results = await Promise.all(
      [strangerProject.id, otherTeamProject.id, crypto.randomUUID()].map((projectId) =>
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
    expect(codes[2]).toBe(codes[0]);
  });
});
