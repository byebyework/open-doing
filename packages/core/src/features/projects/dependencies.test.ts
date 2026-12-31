import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { generateUid } from "../../lib/uid";
import type { DbClient } from "../../server/db/client";
import {
  projectActivities,
  projectDependencies,
  projects,
  users,
  workspaceGuestProjects,
  workspaceMemberships,
} from "../../server/db/schema";
import { closeTestDb, setupTestDb } from "../../server/db/testing";
import { WorkspacePermissionError } from "../workspaces/permissions";
import { createWorkspace } from "../workspaces/service";

import { addProjectDependency as addProjectDependencyForWorkspace, createProject } from "./service";
import {
  addProjectDependency,
  listProjectDependencies,
  removeProjectDependency,
  syncProjectDependencies,
} from "./dependencies";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[projects/dependencies.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL 执行 `pnpm test`。",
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

/** 同一用例内多次建团队时用户名需唯一，用递增序号兜底。 */
let workspaceSequence = 0;

/** 建工作空间并返回 owner 与工作空间。 */
async function setupWorkspace(db: DbClient): Promise<{
  owner: { id: string };
  workspace: { id: string; slug: string };
}> {
  workspaceSequence += 1;
  const owner = await createUser(db, `owner-${workspaceSequence}`);
  const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: `Growth Squad ${workspaceSequence}` }, owner.id, db);
  return { owner, workspace };
}

describe.skipIf(!hasTestDatabase)("项目依赖核心（工作空间）", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("listProjectDependencies 分方向返回对方项目名与 slug", async () => {
    const { owner, workspace } = await setupWorkspace(db);
    const host = await createProject(
      { workspaceId: workspace.id, actorId: owner.id, name: "Host" },
      db,
    );
    const blockee = await createProject(
      { workspaceId: workspace.id, actorId: owner.id, name: "Blockee" },
      db,
    );
    const blocker = await createProject(
      { workspaceId: workspace.id, actorId: owner.id, name: "Blocker" },
      db,
    );
    await db.insert(projectDependencies).values([
      { blockerId: host.id, blockedId: blockee.id },
      { blockerId: blocker.id, blockedId: host.id },
    ]);

    const result = await listProjectDependencies(host.id, owner.id, db);

    expect(result.blocking).toEqual([
      { id: blockee.id, name: "Blockee", slug: "blockee" },
    ]);
    expect(result.blockedBy).toEqual([
      { id: blocker.id, name: "Blocker", slug: "blocker" },
    ]);
  });

  it("listProjectDependencies：guest 仅见白名单对方项目；未授权项目 / 非成员返回空", async () => {
    const { owner, workspace } = await setupWorkspace(db);
    const guest = await createUser(db, "dep-guest");
    const outsider = await createUser(db, "dep-outsider");
    const host = await createProject(
      { workspaceId: workspace.id, actorId: owner.id, name: "Host" },
      db,
    );
    const visible = await createProject(
      { workspaceId: workspace.id, actorId: owner.id, name: "Visible" },
      db,
    );
    const hiddenBlocker = await createProject(
      { workspaceId: workspace.id, actorId: owner.id, name: "Hidden Blocker" },
      db,
    );
    const hiddenBlockee = await createProject(
      { workspaceId: workspace.id, actorId: owner.id, name: "Hidden Blockee" },
      db,
    );
    await db.insert(projectDependencies).values([
      { blockerId: host.id, blockedId: visible.id },
      { blockerId: host.id, blockedId: hiddenBlockee.id },
      { blockerId: hiddenBlocker.id, blockedId: host.id },
    ]);

    const [membership] = await db
      .insert(workspaceMemberships)
      .values({ workspaceId: workspace.id, userId: guest.id, role: "guest" })
      .returning({ id: workspaceMemberships.id });
    await db.insert(workspaceGuestProjects).values([
      { membershipId: membership!.id, projectId: host.id },
      { membershipId: membership!.id, projectId: visible.id },
    ]);

    const guestEdges = await listProjectDependencies(host.id, guest.id, db);
    expect(guestEdges.blocking).toEqual([
      { id: visible.id, name: "Visible", slug: "visible" },
    ]);
    expect(guestEdges.blockedBy).toEqual([]);

    // guest 对未授权项目（本身不在白名单）也返回空。
    await expect(
      listProjectDependencies(hiddenBlocker.id, guest.id, db),
    ).resolves.toEqual({ blocking: [], blockedBy: [] });
    await expect(
      listProjectDependencies(host.id, outsider.id, db),
    ).resolves.toEqual({ blocking: [], blockedBy: [] });
  });

  it("目标必须同空间：指向另一工作空间项目 → dependencyTargetInvalid", async () => {
    const { owner, workspace } = await setupWorkspace(db);
    const other = await setupWorkspace(db);
    const host = await createProject(
      { workspaceId: workspace.id, actorId: owner.id, name: "Host" },
      db,
    );
    const foreign = await createProject(
      { workspaceId: other.workspace.id, actorId: other.owner.id, name: "Foreign" },
      db,
    );

    await expect(
      syncProjectDependencies(
        {
          scope: { workspaceId: workspace.id },
          projectId: host.id,
          actorId: owner.id,
          blocking: [foreign.id],
          blockedBy: [],
        },
        db,
      ),
    ).rejects.toMatchObject({
      name: "DomainError",
      i18n: { key: "dependencyTargetInvalid" },
    });
  });

  it("自环：blocking 含自身 → dependencySelf", async () => {
    const { owner, workspace } = await setupWorkspace(db);
    const host = await createProject(
      { workspaceId: workspace.id, actorId: owner.id, name: "Host" },
      db,
    );

    await expect(
      syncProjectDependencies(
        {
          scope: { workspaceId: workspace.id },
          projectId: host.id,
          actorId: owner.id,
          blocking: [host.id],
          blockedBy: [],
        },
        db,
      ),
    ).rejects.toMatchObject({ name: "DomainError", i18n: { key: "dependencySelf" } });
  });

  it("去重：同一 id 重复出现不抛错且只落一条边", async () => {
    const { owner, workspace } = await setupWorkspace(db);
    const host = await createProject(
      { workspaceId: workspace.id, actorId: owner.id, name: "Host" },
      db,
    );
    const target = await createProject(
      { workspaceId: workspace.id, actorId: owner.id, name: "Target" },
      db,
    );

    await syncProjectDependencies(
      {
        scope: { workspaceId: workspace.id },
        projectId: host.id,
        actorId: owner.id,
        blocking: [target.id, target.id],
        blockedBy: [],
      },
      db,
    );

    const rows = await db
      .select()
      .from(projectDependencies)
      .where(eq(projectDependencies.blockerId, host.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.blockedId).toBe(target.id);
  });

  it("禁环：A blocks B 已存在，再 sync B blocks A → dependencyCycle", async () => {
    const { owner, workspace } = await setupWorkspace(db);
    const a = await createProject({ workspaceId: workspace.id, actorId: owner.id, name: "A" }, db);
    const b = await createProject({ workspaceId: workspace.id, actorId: owner.id, name: "B" }, db);
    await db.insert(projectDependencies).values({ blockerId: a.id, blockedId: b.id });

    await expect(
      syncProjectDependencies(
        {
          scope: { workspaceId: workspace.id },
          projectId: b.id,
          actorId: owner.id,
          blocking: [a.id],
          blockedBy: [a.id],
        },
        db,
      ),
    ).rejects.toMatchObject({ name: "DomainError", i18n: { key: "dependencyCycle" } });

    const rows = await db
      .select()
      .from(projectDependencies)
      .where(eq(projectDependencies.blockedId, b.id));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.blockerId).toBe(a.id);
  });

  it("全量覆写差集：{X,Y} 改传 {Y,Z} → 边替换且 activity 恰各一条 removed(X)/added(Z)", async () => {
    const { owner, workspace } = await setupWorkspace(db);
    const host = await createProject(
      { workspaceId: workspace.id, actorId: owner.id, name: "Host" },
      db,
    );
    const x = await createProject({ workspaceId: workspace.id, actorId: owner.id, name: "Xray" }, db);
    const y = await createProject({ workspaceId: workspace.id, actorId: owner.id, name: "Yankee" }, db);
    const z = await createProject({ workspaceId: workspace.id, actorId: owner.id, name: "Zulu" }, db);
    await db.insert(projectDependencies).values([
      { blockerId: host.id, blockedId: x.id },
      { blockerId: host.id, blockedId: y.id },
    ]);

    await syncProjectDependencies(
      {
        scope: { workspaceId: workspace.id },
        projectId: host.id,
        actorId: owner.id,
        blocking: [y.id, z.id],
        blockedBy: [],
      },
      db,
    );

    const edges = await db
      .select()
      .from(projectDependencies)
      .where(eq(projectDependencies.blockerId, host.id));
    expect(edges).toHaveLength(2);
    expect(new Set(edges.map((edge) => edge.blockedId))).toEqual(new Set([y.id, z.id]));

    const depActivities = await db
      .select()
      .from(projectActivities)
      .where(eq(projectActivities.projectId, host.id));
    const added = depActivities.filter((row) => row.type === "dependency_added");
    const removed = depActivities.filter((row) => row.type === "dependency_removed");
    expect(added).toHaveLength(1);
    expect(removed).toHaveLength(1);
    expect(added[0]!.payload).toMatchObject({
      kind: "refs",
      direction: "blocking",
      from: [],
      to: [{ id: z.id, name: "Zulu", slug: "zulu" }],
    });
    expect(removed[0]!.payload).toMatchObject({
      kind: "refs",
      direction: "blocking",
      from: [{ id: x.id, name: "Xray", slug: "xray" }],
      to: [],
    });
  });

  it("addProjectDependency：方向正确反映到 list，重复 add 幂等（仍 1 条边）", async () => {
    const { owner, workspace } = await setupWorkspace(db);
    const host = await createProject(
      { workspaceId: workspace.id, actorId: owner.id, name: "Host" },
      db,
    );
    const target = await createProject(
      { workspaceId: workspace.id, actorId: owner.id, name: "Target" },
      db,
    );
    const blocker = await createProject(
      { workspaceId: workspace.id, actorId: owner.id, name: "Blocker" },
      db,
    );

    const addBlocking = () =>
      addProjectDependency(
        {
          scope: { workspaceId: workspace.id },
          projectId: host.id,
          actorId: owner.id,
          direction: "blocking",
          targetId: target.id,
        },
        db,
      );
    await addBlocking();
    await addBlocking();

    await addProjectDependency(
      {
        scope: { workspaceId: workspace.id },
        projectId: host.id,
        actorId: owner.id,
        direction: "blockedBy",
        targetId: blocker.id,
      },
      db,
    );

    const edges = await listProjectDependencies(host.id, owner.id, db);
    expect(edges.blocking.map((ref) => ref.id)).toEqual([target.id]);
    expect(edges.blockedBy.map((ref) => ref.id)).toEqual([blocker.id]);

    const blockingRows = await db
      .select()
      .from(projectDependencies)
      .where(eq(projectDependencies.blockerId, host.id));
    expect(blockingRows).toHaveLength(1);
    const blockedByRows = await db
      .select()
      .from(projectDependencies)
      .where(eq(projectDependencies.blockedId, host.id));
    expect(blockedByRows).toHaveLength(1);

    const added = await db
      .select()
      .from(projectActivities)
      .where(eq(projectActivities.projectId, host.id));
    expect(added.filter((row) => row.type === "dependency_added")).toHaveLength(2);
  });

  it("removeProjectDependency：删除既有边；对不存在的边 remove 幂等成功", async () => {
    const { owner, workspace } = await setupWorkspace(db);
    const host = await createProject(
      { workspaceId: workspace.id, actorId: owner.id, name: "Host" },
      db,
    );
    const target = await createProject(
      { workspaceId: workspace.id, actorId: owner.id, name: "Target" },
      db,
    );

    await addProjectDependency(
      {
        scope: { workspaceId: workspace.id },
        projectId: host.id,
        actorId: owner.id,
        direction: "blocking",
        targetId: target.id,
      },
      db,
    );
    await removeProjectDependency(
      {
        projectId: host.id,
        actorId: owner.id,
        direction: "blocking",
        targetId: target.id,
      },
      db,
    );

    const edges = await listProjectDependencies(host.id, owner.id, db);
    expect(edges.blocking).toEqual([]);

    const removed = await db
      .select()
      .from(projectActivities)
      .where(eq(projectActivities.projectId, host.id));
    expect(removed.filter((row) => row.type === "dependency_removed")).toHaveLength(1);

    await expect(
      removeProjectDependency(
        {
          projectId: host.id,
          actorId: owner.id,
          direction: "blocking",
          targetId: target.id,
        },
        db,
      ),
    ).resolves.toBeUndefined();
  });

  it("删除项目行级联清除 project_dependencies 引用边", async () => {
    const { owner, workspace } = await setupWorkspace(db);
    const a = await createProject({ workspaceId: workspace.id, actorId: owner.id, name: "A" }, db);
    const b = await createProject({ workspaceId: workspace.id, actorId: owner.id, name: "B" }, db);
    await db.insert(projectDependencies).values([
      { blockerId: a.id, blockedId: b.id },
      { blockerId: b.id, blockedId: a.id },
    ]);

    await db.delete(projects).where(eq(projects.id, b.id));

    const rows = await db.select().from(projectDependencies);
    expect(rows).toHaveLength(0);
  });

  it("成员（非 owner/admin）调 addProjectDependency → WorkspacePermissionError", async () => {
    const { owner, workspace } = await setupWorkspace(db);
    const host = await createProject(
      { workspaceId: workspace.id, actorId: owner.id, name: "Host" },
      db,
    );
    const target = await createProject(
      { workspaceId: workspace.id, actorId: owner.id, name: "Target" },
      db,
    );
    const memberId = crypto.randomUUID();
    await db
      .insert(users)
      .values({
        id: memberId,
        uid: generateUid(),
        username: "plain-member",
        name: "plain-member",
        email: `${memberId}@test.local`,
        displayUsername: "plain-member",
      });
    await db
      .insert(workspaceMemberships)
      .values({ workspaceId: workspace.id, userId: memberId, role: "member" });

    await expect(
      addProjectDependencyForWorkspace(
        {
          workspaceId: workspace.id,
          projectId: host.id,
          actorId: memberId,
          direction: "blocking",
          targetId: target.id,
        },
        db,
      ),
    ).rejects.toBeInstanceOf(WorkspacePermissionError);

    const rows = await db.select().from(projectDependencies);
    expect(rows).toHaveLength(0);
  });
});

let testPrefixSeq = 0;
function nextTestPrefix(): string {
  testPrefixSeq += 1;
  return `P${testPrefixSeq.toString(36).toUpperCase().padStart(2, "0")}`;
}
