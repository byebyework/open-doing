import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { generateUid } from "../../lib/uid";
import type { DbClient } from "../../server/db/client";
import { tags, users, workspaceMemberships } from "../../server/db/schema";
import { closeTestDb, setupTestDb } from "../../server/db/testing";
import { WorkspacePermissionError } from "../workspaces/permissions";
import { createWorkspace } from "../workspaces/service";

import {
  assertTagsBelongToSpace,
  createTag,
  deleteTag,
  deleteTags,
  getTagsByIds,
  listTags,
  updateTag,
} from "./service";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[tags/service.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。",
  );
}

let sequence = 0;

function uniqueName(prefix: string): string {
  sequence += 1;
  return `${prefix}-${sequence}`;
}

async function insertUser(db: DbClient, username: string): Promise<{ id: string }> {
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

async function setupWorkspace(db: DbClient): Promise<{
  owner: { id: string };
  workspace: { id: string; slug: string };
}> {
  sequence += 1;
  const owner = await insertUser(db, `tagowner-${sequence}`);
  const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: `Tag Space ${sequence}` }, owner.id, db);
  return { owner, workspace };
}

async function addMember(
  db: DbClient,
  workspaceId: string,
  userId: string,
  role: "admin" | "member" | "guest",
): Promise<void> {
  await db.insert(workspaceMemberships).values({ workspaceId, userId, role });
}

describe.skipIf(!hasTestDatabase)("标签 service（批量删除）", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("deleteTags：作用域内批量删除，返回计数", async () => {
    const { owner, workspace } = await setupWorkspace(db);
    const t1 = await createTag(
      { workspaceId: workspace.id, actorId: owner.id, name: uniqueName("标签A"), color: "purple" },
      db,
    );
    const t2 = await createTag(
      { workspaceId: workspace.id, actorId: owner.id, name: uniqueName("标签B"), color: "purple" },
      db,
    );
    await createTag(
      { workspaceId: workspace.id, actorId: owner.id, name: uniqueName("保留"), color: "purple" },
      db,
    );

    const count = await deleteTags({ ids: [t1.id, t2.id], workspaceId: workspace.id, actorId: owner.id }, db);
    expect(count).toBe(2);

    const rows = await db.select().from(tags).where(eq(tags.workspaceId, workspace.id));
    expect(rows.length).toBe(1);
  });

  it("deleteTags：含作用域外 id 时整体抛错（all-or-nothing）", async () => {
    const first = await setupWorkspace(db);
    const second = await setupWorkspace(db);
    const mine = await createTag(
      { workspaceId: first.workspace.id, actorId: first.owner.id, name: uniqueName("我的"), color: "purple" },
      db,
    );
    const foreign = await createTag(
      { workspaceId: second.workspace.id, actorId: second.owner.id, name: uniqueName("别人的"), color: "purple" },
      db,
    );

    await expect(
      deleteTags({ ids: [mine.id, foreign.id], workspaceId: first.workspace.id, actorId: first.owner.id }, db),
    ).rejects.toThrow();

    const mineRows = await db
      .select()
      .from(tags)
      .where(and(eq(tags.id, mine.id), eq(tags.workspaceId, first.workspace.id)));
    expect(mineRows.length).toBe(1);
  });

  it("deleteTag（单条）与 deleteTags 语义一致：作用域外拒绝", async () => {
    const first = await setupWorkspace(db);
    const second = await setupWorkspace(db);
    const foreign = await createTag(
      { workspaceId: second.workspace.id, actorId: second.owner.id, name: uniqueName("外部"), color: "purple" },
      db,
    );

    await expect(
      deleteTag({ workspaceId: first.workspace.id, actorId: first.owner.id, tagId: foreign.id }, db),
    ).rejects.toThrow();
  });
});

describe.skipIf(!hasTestDatabase)("标签 service（工作空间权限与可见性）", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("admin 可管理标签；member 与 guest 被拒（workspace:manage_tags）", async () => {
    const { owner, workspace } = await setupWorkspace(db);
    const admin = await insertUser(db, uniqueName("tagadmin"));
    const member = await insertUser(db, uniqueName("tagmember"));
    const guest = await insertUser(db, uniqueName("tagguest"));
    await addMember(db, workspace.id, admin.id, "admin");
    await addMember(db, workspace.id, member.id, "member");
    await addMember(db, workspace.id, guest.id, "guest");

    const created = await createTag(
      { workspaceId: workspace.id, actorId: admin.id, name: uniqueName("管理"), color: "mint" },
      db,
    );
    expect(created.workspaceId).toBe(workspace.id);

    await expect(
      createTag(
        { workspaceId: workspace.id, actorId: member.id, name: uniqueName("越权"), color: "mint" },
        db,
      ),
    ).rejects.toBeInstanceOf(WorkspacePermissionError);

    await expect(
      updateTag(
        { workspaceId: workspace.id, actorId: member.id, tagId: created.id, name: uniqueName("改名") },
        db,
      ),
    ).rejects.toBeInstanceOf(WorkspacePermissionError);

    await expect(
      deleteTag({ workspaceId: workspace.id, actorId: member.id, tagId: created.id }, db),
    ).rejects.toBeInstanceOf(WorkspacePermissionError);

    await expect(
      deleteTags({ ids: [created.id], workspaceId: workspace.id, actorId: guest.id }, db),
    ).rejects.toBeInstanceOf(WorkspacePermissionError);

    await expect(
      createTag(
        { workspaceId: workspace.id, actorId: crypto.randomUUID(), name: uniqueName("外人"), color: "sky" },
        db,
      ),
    ).rejects.toBeInstanceOf(WorkspacePermissionError);
  });

  it("listTags：成员可见；guest 与非成员返回空数组", async () => {
    const { owner, workspace } = await setupWorkspace(db);
    const member = await insertUser(db, uniqueName("listmember"));
    const guest = await insertUser(db, uniqueName("listguest"));
    const outsider = await insertUser(db, uniqueName("listoutsider"));
    await addMember(db, workspace.id, member.id, "member");
    await addMember(db, workspace.id, guest.id, "guest");

    await createTag(
      { workspaceId: workspace.id, actorId: owner.id, name: uniqueName("可见"), color: "purple" },
      db,
    );

    expect(await listTags({ workspaceId: workspace.id, viewerId: owner.id }, db)).toHaveLength(1);
    expect(await listTags({ workspaceId: workspace.id, viewerId: member.id }, db)).toHaveLength(1);
    expect(await listTags({ workspaceId: workspace.id, viewerId: guest.id }, db)).toEqual([]);
    expect(await listTags({ workspaceId: workspace.id, viewerId: outsider.id }, db)).toEqual([]);
  });

  it("标签名在工作空间内唯一，跨工作空间互不冲突", async () => {
    const first = await setupWorkspace(db);
    const second = await setupWorkspace(db);
    const name = uniqueName("同名");

    await createTag(
      { workspaceId: first.workspace.id, actorId: first.owner.id, name, color: "purple" },
      db,
    );
    await expect(
      createTag(
        { workspaceId: first.workspace.id, actorId: first.owner.id, name, color: "sky" },
        db,
      ),
    ).rejects.toMatchObject({ i18n: { key: "tagNameDuplicate" } });

    await expect(
      createTag(
        { workspaceId: second.workspace.id, actorId: second.owner.id, name, color: "sky" },
        db,
      ),
    ).resolves.toMatchObject({ workspaceId: second.workspace.id, name });
  });

  it("assertTagsBelongToSpace：跨工作空间标签被拒", async () => {
    const first = await setupWorkspace(db);
    const second = await setupWorkspace(db);
    const foreign = await createTag(
      { workspaceId: second.workspace.id, actorId: second.owner.id, name: uniqueName("外部"), color: "purple" },
      db,
    );
    const [tag] = await getTagsByIds([foreign.id], db);

    expect(() => assertTagsBelongToSpace([tag!], { workspaceId: first.workspace.id })).toThrow(
      expect.objectContaining({ field: "tags", i18n: { key: "tagInvalidForSpace" } }),
    );
    expect(() => assertTagsBelongToSpace([tag!], { workspaceId: second.workspace.id })).not.toThrow();
  });
});

let testPrefixSeq = 0;
function nextTestPrefix(): string {
  testPrefixSeq += 1;
  return `P${testPrefixSeq.toString(36).toUpperCase().padStart(2, "0")}`;
}
