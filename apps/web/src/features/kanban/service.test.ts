import type { User } from "@open-doing/types";
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { getCurrentUser } from "@/features/auth/session";
import { generateUid } from "@open-doing/core/lib/uid";
import type { DbClient } from "@open-doing/core/server/db/client";
import {
  projects,
  tasks,
  users,
  workspaceMemberships,
  workspaces,
} from "@open-doing/core/server/db/schema";
import { closeTestDb, setupTestDb } from "@open-doing/core/server/db/testing";
import { generateJoinCode } from "@open-doing/core/lib/join-code";

import { getOlderDoneTasksAction } from "./actions";

/**
 * action 用例直接调用 Server Action（不起服务器）。
 *
 * action 内部走 `@open-doing/core/server/db/client` 的默认 `db`（模块作用域解析，无法传测试
 * client），这里把该模块的 `db` 劫持为当前用例的测试库实例：Proxy 在每次
 * 属性访问时读取 `testDbRef.current`，从而让 action → service 的默认参数
 * 落到 `TEST_DATABASE_URL` 指向的库。
 *
 * 该模式的前提是 service 通过默认参数**惰性**消费 `db`：若某个 service 在
 * 模块作用域捕获 `db`，这些用例会在 import 阶段因 `db` 未初始化而抛出
 * 「测试数据库未初始化」。
 */
const testDbRef = vi.hoisted(() => ({
  current: null as DbClient | null,
}));

vi.mock("@open-doing/core/server/db/client", () => ({
  db: new Proxy(
    {},
    {
      get(_target, property, receiver) {
        if (!testDbRef.current) {
          throw new Error("测试数据库未初始化：先调用 setupTestDb()");
        }
        return Reflect.get(testDbRef.current, property, receiver);
      },
    },
  ),
}));

vi.mock("@/features/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/auth/session")>();
  return { ...actual, getCurrentUser: vi.fn(), requireUser: vi.fn() };
});

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[kanban/service.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL 执行 `pnpm test`。",
  );
}


async function createUser(db: DbClient, username: string) {
  const id = crypto.randomUUID();
  const uid = generateUid();
  const nickname = `nick-${username}`;
  await db
    .insert(users)
    .values({ id, uid, username, name: nickname ?? username, email: `${id}@test.local`, displayUsername: username });
  return { id, username, nickname };
}

async function createWorkspace(
  db: DbClient,
  input: { ownerId: string; name: string; slug: string },
) {
  const id = crypto.randomUUID();
  await db.insert(workspaces).values({
    id,
    name: input.name,
    slug: input.slug,
    prefix: `W${id.replaceAll("-", "").slice(0, 4).toUpperCase()}`,
    ownerId: input.ownerId,
    joinCode: generateJoinCode(),
  });
  await db
    .insert(workspaceMemberships)
    .values({ workspaceId: id, userId: input.ownerId, role: "owner" });
  return { id, ...input };
}

async function createWorkspaceProject(
  db: DbClient,
  input: { workspaceId: string; name: string; slug: string },
) {
  const id = crypto.randomUUID();
  await db
    .insert(projects)
    .values({ id, workspaceId: input.workspaceId, name: input.name, slug: input.slug });
  return { id, ...input };
}

const mockGetCurrentUser = vi.mocked(getCurrentUser);

/** 会话用户对象（测试只关心 id / username）。 */
function asUser(row: { id: string; username: string }): User {
  return {
    id: row.id,
    uid: "doing_test_user",
    username: row.username,
    nickname: null,
    gender: null,
    email: null,
    phone: null,
    isAdmin: false,
    isDisabled: false,
    createdAt: "2026-01-01T00:00:00.000Z",
  };
}

/**
 * action 用例夹具：一个工作空间（含 owner 成员关系）+ 一个项目。
 *
 * done 卡分成两组：
 * - 窗口外：2020 年的两条（永远早于 `today - 6`，不依赖真实时钟）；
 * - 窗口内：`completedAt` 默认 now（永远落在近 7 天窗口内），用于验证 action
 *   透传的就是「窗口外」结果，而不是全量 done。
 */
async function seedActionFixture(db: DbClient) {
  const alice = await createUser(db, "action-alice");
  const bob = await createUser(db, "action-bob");

  const workspace = await createWorkspace(db, {
    ownerId: alice.id,
    name: "行动小队",
    slug: "action-squad",
  });

  const project = await createWorkspaceProject(db, {
    workspaceId: workspace.id,
    name: "行动项目",
    slug: "action-project",
  });

  await db.insert(tasks).values([
    // ---- 窗口外两条 ----
    {
      workspaceId: workspace.id,
      number: nextTaskNumber(),
      projectId: project.id,
      title: "较早完成",
      status: "done",
      assigneeId: alice.id,
      createdById: alice.id,
      updatedAt: new Date("2020-01-01T00:00:00+08:00"),
      completedAt: new Date("2020-01-01T00:00:00+08:00"),
    },
    {
      workspaceId: workspace.id,
      number: nextTaskNumber(),
      projectId: project.id,
      title: "较晚完成",
      status: "done",
      assigneeId: alice.id,
      createdById: alice.id,
      updatedAt: new Date("2020-06-01T00:00:00+08:00"),
      completedAt: new Date("2020-06-01T00:00:00+08:00"),
    },
    // ---- 窗口内 / 未完成（都不应返回） ----
    {
      workspaceId: workspace.id,
      number: nextTaskNumber(),
      projectId: project.id,
      title: "近期完成",
      status: "done",
      assigneeId: alice.id,
      createdById: alice.id,
      completedAt: new Date(),
    },
    {
      workspaceId: workspace.id,
      number: nextTaskNumber(),
      projectId: project.id,
      title: "未完成任务",
      status: "todo",
      assigneeId: alice.id,
      createdById: alice.id,
    },
  ]);

  return { alice, bob, workspace, project };
}

describe.skipIf(!hasTestDatabase)("展开取数 action（getOlderDoneTasksAction）", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
    testDbRef.current = db;
    vi.resetAllMocks();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("未登录：返回 ok:false「没有权限查看该工作空间」，不泄露工作空间信息", async () => {
    const { workspace } = await seedActionFixture(db);
    mockGetCurrentUser.mockResolvedValue(null);

    const result = await getOlderDoneTasksAction({
      workspaceSlug: workspace.slug,
    });

    expect(result).toEqual({ ok: false, errors: { form: "没有权限查看该工作空间" } });
  });

  it("工作空间不存在与非成员返回同一错误文案", async () => {
    const { workspace, bob } = await seedActionFixture(db);
    mockGetCurrentUser.mockResolvedValue(asUser(bob));

    const missing = await getOlderDoneTasksAction({
      workspaceSlug: "workspace-does-not-exist",
    });
    const notMember = await getOlderDoneTasksAction({
      workspaceSlug: workspace.slug,
    });

    expect(missing).toEqual({ ok: false, errors: { form: "没有权限查看该工作空间" } });
    expect(notMember).toEqual({ ok: false, errors: { form: "没有权限查看该工作空间" } });
  });

  it("成员返回窗口外 done 卡，按 completed_at 降序", async () => {
    const { alice, workspace, project } = await seedActionFixture(db);
    mockGetCurrentUser.mockResolvedValue(asUser(alice));

    const result = await getOlderDoneTasksAction({
      workspaceSlug: workspace.slug,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.map((card) => card.title)).toEqual([
      "较晚完成",
      "较早完成",
    ]);
    expect(result.data[0]).toMatchObject({
      status: "done",
      projectId: project.id,
      projectName: "行动项目",
      completedAt: new Date("2020-06-01T00:00:00+08:00").toISOString(),
    });
    // 窗口内的 done 与未完成卡都不返回。
    const titles = result.data.map((card) => card.title);
    expect(titles).not.toContain("近期完成");
    expect(titles).not.toContain("未完成任务");
  });

  it("projectSlug 过滤只返回该项目的窗口外 done 卡", async () => {
    const { alice, workspace } = await seedActionFixture(db);
    const second = await createWorkspaceProject(db, {
      workspaceId: workspace.id,
      name: "第二个项目",
      slug: "second-project",
    });
    await db.insert(tasks).values({
      workspaceId: workspace.id,
      number: nextTaskNumber(),
      projectId: second.id,
      title: "第二个项目较早完成",
      status: "done",
      assigneeId: alice.id,
      createdById: alice.id,
      updatedAt: new Date("2018-01-01T00:00:00+08:00"),
      completedAt: new Date("2018-01-01T00:00:00+08:00"),
    });
    mockGetCurrentUser.mockResolvedValue(asUser(alice));

    const result = await getOlderDoneTasksAction({
      workspaceSlug: workspace.slug,
      projectSlug: second.slug,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.map((card) => card.title)).toEqual([
      "第二个项目较早完成",
    ]);
    expect(result.data[0]).toMatchObject({
      projectId: second.id,
      projectName: "第二个项目",
    });
  });

  it("未知 projectSlug 忽略过滤，回退为工作空间全部窗口外 done 卡", async () => {
    const { alice, workspace } = await seedActionFixture(db);
    mockGetCurrentUser.mockResolvedValue(asUser(alice));

    const result = await getOlderDoneTasksAction({
      workspaceSlug: workspace.slug,
      projectSlug: "does-not-exist",
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.map((card) => card.title)).toEqual([
      "较晚完成",
      "较早完成",
    ]);
  });

  it("unassignedOnly 只返回未指派的窗口外 done 卡", async () => {
    const { alice, workspace, project } = await seedActionFixture(db);
    await db.insert(tasks).values({
      workspaceId: workspace.id,
      number: nextTaskNumber(),
      projectId: project.id,
      title: "未指派较早完成",
      status: "done",
      assigneeId: null,
      createdById: alice.id,
      updatedAt: new Date("2018-06-01T00:00:00+08:00"),
      completedAt: new Date("2018-06-01T00:00:00+08:00"),
    });
    mockGetCurrentUser.mockResolvedValue(asUser(alice));

    const result = await getOlderDoneTasksAction({
      workspaceSlug: workspace.slug,
      unassignedOnly: true,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.data.map((card) => card.title)).toEqual([
      "未指派较早完成",
    ]);
    expect(result.data[0]).toMatchObject({
      assigneeId: null,
      assigneeName: null,
    });
  });

  it("projectSlug 与 unassignedOnly 组合过滤同时生效", async () => {
    const { alice, bob, workspace, project } = await seedActionFixture(db);
    // 夹具基础行都在 project 且已指派，这里补一条未指派、一条指派给 bob。
    await db.insert(tasks).values([
      {
        workspaceId: workspace.id,
        number: nextTaskNumber(),
        projectId: project.id,
        title: "组合过滤未指派较早完成",
        status: "done",
        assigneeId: null,
        createdById: alice.id,
        updatedAt: new Date("2018-06-01T00:00:00+08:00"),
        completedAt: new Date("2018-06-01T00:00:00+08:00"),
      },
      {
        workspaceId: workspace.id,
        number: nextTaskNumber(),
        projectId: project.id,
        title: "组合过滤 bob 指派较早完成",
        status: "done",
        assigneeId: bob.id,
        createdById: alice.id,
        updatedAt: new Date("2018-03-01T00:00:00+08:00"),
        completedAt: new Date("2018-03-01T00:00:00+08:00"),
      },
    ]);
    mockGetCurrentUser.mockResolvedValue(asUser(alice));

    const result = await getOlderDoneTasksAction({
      workspaceSlug: workspace.slug,
      projectSlug: project.slug,
      unassignedOnly: true,
    });

    expect(result.ok).toBe(true);
    if (!result.ok) return;

    // 项目内未指派的窗口外卡返回；同项目已指派卡被 unassignedOnly 排除。
    expect(result.data.map((card) => card.title)).toEqual([
      "组合过滤未指派较早完成",
    ]);
    expect(result.data[0]).toMatchObject({
      projectId: project.id,
      assigneeId: null,
    });
  });

  it("入参被篡改（null / 空 slug）：返回通用失败文案，不触达查询", async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    const broken = await getOlderDoneTasksAction(
      null as unknown as { workspaceSlug: string },
    );
    expect(broken).toEqual({ ok: false, errors: { form: "操作失败，请稍后重试" } });

    const empty = await getOlderDoneTasksAction({ workspaceSlug: "" });
    expect(empty).toEqual({ ok: false, errors: { form: "操作失败，请稍后重试" } });
  });
});

let testTaskNumberSeq = 1000;
function nextTaskNumber(): number {
  testTaskNumberSeq += 1;
  return testTaskNumberSeq;
}
