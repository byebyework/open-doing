import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  // WHY: the core db singleton binds DATABASE_URL at import time; repoint it at
  // the test database before server.ts loads, so handlers never read
  // development data (same pattern as tools-files.test.ts).
  if (process.env.TEST_DATABASE_URL) {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  }
});

import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import {
  createProjectAttachment,
  createTaskAttachment,
} from "@open-doing/core/features/attachments/service";
import type { AttachmentStorage } from "@open-doing/core/features/attachments/storage";
import type { ResolvedApiKey } from "@open-doing/core/features/mcp/api-keys";
import { createPersonalProject } from "@open-doing/core/features/personal/projects/service";
import { createTeamProject } from "@open-doing/core/features/projects/service";
import { createTeamTask } from "@open-doing/core/features/tasks/service";
import { createTeam } from "@open-doing/core/features/teams/service";
import { generateUid } from "@open-doing/core/lib/uid";
import type { DbClient } from "@open-doing/core/server/db/client";
import { users } from "@open-doing/core/server/db/schema";
import { closeTestDb, setupTestDb } from "@open-doing/core/server/db/testing";

import { memoryStorage } from "./memory-storage";
import { createMcpServer } from "./server";
import {
  PROJECT_ATTACHMENT_URI_TEMPLATE,
  TASK_ATTACHMENT_URI_TEMPLATE,
} from "./resources";
import { getVisibleProjectFiles, getVisibleTaskFiles } from "./tools-files";
import type { LocalizedUser } from "./i18n";

async function getTaskFilesError(
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
  taskId: string,
): Promise<unknown> {
  try {
    await getVisibleTaskFiles(user, apiKey, taskId);
  } catch (error) {
    return error;
  }
  throw new Error("expected getVisibleTaskFiles to reject");
}

async function getProjectFilesError(
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
  projectId: string,
): Promise<unknown> {
  try {
    await getVisibleProjectFiles(user, apiKey, projectId);
  } catch (error) {
    return error;
  }
  throw new Error("expected getVisibleProjectFiles to reject");
}

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[mcp/resources.test] TEST_DATABASE_URL not set; database-backed cases skipped. Run `docker compose up -d --wait`, source apps/web/.env.local, then `pnpm test`.",
  );
}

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
    uid: "doing_mcp22",
    username: "mcp22-actor",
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
    tools: [...LEGACY_TOOLS, "read_task_file", "read_project_file"],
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

function taskResourceUri(taskId: string, fileId: string): string {
  return `od://tasks/${taskId}/attachments/${fileId}`;
}

function projectResourceUri(projectId: string, fileId: string): string {
  return `od://projects/${projectId}/attachments/${fileId}`;
}

interface ResourceContent {
  uri: string;
  mimeType?: string;
  text?: string;
  blob?: string;
}

describe.skipIf(!hasTestDatabase)("mcp attachment resources", () => {
  let db: DbClient;
  let actor: { id: string };
  let actorTeam: { id: string; slug: string };
  let project: { id: string };
  let task: { id: string };
  let taskFile: { id: string };
  let projectFile: { id: string };
  let storage: AttachmentStorage;
  const opened: ConnectedClient[] = [];

  beforeEach(async () => {
    db = await setupTestDb();
    actor = await createUser(db, "mcp22-actor");
    actorTeam = await createTeam({ name: "MCP22 Fixtures" }, actor.id, db);
    project = await createTeamProject(
      { teamId: actorTeam.id, actorId: actor.id, name: "Docs" },
      db,
    );
    task = await createTeamTask(
      { teamId: actorTeam.id, projectId: project.id, actorId: actor.id, title: "Collect files" },
      db,
    );
    storage = memoryStorage();
    taskFile = await createTaskAttachment({
      actorId: actor.id,
      taskId: task.id,
      file: { name: "notes.txt", mimeType: "text/plain", size: 13, body: Buffer.from("meeting notes") },
      storage,
      client: db,
    });
    projectFile = await createProjectAttachment({
      actorId: actor.id,
      projectId: project.id,
      file: { name: "readme.md", mimeType: "text/markdown", size: 6, body: Buffer.from("# docx") },
      storage,
      client: db,
    });
  });

  afterAll(async () => {
    await Promise.all(opened.splice(0).map((connection) => connection.close()));
    await closeTestDb();
  });

  async function connectActor(apiKey: ResolvedApiKey): Promise<ConnectedClient> {
    const connection = await connect(localizedUser(actor.id), apiKey, storage);
    opened.push(connection);
    return connection;
  }

  async function readResource(
    client: Client,
    uri: string,
  ): Promise<{ contents: ResourceContent[] }> {
    return (await client.readResource({ uri })) as unknown as { contents: ResourceContent[] };
  }

  async function readResourceError(client: Client, uri: string): Promise<Error & { code?: number }> {
    try {
      await client.readResource({ uri });
    } catch (error) {
      return error as Error & { code?: number };
    }
    throw new Error(`expected readResource to reject for ${uri}`);
  }

  it("resources/list enumerates in-bounds attachments and hides out-of-bounds ones", async () => {
    const outProject = await createTeamProject(
      { teamId: actorTeam.id, actorId: actor.id, name: "Off list" },
      db,
    );
    const outTask = await createTeamTask(
      { teamId: actorTeam.id, projectId: outProject.id, actorId: actor.id, title: "Off list" },
      db,
    );
    const outTaskFile = await createTaskAttachment({
      actorId: actor.id,
      taskId: outTask.id,
      file: { name: "out.txt", mimeType: "text/plain", size: 1, body: Buffer.from("x") },
      storage: memoryStorage(),
      client: db,
    });
    const personalProject = await createPersonalProject(actor.id, { name: "Private" }, db);
    const personalFile = await createProjectAttachment({
      actorId: actor.id,
      projectId: personalProject.id,
      file: { name: "p.txt", mimeType: "text/plain", size: 1, body: Buffer.from("x") },
      storage: memoryStorage(),
      client: db,
    });
    const stranger = await createUser(db, "mcp22-stranger");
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
    const strangerFile = await createTaskAttachment({
      actorId: stranger.id,
      taskId: strangerTask.id,
      file: { name: "s.txt", mimeType: "text/plain", size: 1, body: Buffer.from("x") },
      storage: memoryStorage(),
      client: db,
    });

    const { client } = await connectActor(
      apiKeyFor(actorTeam.id, { projectIds: [project.id] }),
    );
    const { resources } = await client.listResources();
    const uris = resources.map((resource) => resource.uri);

    expect(uris).toContain(taskResourceUri(task.id, taskFile.id));
    expect(uris).toContain(projectResourceUri(project.id, projectFile.id));
    expect(uris).not.toContain(taskResourceUri(outTask.id, outTaskFile.id));
    expect(uris).not.toContain(projectResourceUri(personalProject.id, personalFile.id));
    expect(uris).not.toContain(taskResourceUri(strangerTask.id, strangerFile.id));
  });

  it("resources/list answers keys without the read grants with an empty result, not an error", async () => {
    const { client } = await connectActor(
      apiKeyFor(actorTeam.id, { tools: [...LEGACY_TOOLS] }),
    );

    const { resources } = await client.listResources();
    expect(resources).toEqual([]);
  });

  it("resources/read returns text content for a granted in-scope URI", async () => {
    const { client } = await connectActor(apiKeyFor(actorTeam.id));

    const taskRead = await readResource(client, taskResourceUri(task.id, taskFile.id));
    expect(taskRead.contents).toHaveLength(1);
    expect(taskRead.contents[0]).toMatchObject({
      uri: taskResourceUri(task.id, taskFile.id),
      mimeType: "text/plain",
      text: "meeting notes",
    });

    const projectRead = await readResource(client, projectResourceUri(project.id, projectFile.id));
    expect(projectRead.contents).toHaveLength(1);
    expect(projectRead.contents[0]).toMatchObject({
      uri: projectResourceUri(project.id, projectFile.id),
      mimeType: "text/markdown",
      text: "# docx",
    });
  });

  it("resource templates use the contract URI shapes", () => {
    expect(TASK_ATTACHMENT_URI_TEMPLATE).toBe("od://tasks/{taskId}/attachments/{fileId}");
    expect(PROJECT_ATTACHMENT_URI_TEMPLATE).toBe("od://projects/{projectId}/attachments/{fileId}");
  });

  it("unread tokens, whitelist-out URIs, and unknown ids share the same not-found error", async () => {
    const denied = await connectActor(
      apiKeyFor(actorTeam.id, { tools: [...LEGACY_TOOLS] }),
    );
    const granted = await connectActor(
      apiKeyFor(actorTeam.id, { projectIds: [project.id] }),
    );

    const unreadUri = taskResourceUri(task.id, taskFile.id);
    const outProject = await createTeamProject(
      { teamId: actorTeam.id, actorId: actor.id, name: "Off list" },
      db,
    );
    const outTask = await createTeamTask(
      { teamId: actorTeam.id, projectId: outProject.id, actorId: actor.id, title: "Off list" },
      db,
    );
    const outTaskFile = await createTaskAttachment({
      actorId: actor.id,
      taskId: outTask.id,
      file: { name: "out.txt", mimeType: "text/plain", size: 1, body: Buffer.from("x") },
      storage: memoryStorage(),
      client: db,
    });
    const outUri = taskResourceUri(outTask.id, outTaskFile.id);
    const unknownUri = taskResourceUri(task.id, crypto.randomUUID());
    const unreadProjectUri = projectResourceUri(project.id, projectFile.id);
    const outProjectUri = projectResourceUri(outProject.id, crypto.randomUUID());
    const unknownProjectUri = projectResourceUri(project.id, crypto.randomUUID());

    const [deniedTask, deniedProject] = await Promise.all([
      readResourceError(denied.client, unreadUri),
      readResourceError(denied.client, unreadProjectUri),
    ]);
    const [outOfScope, unknown, outOfScopeProject, unknownProject] = await Promise.all([
      readResourceError(granted.client, outUri),
      readResourceError(granted.client, unknownUri),
      readResourceError(granted.client, outProjectUri),
      readResourceError(granted.client, unknownProjectUri),
    ]);

    // WHY: 反预言断言——六条拒绝同码 -32602、同形「Resource <uri> not found」
    // （URI 是调用方自带的，回显不算泄露），且 message 不带任何权限线索。
    for (const [error, uri] of [
      [deniedTask, unreadUri],
      [deniedProject, unreadProjectUri],
      [outOfScope, outUri],
      [unknown, unknownUri],
      [outOfScopeProject, outProjectUri],
      [unknownProject, unknownProjectUri],
    ] as const) {
      expect(error.code).toBe(-32602);
      expect(error.message).toContain(`Resource ${uri} not found`);
      expect(error.message).not.toMatch(/denied|forbidden|permission|whitelist/i);
    }
    await Promise.all([denied.close(), granted.close()]);
  });

  it("bounds helpers still throw the keyed not-found errors for the tools layer", async () => {
    const user = localizedUser(actor.id);
    const stranger = await createUser(db, "mcp22-stranger");
    const strangerTeam = await createTeam({ name: "Foreign Crew 2" }, stranger.id, db);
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
    const apiKey = apiKeyFor(actorTeam.id);

    const taskError = await getTaskFilesError(user, apiKey, strangerTask.id);
    expect((taskError as { i18n?: { key: string } }).i18n?.key).toBe("tasks.taskNotFound");
    const projectError = await getProjectFilesError(user, apiKey, strangerProject.id);
    expect((projectError as { i18n?: { key: string } }).i18n?.key).toBe(
      "projects.projectNotFound",
    );
  });
});
