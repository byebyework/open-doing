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
import { createProject } from "@open-doing/core/features/projects/service";
import { createTask } from "@open-doing/core/features/tasks/service";
import { createWorkspace } from "@open-doing/core/features/workspaces/service";
import { generateUid } from "@open-doing/core/lib/uid";
import type { DbClient } from "@open-doing/core/server/db/client";
import {
  apiKeys,
  users,
  workspaceGuestProjects,
  workspaceMemberships,
} from "@open-doing/core/server/db/schema";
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

/** Legacy key (issued in the file-tools era): 7 base tools + 4 removed file tool names. */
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

function apiKeyFor(workspaceId: string, overrides?: Partial<ResolvedApiKey>): ResolvedApiKey {
  return {
    id: crypto.randomUUID(),
    workspaceId,
    role: "owner",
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
  let actorWorkspace: { id: string; slug: string };
  let p1: { id: string };
  let p2: { id: string };
  let taskP1: { id: string };
  let taskP2: { id: string };
  const opened: ConnectedClient[] = [];

  beforeEach(async () => {
    db = await setupTestDb();
    actor = await createUser(db, "mcp23-actor");
    actorWorkspace = await createWorkspace({ prefix: nextTestPrefix(), name: "MCP23 Fixtures" }, actor.id, db);
    p1 = await createProject(
      { workspaceId: actorWorkspace.id, actorId: actor.id, name: "Alpha" },
      db,
    );
    p2 = await createProject(
      { workspaceId: actorWorkspace.id, actorId: actor.id, name: "Beta" },
      db,
    );
    taskP1 = await createTask(
      { workspaceId: actorWorkspace.id, projectId: p1.id, actorId: actor.id, title: "Alpha task" },
      db,
    );
    taskP2 = await createTask(
      { workspaceId: actorWorkspace.id, projectId: p2.id, actorId: actor.id, title: "Beta task" },
      db,
    );
  });

  afterAll(async () => {
    await Promise.all(opened.splice(0).map((connection) => connection.close()));
    await closeTestDb();
  });

  async function connectAs(
    userId: string,
    overrides?: Partial<ResolvedApiKey>,
    origin?: string,
  ): Promise<ConnectedClient> {
    const connection = await connect(
      localizedUser(userId),
      apiKeyFor(actorWorkspace.id, overrides),
      origin,
    );
    opened.push(connection);
    return connection;
  }

  async function connectActor(
    overrides?: Partial<ResolvedApiKey>,
    origin?: string,
  ): Promise<ConnectedClient> {
    return connectAs(actor.id, overrides, origin);
  }

  async function addGuest(userId: string, projectIds: string[]): Promise<void> {
    const [membership] = await db
      .insert(workspaceMemberships)
      .values({ workspaceId: actorWorkspace.id, userId, role: "guest" })
      .returning();
    await db.insert(workspaceGuestProjects).values(
      projectIds.map((projectId) => ({ membershipId: membership!.id, projectId })),
    );
  }

  /** Workspace-location document. */
  async function createWorkspaceDoc(
    title: string,
    content = "# workspace doc",
  ): Promise<{ id: string }> {
    const doc = await createDocument(
      {
        actorId: actor.id,
        space: { kind: "workspace", workspaceId: actorWorkspace.id },
        title,
        content,
        locationType: "workspace",
        client: db,
      },
    );
    return { id: doc.id };
  }

  /** Private document linked to a task (explicit share upgrade migrates its location). */
  async function createProjectDocLinkedToTask(
    title: string,
    taskId: string,
    content = "# linked doc",
  ): Promise<{ id: string }> {
    const doc = await createDocument({
      actorId: actor.id,
      space: { kind: "workspace", workspaceId: actorWorkspace.id },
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
    const workspaceDoc = await createWorkspaceDoc("Workspace notes");
    const linked = await createProjectDocLinkedToTask("Linked spec", taskP1.id);
    await linkDocument(
      { documentId: workspaceDoc.id, actorId: actor.id, target: { taskId: taskP1.id }, client: db },
    );

    const { client } = await connectActor();
    const result = await callTool(client, "get_task_documents", { task_id: taskP1.id });

    expect(result.isError).toBeFalsy();
    const items = payload(result) as DocumentItem[];
    expect(items.map((item) => item.id).sort()).toEqual([workspaceDoc.id, linked.id].sort());
    for (const item of items) {
      expect(item.resource_uri).toBe(`od://documents/${item.id}`);
      expect(item.location).not.toBe("private");
      expect(typeof item.updated_at).toBe("string");
    }
    expect(items.find((item) => item.id === workspaceDoc.id)).toMatchObject({
      title: "Workspace notes",
      location: "workspace",
    });
    expect(items.find((item) => item.id === linked.id)).toMatchObject({
      title: "Linked spec",
      location: "project",
    });
  });

  it("get_project_documents lists linked documents for a bound-workspace project", async () => {
    const workspaceDoc = await createWorkspaceDoc("Project handbook");
    await linkDocument(
      { documentId: workspaceDoc.id, actorId: actor.id, target: { projectId: p1.id }, client: db },
    );

    const { client } = await connectActor();
    const result = await callTool(client, "get_project_documents", { project_id: p1.id });

    expect(result.isError).toBeFalsy();
    const items = payload(result) as DocumentItem[];
    expect(items.map((item) => item.id)).toEqual([workspaceDoc.id]);
    expect(items[0]).toMatchObject({ title: "Project handbook", location: "workspace" });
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

  it("guest key reads only documents of its whitelisted projects", async () => {
    const guest = await createUser(db, "mcp23-guest");
    await addGuest(guest.id, [p1.id]);
    const workspaceDoc = await createWorkspaceDoc("Workspace handbook");
    const inDoc = await createProjectDocLinkedToTask("In scope", taskP1.id);
    const outDoc = await createProjectDocLinkedToTask("Out of scope", taskP2.id);

    const { client } = await connectAs(guest.id, { role: "guest" });

    const inside = await callTool(client, "read_document", { document_id: inDoc.id });
    expect(inside.isError).toBeFalsy();
    expect(payload(inside)).toMatchObject({ title: "In scope" });

    const results = await Promise.all([
      callTool(client, "read_document", { document_id: workspaceDoc.id }),
      callTool(client, "read_document", { document_id: outDoc.id }),
      callTool(client, "read_document", { document_id: crypto.randomUUID() }),
    ]);
    for (const result of results) {
      expect(result.isError).toBe(true);
      expect(errorCode(result)).toBe(DOCUMENT_NOT_FOUND_KEY);
    }
    expect(results[0]!.content[0]!.text).toBe(results[2]!.content[0]!.text);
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
      space: { kind: "private", ownerId: stranger.id },
      title: "Secret",
      client: db,
    });
    const ownPrivate = await createDocument({
      actorId: actor.id,
      space: { kind: "private", ownerId: actor.id },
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

  it("workspace-location documents read only while the project whitelist is unset", async () => {
    const doc = await createWorkspaceDoc("Workspace handbook");

    const { client } = await connectActor();
    const open = await callTool(client, "read_document", { document_id: doc.id });
    expect(open.isError).toBeFalsy();
    expect(payload(open)).toMatchObject({ title: "Workspace handbook", content: "# workspace doc" });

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

  it("multi-workspace member holding a key bound to one workspace cannot read the other workspace's documents", async () => {
    const otherOwner = await createUser(db, "mcp23-foreign-owner");
    const otherWorkspace = await createWorkspace({ prefix: nextTestPrefix(), name: "MCP23 Foreign" }, otherOwner.id, db);
    await db.insert(workspaceMemberships).values({
      workspaceId: otherWorkspace.id,
      userId: actor.id,
      role: "member",
    });
    const foreignProject = await createProject(
      { workspaceId: otherWorkspace.id, actorId: otherOwner.id, name: "Foreign" },
      db,
    );
    const foreignTask = await createTask(
      {
        workspaceId: otherWorkspace.id,
        projectId: foreignProject.id,
        actorId: otherOwner.id,
        title: "Foreign task",
      },
      db,
    );
    // WHY: the documents are created by the actor himself (as a member of the
    // other workspace he can see them in the UI) — the regression target is
    // that a key has no identity beyond its bound workspace.
    const workspaceDocB = await createDocument(
      {
        actorId: actor.id,
        space: { kind: "workspace", workspaceId: otherWorkspace.id },
        title: "B workspace doc",
        content: "# B workspace",
        locationType: "workspace",
        client: db,
      },
    );
    const projDocB = await createDocument(
      {
        actorId: actor.id,
        space: { kind: "workspace", workspaceId: otherWorkspace.id },
        title: "B project doc",
        locationType: "project",
        locationProjectId: foreignProject.id,
        client: db,
      },
    );

    const { client } = await connectActor();
    const results = await Promise.all([
      callTool(client, "read_document", { document_id: workspaceDocB.id }),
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
    const big = await createWorkspaceDoc("Big doc", "a".repeat(MCP_MAX_DOCUMENT_BYTES + 1));
    const exact = await createWorkspaceDoc("Exact doc", "b".repeat(MCP_MAX_DOCUMENT_BYTES));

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
      workspaceId: actorWorkspace.id,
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

let testPrefixSeq = 0;
function nextTestPrefix(): string {
  testPrefixSeq += 1;
  return `P${testPrefixSeq.toString(36).toUpperCase().padStart(2, "0")}`;
}
