import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import { generateJoinCode } from "@open-doing/core/lib/join-code";
import { generateUid } from "@open-doing/core/lib/uid";
import type { DbClient } from "@open-doing/core/server/db/client";
import {
  projects,
  tasks,
  users,
  workspaceGuestProjects,
  workspaceMemberships,
  workspaces,
} from "@open-doing/core/server/db/schema";
import { closeTestDb, setupTestDb } from "@open-doing/core/server/db/testing";

import { getWorkspaceSpaceCalendar } from "./service";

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

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[calendar/service.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL 执行 `pnpm test`。",
  );
}

/**
 * 基准日 2026-10-01 是周四：
 * - 本周 = 2026-09-28（周一）~ 2026-10-04（周日），跨 9 / 10 两月；
 * - `2026-10` 的 42 天网格 = 2026-09-28 ~ 2026-11-08；
 * - 今天所在月末 = 2026-10-31。
 */
const TODAY = "2026-10-01";
const MONTH = "2026-10";

async function createUser(db: DbClient, username: string) {
  const id = crypto.randomUUID();
  const uid = generateUid();
  const nickname = `nick-${username}`;
  await db.insert(users).values({
    id,
    uid,
    username,
    name: nickname,
    email: `${id}@test.local`,
    displayUsername: username,
  });
  return { id, username, nickname };
}

async function createWorkspace(
  db: DbClient,
  input: { ownerId: string; name: string; slug: string },
) {
  const id = crypto.randomUUID();
  const joinCode = generateJoinCode();
  await db.insert(workspaces).values({
    id,
    prefix: `W${id.replaceAll("-", "").slice(0, 4).toUpperCase()}`,
    ...input,
    joinCode,
  });
  return { id, ...input };
}

async function createProject(
  db: DbClient,
  input: { workspaceId: string; name: string; slug: string },
) {
  const id = crypto.randomUUID();
  await db.insert(projects).values({ id, ...input });
  return { id, ...input };
}

async function seedCalendar(db: DbClient) {
  const owner = await createUser(db, "owner");
  const member = await createUser(db, "member");
  const guest = await createUser(db, "guest");
  const outsider = await createUser(db, "outsider");

  const workspace = await createWorkspace(db, {
    ownerId: owner.id,
    name: "增长突击队",
    slug: "growth-squad",
  });
  await db.insert(workspaceMemberships).values([
    { workspaceId: workspace.id, userId: owner.id, role: "owner" },
    { workspaceId: workspace.id, userId: member.id, role: "member" },
    { workspaceId: workspace.id, userId: guest.id, role: "guest" },
  ]);

  const otherWorkspace = await createWorkspace(db, {
    ownerId: outsider.id,
    name: "外部工作空间",
    slug: "defense-squad",
  });
  await db.insert(workspaceMemberships).values({
    workspaceId: otherWorkspace.id,
    userId: outsider.id,
    role: "owner",
  });

  const growth = await createProject(db, {
    workspaceId: workspace.id,
    name: "增长项目",
    slug: "growth",
  });
  const retention = await createProject(db, {
    workspaceId: workspace.id,
    name: "留存项目",
    slug: "retention",
  });
  const defense = await createProject(db, {
    workspaceId: otherWorkspace.id,
    name: "外部项目",
    slug: "defense",
  });

  const guestMembershipRows = await db
    .select({ id: workspaceMemberships.id, userId: workspaceMemberships.userId })
    .from(workspaceMemberships);
  const guestMembershipId = guestMembershipRows.find(
    (row) => row.userId === guest.id,
  )!.id;
  await db.insert(workspaceGuestProjects).values({
    membershipId: guestMembershipId,
    projectId: growth.id,
  });

  await db.insert(tasks).values([
    // ---- 工作空间网格窗口内 ----
    {
      workspaceId: workspace.id,
      number: nextTaskNumber(),
      projectId: growth.id,
      title: "周一跨月",
      status: "todo",
      dueDate: "2026-09-28",
      assigneeId: member.id,
      createdById: owner.id,
    },
    {
      workspaceId: workspace.id,
      number: nextTaskNumber(),
      projectId: retention.id,
      title: "月初未指派",
      status: "todo",
      dueDate: TODAY,
      assigneeId: null,
      createdById: owner.id,
    },
    {
      workspaceId: workspace.id,
      number: nextTaskNumber(),
      projectId: growth.id,
      title: "本周已完成",
      status: "done",
      dueDate: "2026-10-02",
      assigneeId: member.id,
      createdById: owner.id,
    },
    {
      workspaceId: workspace.id,
      number: nextTaskNumber(),
      projectId: retention.id,
      title: "周日跨月",
      status: "todo",
      dueDate: "2026-10-04",
      assigneeId: member.id,
      createdById: owner.id,
    },
    {
      workspaceId: workspace.id,
      number: nextTaskNumber(),
      projectId: retention.id,
      title: "月内未来",
      status: "todo",
      dueDate: "2026-10-05",
      assigneeId: member.id,
      createdById: owner.id,
    },
    {
      workspaceId: workspace.id,
      number: nextTaskNumber(),
      projectId: growth.id,
      title: "已完成有期",
      status: "done",
      dueDate: "2026-10-10",
      assigneeId: member.id,
      createdById: owner.id,
    },
    {
      workspaceId: workspace.id,
      number: nextTaskNumber(),
      projectId: retention.id,
      title: "月末",
      status: "todo",
      dueDate: "2026-10-31",
      assigneeId: member.id,
      createdById: owner.id,
    },
    {
      workspaceId: workspace.id,
      number: nextTaskNumber(),
      projectId: retention.id,
      title: "下月初",
      status: "todo",
      dueDate: "2026-11-01",
      assigneeId: member.id,
      createdById: owner.id,
    },
    // ---- 同日排序：dueDate 相同按 createdAt 降序 ----
    {
      workspaceId: workspace.id,
      number: nextTaskNumber(),
      projectId: growth.id,
      title: "同日较早创建",
      status: "todo",
      dueDate: "2026-11-05",
      assigneeId: member.id,
      createdById: owner.id,
      createdAt: new Date("2026-10-01T08:00:00+08:00"),
    },
    {
      workspaceId: workspace.id,
      number: nextTaskNumber(),
      projectId: growth.id,
      title: "同日较晚创建",
      status: "todo",
      dueDate: "2026-11-05",
      assigneeId: member.id,
      createdById: owner.id,
      createdAt: new Date("2026-10-01T09:00:00+08:00"),
    },
    {
      workspaceId: workspace.id,
      number: nextTaskNumber(),
      projectId: null,
      title: "零散任务",
      status: "todo",
      dueDate: "2026-11-06",
      assigneeId: member.id,
      createdById: owner.id,
    },
    {
      workspaceId: workspace.id,
      number: nextTaskNumber(),
      projectId: retention.id,
      title: "网格末尾",
      status: "todo",
      dueDate: "2026-11-08",
      assigneeId: member.id,
      createdById: owner.id,
    },
    // ---- 网格窗口外 ----
    {
      workspaceId: workspace.id,
      number: nextTaskNumber(),
      projectId: retention.id,
      title: "网格前",
      status: "todo",
      dueDate: "2026-09-27",
      assigneeId: member.id,
      createdById: owner.id,
    },
    {
      workspaceId: workspace.id,
      number: nextTaskNumber(),
      projectId: retention.id,
      title: "网格后",
      status: "todo",
      dueDate: "2026-11-09",
      assigneeId: member.id,
      createdById: owner.id,
    },
    // ---- 无截止日期 ----
    {
      workspaceId: workspace.id,
      number: nextTaskNumber(),
      projectId: growth.id,
      title: "无截止待办",
      status: "todo",
      dueDate: null,
      assigneeId: member.id,
      createdById: owner.id,
    },
    {
      workspaceId: workspace.id,
      number: nextTaskNumber(),
      projectId: retention.id,
      title: "无截止完成",
      status: "done",
      dueDate: null,
      assigneeId: member.id,
      createdById: owner.id,
    },
    {
      workspaceId: workspace.id,
      number: nextTaskNumber(),
      projectId: null,
      title: "零散无截止",
      status: "todo",
      dueDate: null,
      assigneeId: member.id,
      createdById: owner.id,
    },
    // ---- 排除项：其他工作空间 ----
    {
      workspaceId: otherWorkspace.id,
      number: nextTaskNumber(),
      projectId: defense.id,
      title: "外部工作空间任务",
      status: "todo",
      dueDate: TODAY,
      assigneeId: outsider.id,
      createdById: outsider.id,
    },
  ]);

  return { owner, member, guest, outsider, workspace, otherWorkspace, growth, retention };
}

describe.skipIf(!hasTestDatabase)("工作空间日历聚合", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
    testDbRef.current = db;
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("① 成员看到工作空间全部任务（含零散任务），不含其他工作空间任务", async () => {
    const { member, workspace } = await seedCalendar(db);

    const data = await getWorkspaceSpaceCalendar({
      workspaceId: workspace.id,
      viewerId: member.id,
      month: MONTH,
      today: TODAY,
      client: db,
    });
    const titles = data.items.map((item) => item.title);

    expect(titles).toEqual([
      "周一跨月",
      "月初未指派",
      "本周已完成",
      "周日跨月",
      "月内未来",
      "已完成有期",
      "月末",
      "下月初",
      "同日较晚创建",
      "同日较早创建",
      "零散任务",
      "网格末尾",
    ]);
    expect(titles).not.toContain("外部工作空间任务");
  });

  it("② grid 窗口外截止的任务不进 items（前一日 / 后一日），端点闭区间", async () => {
    const { member, workspace } = await seedCalendar(db);

    const data = await getWorkspaceSpaceCalendar({
      workspaceId: workspace.id,
      viewerId: member.id,
      month: MONTH,
      today: TODAY,
      client: db,
    });
    const titles = data.items.map((item) => item.title);

    expect(titles).not.toContain("网格前");
    expect(titles).not.toContain("网格后");
    expect(titles).toContain("网格末尾");
  });

  it("③ done 任务按原 due_date 落格；未指派与零散任务字段映射", async () => {
    const { member, workspace } = await seedCalendar(db);

    const data = await getWorkspaceSpaceCalendar({
      workspaceId: workspace.id,
      viewerId: member.id,
      month: MONTH,
      today: TODAY,
      client: db,
    });
    const byTitle = new Map(data.items.map((item) => [item.title, item]));

    expect(byTitle.get("已完成有期")).toMatchObject({
      dueDate: "2026-10-10",
      done: true,
    });
    expect(byTitle.get("本周已完成")).toMatchObject({
      dueDate: "2026-10-02",
      done: true,
    });
    expect(byTitle.get("周一跨月")).toMatchObject({
      dueDate: "2026-09-28",
      done: false,
      projectName: "增长项目",
      assigneeId: member.id,
      assigneeName: member.nickname,
    });
    expect(byTitle.get("月初未指派")).toMatchObject({
      projectName: "留存项目",
      assigneeId: null,
      assigneeName: null,
    });
    expect(byTitle.get("零散任务")).toMatchObject({
      projectId: null,
      projectName: "",
    });
  });

  it("④ 无截止日期只进 noDueCount；成员范围含零散无截止任务", async () => {
    const { member, workspace } = await seedCalendar(db);

    const data = await getWorkspaceSpaceCalendar({
      workspaceId: workspace.id,
      viewerId: member.id,
      month: MONTH,
      today: TODAY,
      client: db,
    });
    const titles = data.items.map((item) => item.title);

    expect(data.noDueCount).toBe(3);
    expect(titles).not.toContain("无截止待办");
    expect(titles).not.toContain("无截止完成");
    expect(titles).not.toContain("零散无截止");
  });

  it("⑤ weekItems / monthUpcoming 窗口与 done 口径", async () => {
    const { member, workspace } = await seedCalendar(db);

    const data = await getWorkspaceSpaceCalendar({
      workspaceId: workspace.id,
      viewerId: member.id,
      month: MONTH,
      today: TODAY,
      client: db,
    });

    expect(data.weekItems.map((item) => item.title)).toEqual([
      "周一跨月",
      "月初未指派",
      "本周已完成",
      "周日跨月",
    ]);
    expect(data.weekItems.at(-1)!.dueDate).toBe("2026-10-04");
    expect(data.monthUpcoming.map((item) => item.title)).toEqual([
      "月内未来",
      "月末",
    ]);
  });

  it("⑥ 排序 dueDate 升序，同日按 createdAt 降序", async () => {
    const { member, workspace } = await seedCalendar(db);

    const data = await getWorkspaceSpaceCalendar({
      workspaceId: workspace.id,
      viewerId: member.id,
      month: MONTH,
      today: TODAY,
      client: db,
    });
    const dueDates = data.items.map((item) => item.dueDate);

    expect(dueDates).toEqual([...dueDates].sort());
    const sameDay = data.items
      .filter((item) => item.dueDate === "2026-11-05")
      .map((item) => item.title);
    expect(sameDay).toEqual(["同日较晚创建", "同日较早创建"]);
  });

  it("⑦ guest 仅见白名单项目任务；零散任务与其他项目不可见", async () => {
    const { guest, workspace, growth } = await seedCalendar(db);

    const data = await getWorkspaceSpaceCalendar({
      workspaceId: workspace.id,
      viewerId: guest.id,
      month: MONTH,
      today: TODAY,
      client: db,
    });
    const titles = data.items.map((item) => item.title);

    expect(titles).toEqual([
      "周一跨月",
      "本周已完成",
      "已完成有期",
      "同日较晚创建",
      "同日较早创建",
    ]);
    expect(data.noDueCount).toBe(1);
    expect(data.weekItems.map((item) => item.title)).toEqual([
      "周一跨月",
      "本周已完成",
    ]);
    expect(data.monthUpcoming).toEqual([]);
    expect(
      data.items.every((item) => item.projectId === growth.id),
    ).toBe(true);
  });

  it("⑧ 非成员返回空日历", async () => {
    const { outsider, workspace } = await seedCalendar(db);

    const data = await getWorkspaceSpaceCalendar({
      workspaceId: workspace.id,
      viewerId: outsider.id,
      month: MONTH,
      today: TODAY,
      client: db,
    });

    expect(data).toEqual({
      items: [],
      noDueCount: 0,
      weekItems: [],
      monthUpcoming: [],
    });
  });
});

let testTaskNumberSeq = 1000;
function nextTaskNumber(): number {
  testTaskNumberSeq += 1;
  return testTaskNumberSeq;
}
