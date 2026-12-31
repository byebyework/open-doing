import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { generateUid } from "../../lib/uid";
import type { DbClient } from "./client";
import {
  documentLinks,
  documentPins,
  documents,
  projects,
  tasks,
  users,
  workspaces,
} from "./schema";
import { closeTestDb, setupTestDb } from "./testing";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[schema-documents.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL 执行。",
  );
}

let db: DbClient;

beforeEach(async () => {
  db = await setupTestDb();
});

afterAll(async () => {
  await closeTestDb();
});

async function createUser(): Promise<string> {
  const id = crypto.randomUUID();
  const username = `u-${id.slice(0, 8)}`;
  await db.insert(users).values({
    id,
    uid: generateUid(),
    username,
    name: `nick-${username}`,
    email: `${id}@test.local`,
    displayUsername: username,
  });
  return id;
}

async function createWorkspace(ownerId: string): Promise<string> {
  const id = crypto.randomUUID();
  await db.insert(workspaces).values({
    id,
    name: "文档测试工作空间",
    slug: `t-${id.slice(0, 8)}`,
    prefix: `W${id.replaceAll("-", "").slice(0, 4).toUpperCase()}`,
    joinCode: `jc-${id.slice(0, 8)}`,
    ownerId,
  });
  return id;
}

async function createProject(input: {
  workspaceId: string;
}): Promise<string> {
  const id = crypto.randomUUID();
  await db.insert(projects).values({
    id,
    workspaceId: input.workspaceId,
    name: "文档测试项目",
    slug: `p-${id.slice(0, 8)}`,
  });
  return id;
}

async function createTask(
  projectId: string,
  workspaceId: string,
  createdById: string,
): Promise<string> {
  const id = crypto.randomUUID();
  await db.insert(tasks).values({
    id,
    workspaceId,
    number: nextTaskNumber(),
    projectId,
    title: "文档测试任务",
    createdById,
    assigneeId: createdById,
  });
  return id;
}

async function insertDocument(values: {
  workspaceId?: string | null;
  ownerId?: string | null;
  locationType?: "private" | "workspace" | "project";
  locationProjectId?: string | null;
  title?: string;
  content?: string;
  createdById: string;
}): Promise<void> {
  await db.insert(documents).values({
    workspaceId: values.workspaceId ?? null,
    ownerId: values.ownerId ?? null,
    locationType: values.locationType ?? "private",
    locationProjectId: values.locationProjectId ?? null,
    title: values.title ?? "",
    content: values.content ?? "# hello",
    createdById: values.createdById,
  });
}

describe.skipIf(!hasTestDatabase)("documents 表约束", () => {
  it("三种 location 插入成功：private / workspace / project", async () => {
    const author = await createUser();
    const workspace = await createWorkspace(author);
    const workspaceProject = await createProject({ workspaceId: workspace });

    await insertDocument({ ownerId: author, createdById: author, title: "" });
    await insertDocument({
      workspaceId: workspace,
      locationType: "workspace",
      createdById: author,
    });
    await insertDocument({
      workspaceId: workspace,
      locationType: "project",
      locationProjectId: workspaceProject,
      createdById: author,
    });

    const rows = await db.select().from(documents);
    expect(rows).toHaveLength(3);
    expect(rows.map((row) => row.locationType).sort()).toEqual([
      "private",
      "project",
      "workspace",
    ]);
    for (const row of rows) {
      expect(row.createdAt).toBeInstanceOf(Date);
      expect(row.updatedAt).toBeInstanceOf(Date);
    }
  });

  it("documents_location_check：private 须有 owner，workspace 不得有 owner", async () => {
    const author = await createUser();
    const workspace = await createWorkspace(author);

    await expect(insertDocument({ createdById: author })).rejects.toThrow();
    await expect(
      insertDocument({
        workspaceId: workspace,
        ownerId: author,
        locationType: "workspace",
        createdById: author,
      }),
    ).rejects.toThrow();
  });

  it("documents_location_project_check：project 归属与 location_project_id 必须成对", async () => {
    const author = await createUser();
    const workspace = await createWorkspace(author);
    const workspaceProject = await createProject({ workspaceId: workspace });

    await expect(
      insertDocument({
        workspaceId: workspace,
        locationType: "project",
        createdById: author,
      }),
    ).rejects.toThrow();
    await expect(
      insertDocument({
        workspaceId: workspace,
        locationProjectId: workspaceProject,
        createdById: author,
      }),
    ).rejects.toThrow();
  });

  it("document_links 挂靠成功；删 project/task 级联清 links", async () => {
    const author = await createUser();
    const workspace = await createWorkspace(author);
    const workspaceProject = await createProject({ workspaceId: workspace });
    const task = await createTask(workspaceProject, workspace, author);
    await insertDocument({
      workspaceId: workspace,
      locationType: "workspace",
      createdById: author,
    });
    const [doc] = await db.select().from(documents);

    await db.insert(documentLinks).values([
      { documentId: doc.id, projectId: workspaceProject },
      { documentId: doc.id, taskId: task },
    ]);
    expect(await db.select().from(documentLinks)).toHaveLength(2);

    await db.delete(tasks).where(eq(tasks.id, task));
    const afterTaskDelete = await db.select().from(documentLinks);
    expect(afterTaskDelete).toHaveLength(1);
    expect(afterTaskDelete[0]!.projectId).toBe(workspaceProject);

    await db.delete(projects).where(eq(projects.id, workspaceProject));
    expect(await db.select().from(documentLinks)).toHaveLength(0);
  });

  it("document_links_target_check：project_id 与 task_id 必须恰好其一", async () => {
    const author = await createUser();
    const workspace = await createWorkspace(author);
    const workspaceProject = await createProject({ workspaceId: workspace });
    const task = await createTask(workspaceProject, workspace, author);
    await insertDocument({
      workspaceId: workspace,
      locationType: "workspace",
      createdById: author,
    });
    const [doc] = await db.select().from(documents);

    await expect(
      db.insert(documentLinks).values({ documentId: doc.id }),
    ).rejects.toThrow();
    await expect(
      db
        .insert(documentLinks)
        .values({ documentId: doc.id, projectId: workspaceProject, taskId: task }),
    ).rejects.toThrow();
  });

  it("部分唯一索引：同一文档重复挂同一 project/task 被拒绝；删 document 级联清 links", async () => {
    const author = await createUser();
    const workspace = await createWorkspace(author);
    const workspaceProject = await createProject({ workspaceId: workspace });
    await insertDocument({
      workspaceId: workspace,
      locationType: "workspace",
      createdById: author,
    });
    const [doc] = await db.select().from(documents);

    await db
      .insert(documentLinks)
      .values({ documentId: doc.id, projectId: workspaceProject });
    await expect(
      db
        .insert(documentLinks)
        .values({ documentId: doc.id, projectId: workspaceProject }),
    ).rejects.toThrow();

    await db.delete(documents).where(eq(documents.id, doc.id));
    expect(await db.select().from(documentLinks)).toHaveLength(0);
  });

  it("document_pins 唯一约束生效；删 document / 删 user 均级联清 pin", async () => {
    const author = await createUser();
    const pinner = await createUser();
    await insertDocument({ ownerId: author, createdById: author });
    const [doc] = await db.select().from(documents);

    await db.insert(documentPins).values({ userId: pinner, documentId: doc.id });
    await expect(
      db.insert(documentPins).values({ userId: pinner, documentId: doc.id }),
    ).rejects.toThrow();

    await db.delete(documents).where(eq(documents.id, doc.id));
    expect(await db.select().from(documentPins)).toHaveLength(0);

    await insertDocument({ ownerId: author, createdById: author });
    const [docAgain] = await db.select().from(documents);
    await db.insert(documentPins).values({ userId: pinner, documentId: docAgain.id });
    await db.delete(users).where(eq(users.id, pinner));
    expect(await db.select().from(documentPins)).toHaveLength(0);
  });
});

let testTaskNumberSeq = 1000;
function nextTaskNumber(): number {
  testTaskNumberSeq += 1;
  return testTaskNumberSeq;
}
