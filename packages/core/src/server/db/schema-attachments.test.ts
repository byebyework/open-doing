import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { generateUid } from "../../lib/uid";
import type { DbClient } from "./client";
import { attachments, projects, tasks, users } from "./schema";
import { closeTestDb, setupTestDb } from "./testing";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[schema-attachments.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL 执行。",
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

async function createPersonalProject(ownerId: string): Promise<string> {
  const id = crypto.randomUUID();
  await db.insert(projects).values({
    id,
    ownerId,
    name: "附件测试项目",
    slug: `p-${id.slice(0, 8)}`,
  });
  return id;
}

async function createTask(
  projectId: string,
  createdById: string,
): Promise<string> {
  const id = crypto.randomUUID();
  await db.insert(tasks).values({
    id,
    projectId,
    spaceType: "personal",
    title: "附件测试任务",
    createdById,
    assigneeId: createdById,
  });
  return id;
}

async function insertAttachment(values: {
  projectId?: string | null;
  taskId?: string | null;
  uploaderId: string;
  objectKey: string;
}): Promise<void> {
  await db.insert(attachments).values({
    projectId: values.projectId ?? null,
    taskId: values.taskId ?? null,
    uploaderId: values.uploaderId,
    fileName: "设计稿.png",
    objectKey: values.objectKey,
    mimeType: "image/png",
    sizeBytes: 2048,
  });
}

describe.skipIf(!hasTestDatabase)("attachments 表约束", () => {
  it("插入 task 挂靠附件成功", async () => {
    const userId = await createUser();
    const projectId = await createPersonalProject(userId);
    const taskId = await createTask(projectId, userId);

    await insertAttachment({ taskId, uploaderId: userId, objectKey: "od/task/a.png" });

    const rows = await db
      .select()
      .from(attachments)
      .where(eq(attachments.taskId, taskId));
    expect(rows).toHaveLength(1);
    const row = rows[0];
    expect(row.projectId).toBeNull();
    expect(row.taskId).toBe(taskId);
    expect(row.uploaderId).toBe(userId);
    expect(row.fileName).toBe("设计稿.png");
    expect(row.objectKey).toBe("od/task/a.png");
    expect(row.mimeType).toBe("image/png");
    expect(row.sizeBytes).toBe(2048);
    expect(row.createdAt).toBeInstanceOf(Date);
  });

  it("project_id 与 task_id 必须恰好其一", async () => {
    const userId = await createUser();
    const projectId = await createPersonalProject(userId);
    const taskId = await createTask(projectId, userId);

    await expect(
      insertAttachment({ uploaderId: userId, objectKey: "od/none.png" }),
    ).rejects.toThrow();

    await expect(
      insertAttachment({
        projectId,
        taskId,
        uploaderId: userId,
        objectKey: "od/both.png",
      }),
    ).rejects.toThrow();
  });

  it("删除 task 级联删除附件行", async () => {
    const userId = await createUser();
    const projectId = await createPersonalProject(userId);
    const taskId = await createTask(projectId, userId);
    await insertAttachment({ taskId, uploaderId: userId, objectKey: "od/task/b.png" });

    await db.delete(tasks).where(eq(tasks.id, taskId));

    const rows = await db.select().from(attachments);
    expect(rows).toHaveLength(0);
  });
});
