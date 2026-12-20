import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  // WHY: the core db singleton binds DATABASE_URL at import time; repoint it at
  // the test database before server.ts (and therefore tools.ts) loads, so tool
  // handlers never read development data (same pattern as tools-scope.test.ts).
  if (process.env.TEST_DATABASE_URL) {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  }
});

import { createHmac } from "node:crypto";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createDocument, linkDocument } from "@open-doing/core/features/documents/service";
import type { ResolvedApiKey } from "@open-doing/core/features/mcp/api-keys";
import { resolveApiKey } from "@open-doing/core/features/mcp/api-keys";
import { MCP_TOOL_NAMES } from "@open-doing/core/features/mcp/tool-scope";
import { createTeamProject } from "@open-doing/core/features/projects/service";
import { createTeamTask } from "@open-doing/core/features/tasks/service";
import { createTeam } from "@open-doing/core/features/teams/service";
import { generateUid } from "@open-doing/core/lib/uid";
import type { DbClient } from "@open-doing/core/server/db/client";
import { apiKeys, teamMemberships, users } from "@open-doing/core/server/db/schema";
import { closeTestDb, setupTestDb } from "@open-doing/core/server/db/testing";

import type { LocalizedUser } from "./i18n";
import { createMcpServer } from "./server";
import { MCP_MAX_DOCUMENT_BYTES } from "./tools-documents";
import { TASK_NOT_FOUND_KEY } from "./tools";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[mcp/tools-documents.test] TEST_DATABASE_URL not set; database-backed cases skipped. Run `docker compose up -d --wait`, source apps/web/.env.local, then `pnpm test`.",
  );
}

const PROJECT_NOT_FOUND_KEY = "projects.projectNotFound";
const DOCUMENT_NOT_FOUND_KEY = "documents.notFound";
const TOOL_DENIED_KEY = "errors.mcpToolDenied";

/** 存量 key（文件 tools 时代签发）：7 个基础工具 + 已移除的 4 个文件工具名。 */
const LEGACY_TOOLS_WITH_FILES = [
  "list_my_projects",
  "get_project",
  "list_my_tasks",
  "get_task",
  "get_progress_summary",
  "update_task",
  "add_task_comment",
  "get_task_files",
  "read_task_file",
  "get_project_files",
  "read_project_file",
];

interface ToolCallResult {
  content: Array<{ type: string; text?: string }>;
  isError?: boolean;
}

interface ConnectedClient {
  client: Client;
  close(): Promise<void>;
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

function errorCode(result: ToolCallResult): string | undefined {
  return result.content[1]?.text;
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
    uid: "doing_mcp23",
    username: "mcp23-actor",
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

function apiKeyFor(teamId: string, overrides?: Partial<ResolvedApiKey>): ResolvedApiKey {
  return {
    id: crypto.randomUUID(),
    teamId,
    tools: [...MCP_TOOL_NAMES],
    projectIds: null,
    ...overrides,
  };
}

async function connect(
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
  origin?: string,
): Promise<ConnectedClient> {
  const server = createMcpServer(user, apiKey, origin);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "tools-documents-test", version: "0.0.0" });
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

interface DocumentItem {
  id: string;
  title: string;
  location: string;
  updated_at: string;
  resource_uri: string;
}

describe.skipIf(!hasTestDatabase)("mcp document tools", () => {
  let db: DbClient;
  let actor: { id: string };
  let actorTeam: { id: string; slug: string };
  let p1: { id: string };
  let p2: { id: string };
  let taskP1: { id: string };
  let taskP2: { id: string };
  const opened: ConnectedClient[] = [];

  beforeEach(async () => {
    db = await setupTestDb();
    actor = await createUser(db, "mcp23-actor");
    actorTeam = await createTeam({ name: "MCP23 Fixtures" }, actor.id, db);
    p1 = await createTeamProject(
      { teamId: actorTeam.id, actorId: actor.id, name: "Alpha" },
      db,
    );
    p2 = await createTeamProject(
      { teamId: actorTeam.id, actorId: actor.id, name: "Beta" },
      db,
    );
    taskP1 = await createTeamTask(
      { teamId: actorTeam.id, projectId: p1.id, actorId: actor.id, title: "Alpha task" },
      db,
    );
    taskP2 = await createTeamTask(
      { teamId: actorTeam.id, projectId: p2.id, actorId: actor.id, title: "Beta task" },
      db,
    );
  });

  afterAll(async () => {
    await Promise.all(opened.splice(0).map((connection) => connection.close()));
    await closeTestDb();
  });

  async function connectActor(
    overrides?: Partial<ResolvedApiKey>,
    origin?: string,
  ): Promise<ConnectedClient> {
    const connection = await connect(localizedUser(actor.id), apiKeyFor(actorTeam.id, overrides), origin);
    opened.push(connection);
    return connection;
  }

  /** 团队 location 文档。 */
  async function createTeamDoc(title: string, content = "# team doc"): Promise<{ id: string }> {
    const doc = await createDocument(
      {
        actorId: actor.id,
        space: { kind: "team", teamId: actorTeam.id },
        title,
        content,
        locationType: "team",
        client: db,
      },
    );
    return { id: doc.id };
  }

  /** 私有文档挂靠到任务（显式确认升级 → location 迁移为任务所属项目）。 */
  async function createProjectDocLinkedToTask(
    title: string,
    taskId: string,
    content = "# linked doc",
  ): Promise<{ id: string }> {
    const doc = await createDocument({
      actorId: actor.id,
      space: { kind: "team", teamId: actorTeam.id },
      title,
      content,
      client: db,
    });
    await linkDocument(
      {
        documentId: doc.id,
        actorId: actor.id,
        target: { taskId },
        allowShareUpgrade: true,
        client: db,
      },
    );
    return { id: doc.id };
  }

  it("get_task_documents lists linked documents with id, title, location, updated_at, and resource_uri", async () => {
    const teamDoc = await createTeamDoc("Team notes");
    const linked = await createProjectDocLinkedToTask("Linked spec", taskP1.id);
    await linkDocument(
      { documentId: teamDoc.id, actorId: actor.id, target: { taskId: taskP1.id }, client: db },
    );

    const { client } = await connectActor();
    const result = await callTool(client, "get_task_documents", { task_id: taskP1.id });

    expect(result.isError).toBeFalsy();
    const items = payload(result) as DocumentItem[];
    expect(items.map((item) => item.id).sort()).toEqual([teamDoc.id, linked.id].sort());
    for (const item of items) {
      expect(item.resource_uri).toBe(`od://documents/${item.id}`);
      expect(item.location).not.toBe("private");
      expect(typeof item.updated_at).toBe("string");
    }
    expect(items.find((item) => item.id === teamDoc.id)).toMatchObject({
      title: "Team notes",
      location: "team",
    });
    expect(items.find((item) => item.id === linked.id)).toMatchObject({
      title: "Linked spec",
      location: "project",
    });
  });

  it("get_project_documents lists linked documents for a bound-team project", async () => {
    const teamDoc = await createTeamDoc("Project handbook");
    await linkDocument(
      { documentId: teamDoc.id, actorId: actor.id, target: { projectId: p1.id }, client: db },
    );

    const { client } = await connectActor();
    const result = await callTool(client, "get_project_documents", { project_id: p1.id });

    expect(result.isError).toBeFalsy();
    const items = payload(result) as DocumentItem[];
    expect(items.map((item) => item.id)).toEqual([teamDoc.id]);
    expect(items[0]).toMatchObject({ title: "Project handbook", location: "team" });
    expect(items.every((item) => item.resource_uri === `od://documents/${item.id}`)).toBe(true);
  });

  it("whitelist-out task and project answer with the byte-identical not-found codes", async () => {
    const { client } = await connectActor({ projectIds: [p1.id] });

    const taskResults = await Promise.all([
      callTool(client, "get_task_documents", { task_id: taskP2.id }),
      callTool(client, "get_task_documents", { task_id: crypto.randomUUID() }),
    ]);
    for (const result of taskResults) {
      expect(result.isError).toBe(true);
      expect(errorCode(result)).toBe(TASK_NOT_FOUND_KEY);
    }

    const projectResults = await Promise.all([
      callTool(client, "get_project_documents", { project_id: p2.id }),
      callTool(client, "get_project_documents", { project_id: crypto.randomUUID() }),
    ]);
    for (const result of projectResults) {
      expect(result.isError).toBe(true);
      expect(errorCode(result)).toBe(PROJECT_NOT_FOUND_KEY);
    }

    const { client: full } = await connectActor();
    const taskResult = await callTool(full, "get_task_documents", { task_id: taskP2.id });
    expect(taskResult.isError).toBeFalsy();
    expect((payload(taskResult) as DocumentItem[]).map((item) => item.id)).toEqual([]);
  });

  it("read_document returns title and content and absolutizes relative image URLs against the origin", async () => {
    const doc = await createProjectDocLinkedToTask(
      "Diagram spec",
      taskP1.id,
      "![diagram](/api/documents/images/document-images/abc.png) and see https://elsewhere.example/keep.png",
    );

    const { client } = await connectActor(undefined, "https://mcp.example.test");
    const result = await callTool(client, "read_document", { document_id: doc.id });

    expect(result.isError).toBeFalsy();
    const body = payload(result) as { title: string; content: string };
    expect(body.title).toBe("Diagram spec");
    expect(body.content).toContain(
      "https://mcp.example.test/api/documents/images/document-images/abc.png",
    );
    expect(body.content).not.toContain("](/api/documents/images/");
    expect(body.content).toContain("https://elsewhere.example/keep.png");
    expect(body.content).not.toContain("mcp.example.test/api/documents/images/document-images/abc.png\" title");
    expect(body.content).not.toContain("https://mcp.example.test/api/documents/images/https://elsewhere.example/keep.png");
  });

  it("read_document keeps relative image URLs when no origin is provided", async () => {
    const doc = await createProjectDocLinkedToTask(
      "Plain spec",
      taskP1.id,
      "![img](/api/documents/images/document-images/xyz.png)",
    );

    const { client } = await connectActor();
    const result = await callTool(client, "read_document", { document_id: doc.id });

    expect(result.isError).toBeFalsy();
    expect((payload(result) as { content: string }).content).toBe(
      "![img](/api/documents/images/document-images/xyz.png)",
    );
  });

  it("private documents are not found even for the key owner, sharing one code with unknown ids", async () => {
    const stranger = await createUser(db, "mcp23-stranger");
    const strangerDoc = await createDocument({
      actorId: stranger.id,
      space: { kind: "personal", ownerId: stranger.id },
      title: "Secret",
      client: db,
    });
    const ownPrivate = await createDocument({
      actorId: actor.id,
      space: { kind: "personal", ownerId: actor.id },
      title: "My notes",
      client: db,
    });

    const { client } = await connectActor();
    const results = await Promise.all([
      callTool(client, "read_document", { document_id: ownPrivate.id }),
      callTool(client, "read_document", { document_id: strangerDoc.id }),
      callTool(client, "read_document", { document_id: crypto.randomUUID() }),
    ]);
    for (const result of results) {
      expect(result.isError).toBe(true);
      expect(errorCode(result)).toBe(DOCUMENT_NOT_FOUND_KEY);
    }
    expect(results[0]!.content[0]!.text).toBe(results[2]!.content[0]!.text);
  });

  it("team-location documents read only while the project whitelist is unset", async () => {
    const doc = await createTeamDoc("Team handbook");

    const { client } = await connectActor();
    const open = await callTool(client, "read_document", { document_id: doc.id });
    expect(open.isError).toBeFalsy();
    expect(payload(open)).toMatchObject({ title: "Team handbook", content: "# team doc" });

    const { client: scoped } = await connectActor({ projectIds: [p1.id] });
    const results = await Promise.all([
      callTool(scoped, "read_document", { document_id: doc.id }),
      callTool(scoped, "read_document", { document_id: crypto.randomUUID() }),
    ]);
    for (const result of results) {
      expect(result.isError).toBe(true);
      expect(errorCode(result)).toBe(DOCUMENT_NOT_FOUND_KEY);
    }
    expect(results[0]!.content[0]!.text).toBe(results[1]!.content[0]!.text);
  });

  it("project-location documents read inside the whitelist and not outside it", async () => {
    const inDoc = await createProjectDocLinkedToTask("In scope", taskP1.id);
    const outDoc = await createProjectDocLinkedToTask("Out of scope", taskP2.id);

    const { client } = await connectActor({ projectIds: [p1.id] });
    const inside = await callTool(client, "read_document", { document_id: inDoc.id });
    expect(inside.isError).toBeFalsy();
    expect(payload(inside)).toMatchObject({ title: "In scope" });

    const outside = await callTool(client, "read_document", { document_id: outDoc.id });
    expect(outside.isError).toBe(true);
    expect(errorCode(outside)).toBe(DOCUMENT_NOT_FOUND_KEY);

    const denied = await callTool(client, "read_document", { document_id: crypto.randomUUID() });
    expect(denied.isError).toBe(true);
    expect(denied.content[0]!.text).toBe(outside.content[0]!.text);
  });

  it("multi-team member holding a key bound to one team cannot read the other team's documents", async () => {
    const otherOwner = await createUser(db, "mcp23-foreign-owner");
    const otherTeam = await createTeam({ name: "MCP23 Foreign" }, otherOwner.id, db);
    await db.insert(teamMemberships).values({
      teamId: otherTeam.id,
      userId: actor.id,
      role: "member",
    });
    const foreignProject = await createTeamProject(
      { teamId: otherTeam.id, actorId: otherOwner.id, name: "Foreign" },
      db,
    );
    const foreignTask = await createTeamTask(
      { teamId: otherTeam.id, projectId: foreignProject.id, actorId: otherOwner.id, title: "Foreign task" },
      db,
    );
    // WHY: 文档由 actor 本人创建（他是 B 团队成员，UI 里可见）——回归目标是
    // key 无身份外含义，绑定 A 团队的 key 不得借成员可见性读 B 团队文档。
    const teamDocB = await createDocument(
      {
        actorId: actor.id,
        space: { kind: "team", teamId: otherTeam.id },
        title: "B team doc",
        content: "# B team",
        locationType: "team",
        client: db,
      },
    );
    const projDocB = await createDocument(
      {
        actorId: actor.id,
        space: { kind: "team", teamId: otherTeam.id },
        title: "B project doc",
        locationType: "project",
        locationProjectId: foreignProject.id,
        client: db,
      },
    );

    const { client } = await connectActor();
    const results = await Promise.all([
      callTool(client, "read_document", { document_id: teamDocB.id }),
      callTool(client, "read_document", { document_id: projDocB.id }),
      callTool(client, "read_document", { document_id: crypto.randomUUID() }),
    ]);
    for (const result of results) {
      expect(result.isError).toBe(true);
      expect(errorCode(result)).toBe(DOCUMENT_NOT_FOUND_KEY);
    }
    expect(results[0]!.content[0]!.text).toBe(results[2]!.content[0]!.text);

    const taskList = await callTool(client, "get_task_documents", { task_id: foreignTask.id });
    expect(taskList.isError).toBe(true);
    expect(errorCode(taskList)).toBe(TASK_NOT_FOUND_KEY);
  });

  it("content over 200KB is rejected with documents.mcpContentTooLarge", async () => {
    const big = await createTeamDoc("Big doc", "a".repeat(MCP_MAX_DOCUMENT_BYTES + 1));
    const exact = await createTeamDoc("Exact doc", "b".repeat(MCP_MAX_DOCUMENT_BYTES));

    const { client } = await connectActor();
    const oversized = await callTool(client, "read_document", { document_id: big.id });
    expect(oversized.isError).toBe(true);
    expect(errorCode(oversized)).toBe("documents.mcpContentTooLarge");

    const boundary = await callTool(client, "read_document", { document_id: exact.id });
    expect(boundary.isError).toBeFalsy();
  });

  it("legacy key with removed file-tool names still resolves, denies new grants, and survives unknown tool calls", async () => {
    const rawKey = `od_${crypto.randomUUID().replaceAll("-", "")}`;
    const hmacSecret = process.env.BETTER_AUTH_SECRET ?? "open-doing-dev-only-session-secret";
    await db.insert(apiKeys).values({
      userId: actor.id,
      teamId: actorTeam.id,
      keyPrefix: rawKey.slice(0, 14),
      keyHash: createHmac("sha256", hmacSecret).update(rawKey).digest("hex"),
      tools: [...LEGACY_TOOLS_WITH_FILES],
      projectIds: null,
    });
    const resolved = await resolveApiKey(rawKey, db);
    expect(resolved.status).toBe("ok");
    if (resolved.status !== "ok") return;
    expect(resolved.apiKey.tools).not.toContain("get_task_files");

    const { client } = await connect(localizedUser(actor.id), resolved.apiKey);
    const denied = await callTool(client, "get_task_documents", { task_id: taskP1.id });
    expect(denied.isError).toBe(true);
    expect(errorCode(denied)).toBe(TOOL_DENIED_KEY);
    const readDenied = await callTool(client, "read_document", { document_id: crypto.randomUUID() });
    expect(errorCode(readDenied)).toBe(TOOL_DENIED_KEY);

    const legacy = await callTool(client, "get_task_files", { task_id: taskP1.id });
    expect(legacy.isError).toBe(true);
    expect(legacy.content[0]!.text).toContain("not found");
    expect(errorCode(legacy)).toBeUndefined();

    const stillAlive = await callTool(client, "get_task", { task_id: taskP1.id });
    expect(stillAlive.isError).toBeFalsy();
  });
});
