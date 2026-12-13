import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import type { DbClient } from "../../server/db/client";
import { closeTestDb, setupTestDb } from "../../server/db/testing";
import { generateUid } from "../../lib/uid";
import { createTag, deleteTag, deleteTags } from "./service";
import { tags, users } from "../../server/db/schema";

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

/** 直插真实用户（tags.owner_id 有 FK 指向 users）。 */
async function insertUser(db: DbClient, username: string): Promise<string> {
  const id = crypto.randomUUID();
  await db.insert(users).values({
    id,
    uid: generateUid(),
    username,
    name: username,
    email: `${id}@test.local`,
    displayUsername: username,
  });
  return id;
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
    const ownerId = await insertUser(db, uniqueName("tagowner"));
    const t1 = await createTag({ ownerId, name: uniqueName("标签A"), color: "purple" }, db);
    const t2 = await createTag({ ownerId, name: uniqueName("标签B"), color: "purple" }, db);
    await createTag({ ownerId, name: uniqueName("保留"), color: "purple" }, db);

    const count = await deleteTags({ ids: [t1.id, t2.id], ownerId }, db);
    expect(count).toBe(2);

    const rows = await db.select().from(tags).where(eq(tags.ownerId, ownerId));
    expect(rows.length).toBe(1);
  });

  it("deleteTags：含作用域外 id 时整体抛错（all-or-nothing）", async () => {
    const ownerId = await insertUser(db, uniqueName("tagowner"));
    const otherOwner = await insertUser(db, uniqueName("tagother"));
    const mine = await createTag({ ownerId, name: uniqueName("我的"), color: "purple" }, db);
    const foreign = await createTag({ ownerId: otherOwner, name: uniqueName("别人的"), color: "purple" }, db);

    await expect(
      deleteTags({ ids: [mine.id, foreign.id], ownerId }, db),
    ).rejects.toThrow();

    const mineRows = await db
      .select()
      .from(tags)
      .where(and(eq(tags.id, mine.id), eq(tags.ownerId, ownerId)));
    expect(mineRows.length).toBe(1);
  });

  it("deleteTag（单条）与 deleteTags 语义一致：作用域外拒绝", async () => {
    const ownerId = await insertUser(db, uniqueName("tagowner"));
    const foreignOwner = await insertUser(db, uniqueName("tagforeign"));
    const foreign = await createTag({ ownerId: foreignOwner, name: uniqueName("外部"), color: "purple" }, db);

    await expect(
      deleteTag({ ownerId, actorId: ownerId, tagId: foreign.id }, db),
    ).rejects.toThrow();
  });
});
