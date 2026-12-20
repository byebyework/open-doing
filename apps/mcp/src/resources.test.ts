import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  // WHY: the core db singleton binds DATABASE_URL at import time; repoint it at
  // the test database before server.ts loads, so handlers never read
  // development data (same pattern as tools-documents.test.ts).
  if (process.env.TEST_DATABASE_URL) {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  }
});

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createDocument, linkDocument } from "@open-doing/core/features/documents/service";
import type { ResolvedApiKey } from "@open-doing/core/features/mcp/api-keys";
import { MCP_TOOL_NAMES, READ_TOOLS } from "@open-doing/core/features/mcp/tool-scope";
import { createTeamProject } from "@open-doing/core/features/projects/service";
import { createTeamTask } from "@open-doing/core/features/tasks/service";
import { createTeam } from "@open-doing/core/features/teams/service";
import { generateUid } from "@open-doing/core/lib/uid";
import type { DbClient } from "@open-doing/core/server/db/client";
import { teamMemberships, users } from "@open-doing/core/server/db/schema";
import { closeTestDb, setupTestDb } from "@open-doing/core/server/db/testing";

import { translatorForUser, type LocalizedUser } from "./i18n";
import { createMcpServer } from "./server";
import { DOCUMENT_URI_TEMPLATE } from "./tools-documents";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[mcp/resources.test] TEST_DATABASE_URL not set; database-backed cases skipped. Run `docker compose up -d --wait`, source apps/web/.env.local, then `pnpm test`.",
  );
}

/** 存量 key：文件 tools 时代的 7 个基础工具（未含任何文档 tools）。 */
const LEGACY_TOOLS = [
  "list_my_projects",
  "get_project",
  "list_my_tasks",
  "get_task",
  "get_progress_summary",
  "update_task",
  "add_task_comment",
] as const;

interface ConnectedClient {
  client: Client;
  close(): Promise<void>;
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
    uid: "doing_mcp24",
    username: "mcp24-actor",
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
  const client = new Client({ name: "resources-test", version: "0.0.0" });
  await Promise.all([server.connect(serverTransport), client.connect(clientTransport)]);
  return {
    client,
    close: async () => {
      await client.close();
      await server.close();
    },
  };
}

interface ResourceContent {
  uri: string;
  mimeType?: string;
  text?: string;
  blob?: string;
}

async function readResource(
  client: Client,
  uri: string,
): Promise<{ contents: ResourceContent[] }> {
  return (await client.readResource({ uri })) as unknown as { contents: ResourceContent[] };
}

async function readResourceError(client: Client, uri: string): Promise<Error & { code?: number }> {
  try {
    await readResource(client, uri);
  } catch (error) {
    return error as Error & { code?: number };
  }
  throw new Error(`expected readResource to reject for ${uri}`);
}

function documentUri(documentId: string): string {
  return `od://documents/${documentId}`;
}

describe.skipIf(!hasTestDatabase)("mcp document resources", () => {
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
    actor = await createUser(db, "mcp24-actor");
    actorTeam = await createTeam({ name: "MCP24 Fixtures" }, actor.id, db);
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

  async function connectActor(
    overrides?: Partial<ResolvedApiKey>,
    origin?: string,
  ): Promise<ConnectedClient> {
    const connection = await connect(localizedUser(actor.id), apiKeyFor(actorTeam.id, overrides), origin);
    opened.push(connection);
    return connection;
  }

  it("resources/list enumerates in-bounds documents and hides private and out-of-whitelist ones", async () => {
    const teamDoc = await createTeamDoc("Team handbook");
    const childDoc = await createDocument(
      {
        actorId: actor.id,
        space: { kind: "team", teamId: actorTeam.id },
        parentId: teamDoc.id,
        title: "Child page",
        content: "# child",
        client: db,
      },
    );
    const projDoc = await createProjectDocLinkedToTask("Linked spec", taskP1.id);
    const outDoc = await createProjectDocLinkedToTask("Out of scope", taskP2.id);
    const privateDoc = await createDocument({
      actorId: actor.id,
      space: { kind: "personal", ownerId: actor.id },
      title: "My notes",
      client: db,
    });

    const { client } = await connectActor();
    const { resources } = await client.listResources();
    const uris = resources.map((resource) => resource.uri);

    expect(uris).toContain(documentUri(teamDoc.id));
    expect(uris).toContain(documentUri(childDoc.id));
    expect(uris).toContain(documentUri(projDoc.id));
    expect(uris).toContain(documentUri(outDoc.id));
    expect(uris).not.toContain(documentUri(privateDoc.id));

    const listed = resources.find((resource) => resource.uri === documentUri(teamDoc.id))!;
    expect(listed.name).toBe("Team handbook");
    expect(listed.mimeType).toBe("text/markdown");

    // WHY: 白名单非空时 team location 不属于任何名单项目 → 不可读；project
    // location 只有白名单内项目可读——list 与 read 同一条 bounds 口径。
    const scoped = await connectActor({ projectIds: [p1.id] });
    const { resources: scopedResources } = await scoped.client.listResources();
    const scopedUris = scopedResources.map((resource) => resource.uri);
    expect(scopedUris).toContain(documentUri(projDoc.id));
    expect(scopedUris).not.toContain(documentUri(teamDoc.id));
    expect(scopedUris).not.toContain(documentUri(childDoc.id));
    expect(scopedUris).not.toContain(documentUri(outDoc.id));
    expect(scopedUris).not.toContain(documentUri(privateDoc.id));
  });

  it("resources/list hides documents of another team the actor belongs to", async () => {
    const otherOwner = await createUser(db, "mcp24-foreign-owner");
    const otherTeam = await createTeam({ name: "MCP24 Foreign" }, otherOwner.id, db);
    await db.insert(teamMemberships).values({
      teamId: otherTeam.id,
      userId: actor.id,
      role: "member",
    });
    const foreignDoc = await createDocument(
      {
        actorId: actor.id,
        space: { kind: "team", teamId: otherTeam.id },
        title: "Foreign team doc",
        content: "# foreign",
        locationType: "team",
        client: db,
      },
    );

    const { client } = await connectActor();
    const { resources } = await client.listResources();
    expect(resources.map((resource) => resource.uri)).not.toContain(documentUri(foreignDoc.id));
  });

  it("resources/list answers keys without the read_document grant with an empty result, not an error", async () => {
    const doc = await createTeamDoc("Team handbook");
    const { client } = await connectActor({ tools: [...LEGACY_TOOLS] });

    const { resources } = await client.listResources();
    expect(resources).toEqual([]);

    const error = await readResourceError(client, documentUri(doc.id));
    expect(error.code).toBe(-32602);
  });

  it("resources/read returns markdown text for a granted in-bounds URI", async () => {
    const doc = await createTeamDoc("Handbook", "# handbook body");

    const { client } = await connectActor();
    const result = await readResource(client, documentUri(doc.id));

    expect(result.contents).toHaveLength(1);
    expect(result.contents[0]).toMatchObject({
      uri: documentUri(doc.id),
      mimeType: "text/markdown",
      text: "# handbook body",
    });
  });

  it("the document resource template uses the contract URI shape", () => {
    expect(DOCUMENT_URI_TEMPLATE).toBe("od://documents/{documentId}");
  });

  it("unread tokens, private, out-of-whitelist, and unknown URIs share the same not-found error", async () => {
    const teamDoc = await createTeamDoc("Team handbook");
    const outDoc = await createProjectDocLinkedToTask("Out of scope", taskP2.id);
    const privateDoc = await createDocument({
      actorId: actor.id,
      space: { kind: "personal", ownerId: actor.id },
      title: "My notes",
      client: db,
    });

    const denied = await connectActor({ tools: [...READ_TOOLS.filter((t) => t !== "read_document")] });
    const granted = await connectActor({ projectIds: [p1.id] });

    const unreadUri = documentUri(teamDoc.id);
    const privateUri = documentUri(privateDoc.id);
    const outUri = documentUri(outDoc.id);
    const unknownUri = documentUri(crypto.randomUUID());

    const deniedRead = await readResourceError(denied.client, unreadUri);
    const [privateRead, outRead, unknownRead] = await Promise.all([
      readResourceError(granted.client, privateUri),
      readResourceError(granted.client, outUri),
      readResourceError(granted.client, unknownUri),
    ]);

    // WHY: 反预言断言——未授权 / 私有 / 白名单外 / 不存在四类拒绝同码 -32602、
    // 同形「Resource <uri> not found」（URI 是调用方自带的，回显不算泄露），
    // message 不带任何权限线索。
    for (const [error, uri] of [
      [deniedRead, unreadUri],
      [privateRead, privateUri],
      [outRead, outUri],
      [unknownRead, unknownUri],
    ] as const) {
      expect(error.code).toBe(-32602);
      expect(error.message).toContain(`Resource ${uri} not found`);
      expect(error.message).not.toMatch(/denied|forbidden|permission|whitelist/i);
    }
    await Promise.all([denied.close(), granted.close()]);
  });

  it("oversized content read through the resource answers InvalidRequest with the translated message", async () => {
    const big = await createTeamDoc("Big doc", "a".repeat(200 * 1024 + 1));

    const { client } = await connectActor();
    const error = await readResourceError(client, documentUri(big.id));

    expect(error.code).toBe(-32600);
    expect(error.message).toContain(
      translatorForUser({ language: "zh" })("documents.mcpContentTooLarge"),
    );
  });
});
