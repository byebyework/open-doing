import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { generateUid } from "@open-doing/core/lib/uid";
import type { DbClient } from "@open-doing/core/server/db/client";
import {
  projectTags,
  taskTags,
  users,
  workspaceMemberships,
} from "@open-doing/core/server/db/schema";
import { closeTestDb, setupTestDb } from "@open-doing/core/server/db/testing";
import { WorkspacePermissionError } from "@open-doing/core/features/workspaces/permissions";
import { createWorkspace } from "@open-doing/core/features/workspaces/service";
import { createProject } from "@open-doing/core/features/projects/service";
import { createTask } from "@open-doing/core/features/tasks/service";

import { TAGS_PER_SPACE_LIMIT } from "@open-doing/core/features/tags/constants";
import { createTag, deleteTag, listTags, updateTag } from "@open-doing/core/features/tags/service";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[tags/service.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL 执行 `pnpm test`。",
  );
}

/** 直插用户，避免每个用例都走 better-auth 密码哈希。 */
async function createUser(db: DbClient, username: string): Promise<{ id: string }> {
  const id = crypto.randomUUID();
  await db
    .insert(users)
    .values({ id, uid: generateUid(), username, name: username, email: `${id}@test.local`, displayUsername: username });
  return { id };
}

let workspaceSequence = 0;

async function setupWorkspace(db: DbClient): Promise<{
  owner: { id: string };
  workspace: { id: string; slug: string };
}> {
  workspaceSequence += 1;
  const owner = await createUser(db, `tag-owner-${workspaceSequence}`);
  const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: `Tag Squad ${workspaceSequence}` }, owner.id, db);
  return { owner, workspace };
}

/** 直插成员关系（owner 由 createWorkspace 自动建立，其他角色用本函数）。 */
async function addMember(
  db: DbClient,
  workspaceId: string,
  userId: string,
  role: "owner" | "admin" | "member" | "guest",
): Promise<void> {
  await db.insert(workspaceMemberships).values({ workspaceId, userId, role });
}

describe.skipIf(!hasTestDatabase)("标签池 service", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("owner 建标签并读取列表（含 usageCount）", async () => {
    const { owner, workspace } = await setupWorkspace(db);

    const tag = await createTag(
      { workspaceId: workspace.id, actorId: owner.id, name: "调研", color: "purple" },
      db,
    );
    expect(tag).toMatchObject({
      workspaceId: workspace.id,
      name: "调研",
      color: "purple",
    });

    const rows = await listTags({ workspaceId: workspace.id, viewerId: owner.id }, db);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ id: tag.id, usageCount: 0 });
  });

  it("改名 / 换色生效；名字未传保持不变", async () => {
    const { owner, workspace } = await setupWorkspace(db);
    const tag = await createTag(
      { workspaceId: workspace.id, actorId: owner.id, name: "Bug", color: "coral" },
      db,
    );

    const renamed = await updateTag(
      { workspaceId: workspace.id, actorId: owner.id, tagId: tag.id, name: "缺陷", color: "mint" },
      db,
    );
    expect(renamed).toMatchObject({ name: "缺陷", color: "mint" });

    const onlyColor = await updateTag(
      { workspaceId: workspace.id, actorId: owner.id, tagId: tag.id, color: "sky" },
      db,
    );
    expect(onlyColor).toMatchObject({ name: "缺陷", color: "sky" });
  });

  it("删除标签并级联清理 task_tags", async () => {
    const { owner, workspace } = await setupWorkspace(db);
    const tag = await createTag(
      { workspaceId: workspace.id, actorId: owner.id, name: "Frontend", color: "lavender" },
      db,
    );
    const project = await createProject(
      { workspaceId: workspace.id, actorId: owner.id, name: "Cascade Project" },
      db,
    );
    const task = await createTask(
      {
        workspaceId: workspace.id,
        actorId: owner.id,
        projectId: project.id,
        title: "Tagged task",
      },
      db,
    );
    await db.insert(taskTags).values({ taskId: task.id, tagId: tag.id });

    await deleteTag(
      { workspaceId: workspace.id, actorId: owner.id, tagId: tag.id },
      db,
    );

    const remaining = await db
      .select()
      .from(taskTags)
      .where(eq(taskTags.tagId, tag.id));
    expect(remaining).toHaveLength(0);
  });

  it("同工作空间同名被拒（tagNameDuplicate）；不同工作空间互不影响", async () => {
    const { owner, workspace } = await setupWorkspace(db);
    const otherOwner = await createUser(db, "tag-other-owner");
    const other = await createWorkspace({ prefix: nextTestPrefix(), name: `Other ${workspaceSequence}` }, otherOwner.id, db);
    await createTag(
      { workspaceId: workspace.id, actorId: owner.id, name: "调研", color: "purple" },
      db,
    );

    await expect(
      createTag({ workspaceId: workspace.id, actorId: owner.id, name: "调研", color: "mint" }, db),
    ).rejects.toMatchObject({ i18n: { key: "tagNameDuplicate" }, field: "name" });

    // 不同工作空间是不同池，同名合法。
    await expect(
      createTag({ workspaceId: other.id, actorId: otherOwner.id, name: "调研", color: "mint" }, db),
    ).resolves.toMatchObject({ workspaceId: other.id });
  });

  it("member 不能管理标签池（WorkspacePermissionError）", async () => {
    const { workspace } = await setupWorkspace(db);
    const member = await createUser(db, "tag-member");
    await addMember(db, workspace.id, member.id, "member");

    await expect(
      createTag(
        { workspaceId: workspace.id, actorId: member.id, name: "Hack", color: "purple" },
        db,
      ),
    ).rejects.toBeInstanceOf(WorkspacePermissionError);
  });

  it("标签数达到工作空间上限后拒绝新建（tagLimitReached）", async () => {
    const { owner, workspace } = await setupWorkspace(db);
    for (let i = 0; i < TAGS_PER_SPACE_LIMIT; i += 1) {
      await createTag(
        { workspaceId: workspace.id, actorId: owner.id, name: `tag-${i}`, color: "purple" },
        db,
      );
    }

    await expect(
      createTag(
        { workspaceId: workspace.id, actorId: owner.id, name: "over", color: "mint" },
        db,
      ),
    ).rejects.toMatchObject({ i18n: { key: "tagLimitReached" } });
  });

  it("guest 视角列表为空（无 workspace:manage_tags）", async () => {
    const { owner, workspace } = await setupWorkspace(db);
    const guest = await createUser(db, "tag-guest");
    await addMember(db, workspace.id, guest.id, "guest");
    await createTag(
      { workspaceId: workspace.id, actorId: owner.id, name: "OwnerOnly", color: "purple" },
      db,
    );

    await expect(
      createTag({ workspaceId: workspace.id, actorId: guest.id, name: "X", color: "mint" }, db),
    ).rejects.toBeInstanceOf(WorkspacePermissionError);
    expect(await listTags({ workspaceId: workspace.id, viewerId: guest.id }, db)).toHaveLength(0);
    expect(
      (await listTags({ workspaceId: workspace.id, viewerId: owner.id }, db)).length,
    ).toBeGreaterThan(0);
  });

  it("校验：空名 / 超长名 / 非法颜色 / 不存在的标签", async () => {
    const { owner, workspace } = await setupWorkspace(db);

    await expect(
      createTag({ workspaceId: workspace.id, actorId: owner.id, name: "   ", color: "mint" }, db),
    ).rejects.toMatchObject({ i18n: { key: "nameRequired" } });

    await expect(
      createTag(
        { workspaceId: workspace.id, actorId: owner.id, name: "x".repeat(21), color: "mint" },
        db,
      ),
    ).rejects.toMatchObject({ i18n: { key: "nameTooLong" }, field: "name" });

    await expect(
      createTag(
        { workspaceId: workspace.id, actorId: owner.id, name: "Ok", color: "blue" as never },
        db,
      ),
    ).rejects.toMatchObject({ i18n: { key: "colorInvalid" }, field: "color" });

    await expect(
      updateTag(
        { workspaceId: workspace.id, actorId: owner.id, tagId: crypto.randomUUID(), name: "Nope" },
        db,
      ),
    ).rejects.toMatchObject({ i18n: { key: "tagNotFound" } });
  });

  it("listTags 附使用计数（打过标的任务数）", async () => {
    const { owner, workspace } = await setupWorkspace(db);
    const tag = await createTag(
      { workspaceId: workspace.id, actorId: owner.id, name: "Used", color: "sky" },
      db,
    );
    const project = await createProject(
      { workspaceId: workspace.id, actorId: owner.id, name: "Usage Project" },
      db,
    );
    for (const title of ["T1", "T2"]) {
      const task = await createTask(
        { workspaceId: workspace.id, actorId: owner.id, projectId: project.id, title },
        db,
      );
      await db.insert(taskTags).values({ taskId: task.id, tagId: tag.id });
    }

    const rows = await listTags({ workspaceId: workspace.id, viewerId: owner.id }, db);
    expect(rows[0]).toMatchObject({ id: tag.id, usageCount: 2 });
  });
});

describe.skipIf(!hasTestDatabase)("标签类型与描述（T2）", () => {
  let db: DbClient;
  let seq = 0;

  beforeEach(async () => {
    db = await setupTestDb();
    seq = 0;
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("createTag 接受 type 与 description；默认 task", async () => {
    const owner = await createUser(db, `t2-owner-${(seq += 1)}`);
    const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: `T2Ws${seq}` }, owner.id, db);
    const taskTag = await createTag(
      { workspaceId: workspace.id, actorId: owner.id, name: "T", color: "purple" },
      db,
    );
    const projectTag = await createTag(
      {
        workspaceId: workspace.id,
        actorId: owner.id,
        name: "P",
        color: "mint",
        type: "project",
        description: "项目用",
      },
      db,
    );
    expect(taskTag).toMatchObject({ type: "task" });
    expect(projectTag).toMatchObject({ type: "project", description: "项目用" });
  });

  it("updateTag 不可改类型；description 可更新与清空", async () => {
    const owner = await createUser(db, `t2-upd-${(seq += 1)}`);
    const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: `T2Upd${seq}` }, owner.id, db);
    const tag = await createTag(
      {
        workspaceId: workspace.id,
        actorId: owner.id,
        name: "Keep",
        color: "purple",
        type: "task",
        description: "d1",
      },
      db,
    );
    const updated = await updateTag(
      {
        workspaceId: workspace.id,
        actorId: owner.id,
        tagId: tag.id,
        name: "Keep2",
        type: "project" as never,
        description: null,
      } as never,
      db,
    );
    expect(updated).toMatchObject({ type: "task", description: undefined });
  });

  it("description 超长被拒（descriptionTooLong）", async () => {
    const owner = await createUser(db, `t2-len-${(seq += 1)}`);
    const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: `T2Len${seq}` }, owner.id, db);
    await expect(
      createTag(
        {
          workspaceId: workspace.id,
          actorId: owner.id,
          name: "X",
          color: "mint",
          description: "a".repeat(101),
        },
        db,
      ),
    ).rejects.toMatchObject({ i18n: { key: "descriptionTooLong" }, field: "description" });
  });

  it("双口径计数：任务标签计 task_tags，项目标签计 project_tags", async () => {
    seq += 1;
    const owner = await createUser(db, `t2-cnt-${seq}`);
    const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: `T2Cnt${seq}` }, owner.id, db);
    const project = await createProject(
      { workspaceId: workspace.id, actorId: owner.id, name: `T2Proj${seq}` },
      db,
    );
    const taskTag = await createTag(
      { workspaceId: workspace.id, actorId: owner.id, name: "TT", color: "purple" },
      db,
    );
    const projectTag = await createTag(
      { workspaceId: workspace.id, actorId: owner.id, name: "PP", color: "mint", type: "project" },
      db,
    );
    const task = await createTask(
      { workspaceId: workspace.id, actorId: owner.id, projectId: project.id, title: "t" },
      db,
    );
    await db.insert(taskTags).values({ taskId: task.id, tagId: taskTag.id });
    await db.insert(projectTags).values({ projectId: project.id, tagId: projectTag.id });

    const rows = await listTags({ workspaceId: workspace.id, viewerId: owner.id }, db);
    const tt = rows.find((r) => r.name === "TT");
    const pp = rows.find((r) => r.name === "PP");
    expect(tt).toMatchObject({ usageCount: 1 });
    expect(pp).toMatchObject({ usageCount: 1 });
  });
});

describe.skipIf(!hasTestDatabase)("编辑推进 updatedAt（终审）", () => {
  let db: DbClient;
  let seq = 0;

  beforeEach(async () => {
    db = await setupTestDb();
    seq = 0;
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("改名后 updatedAt 晚于 createdAt", async () => {
    const owner = await createUser(db, `t-edit-${(seq += 1)}`);
    const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: `TEdit${seq}` }, owner.id, db);
    const tag = await createTag(
      { workspaceId: workspace.id, actorId: owner.id, name: "EditMe", color: "purple" },
      db,
    );
    const updated = await updateTag(
      { workspaceId: workspace.id, actorId: owner.id, tagId: tag.id, name: "Edited", color: "mint" },
      db,
    );
    expect(new Date(updated.updatedAt).getTime()).toBeGreaterThan(
      new Date(updated.createdAt).getTime(),
    );
  });
});

let testPrefixSeq = 0;
function nextTestPrefix(): string {
  testPrefixSeq += 1;
  return `P${testPrefixSeq.toString(36).toUpperCase().padStart(2, "0")}`;
}
