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
import {
  createProjectAttachment,
  createTaskAttachment,
  type Attachment,
} from "@open-doing/core/features/attachments/service";
import type { AttachmentStorage } from "@open-doing/core/features/attachments/storage";
import type { ResolvedApiKey } from "@open-doing/core/features/mcp/api-keys";
import { createPersonalProject } from "@open-doing/core/features/personal/projects/service";
import { createPersonalTask } from "@open-doing/core/features/personal/tasks/service";
import { createTeamProject } from "@open-doing/core/features/projects/service";
import { createTeamTask } from "@open-doing/core/features/tasks/service";
import { createTeam } from "@open-doing/core/features/teams/service";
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
    "[mcp/tools-files.test] TEST_DATABASE_URL not set; database-backed cases skipped. Run `docker compose up -d --wait`, source apps/web/.env.local, then `pnpm test`.",
  );
}

const PROJECT_NOT_FOUND_KEY = "projects.projectNotFound";
const TOOL_DENIED_KEY = "errors.mcpToolDenied";
const FILE_TOO_LARGE_KEY = "attachments.mcpFileTooLarge";

/** Task 7 之前签发的存量 key：只有最初的 5 个读工具 + 2 个写工具。 */
const LEGACY_TOOLS = [
  "list_my_projects",
  "get_project",
  "list_my_tasks",
  "get_task",
  "get_progress_summary",
  "update_task",
  "add_task_comment",
] as const;

const MCP_READ_LIMIT = 10 * 1024 * 1024;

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
    uid: "doing_mcp21",
    username: "mcp21-actor",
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
    tools: [
      ...LEGACY_TOOLS,
      "get_task_files",
      "read_task_file",
      "get_project_files",
      "read_project_file",
    ],
    projectIds: null,
    ...overrides,
  };
}

async function connect(
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
  storage: AttachmentStorage,
): Promise<ConnectedClient> {
  const server = createMcpServer(user, apiKey, () => storage);
  const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "tools-files-test", version: "0.0.0" });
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

function errorCode(result: ToolCallResult): string | undefined {
  return result.content[1]?.text;
}

function taskResourceUri(taskId: string, fileId: string): string {
  return `od://tasks/${taskId}/attachments/${fileId}`;
}

function projectResourceUri(projectId: string, fileId: string): string {
  return `od://projects/${projectId}/attachments/${fileId}`;
}

describe.skipIf(!hasTestDatabase)("mcp attachment tools", () => {
  let db: DbClient;
  let actor: { id: string };
  let actorTeam: { id: string; slug: string };
  let project: { id: string };
  let task: { id: string };
  let storage: AttachmentStorage;
  const opened: ConnectedClient[] = [];

  beforeEach(async () => {
    db = await setupTestDb();
    actor = await createUser(db, "mcp21-actor");
    actorTeam = await createTeam({ name: "MCP21 Fixtures" }, actor.id, db);
    project = await createTeamProject(
      { teamId: actorTeam.id, actorId: actor.id, name: "Docs" },
      db,
    );
    task = await createTeamTask(
      { teamId: actorTeam.id, projectId: project.id, actorId: actor.id, title: "Collect files" },
      db,
    );
    storage = memoryStorage();
  });

  afterAll(async () => {
    await Promise.all(opened.splice(0).map((connection) => connection.close()));
    await closeTestDb();
  });

  async function uploadTaskFile(name: string, mimeType: string, body: Buffer): Promise<Attachment> {
    return createTaskAttachment(
      {
        actorId: actor.id,
        taskId: task.id,
        file: { name, mimeType, size: body.byteLength, body },
        storage,
        client: db,
      },
    );
  }

  async function connectActor(apiKey: ResolvedApiKey): Promise<ConnectedClient> {
    const connection = await connect(localizedUser(actor.id), apiKey, storage);
    opened.push(connection);
    return connection;
  }

  it("get_task_files lists a bound-team task's attachments with resource URIs", async () => {
    const txt = await uploadTaskFile("notes.txt", "text/plain", Buffer.from("meeting notes"));
    const png = await uploadTaskFile("diagram.png", "image/png", Buffer.from([0x89, 0x50]));

    const { client } = await connectActor(apiKeyFor(actorTeam.id));
    const result = await callTool(client, "get_task_files", { task_id: task.id });

    expect(result.isError).toBeFalsy();
    const items = payload(result) as Array<Record<string, unknown>>;
    expect(items).toHaveLength(2);
    expect(items.map((item) => item.id).sort()).toEqual([txt.id, png.id].sort());
    expect(items[0]).toMatchObject({
      file_name: expect.any(String),
      mime_type: expect.any(String),
      size_bytes: expect.any(Number),
      created_at: expect.any(String),
    });
    expect(items.map((item) => item.resource_uri).sort()).toEqual(
      [taskResourceUri(task.id, txt.id), taskResourceUri(task.id, png.id)].sort(),
    );
  });

  it("read_task_file returns text for txt and base64 for binary types", async () => {
    const txt = await uploadTaskFile("notes.txt", "text/plain", Buffer.from("meeting notes"));
    const pdf = await uploadTaskFile(
      "report.pdf",
      "application/pdf",
      Buffer.from([0x25, 0x50, 0x44, 0x46]),
    );

    const { client } = await connectActor(apiKeyFor(actorTeam.id));

    const txtResult = await callTool(client, "read_task_file", {
      task_id: task.id,
      file_id: txt.id,
    });
    expect(txtResult.isError).toBeFalsy();
    expect(payload(txtResult)).toEqual({
      file_name: "notes.txt",
      mime_type: "text/plain",
      content: "meeting notes",
    });

    const pdfResult = await callTool(client, "read_task_file", {
      task_id: task.id,
      file_id: pdf.id,
    });
    expect(pdfResult.isError).toBeFalsy();
    expect(payload(pdfResult)).toEqual({
      file_name: "report.pdf",
      mime_type: "application/pdf",
      content: Buffer.from([0x25, 0x50, 0x44, 0x46]).toString("base64"),
    });
  });

  it("read_task_file rejects files over 10MB with the keyed attachments error", async () => {
    const big = await uploadTaskFile(
      "dump.txt",
      "text/plain",
      Buffer.alloc(MCP_READ_LIMIT + 1, 0x61),
    );
    const t = translatorForUser({ language: "zh" });

    const { client } = await connectActor(apiKeyFor(actorTeam.id));
    const result = await callTool(client, "read_task_file", {
      task_id: task.id,
      file_id: big.id,
    });

    expect(result.isError).toBe(true);
    expect(result.content).toHaveLength(2);
    expect(errorCode(result)).toBe(FILE_TOO_LARGE_KEY);
    expect(result.content[0]!.text).toBe(t(FILE_TOO_LARGE_KEY));
  });

  it("read_task_file answers a file attached to another task with the shared not-found code", async () => {
    const otherProject = await createTeamProject(
      { teamId: actorTeam.id, actorId: actor.id, name: "Elsewhere" },
      db,
    );
    const otherTask = await createTeamTask(
      { teamId: actorTeam.id, projectId: otherProject.id, actorId: actor.id, title: "Other" },
      db,
    );
    const otherFile = await createTaskAttachment({
      actorId: actor.id,
      taskId: otherTask.id,
      file: { name: "secret.txt", mimeType: "text/plain", size: 4, body: Buffer.from("hush") },
      storage,
      client: db,
    });
    const { client } = await connectActor(apiKeyFor(actorTeam.id));
    const result = await callTool(client, "read_task_file", {
      task_id: task.id,
      file_id: otherFile.id,
    });

    expect(result.isError).toBe(true);
    expect(errorCode(result)).toBe(TASK_NOT_FOUND_KEY);
  });

  it("legacy key without the new tools is denied with the shared code and no grant leak", async () => {
    const t = translatorForUser({ language: "zh" });
    const { client } = await connectActor(apiKeyFor(actorTeam.id, { tools: [...LEGACY_TOOLS] }));

    for (const [name, args] of [
      ["get_task_files", { task_id: task.id }],
      ["read_task_file", { task_id: task.id, file_id: crypto.randomUUID() }],
      ["get_project_files", { project_id: project.id }],
      ["read_project_file", { project_id: project.id, file_id: crypto.randomUUID() }],
    ] as const) {
      const result = await callTool(client, name, args);
      expect(result.isError).toBe(true);
      expect(errorCode(result)).toBe(TOOL_DENIED_KEY);
      expect(result.content[0]!.text).toBe(t(TOOL_DENIED_KEY));
    }
  });

  it("whitelist-out project, personal task, and unknown ids share the same not-found code", async () => {
    const outOfScopeProject = await createTeamProject(
      { teamId: actorTeam.id, actorId: actor.id, name: "Off list" },
      db,
    );
    const outOfScopeTask = await createTeamTask(
      {
        teamId: actorTeam.id,
        projectId: outOfScopeProject.id,
        actorId: actor.id,
        title: "Off list task",
      },
      db,
    );
    await createTaskAttachment({
      actorId: actor.id,
      taskId: outOfScopeTask.id,
      file: { name: "a.txt", mimeType: "text/plain", size: 1, body: Buffer.from("x") },
      storage,
      client: db,
    });
    const personalTask = await createPersonalTask(actor.id, { title: "Private" }, db);
    const stranger = await createUser(db, "mcp21-stranger");
    const strangerTeam = await createTeam({ name: "Foreign Crew" }, stranger.id, db);
    const strangerProject = await createTeamProject(
      { teamId: strangerTeam.id, actorId: stranger.id, name: "Foreign" },
      db,
    );
    const strangerTask = await createTeamTask(
      {
        teamId: strangerTeam.id,
        projectId: strangerProject.id,
        actorId: stranger.id,
        title: "Foreign task",
      },
      db,
    );

    const { client } = await connectActor(
      apiKeyFor(actorTeam.id, { projectIds: [project.id] }),
    );
    const results = await Promise.all(
      [
        callTool(client, "get_task_files", { task_id: outOfScopeTask.id }),
        callTool(client, "get_task_files", { task_id: personalTask.id }),
        callTool(client, "get_task_files", { task_id: strangerTask.id }),
        callTool(client, "get_task_files", { task_id: crypto.randomUUID() }),
        callTool(client, "read_task_file", {
          task_id: outOfScopeTask.id,
          file_id: crypto.randomUUID(),
        }),
      ],
    );

    for (const result of results) {
      expect(result.isError).toBe(true);
      expect(errorCode(result)).toBe(TASK_NOT_FOUND_KEY);
    }
  });

  it("get_project_files and read_project_file mirror the task tools with project URIs", async () => {
    const md = await createProjectAttachment({
      actorId: actor.id,
      projectId: project.id,
      file: {
        name: "readme.md",
        mimeType: "text/markdown",
        size: 6,
        body: Buffer.from("# docx"),
      },
      storage,
      client: db,
    });

    const { client } = await connectActor(apiKeyFor(actorTeam.id));

    const list = await callTool(client, "get_project_files", { project_id: project.id });
    expect(list.isError).toBeFalsy();
    const items = payload(list) as Array<Record<string, unknown>>;
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      id: md.id,
      file_name: "readme.md",
      mime_type: "text/markdown",
      size_bytes: 6,
      created_at: expect.any(String),
    });
    expect(items[0]!.resource_uri).toBe(projectResourceUri(project.id, md.id));

    const read = await callTool(client, "read_project_file", {
      project_id: project.id,
      file_id: md.id,
    });
    expect(read.isError).toBeFalsy();
    expect(payload(read)).toEqual({
      file_name: "readme.md",
      mime_type: "text/markdown",
      content: "# docx",
    });
  });

  it("project file tools answer personal projects and whitelist-out projects with projectNotFound", async () => {
    const personalProject = await createPersonalProject(actor.id, { name: "Private docs" }, db);
    await createProjectAttachment({
      actorId: actor.id,
      projectId: personalProject.id,
      file: { name: "p.txt", mimeType: "text/plain", size: 1, body: Buffer.from("x") },
      storage,
      client: db,
    });
    const otherProject = await createTeamProject(
      { teamId: actorTeam.id, actorId: actor.id, name: "Off list" },
      db,
    );

    const { client } = await connectActor(
      apiKeyFor(actorTeam.id, { projectIds: [project.id] }),
    );
    const results = await Promise.all([
      callTool(client, "get_project_files", { project_id: personalProject.id }),
      callTool(client, "get_project_files", { project_id: otherProject.id }),
      callTool(client, "read_project_file", {
        project_id: personalProject.id,
        file_id: crypto.randomUUID(),
      }),
      callTool(client, "read_project_file", {
        project_id: otherProject.id,
        file_id: crypto.randomUUID(),
      }),
      callTool(client, "get_project_files", { project_id: crypto.randomUUID() }),
    ]);

    for (const result of results) {
      expect(result.isError).toBe(true);
      expect(errorCode(result)).toBe(PROJECT_NOT_FOUND_KEY);
    }
  });
});
