import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { addDays, type NotificationType, type TaskStatus } from "@open-doing/types";

import { DomainError } from "../../lib/domain-error";
import { todayInShanghai } from "../../lib/today";
import { generateUid } from "../../lib/uid";
import type { DbClient } from "../../server/db/client";
import {
  comments,
  notifications,
  projectMilestones,
  subtasks,
  taskTags,
  tasks,
  users,
  workspaceGuestProjects,
  workspaceMemberships,
} from "../../server/db/schema";
import { closeTestDb, setupTestDb } from "../../server/db/testing";
import { addProjectMilestone, createProject } from "../projects/service";
import { createTag } from "../tags/service";
import { createWorkspace } from "../workspaces/service";

import { TaskPermissionError } from "./permissions";
import {
  addComment,
  addSubtask,
  createTask,
  deleteComment,
  deleteTask,
  deleteTasks,
  getTaskById,
  getTaskDetail,
  listMyTasks,
  listProjectTasks,
  listWorkspaceTasks,
  removeSubtask,
  resolveTaskRef,
  resolveVisibleTask,
  setTaskTags,
  toggleSubtask,
  updateTask,
  updateTasks,
} from "./service";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[tasks/service.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL 执行 `pnpm test`。",
  );
}

interface TestUser {
  id: string;
  username: string;
  nickname: string;
}

async function createUser(db: DbClient, username: string): Promise<TestUser> {
  const id = crypto.randomUUID();
  const nickname = `nick-${username}`;
  await db.insert(users).values({
    id,
    uid: generateUid(),
    username,
    name: nickname,
    email: `${id}@test.local`,
    displayUsername: username,
  });
  return { id, username, nickname };
}

let sequence = 0;

function uniqueName(prefix: string): string {
  sequence += 1;
  return `${prefix}-${sequence}`;
}

interface WorkspaceFixture {
  owner: TestUser;
  workspace: { id: string; slug: string; prefix: string };
  project: { id: string; slug: string };
}

async function setupWorkspace(db: DbClient): Promise<{
  owner: TestUser;
  workspace: { id: string; slug: string; prefix: string };
}> {
  const owner = await createUser(db, uniqueName("owner"));
  const workspace = await createWorkspace({ prefix: nextTestPrefix(), name: uniqueName("Workspace") }, owner.id, db);
  return { owner, workspace };
}

async function setupWorkspaceWithProject(db: DbClient): Promise<WorkspaceFixture> {
  const { owner, workspace } = await setupWorkspace(db);
  const project = await createProject(
    { workspaceId: workspace.id, actorId: owner.id, name: uniqueName("Project") },
    db,
  );
  return { owner, workspace, project };
}

async function addMember(
  db: DbClient,
  workspaceId: string,
  userId: string,
  role: "admin" | "member",
): Promise<void> {
  await db.insert(workspaceMemberships).values({ workspaceId, userId, role });
}

async function addGuest(
  db: DbClient,
  workspaceId: string,
  userId: string,
  projectIds: string[],
): Promise<void> {
  const [membership] = await db
    .insert(workspaceMemberships)
    .values({ workspaceId, userId, role: "guest" })
    .returning();
  if (projectIds.length > 0) {
    await db.insert(workspaceGuestProjects).values(
      projectIds.map((projectId) => ({ membershipId: membership!.id, projectId })),
    );
  }
}

async function countNotifications(
  db: DbClient,
  taskId: string,
  type: NotificationType,
): Promise<number> {
  const rows = await db
    .select({ id: notifications.id })
    .from(notifications)
    .where(and(eq(notifications.taskId, taskId), eq(notifications.type, type)));
  return rows.length;
}

describe.skipIf(!hasTestDatabase)("任务 service", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  describe("创建任务", () => {
    it("member 可创建：字段清洗、默认指派自己、零散任务属 workspace", async () => {
      const { workspace, project } = await setupWorkspaceWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, workspace.id, member.id, "member");

      const task = await createTask(
        {
          workspaceId: workspace.id,
          projectId: project.id,
          actorId: member.id,
          title: "  写周报  ",
          description: "  本周进展  ",
          startDate: "2026-10-28",
          dueDate: "2026-10-30",
        },
        db,
      );

      expect(task).toMatchObject({
        workspaceId: workspace.id,
        projectId: project.id,
        title: "写周报",
        description: "本周进展",
        status: "todo",
        assigneeId: member.id,
        startDate: "2026-10-28",
        dueDate: "2026-10-30",
      });
      expect(task).not.toHaveProperty("spaceType");
      expect(Number.isNaN(Date.parse(task.createdAt))).toBe(false);
      expect(Number.isNaN(Date.parse(task.updatedAt))).toBe(false);

      const [row] = await db.select().from(tasks);
      expect(row).toMatchObject({
        workspaceId: workspace.id,
        projectId: project.id,
        assigneeId: member.id,
        createdById: member.id,
        status: "todo",
        startDate: "2026-10-28",
        dueDate: "2026-10-30",
      });

      const loose = await createTask(
        { workspaceId: workspace.id, actorId: member.id, title: "零散任务" },
        db,
      );
      expect(loose).toMatchObject({
        workspaceId: workspace.id,
        projectId: null,
        status: "todo",
        assigneeId: member.id,
      });
      expect(loose.description).toBeUndefined();
      expect(loose.dueDate).toBeUndefined();
    });

    it("可选 status / priority；status=done 初始化 completedAt", async () => {
      const { owner, workspace } = await setupWorkspace(db);

      const task = await createTask(
        {
          workspaceId: workspace.id,
          actorId: owner.id,
          title: "初始完成",
          status: "done",
          priority: "high",
        },
        db,
      );

      expect(task).toMatchObject({ status: "done", priority: "high" });
      expect(task.completedAt).not.toBeNull();
      expect(Number.isNaN(Date.parse(task.completedAt!))).toBe(false);
    });

    it("指派他人：落库并给责任人发 task_assigned（字段完整）", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, workspace.id, member.id, "member");

      const task = await createTask(
        {
          workspaceId: workspace.id,
          projectId: project.id,
          actorId: owner.id,
          title: "设计评审",
          assigneeId: member.id,
        },
        db,
      );

      expect(task.assigneeId).toBe(member.id);

      const [row] = await db
        .select()
        .from(notifications)
        .where(eq(notifications.taskId, task.id));

      expect(row).toMatchObject({
        userId: member.id,
        type: "task_assigned",
        workspaceId: workspace.id,
        projectId: project.id,
        taskId: task.id,
        actorId: owner.id,
        read: false,
      });
    });

    it("指派非成员或 guest：按字段 assigneeId 拒绝", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const outsider = await createUser(db, uniqueName("outsider"));
      const guest = await createUser(db, uniqueName("guest"));
      await addGuest(db, workspace.id, guest.id, [project.id]);

      await expect(
        createTask(
          {
            workspaceId: workspace.id,
            projectId: project.id,
            actorId: owner.id,
            title: "越权指派",
            assigneeId: outsider.id,
          },
          db,
        ),
      ).rejects.toMatchObject({ name: "DomainError", field: "assigneeId" });

      await expect(
        createTask(
          {
            workspaceId: workspace.id,
            projectId: project.id,
            actorId: owner.id,
            title: "指派游客",
            assigneeId: guest.id,
          },
          db,
        ),
      ).rejects.toMatchObject({ name: "DomainError", field: "assigneeId" });
    });

    it("指派者就是自己时不发通知", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);

      const task = await createTask(
        {
          workspaceId: workspace.id,
          projectId: project.id,
          actorId: owner.id,
          title: "自派任务",
          assigneeId: owner.id,
        },
        db,
      );

      expect(await countNotifications(db, task.id, "task_assigned")).toBe(0);
    });

    it("非成员与 guest 不能建任务", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const outsider = await createUser(db, uniqueName("outsider"));
      const guest = await createUser(db, uniqueName("guest"));
      await addGuest(db, workspace.id, guest.id, [project.id]);

      await expect(
        createTask(
          { workspaceId: workspace.id, projectId: project.id, actorId: outsider.id, title: "外部任务" },
          db,
        ),
      ).rejects.toBeInstanceOf(DomainError);

      await expect(
        createTask(
          { workspaceId: workspace.id, projectId: project.id, actorId: guest.id, title: "游客任务" },
          db,
        ),
      ).rejects.toBeInstanceOf(DomainError);
      expect(owner.id).toBeTruthy();
    });

    it("项目不在同 workspace → projectNotFound 且不落库", async () => {
      const first = await setupWorkspaceWithProject(db);
      const second = await setupWorkspaceWithProject(db);

      await expect(
        createTask(
          {
            workspaceId: first.workspace.id,
            projectId: second.project.id,
            actorId: first.owner.id,
            title: "跨空间任务",
          },
          db,
        ),
      ).rejects.toMatchObject({ field: "projectId", i18n: { key: "projectNotFound" } });
      expect(await db.select().from(tasks)).toHaveLength(0);
    });
  });

  describe("任务编号", () => {
    it("连续创建 3 个任务 number 为 1/2/3；删除 #2 后新建为 4（不回收）", async () => {
      const { owner, workspace } = await setupWorkspace(db);

      const first = await createTask({ workspaceId: workspace.id, actorId: owner.id, title: "一" }, db);
      const second = await createTask({ workspaceId: workspace.id, actorId: owner.id, title: "二" }, db);
      const third = await createTask({ workspaceId: workspace.id, actorId: owner.id, title: "三" }, db);
      expect([first.number, second.number, third.number]).toEqual([1, 2, 3]);

      await deleteTask({ workspaceId: workspace.id, taskId: second.id, actorId: owner.id }, db);
      const fourth = await createTask({ workspaceId: workspace.id, actorId: owner.id, title: "四" }, db);
      expect(fourth.number).toBe(4);
    });

    it("并发创建 10 个任务：number 集合恰为 1..10 无重复", async () => {
      const { owner, workspace } = await setupWorkspace(db);

      const created = await Promise.all(
        Array.from({ length: 10 }, (_, index) =>
          createTask({ workspaceId: workspace.id, actorId: owner.id, title: `并发 ${index}` }, db),
        ),
      );

      expect(created.map((task) => task.number).sort((a, b) => a - b)).toEqual([
        1, 2, 3, 4, 5, 6, 7, 8, 9, 10,
      ]);
    });

    it("不同 workspace 编号独立从 1 开始", async () => {
      const { owner, workspace } = await setupWorkspace(db);
      const other = await createWorkspace(
        { prefix: nextTestPrefix(), name: uniqueName("Other") },
        owner.id,
        db,
      );

      await createTask({ workspaceId: workspace.id, actorId: owner.id, title: "A" }, db);
      const otherTask = await createTask(
        { workspaceId: other.id, actorId: owner.id, title: "B" },
        db,
      );

      expect(otherTask.number).toBe(1);
    });

    it("resolveTaskRef：编号命中 / 前缀不匹配 / uuid 命中 / 不存在编号 / 跨 workspace uuid 均为 null", async () => {
      const { owner, workspace } = await setupWorkspace(db);
      const other = await createWorkspace(
        { prefix: nextTestPrefix(), name: uniqueName("Other") },
        owner.id,
        db,
      );
      const task = await createTask({ workspaceId: workspace.id, actorId: owner.id, title: "编号任务" }, db);
      const otherTask = await createTask({ workspaceId: other.id, actorId: owner.id, title: "别的任务" }, db);

      expect(
        await resolveTaskRef(
          { workspaceId: workspace.id, workspacePrefix: workspace.prefix, taskRef: `${workspace.prefix}-${task.number}` },
          db,
        ),
      ).toBe(task.id);
      expect(
        await resolveTaskRef(
          { workspaceId: workspace.id, workspacePrefix: workspace.prefix, taskRef: `${other.prefix}-${otherTask.number}` },
          db,
        ),
      ).toBeNull();
      expect(
        await resolveTaskRef(
          { workspaceId: workspace.id, workspacePrefix: workspace.prefix, taskRef: `${workspace.prefix}-999` },
          db,
        ),
      ).toBeNull();
      expect(
        await resolveTaskRef(
          { workspaceId: workspace.id, workspacePrefix: workspace.prefix, taskRef: task.id },
          db,
        ),
      ).toBe(task.id);
      expect(
        await resolveTaskRef(
          { workspaceId: workspace.id, workspacePrefix: workspace.prefix, taskRef: otherTask.id },
          db,
        ),
      ).toBeNull();
      expect(
        await resolveTaskRef(
          { workspaceId: workspace.id, workspacePrefix: workspace.prefix, taskRef: "not-a-ref" },
          db,
        ),
      ).toBeNull();
    });

    it("任务详情 identifier = `${workspace.prefix}-${number}`", async () => {
      const { owner, workspace } = await setupWorkspace(db);
      const task = await createTask({ workspaceId: workspace.id, actorId: owner.id, title: "编号" }, db);

      const detail = await getTaskDetail(
        { workspaceId: workspace.id, taskId: task.id, actorId: owner.id },
        db,
      );
      expect(detail?.identifier).toBe(`${workspace.prefix}-${task.number}`);
      expect(detail?.identifier).toMatch(/^[A-Z][A-Z0-9]{1,4}-1$/);
    });
  });

  describe("编辑与改派", () => {
    it("member 改自己负责的任务成功", async () => {
      const { workspace, project } = await setupWorkspaceWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, workspace.id, member.id, "member");
      const task = await createTask(
        { workspaceId: workspace.id, projectId: project.id, actorId: member.id, title: "旧标题" },
        db,
      );

      const updated = await updateTask(
        {
          workspaceId: workspace.id,
          taskId: task.id,
          actorId: member.id,
          title: "新标题",
          status: "in_progress",
        },
        db,
      );

      expect(updated).toMatchObject({ title: "新标题", status: "in_progress" });
    });

    it("member 改他人任务被拒绝", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, workspace.id, member.id, "member");
      const task = await createTask(
        {
          workspaceId: workspace.id,
          projectId: project.id,
          actorId: owner.id,
          title: "owner 的任务",
          assigneeId: owner.id,
        },
        db,
      );

      await expect(
        updateTask(
          { workspaceId: workspace.id, taskId: task.id, actorId: member.id, title: "篡改" },
          db,
        ),
      ).rejects.toBeInstanceOf(TaskPermissionError);
    });

    it("owner 改他人任务：成功且原责任人收到 task_changed_by_admin", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, workspace.id, member.id, "member");
      const task = await createTask(
        {
          workspaceId: workspace.id,
          projectId: project.id,
          actorId: owner.id,
          title: "待办",
          assigneeId: member.id,
        },
        db,
      );

      await updateTask(
        {
          workspaceId: workspace.id,
          taskId: task.id,
          actorId: owner.id,
          title: "已调整",
          dueDate: "2026-11-01",
        },
        db,
      );

      const [row] = await db
        .select()
        .from(notifications)
        .where(
          and(
            eq(notifications.taskId, task.id),
            eq(notifications.type, "task_changed_by_admin"),
          ),
        );

      expect(row).toMatchObject({
        userId: member.id,
        actorId: owner.id,
        workspaceId: workspace.id,
      });
    });

    it("优先级：创建可带三档，更新未传不改、非法值拒绝", async () => {
      const { workspace, project } = await setupWorkspaceWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, workspace.id, member.id, "member");

      const task = await createTask(
        {
          workspaceId: workspace.id,
          projectId: project.id,
          actorId: member.id,
          title: "带优先级",
          priority: "high",
        },
        db,
      );
      expect(task.priority).toBe("high");

      const detail = await getTaskDetail(
        { workspaceId: workspace.id, taskId: task.id, actorId: member.id },
        db,
      );
      expect(detail?.priority).toBe("high");

      const lowered = await updateTask(
        { workspaceId: workspace.id, taskId: task.id, actorId: member.id, priority: "low" },
        db,
      );
      expect(lowered.priority).toBe("low");

      const untouched = await updateTask(
        { workspaceId: workspace.id, taskId: task.id, actorId: member.id, title: "改名不改优先级" },
        db,
      );
      expect(untouched.priority).toBe("low");

      await expect(
        updateTask(
          {
            workspaceId: workspace.id,
            taskId: task.id,
            actorId: member.id,
            priority: "urgent" as never,
          },
          db,
        ),
      ).rejects.toMatchObject({ field: "priority" });
    });

    it("owner 原样保存（字段值未变）不产生 task_changed_by_admin，也不推进 updatedAt", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, workspace.id, member.id, "member");
      const task = await createTask(
        {
          workspaceId: workspace.id,
          projectId: project.id,
          actorId: owner.id,
          title: "待办",
          description: "原始描述",
          dueDate: "2026-11-01",
          assigneeId: member.id,
        },
        db,
      );

      const saved = await updateTask(
        {
          workspaceId: workspace.id,
          taskId: task.id,
          actorId: owner.id,
          title: "待办",
          description: "原始描述",
          dueDate: "2026-11-01",
        },
        db,
      );

      expect(await countNotifications(db, task.id, "task_changed_by_admin")).toBe(0);
      expect(saved.updatedAt).toBe(task.updatedAt);
    });

    it("owner 改自己负责的任务不产生 task_changed_by_admin", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const task = await createTask(
        { workspaceId: workspace.id, projectId: project.id, actorId: owner.id, title: "自己的" },
        db,
      );

      await updateTask(
        { workspaceId: workspace.id, taskId: task.id, actorId: owner.id, title: "改过" },
        db,
      );

      expect(await countNotifications(db, task.id, "task_changed_by_admin")).toBe(0);
    });

    it("owner 改派：新责任人收到 task_assigned", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, workspace.id, member.id, "member");
      const task = await createTask(
        {
          workspaceId: workspace.id,
          projectId: project.id,
          actorId: owner.id,
          title: "改派",
          assigneeId: owner.id,
        },
        db,
      );

      const updated = await updateTask(
        { workspaceId: workspace.id, taskId: task.id, actorId: owner.id, assigneeId: member.id },
        db,
      );

      expect(updated.assigneeId).toBe(member.id);

      const [row] = await db
        .select()
        .from(notifications)
        .where(
          and(
            eq(notifications.taskId, task.id),
            eq(notifications.type, "task_assigned"),
          ),
        );

      expect(row).toMatchObject({
        userId: member.id,
        actorId: owner.id,
        workspaceId: workspace.id,
      });
    });

    it("member 改派自己的任务成功并通知新责任人", async () => {
      const { workspace, project } = await setupWorkspaceWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      const teammate = await createUser(db, uniqueName("teammate"));
      await addMember(db, workspace.id, member.id, "member");
      await addMember(db, workspace.id, teammate.id, "member");
      const task = await createTask(
        { workspaceId: workspace.id, projectId: project.id, actorId: member.id, title: "转交" },
        db,
      );

      const updated = await updateTask(
        {
          workspaceId: workspace.id,
          taskId: task.id,
          actorId: member.id,
          assigneeId: teammate.id,
        },
        db,
      );

      expect(updated.assigneeId).toBe(teammate.id);
      expect(await countNotifications(db, task.id, "task_assigned")).toBe(1);
    });

    it("member 改派他人任务被拒绝", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, workspace.id, member.id, "member");
      const task = await createTask(
        {
          workspaceId: workspace.id,
          projectId: project.id,
          actorId: owner.id,
          title: "别人的",
          assigneeId: owner.id,
        },
        db,
      );

      await expect(
        updateTask(
          {
            workspaceId: workspace.id,
            taskId: task.id,
            actorId: member.id,
            assigneeId: member.id,
          },
          db,
        ),
      ).rejects.toBeInstanceOf(TaskPermissionError);
    });

    it("改派给非成员或 guest：按字段 assigneeId 拒绝", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const outsider = await createUser(db, uniqueName("outsider"));
      const guest = await createUser(db, uniqueName("guest"));
      await addGuest(db, workspace.id, guest.id, [project.id]);
      const task = await createTask(
        { workspaceId: workspace.id, projectId: project.id, actorId: owner.id, title: "任务" },
        db,
      );

      await expect(
        updateTask(
          { workspaceId: workspace.id, taskId: task.id, actorId: owner.id, assigneeId: outsider.id },
          db,
        ),
      ).rejects.toMatchObject({ field: "assigneeId" });

      await expect(
        updateTask(
          { workspaceId: workspace.id, taskId: task.id, actorId: owner.id, assigneeId: guest.id },
          db,
        ),
      ).rejects.toMatchObject({ field: "assigneeId" });
    });

    it("状态翻 done 写 completed_at，重开清空，done→done 不变", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const task = await createTask(
        { workspaceId: workspace.id, projectId: project.id, actorId: owner.id, title: "状态流转" },
        db,
      );

      const readCompletedAt = async (): Promise<Date | null> => {
        const [row] = await db
          .select({ completedAt: tasks.completedAt })
          .from(tasks)
          .where(eq(tasks.id, task.id))
          .limit(1);
        return row!.completedAt;
      };

      expect(await readCompletedAt()).toBeNull();

      await updateTask(
        { workspaceId: workspace.id, taskId: task.id, actorId: owner.id, status: "done" },
        db,
      );
      const doneAt = await readCompletedAt();
      expect(doneAt).not.toBeNull();
      expect(Math.abs(doneAt!.getTime() - Date.now())).toBeLessThan(60_000);

      await updateTask(
        { workspaceId: workspace.id, taskId: task.id, actorId: owner.id, status: "todo" },
        db,
      );
      expect(await readCompletedAt()).toBeNull();

      await updateTask(
        { workspaceId: workspace.id, taskId: task.id, actorId: owner.id, status: "done" },
        db,
      );
      const t1 = await readCompletedAt();
      expect(t1).not.toBeNull();

      await updateTask(
        { workspaceId: workspace.id, taskId: task.id, actorId: owner.id, status: "done" },
        db,
      );
      expect((await readCompletedAt())!.getTime()).toBe(t1!.getTime());
    });

    it("更新只改传入字段、清空描述/日期、刷新 updatedAt", async () => {
      const { owner, workspace } = await setupWorkspace(db);
      const task = await createTask(
        {
          workspaceId: workspace.id,
          actorId: owner.id,
          title: "旧标题",
          description: "旧描述",
          startDate: "2026-10-28",
          dueDate: "2026-10-30",
        },
        db,
      );

      await db
        .update(tasks)
        .set({ updatedAt: new Date("2026-01-01T00:00:00.000Z") })
        .where(eq(tasks.id, task.id));

      const updated = await updateTask(
        {
          workspaceId: workspace.id,
          taskId: task.id,
          actorId: owner.id,
          title: "新标题",
          description: "新描述",
          startDate: "2026-12-01",
          dueDate: "2026-12-31",
          status: "done",
        },
        db,
      );

      expect(updated).toMatchObject({
        id: task.id,
        title: "新标题",
        description: "新描述",
        startDate: "2026-12-01",
        dueDate: "2026-12-31",
        status: "done",
      });
      expect(Date.parse(updated.updatedAt)).toBeGreaterThan(
        Date.parse("2026-01-01T00:00:00.000Z"),
      );

      const cleared = await updateTask(
        {
          workspaceId: workspace.id,
          taskId: task.id,
          actorId: owner.id,
          description: "   ",
          dueDate: null,
          startDate: null,
        },
        db,
      );
      expect(cleared.description).toBeUndefined();
      expect(cleared.dueDate).toBeUndefined();
      expect(cleared.startDate).toBeUndefined();
    });

    it("开始时间晚于截止时间被拦截", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);

      await expect(
        createTask(
          {
            workspaceId: workspace.id,
            projectId: project.id,
            actorId: owner.id,
            title: "格式",
            startDate: "2026/10/28",
          },
          db,
        ),
      ).rejects.toMatchObject({ field: "startDate" });
      await expect(
        createTask(
          {
            workspaceId: workspace.id,
            projectId: project.id,
            actorId: owner.id,
            title: "晚于截止",
            startDate: "2026-11-02",
            dueDate: "2026-11-01",
          },
          db,
        ),
      ).rejects.toMatchObject({ field: "startDate" });
      expect(await db.select().from(tasks)).toHaveLength(0);

      const task = await createTask(
        {
          workspaceId: workspace.id,
          projectId: project.id,
          actorId: owner.id,
          title: "日期联动",
          startDate: "2026-10-01",
          dueDate: "2026-10-31",
        },
        db,
      );

      await expect(
        updateTask(
          { workspaceId: workspace.id, taskId: task.id, actorId: owner.id, dueDate: "2026-09-30" },
          db,
        ),
      ).rejects.toMatchObject({ field: "startDate" });

      const updated = await updateTask(
        {
          workspaceId: workspace.id,
          taskId: task.id,
          actorId: owner.id,
          startDate: "2026-09-01",
          dueDate: "2026-09-30",
        },
        db,
      );
      expect(updated).toMatchObject({ startDate: "2026-09-01", dueDate: "2026-09-30" });
    });

    it("换项目：写入新项目并清空里程碑；projectId null 挪出项目", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const target = await createProject(
        { workspaceId: workspace.id, actorId: owner.id, name: uniqueName("Target") },
        db,
      );
      const milestone = await addProjectMilestone(
        {
          workspaceId: workspace.id,
          projectId: project.id,
          actorId: owner.id,
          name: uniqueName("M"),
          dueDate: "2026-12-20",
        },
        db,
      );
      const task = await createTask(
        {
          workspaceId: workspace.id,
          projectId: project.id,
          actorId: owner.id,
          title: uniqueName("T"),
          milestoneId: milestone.id,
        },
        db,
      );

      const moved = await updateTask(
        { workspaceId: workspace.id, taskId: task.id, actorId: owner.id, projectId: target.id },
        db,
      );
      expect(moved.projectId).toBe(target.id);
      expect(moved.milestoneId).toBeUndefined();

      const movedBack = await updateTask(
        { workspaceId: workspace.id, taskId: task.id, actorId: owner.id, projectId: project.id },
        db,
      );
      const reMilestoned = await updateTask(
        {
          workspaceId: workspace.id,
          taskId: task.id,
          actorId: owner.id,
          milestoneId: milestone.id,
        },
        db,
      );
      expect(reMilestoned.milestoneId).toBe(milestone.id);
      expect(movedBack.updatedAt).toBeTruthy();

      const loose = await updateTask(
        { workspaceId: workspace.id, taskId: task.id, actorId: owner.id, projectId: null },
        db,
      );
      expect(loose.projectId).toBeNull();
      expect(loose.milestoneId).toBeUndefined();
    });

    it("换项目：他 workspace 的项目 → projectNotFound", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const other = await setupWorkspaceWithProject(db);
      const task = await createTask(
        { workspaceId: workspace.id, projectId: project.id, actorId: owner.id, title: uniqueName("T") },
        db,
      );

      await expect(
        updateTask(
          { workspaceId: workspace.id, taskId: task.id, actorId: owner.id, projectId: other.project.id },
          db,
        ),
      ).rejects.toMatchObject({ field: "projectId", i18n: { key: "projectNotFound" } });
    });

    it("member 换他人任务的项目 → TaskPermissionError", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, workspace.id, member.id, "member");
      const target = await createProject(
        { workspaceId: workspace.id, actorId: owner.id, name: uniqueName("Target") },
        db,
      );
      const task = await createTask(
        {
          workspaceId: workspace.id,
          projectId: project.id,
          actorId: owner.id,
          title: uniqueName("T"),
          assigneeId: owner.id,
        },
        db,
      );

      await expect(
        updateTask(
          { workspaceId: workspace.id, taskId: task.id, actorId: member.id, projectId: target.id },
          db,
        ),
      ).rejects.toBeInstanceOf(TaskPermissionError);
    });

    it("换项目：带旧项目 milestoneId → milestoneInvalid", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const target = await createProject(
        { workspaceId: workspace.id, actorId: owner.id, name: uniqueName("Target") },
        db,
      );
      const milestone = await addProjectMilestone(
        {
          workspaceId: workspace.id,
          projectId: project.id,
          actorId: owner.id,
          name: uniqueName("M"),
          dueDate: "2026-12-20",
        },
        db,
      );
      const task = await createTask(
        {
          workspaceId: workspace.id,
          projectId: project.id,
          actorId: owner.id,
          title: uniqueName("T"),
          milestoneId: milestone.id,
        },
        db,
      );

      await expect(
        updateTask(
          {
            workspaceId: workspace.id,
            taskId: task.id,
            actorId: owner.id,
            projectId: target.id,
            milestoneId: milestone.id,
          },
          db,
        ),
      ).rejects.toMatchObject({ field: "milestoneId", i18n: { key: "milestoneInvalid" } });
    });

    it("projectId 传原值：不写库、updatedAt 不变；member 传原值仍走权限门", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, workspace.id, member.id, "member");
      const task = await createTask(
        {
          workspaceId: workspace.id,
          projectId: project.id,
          actorId: owner.id,
          title: uniqueName("T"),
          assigneeId: owner.id,
        },
        db,
      );

      const updated = await updateTask(
        { workspaceId: workspace.id, taskId: task.id, actorId: owner.id, projectId: project.id },
        db,
      );
      expect(updated.updatedAt).toBe(task.updatedAt);
      expect(updated.projectId).toBe(project.id);

      await expect(
        updateTask(
          { workspaceId: workspace.id, taskId: task.id, actorId: member.id, projectId: project.id },
          db,
        ),
      ).rejects.toBeInstanceOf(TaskPermissionError);
    });
  });

  describe("评论", () => {
    it("评论他人任务通知责任人；评论自己的任务不通知", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, workspace.id, member.id, "member");
      const task = await createTask(
        {
          workspaceId: workspace.id,
          projectId: project.id,
          actorId: owner.id,
          title: "讨论",
          assigneeId: member.id,
        },
        db,
      );

      await addComment(
        { workspaceId: workspace.id, taskId: task.id, actorId: owner.id, content: "  进度如何？  " },
        db,
      );

      expect(await countNotifications(db, task.id, "task_commented")).toBe(1);

      await addComment(
        { workspaceId: workspace.id, taskId: task.id, actorId: member.id, content: "已完成" },
        db,
      );

      expect(await countNotifications(db, task.id, "task_commented")).toBe(1);
    });

    it("幂等撞车：两名成员先后评论同一任务，评论两条、task_commented 一条", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const assignee = await createUser(db, uniqueName("assignee"));
      const first = await createUser(db, uniqueName("first"));
      const second = await createUser(db, uniqueName("second"));
      await addMember(db, workspace.id, assignee.id, "member");
      await addMember(db, workspace.id, first.id, "member");
      await addMember(db, workspace.id, second.id, "member");
      const task = await createTask(
        {
          workspaceId: workspace.id,
          projectId: project.id,
          actorId: owner.id,
          title: "多人评论",
          assigneeId: assignee.id,
        },
        db,
      );

      await addComment(
        { workspaceId: workspace.id, taskId: task.id, actorId: first.id, content: "一" },
        db,
      );
      await addComment(
        { workspaceId: workspace.id, taskId: task.id, actorId: second.id, content: "二" },
        db,
      );

      const commentRows = await db.select().from(comments).where(eq(comments.taskId, task.id));
      expect(commentRows).toHaveLength(2);
      expect(await countNotifications(db, task.id, "task_commented")).toBe(1);
    });

    it("非成员不能评论", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const outsider = await createUser(db, uniqueName("outsider"));
      const task = await createTask(
        { workspaceId: workspace.id, projectId: project.id, actorId: owner.id, title: "任务" },
        db,
      );

      await expect(
        addComment(
          { workspaceId: workspace.id, taskId: task.id, actorId: outsider.id, content: "路过" },
          db,
        ),
      ).rejects.toBeInstanceOf(DomainError);
    });

    it("只能删除自己的评论：删除他人的被拒绝，删除自己的成功", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, workspace.id, member.id, "member");
      const task = await createTask(
        { workspaceId: workspace.id, projectId: project.id, actorId: owner.id, title: "任务" },
        db,
      );
      const comment = await addComment(
        { workspaceId: workspace.id, taskId: task.id, actorId: member.id, content: "我的评论" },
        db,
      );

      await expect(
        deleteComment(
          {
            workspaceId: workspace.id,
            taskId: task.id,
            actorId: owner.id,
            commentId: comment.id,
          },
          db,
        ),
      ).rejects.toBeInstanceOf(DomainError);

      await deleteComment(
        {
          workspaceId: workspace.id,
          taskId: task.id,
          actorId: member.id,
          commentId: comment.id,
        },
        db,
      );
      expect(await db.select().from(comments).where(eq(comments.id, comment.id))).toHaveLength(0);
    });

    it("评论校验：空内容与超长内容按字段 content 拒绝", async () => {
      const { owner, workspace } = await setupWorkspace(db);
      const task = await createTask(
        { workspaceId: workspace.id, actorId: owner.id, title: "合法" },
        db,
      );

      await expect(
        addComment({ workspaceId: workspace.id, taskId: task.id, actorId: owner.id, content: "   " }, db),
      ).rejects.toMatchObject({ field: "content" });
      await expect(
        addComment(
          {
            workspaceId: workspace.id,
            taskId: task.id,
            actorId: owner.id,
            content: "b".repeat(501),
          },
          db,
        ),
      ).rejects.toMatchObject({ field: "content" });
    });
  });

  describe("子任务", () => {
    it("member 不能在他人任务上加子任务", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, workspace.id, member.id, "member");
      const task = await createTask(
        {
          workspaceId: workspace.id,
          projectId: project.id,
          actorId: owner.id,
          title: "任务",
          assigneeId: owner.id,
        },
        db,
      );

      await expect(
        addSubtask(
          { workspaceId: workspace.id, taskId: task.id, actorId: member.id, title: "拆解" },
          db,
        ),
      ).rejects.toBeInstanceOf(TaskPermissionError);
    });

    it("在自己的任务上加 / 勾 / 删子任务成功；勾选不改主任务状态与 updatedAt", async () => {
      const { workspace, project } = await setupWorkspaceWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, workspace.id, member.id, "member");
      const task = await createTask(
        { workspaceId: workspace.id, projectId: project.id, actorId: member.id, title: "任务" },
        db,
      );

      const subtask = await addSubtask(
        { workspaceId: workspace.id, taskId: task.id, actorId: member.id, title: "第一步" },
        db,
      );
      expect(subtask).toMatchObject({ taskId: task.id, title: "第一步", completed: false });

      const toggled = await toggleSubtask(
        {
          workspaceId: workspace.id,
          taskId: task.id,
          actorId: member.id,
          subtaskId: subtask.id,
          completed: true,
        },
        db,
      );
      expect(toggled.completed).toBe(true);
      expect(toggled.completedAt).toBeTruthy();

      const [taskRow] = await db.select().from(tasks).where(eq(tasks.id, task.id));
      expect(taskRow!.status).toBe("todo");
      expect(taskRow!.updatedAt.toISOString()).toBe(task.updatedAt);

      const reopened = await toggleSubtask(
        {
          workspaceId: workspace.id,
          taskId: task.id,
          actorId: member.id,
          subtaskId: subtask.id,
          completed: false,
        },
        db,
      );
      expect(reopened.completed).toBe(false);
      expect(reopened.completedAt).toBeUndefined();

      await removeSubtask(
        {
          workspaceId: workspace.id,
          taskId: task.id,
          actorId: member.id,
          subtaskId: subtask.id,
        },
        db,
      );
      expect(await db.select().from(subtasks).where(eq(subtasks.id, subtask.id))).toHaveLength(0);
    });

    it("子任务：跨任务删除被拒绝；标题非法按字段 title 拒绝", async () => {
      const { owner, workspace } = await setupWorkspace(db);
      const task = await createTask({ workspaceId: workspace.id, actorId: owner.id, title: "任务 A" }, db);
      const otherTask = await createTask(
        { workspaceId: workspace.id, actorId: owner.id, title: "任务 B" },
        db,
      );

      const subtask = await addSubtask(
        { workspaceId: workspace.id, taskId: task.id, actorId: owner.id, title: "可删" },
        db,
      );
      const [otherSubtask] = await db
        .insert(subtasks)
        .values({ taskId: otherTask.id, title: "另一个" })
        .returning();

      await expect(
        removeSubtask(
          {
            workspaceId: workspace.id,
            taskId: task.id,
            actorId: owner.id,
            subtaskId: otherSubtask!.id,
          },
          db,
        ),
      ).rejects.toBeInstanceOf(DomainError);

      await removeSubtask(
        { workspaceId: workspace.id, taskId: task.id, actorId: owner.id, subtaskId: subtask.id },
        db,
      );
      expect((await db.select().from(subtasks)).map((row) => row.id)).toEqual([
        otherSubtask!.id,
      ]);

      await expect(
        addSubtask(
          { workspaceId: workspace.id, taskId: task.id, actorId: owner.id, title: "   " },
          db,
        ),
      ).rejects.toMatchObject({ field: "title" });
      await expect(
        addSubtask(
          {
            workspaceId: workspace.id,
            taskId: task.id,
            actorId: owner.id,
            title: "a".repeat(101),
          },
          db,
        ),
      ).rejects.toMatchObject({ field: "title" });
    });
  });

  describe("可见性与查询", () => {
    it("非成员列表为空、详情与按 id 读取为 null、resolveVisibleTask 为 null", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const outsider = await createUser(db, uniqueName("outsider"));
      const task = await createTask(
        { workspaceId: workspace.id, projectId: project.id, actorId: owner.id, title: "私有" },
        db,
      );

      await expect(
        listProjectTasks({ workspaceId: workspace.id, projectId: project.id, actorId: outsider.id }, db),
      ).resolves.toEqual([]);
      await expect(
        listWorkspaceTasks({ workspaceId: workspace.id, actorId: outsider.id }, db),
      ).resolves.toEqual([]);
      await expect(
        getTaskDetail({ workspaceId: workspace.id, taskId: task.id, actorId: outsider.id }, db),
      ).resolves.toBeNull();
      await expect(getTaskById(task.id, outsider.id, db)).resolves.toBeNull();
      await expect(resolveVisibleTask(task.id, outsider.id, db)).resolves.toBeNull();
    });

    it("跨 workspace 操作按不存在拒绝", async () => {
      const first = await setupWorkspaceWithProject(db);
      const second = await setupWorkspaceWithProject(db);
      const task = await createTask(
        { workspaceId: first.workspace.id, projectId: first.project.id, actorId: first.owner.id, title: "跨空间" },
        db,
      );

      await expect(
        deleteTask(
          { workspaceId: second.workspace.id, taskId: task.id, actorId: second.owner.id },
          db,
        ),
      ).rejects.toMatchObject({ i18n: { key: "taskNotFound" } });
    });

    it("listProjectTasks 按创建时间升序并带子任务、责任人名与标签", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const tag = await createTag(
        { workspaceId: workspace.id, actorId: owner.id, name: uniqueName("Tag"), color: "purple" },
        db,
      );
      const first = await createTask(
        {
          workspaceId: workspace.id,
          projectId: project.id,
          actorId: owner.id,
          title: "第一",
          tagIds: [tag.id],
        },
        db,
      );
      await addSubtask(
        { workspaceId: workspace.id, taskId: first.id, actorId: owner.id, title: "子" },
        db,
      );
      const second = await createTask(
        { workspaceId: workspace.id, projectId: project.id, actorId: owner.id, title: "第二" },
        db,
      );

      await db
        .update(tasks)
        .set({ createdAt: new Date("2026-01-01T00:00:00Z") })
        .where(eq(tasks.id, first.id));
      await db
        .update(tasks)
        .set({ createdAt: new Date("2026-01-01T00:00:01Z") })
        .where(eq(tasks.id, second.id));

      const rows = await listProjectTasks(
        { workspaceId: workspace.id, projectId: project.id, actorId: owner.id },
        db,
      );

      expect(rows.map((row) => row.title)).toEqual(["第一", "第二"]);
      expect(rows[0]!.assigneeName).toBe(owner.nickname);
      expect(rows[0]!.subtasks).toHaveLength(1);
      expect(rows[0]!.tags?.map((item) => item.id)).toEqual([tag.id]);
    });

    it("listWorkspaceTasks：member 看到项目任务与零散任务，按创建时间升序", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const loose = await createTask(
        { workspaceId: workspace.id, actorId: owner.id, title: "零散" },
        db,
      );
      const inProject = await createTask(
        { workspaceId: workspace.id, projectId: project.id, actorId: owner.id, title: "项目内" },
        db,
      );

      const rows = await listWorkspaceTasks({ workspaceId: workspace.id, actorId: owner.id }, db);
      expect(rows.map((row) => row.id).sort()).toEqual([loose.id, inProject.id].sort());
      expect(rows.find((row) => row.id === loose.id)!.projectId).toBeNull();
    });

    it("未指派任务：assigneeName 为 null，member 不可编辑，owner 可改派", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, workspace.id, member.id, "member");

      const row = { id: crypto.randomUUID() };
      await db.insert(tasks).values({
        id: row.id,
        workspaceId: workspace.id,
        number: nextTaskNumber(),
        projectId: project.id,
        title: "孤儿任务",
        assigneeId: null,
        createdById: owner.id,
      });

      const rows = await listProjectTasks(
        { workspaceId: workspace.id, projectId: project.id, actorId: owner.id },
        db,
      );
      expect(rows.find((item) => item.id === row.id)!.assigneeName).toBeNull();

      await expect(
        updateTask(
          { workspaceId: workspace.id, taskId: row.id, actorId: member.id, title: "认领" },
          db,
        ),
      ).rejects.toBeInstanceOf(TaskPermissionError);

      const updated = await updateTask(
        { workspaceId: workspace.id, taskId: row.id, actorId: owner.id, assigneeId: member.id },
        db,
      );
      expect(updated.assigneeId).toBe(member.id);
    });

    it("详情组装：workspaceSlug / 责任人 / 项目 / 创建人 / 进度与评论作者名", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, workspace.id, member.id, "member");
      const task = await createTask(
        {
          workspaceId: workspace.id,
          projectId: project.id,
          actorId: owner.id,
          title: "详情",
          assigneeId: member.id,
        },
        db,
      );
      const done = await addSubtask(
        { workspaceId: workspace.id, taskId: task.id, actorId: owner.id, title: "已完成" },
        db,
      );
      const pending = await addSubtask(
        { workspaceId: workspace.id, taskId: task.id, actorId: owner.id, title: "未完成" },
        db,
      );
      await db
        .update(subtasks)
        .set({ createdAt: new Date("2026-01-01T00:00:00Z") })
        .where(eq(subtasks.id, done.id));
      await db
        .update(subtasks)
        .set({ createdAt: new Date("2026-01-01T00:00:01Z") })
        .where(eq(subtasks.id, pending.id));
      await toggleSubtask(
        {
          workspaceId: workspace.id,
          taskId: task.id,
          actorId: owner.id,
          subtaskId: done.id,
          completed: true,
        },
        db,
      );
      await addComment(
        { workspaceId: workspace.id, taskId: task.id, actorId: owner.id, content: "评论" },
        db,
      );
      await db
        .update(users)
        .set({ email: "member@example.com" })
        .where(eq(users.id, member.id));

      const detail = await getTaskDetail(
        { workspaceId: workspace.id, taskId: task.id, actorId: member.id },
        db,
      );

      expect(detail).toMatchObject({
        id: task.id,
        workspaceId: workspace.id,
        workspaceSlug: workspace.slug,
        assigneeName: member.nickname,
        assigneeEmail: "member@example.com",
        creatorName: owner.nickname,
        subtasks: [
          expect.objectContaining({ title: "已完成", completed: true }),
          expect.objectContaining({ title: "未完成", completed: false }),
        ],
        comments: [expect.objectContaining({ content: "评论", authorName: owner.nickname })],
      });
      expect(detail!.projectName).toBeTruthy();
      expect(detail!.progress).toBe(0.5);
      expect(detail).not.toHaveProperty("spaceType");
    });

    it("详情：零散任务 projectName 为 null，无子任务时 progress 按状态计算", async () => {
      const { owner, workspace } = await setupWorkspace(db);
      const task = await createTask(
        { workspaceId: workspace.id, actorId: owner.id, title: "散任务" },
        db,
      );

      const todoDetail = await getTaskDetail(
        { workspaceId: workspace.id, taskId: task.id, actorId: owner.id },
        db,
      );
      expect(todoDetail!.projectName).toBeNull();
      expect(todoDetail!.progress).toBe(0);
      expect(todoDetail!.workspaceSlug).toBe(workspace.slug);

      await updateTask(
        { workspaceId: workspace.id, taskId: task.id, actorId: owner.id, status: "in_progress" },
        db,
      );
      const inProgressDetail = await getTaskDetail(
        { workspaceId: workspace.id, taskId: task.id, actorId: owner.id },
        db,
      );
      expect(inProgressDetail!.progress).toBe(0.5);
    });

    it("详情：非 UUID taskId 返回 null", async () => {
      const { owner, workspace } = await setupWorkspace(db);
      await expect(
        getTaskDetail({ workspaceId: workspace.id, taskId: "not-a-uuid", actorId: owner.id }, db),
      ).resolves.toBeNull();
    });

    it("resolveVisibleTask / getTaskById：成员返回 workspace 上下文", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, workspace.id, member.id, "member");
      const task = await createTask(
        {
          workspaceId: workspace.id,
          projectId: project.id,
          actorId: owner.id,
          title: "成员可见",
          assigneeId: owner.id,
        },
        db,
      );

      const context = await resolveVisibleTask(task.id, member.id, db);
      expect(context).toMatchObject({
        task: expect.objectContaining({ id: task.id, workspaceId: workspace.id }),
        workspace: expect.objectContaining({ id: workspace.id, slug: workspace.slug }),
        membership: expect.objectContaining({
          workspaceId: workspace.id,
          userId: member.id,
          role: "member",
        }),
        guestProjectIds: [],
      });
      await expect(getTaskById(task.id, member.id, db)).resolves.toMatchObject({
        id: task.id,
        workspaceId: workspace.id,
      });
      await expect(resolveVisibleTask(crypto.randomUUID(), member.id, db)).resolves.toBeNull();
      await expect(resolveVisibleTask("not-a-uuid", member.id, db)).resolves.toBeNull();
    });

    it("详情与列表：任务校验前拦截非法标题/日期/状态", async () => {
      const { owner, workspace } = await setupWorkspace(db);

      await expect(
        createTask({ workspaceId: workspace.id, actorId: owner.id, title: "   " }, db),
      ).rejects.toMatchObject({ field: "title" });
      await expect(
        createTask({ workspaceId: workspace.id, actorId: owner.id, title: "a".repeat(201) }, db),
      ).rejects.toMatchObject({ field: "title" });
      await expect(
        createTask(
          { workspaceId: workspace.id, actorId: owner.id, title: "合法", dueDate: "2026/11/01" },
          db,
        ),
      ).rejects.toMatchObject({ field: "dueDate" });
      await expect(
        createTask(
          { workspaceId: workspace.id, actorId: owner.id, title: "合法", dueDate: "2026-02-31" },
          db,
        ),
      ).rejects.toMatchObject({ field: "dueDate" });
      await expect(
        createTask(
          { workspaceId: workspace.id, actorId: owner.id, title: "合法", startDate: "2026/10/28" },
          db,
        ),
      ).rejects.toMatchObject({ field: "startDate" });

      const task = await createTask(
        { workspaceId: workspace.id, actorId: owner.id, title: "合法" },
        db,
      );
      await expect(
        updateTask(
          {
            workspaceId: workspace.id,
            taskId: task.id,
            actorId: owner.id,
            status: "blocked" as TaskStatus,
          },
          db,
        ),
      ).rejects.toMatchObject({ field: "status" });
    });
  });

  describe("guest 可见性与权限", () => {
    async function setupGuestScenario() {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const otherProject = await createProject(
        { workspaceId: workspace.id, actorId: owner.id, name: uniqueName("Other") },
        db,
      );
      const guest = await createUser(db, uniqueName("guest"));
      await addGuest(db, workspace.id, guest.id, [project.id]);
      const allowed = await createTask(
        { workspaceId: workspace.id, projectId: project.id, actorId: owner.id, title: "Allowed" },
        db,
      );
      const denied = await createTask(
        { workspaceId: workspace.id, projectId: otherProject.id, actorId: owner.id, title: "Denied" },
        db,
      );
      const loose = await createTask(
        { workspaceId: workspace.id, actorId: owner.id, title: "Loose" },
        db,
      );
      return { owner, workspace, project, otherProject, guest, allowed, denied, loose };
    }

    it("白名单项目任务可读；非白名单项目任务与零散任务一律 not-found / 空", async () => {
      const { workspace, project, otherProject, guest, allowed, denied, loose } =
        await setupGuestScenario();

      expect(
        (await listProjectTasks(
          { workspaceId: workspace.id, projectId: project.id, actorId: guest.id },
          db,
        )).map((row) => row.id),
      ).toEqual([allowed.id]);
      expect(
        await listProjectTasks(
          { workspaceId: workspace.id, projectId: otherProject.id, actorId: guest.id },
          db,
        ),
      ).toEqual([]);
      expect(
        (await listWorkspaceTasks({ workspaceId: workspace.id, actorId: guest.id }, db)).map(
          (row) => row.id,
        ),
      ).toEqual([allowed.id]);

      await expect(
        getTaskDetail({ workspaceId: workspace.id, taskId: allowed.id, actorId: guest.id }, db),
      ).resolves.toMatchObject({ id: allowed.id, workspaceId: workspace.id });
      await expect(
        getTaskDetail({ workspaceId: workspace.id, taskId: denied.id, actorId: guest.id }, db),
      ).resolves.toBeNull();
      await expect(
        getTaskDetail({ workspaceId: workspace.id, taskId: loose.id, actorId: guest.id }, db),
      ).resolves.toBeNull();
      await expect(getTaskById(allowed.id, guest.id, db)).resolves.toMatchObject({
        id: allowed.id,
      });
      await expect(getTaskById(denied.id, guest.id, db)).resolves.toBeNull();
      await expect(getTaskById(loose.id, guest.id, db)).resolves.toBeNull();

      const context = await resolveVisibleTask(allowed.id, guest.id, db);
      expect(context).toMatchObject({
        task: expect.objectContaining({ id: allowed.id }),
        workspace: expect.objectContaining({ id: workspace.id }),
        membership: expect.objectContaining({ role: "guest" }),
        guestProjectIds: [project.id],
      });
      await expect(resolveVisibleTask(denied.id, guest.id, db)).resolves.toBeNull();
      await expect(resolveVisibleTask(loose.id, guest.id, db)).resolves.toBeNull();
    });

    it("guest 不能建任务、评论、编辑/删除/改派/子任务/打标/批量操作", async () => {
      const { owner, workspace, project, otherProject, guest, allowed, denied } =
        await setupGuestScenario();
      const ownerSubtask = await addSubtask(
        { workspaceId: workspace.id, taskId: allowed.id, actorId: owner.id, title: "子任务" },
        db,
      );
      const ownerComment = await addComment(
        { workspaceId: workspace.id, taskId: allowed.id, actorId: owner.id, content: "评论" },
        db,
      );
      const tag = await createTag(
        { workspaceId: workspace.id, actorId: owner.id, name: uniqueName("Tag"), color: "mint" },
        db,
      );

      await expect(
        createTask(
          { workspaceId: workspace.id, projectId: project.id, actorId: guest.id, title: "游客任务" },
          db,
        ),
      ).rejects.toBeInstanceOf(DomainError);

      await expect(
        updateTask(
          { workspaceId: workspace.id, taskId: allowed.id, actorId: guest.id, title: "篡改" },
          db,
        ),
      ).rejects.toBeInstanceOf(TaskPermissionError);
      await expect(
        updateTask(
          { workspaceId: workspace.id, taskId: denied.id, actorId: guest.id, title: "篡改" },
          db,
        ),
      ).rejects.toMatchObject({ i18n: { key: "taskNotFound" } });

      await expect(
        deleteTask({ workspaceId: workspace.id, taskId: allowed.id, actorId: guest.id }, db),
      ).rejects.toBeInstanceOf(TaskPermissionError);
      await expect(
        deleteTask({ workspaceId: workspace.id, taskId: denied.id, actorId: guest.id }, db),
      ).rejects.toMatchObject({ i18n: { key: "taskNotFound" } });

      await expect(
        addSubtask(
          { workspaceId: workspace.id, taskId: allowed.id, actorId: guest.id, title: "拆解" },
          db,
        ),
      ).rejects.toBeInstanceOf(TaskPermissionError);
      await expect(
        toggleSubtask(
          {
            workspaceId: workspace.id,
            taskId: allowed.id,
            actorId: guest.id,
            subtaskId: ownerSubtask.id,
            completed: true,
          },
          db,
        ),
      ).rejects.toBeInstanceOf(TaskPermissionError);
      await expect(
        removeSubtask(
          {
            workspaceId: workspace.id,
            taskId: allowed.id,
            actorId: guest.id,
            subtaskId: ownerSubtask.id,
          },
          db,
        ),
      ).rejects.toBeInstanceOf(TaskPermissionError);

      await expect(
        addComment(
          { workspaceId: workspace.id, taskId: allowed.id, actorId: guest.id, content: "路过" },
          db,
        ),
      ).rejects.toBeInstanceOf(DomainError);
      await expect(
        addComment(
          { workspaceId: workspace.id, taskId: denied.id, actorId: guest.id, content: "路过" },
          db,
        ),
      ).rejects.toMatchObject({ i18n: { key: "taskNotFound" } });
      await expect(
        deleteComment(
          {
            workspaceId: workspace.id,
            taskId: allowed.id,
            actorId: guest.id,
            commentId: ownerComment.id,
          },
          db,
        ),
      ).rejects.toBeInstanceOf(DomainError);

      await expect(
        setTaskTags(
          { workspaceId: workspace.id, taskId: allowed.id, actorId: guest.id, tagIds: [tag.id] },
          db,
        ),
      ).rejects.toBeInstanceOf(TaskPermissionError);
      await expect(
        setTaskTags(
          { workspaceId: workspace.id, taskId: denied.id, actorId: guest.id, tagIds: [tag.id] },
          db,
        ),
      ).rejects.toMatchObject({ i18n: { key: "taskNotFound" } });

      await expect(
        updateTasks(
          {
            workspaceId: workspace.id,
            actorId: guest.id,
            ids: [allowed.id],
            patch: { status: "done" },
          },
          db,
        ),
      ).rejects.toBeInstanceOf(TaskPermissionError);
      await expect(
        updateTasks(
          {
            workspaceId: workspace.id,
            actorId: guest.id,
            ids: [denied.id],
            patch: { status: "done" },
          },
          db,
        ),
      ).rejects.toMatchObject({ i18n: { key: "taskNotFound" } });
      await expect(
        deleteTasks({ workspaceId: workspace.id, actorId: guest.id, ids: [allowed.id] }, db),
      ).rejects.toBeInstanceOf(TaskPermissionError);
      await expect(
        deleteTasks({ workspaceId: workspace.id, actorId: guest.id, ids: [denied.id] }, db),
      ).rejects.toMatchObject({ i18n: { key: "taskNotFound" } });

      expect(otherProject.id).toBeTruthy();
      const stored = await db.select().from(tasks);
      expect(stored).toHaveLength(3);
    });

    it("guest 的我的任务不包含任何任务", async () => {
      const { workspace, project, guest } = await setupGuestScenario();
      await db.insert(tasks).values({
        workspaceId: workspace.id,
        number: nextTaskNumber(),
        projectId: project.id,
        title: "直插指派给游客",
        status: "todo",
        assigneeId: guest.id,
        createdById: guest.id,
      });

      await expect(listMyTasks(guest.id, {}, db)).resolves.toEqual([]);
    });
  });

  describe("任务打标", () => {
    async function setupTask() {
      const fixture = await setupWorkspaceWithProject(db);
      const task = await createTask(
        {
          workspaceId: fixture.workspace.id,
          actorId: fixture.owner.id,
          projectId: fixture.project.id,
          title: uniqueName("Tagged"),
        },
        db,
      );
      return { ...fixture, task };
    }

    it("设置并全量覆写标签；空数组清空；仅标签变更不推进 updated_at", async () => {
      const { owner, workspace, task } = await setupTask();
      const tagA = await createTag(
        { workspaceId: workspace.id, actorId: owner.id, name: uniqueName("A"), color: "purple" },
        db,
      );
      const tagB = await createTag(
        { workspaceId: workspace.id, actorId: owner.id, name: uniqueName("B"), color: "mint" },
        db,
      );

      const before = await db.select().from(tasks).where(eq(tasks.id, task.id)).limit(1);
      const updatedAtBefore = before[0]!.updatedAt;

      await setTaskTags(
        { workspaceId: workspace.id, taskId: task.id, actorId: owner.id, tagIds: [tagA.id] },
        db,
      );
      let rows = await db.select().from(taskTags).where(eq(taskTags.taskId, task.id));
      expect(rows.map((r) => r.tagId)).toEqual([tagA.id]);

      await setTaskTags(
        {
          workspaceId: workspace.id,
          taskId: task.id,
          actorId: owner.id,
          tagIds: [tagB.id, tagA.id],
        },
        db,
      );
      rows = await db.select().from(taskTags).where(eq(taskTags.taskId, task.id));
      expect(new Set(rows.map((r) => r.tagId))).toEqual(new Set([tagA.id, tagB.id]));

      await setTaskTags(
        { workspaceId: workspace.id, taskId: task.id, actorId: owner.id, tagIds: [] },
        db,
      );
      rows = await db.select().from(taskTags).where(eq(taskTags.taskId, task.id));
      expect(rows).toHaveLength(0);

      const after = await db.select().from(tasks).where(eq(tasks.id, task.id)).limit(1);
      expect(after[0]!.updatedAt.getTime()).toBe(updatedAtBefore.getTime());
    });

    it("越界 tagId（其他空间的标签）与不存在 tagId 被拒", async () => {
      const { owner, workspace, task } = await setupTask();
      const other = await setupWorkspace(db);
      const foreignTag = await createTag(
        {
          workspaceId: other.workspace.id,
          actorId: other.owner.id,
          name: uniqueName("Foreign"),
          color: "coral",
        },
        db,
      );

      await expect(
        setTaskTags(
          { workspaceId: workspace.id, taskId: task.id, actorId: owner.id, tagIds: [foreignTag.id] },
          db,
        ),
      ).rejects.toMatchObject({ i18n: { key: "tagInvalidForSpace" }, field: "tags" });

      await expect(
        setTaskTags(
          {
            workspaceId: workspace.id,
            taskId: task.id,
            actorId: owner.id,
            tagIds: [crypto.randomUUID()],
          },
          db,
        ),
      ).rejects.toMatchObject({ i18n: { key: "tagInvalidForSpace" }, field: "tags" });
    });

    it("给任务提交 project 类型标签 → tagTypeMismatch", async () => {
      const { owner, workspace, task } = await setupTask();
      const projectTag = await createTag(
        {
          workspaceId: workspace.id,
          actorId: owner.id,
          name: uniqueName("PT"),
          color: "mint",
          type: "project",
        },
        db,
      );

      await expect(
        setTaskTags(
          { workspaceId: workspace.id, taskId: task.id, actorId: owner.id, tagIds: [projectTag.id] },
          db,
        ),
      ).rejects.toMatchObject({ i18n: { key: "tagTypeMismatch" }, field: "tags" });
    });

    it("member 可给被指派任务打标；他人任务被拒（task:edit）；仅标签更新路径同样鉴权", async () => {
      const fixture = await setupWorkspaceWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, fixture.workspace.id, member.id, "member");
      const mine = await createTask(
        {
          workspaceId: fixture.workspace.id,
          actorId: fixture.owner.id,
          projectId: fixture.project.id,
          title: "Mine",
          assigneeId: member.id,
        },
        db,
      );
      const others = await createTask(
        {
          workspaceId: fixture.workspace.id,
          actorId: fixture.owner.id,
          projectId: fixture.project.id,
          title: "Others",
        },
        db,
      );
      const tag = await createTag(
        {
          workspaceId: fixture.workspace.id,
          actorId: fixture.owner.id,
          name: uniqueName("M"),
          color: "mint",
        },
        db,
      );

      await expect(
        setTaskTags(
          {
            workspaceId: fixture.workspace.id,
            taskId: mine.id,
            actorId: member.id,
            tagIds: [tag.id],
          },
          db,
        ),
      ).resolves.toBeTruthy();

      await expect(
        setTaskTags(
          { workspaceId: fixture.workspace.id, taskId: others.id, actorId: member.id, tagIds: [] },
          db,
        ),
      ).rejects.toBeInstanceOf(TaskPermissionError);

      await expect(
        updateTask(
          { workspaceId: fixture.workspace.id, taskId: others.id, actorId: member.id, tagIds: [] },
          db,
        ),
      ).rejects.toBeInstanceOf(TaskPermissionError);
    });
  });

  describe("任务里程碑关联", () => {
    it("create/update 接受本项目 milestoneId；无项目或他项目里程碑 → milestoneInvalid；删除后脱钩", async () => {
      const fixture = await setupWorkspaceWithProject(db);
      const other = await setupWorkspaceWithProject(db);
      const ownMilestone = await addProjectMilestone(
        {
          workspaceId: fixture.workspace.id,
          projectId: fixture.project.id,
          actorId: fixture.owner.id,
          name: "本项节点",
          dueDate: "2026-12-20",
        },
        db,
      );
      const foreignMilestone = await addProjectMilestone(
        {
          workspaceId: other.workspace.id,
          projectId: other.project.id,
          actorId: other.owner.id,
          name: "外部节点",
          dueDate: "2026-12-20",
        },
        db,
      );

      const task = await createTask(
        {
          workspaceId: fixture.workspace.id,
          projectId: fixture.project.id,
          actorId: fixture.owner.id,
          title: "带里程碑",
          milestoneId: ownMilestone.id,
        },
        db,
      );
      expect(task.milestoneId).toBe(ownMilestone.id);

      await expect(
        createTask(
          {
            workspaceId: fixture.workspace.id,
            projectId: fixture.project.id,
            actorId: fixture.owner.id,
            title: "外部里程碑",
            milestoneId: foreignMilestone.id,
          },
          db,
        ),
      ).rejects.toMatchObject({ field: "milestoneId", i18n: { key: "milestoneInvalid" } });

      await expect(
        createTask(
          {
            workspaceId: fixture.workspace.id,
            actorId: fixture.owner.id,
            title: "零散挂里程碑",
            milestoneId: ownMilestone.id,
          },
          db,
        ),
      ).rejects.toMatchObject({ field: "milestoneId", i18n: { key: "milestoneInvalid" } });

      const cleared = await updateTask(
        { workspaceId: fixture.workspace.id, taskId: task.id, actorId: fixture.owner.id, milestoneId: null },
        db,
      );
      expect(cleared.milestoneId).toBeUndefined();

      const setAgain = await updateTask(
        {
          workspaceId: fixture.workspace.id,
          taskId: task.id,
          actorId: fixture.owner.id,
          milestoneId: ownMilestone.id,
        },
        db,
      );
      expect(setAgain.milestoneId).toBe(ownMilestone.id);

      await db
        .delete(projectMilestones)
        .where(eq(projectMilestones.id, ownMilestone.id));

      const rows = await db.select().from(tasks).where(eq(tasks.id, task.id));
      expect(rows[0]!.milestoneId).toBeNull();
    });
  });

  describe("listMyTasks", () => {
    it("跨 workspace 聚合指派给我的任务；workspaceSlug 取代 spaceRef/spaceKind", async () => {
      const actor = await createUser(db, uniqueName("actor"));
      const ownWorkspace = await createWorkspace({ prefix: nextTestPrefix(), name: uniqueName("Own") }, actor.id, db);
      const ownProject = await createProject(
        { workspaceId: ownWorkspace.id, actorId: actor.id, name: uniqueName("OwnProj") },
        db,
      );
      const second = await setupWorkspaceWithProject(db);
      await addMember(db, second.workspace.id, actor.id, "member");
      const foreign = await setupWorkspaceWithProject(db);
      const stranger = await createUser(db, uniqueName("stranger"));
      const otherMember = await createUser(db, uniqueName("other"));
      await addMember(db, ownWorkspace.id, otherMember.id, "member");

      const ownProjectTask = await createTask(
        {
          workspaceId: ownWorkspace.id,
          projectId: ownProject.id,
          actorId: actor.id,
          title: "Own project",
          dueDate: "2026-12-15",
        },
        db,
      );
      const ownLoose = await createTask(
        { workspaceId: ownWorkspace.id, actorId: actor.id, title: "Own loose" },
        db,
      );
      const ownTheirs = await createTask(
        {
          workspaceId: ownWorkspace.id,
          projectId: ownProject.id,
          actorId: actor.id,
          title: "Own theirs",
          assigneeId: otherMember.id,
        },
        db,
      );
      const secondMine = await createTask(
        {
          workspaceId: second.workspace.id,
          projectId: second.project.id,
          actorId: actor.id,
          title: "Second mine",
          dueDate: "2026-12-16",
        },
        db,
      );
      const secondTheirs = await createTask(
        {
          workspaceId: second.workspace.id,
          projectId: second.project.id,
          actorId: second.owner.id,
          title: "Second theirs",
          assigneeId: second.owner.id,
          dueDate: "2026-12-17",
        },
        db,
      );
      const [foreignAssigned] = await db
        .insert(tasks)
        .values({
          workspaceId: foreign.workspace.id,
          number: nextTaskNumber(),
          projectId: foreign.project.id,
          title: "Foreign assigned",
          status: "todo",
          assigneeId: actor.id,
          createdById: stranger.id,
          dueDate: "2026-12-18",
        })
        .returning({ id: tasks.id });

      const items = await listMyTasks(actor.id, {}, db);
      const ids = items.map((item) => item.id);

      expect(ids).toHaveLength(3);
      expect(ids).toEqual(expect.arrayContaining([ownProjectTask.id, ownLoose.id, secondMine.id]));
      expect(ids).not.toContain(ownTheirs.id);
      expect(ids).not.toContain(secondTheirs.id);
      expect(ids).not.toContain(foreignAssigned!.id);

      const byId = new Map(items.map((item) => [item.id, item]));
      expect(byId.get(ownProjectTask.id)).toMatchObject({
        workspaceSlug: ownWorkspace.slug,
        projectSlug: ownProject.slug,
        assigneeId: actor.id,
        dueDate: "2026-12-15",
        status: "todo",
        priority: "medium",
      });
      expect(byId.get(ownLoose.id)).toMatchObject({
        workspaceSlug: ownWorkspace.slug,
        projectSlug: null,
        dueDate: null,
      });
      expect(byId.get(secondMine.id)).toMatchObject({
        workspaceSlug: second.workspace.slug,
        projectSlug: second.project.slug,
        assigneeId: actor.id,
        dueDate: "2026-12-16",
      });
      expect(Object.keys(byId.get(ownProjectTask.id)!).sort()).toEqual([
        "assigneeId",
        "completedAt",
        "description",
        "dueDate",
        "id",
        "number",
        "priority",
        "projectSlug",
        "startDate",
        "status",
        "title",
        "updatedAt",
        "workspaceSlug",
      ]);
      expect(typeof byId.get(ownProjectTask.id)!.updatedAt).toBe("string");
      expect(byId.get(ownProjectTask.id)!.completedAt).toBeNull();
    });

    it("from/to 按 due_date 含端点过滤：窗内与端点命中，窗外与无截止排除", async () => {
      const { owner, workspace } = await setupWorkspace(db);
      const onFrom = await createTask(
        { workspaceId: workspace.id, actorId: owner.id, title: "On from", dueDate: "2026-12-10" },
        db,
      );
      const inside = await createTask(
        { workspaceId: workspace.id, actorId: owner.id, title: "Inside", dueDate: "2026-12-15" },
        db,
      );
      const onTo = await createTask(
        { workspaceId: workspace.id, actorId: owner.id, title: "On to", dueDate: "2026-12-20" },
        db,
      );
      const before = await createTask(
        { workspaceId: workspace.id, actorId: owner.id, title: "Before", dueDate: "2026-12-09" },
        db,
      );
      const after = await createTask(
        { workspaceId: workspace.id, actorId: owner.id, title: "After", dueDate: "2026-12-21" },
        db,
      );
      const noDue = await createTask(
        { workspaceId: workspace.id, actorId: owner.id, title: "No due" },
        db,
      );

      const items = await listMyTasks(owner.id, { from: "2026-12-10", to: "2026-12-20" }, db);
      const ids = items.map((item) => item.id);

      expect(ids).toHaveLength(3);
      expect(ids).toEqual(expect.arrayContaining([onFrom.id, inside.id, onTo.id]));
      expect(ids).not.toContain(before.id);
      expect(ids).not.toContain(after.id);
      expect(ids).not.toContain(noDue.id);
    });

    it("overdue / dueSoon / status 过滤按服务端上海今日判定", async () => {
      const { owner, workspace } = await setupWorkspace(db);
      const today = todayInShanghai();

      const overdue = await createTask(
        { workspaceId: workspace.id, actorId: owner.id, title: "Late", dueDate: addDays(today, -2) },
        db,
      );
      const dueToday = await createTask(
        { workspaceId: workspace.id, actorId: owner.id, title: "Today", dueDate: today },
        db,
      );
      const dueTomorrow = await createTask(
        { workspaceId: workspace.id, actorId: owner.id, title: "Tomorrow", dueDate: addDays(today, 1) },
        db,
      );
      const donePast = await createTask(
        { workspaceId: workspace.id, actorId: owner.id, title: "Done late", dueDate: addDays(today, -3) },
        db,
      );
      await updateTask(
        { workspaceId: workspace.id, taskId: donePast.id, actorId: owner.id, status: "done" },
        db,
      );
      const future = await createTask(
        { workspaceId: workspace.id, actorId: owner.id, title: "Future", dueDate: addDays(today, 5) },
        db,
      );

      const overdueItems = await listMyTasks(owner.id, { overdue: true }, db);
      expect(overdueItems.map((item) => item.id)).toEqual([overdue.id]);

      const dueSoonItems = await listMyTasks(owner.id, { dueSoon: true }, db);
      expect(dueSoonItems.map((item) => item.id).sort()).toEqual(
        [dueToday.id, dueTomorrow.id].sort(),
      );

      const doneItems = await listMyTasks(owner.id, { status: "done" }, db);
      expect(doneItems.map((item) => item.id)).toEqual([donePast.id]);

      const futureIds = (await listMyTasks(owner.id, {}, db)).map((item) => item.id);
      expect(futureIds).toContain(future.id);
    });

    it("workspaceId / projectIds 范围参数把结果压到指定工作空间与项目", async () => {
      const actor = await createUser(db, uniqueName("actor"));
      const workspaceA = await createWorkspace({ prefix: nextTestPrefix(), name: uniqueName("A") }, actor.id, db);
      const projectA1 = await createProject(
        { workspaceId: workspaceA.id, actorId: actor.id, name: uniqueName("ProjA1") },
        db,
      );
      const projectA2 = await createProject(
        { workspaceId: workspaceA.id, actorId: actor.id, name: uniqueName("ProjA2") },
        db,
      );
      const workspaceB = await setupWorkspaceWithProject(db);
      await addMember(db, workspaceB.workspace.id, actor.id, "member");

      const loose = await createTask(
        { workspaceId: workspaceA.id, actorId: actor.id, title: uniqueName("Loose") },
        db,
      );
      const inA1 = await createTask(
        {
          workspaceId: workspaceA.id,
          projectId: projectA1.id,
          actorId: actor.id,
          title: uniqueName("A1"),
        },
        db,
      );
      const inA2 = await createTask(
        {
          workspaceId: workspaceA.id,
          projectId: projectA2.id,
          actorId: actor.id,
          title: uniqueName("A2"),
        },
        db,
      );
      const inB = await createTask(
        {
          workspaceId: workspaceB.workspace.id,
          projectId: workspaceB.project.id,
          actorId: actor.id,
          title: uniqueName("B1"),
        },
        db,
      );

      const unscoped = await listMyTasks(actor.id, {}, db);
      expect(unscoped.map((item) => item.id)).toEqual(
        expect.arrayContaining([loose.id, inA1.id, inA2.id, inB.id]),
      );

      const byWorkspace = await listMyTasks(actor.id, { workspaceId: workspaceA.id }, db);
      expect(byWorkspace.map((item) => item.id).sort()).toEqual(
        [loose.id, inA1.id, inA2.id].sort(),
      );

      const byProject = await listMyTasks(
        actor.id,
        { workspaceId: workspaceA.id, projectIds: [projectA2.id] },
        db,
      );
      expect(byProject.map((item) => item.id)).toEqual([inA2.id]);

      const byEmptyWhitelist = await listMyTasks(
        actor.id,
        { workspaceId: workspaceA.id, projectIds: [] },
        db,
      );
      expect(byEmptyWhitelist).toEqual([]);
    });
  });

  describe("批量更新与批量删除", () => {
    it("owner 批量改状态：全部行更新、count 正确、done 语义落 completedAt", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const t1 = await createTask(
        { workspaceId: workspace.id, projectId: project.id, actorId: owner.id, title: "批量 A" },
        db,
      );
      const t2 = await createTask(
        { workspaceId: workspace.id, projectId: project.id, actorId: owner.id, title: "批量 B" },
        db,
      );

      const count = await updateTasks(
        {
          workspaceId: workspace.id,
          actorId: owner.id,
          ids: [t1.id, t2.id],
          patch: { status: "done" },
        },
        db,
      );

      expect(count).toBe(2);
      const refreshed1 = (await getTaskDetail(
        { workspaceId: workspace.id, taskId: t1.id, actorId: owner.id },
        db,
      ))!;
      expect(refreshed1.status).toBe("done");
      const row1 = await db
        .select({ completedAt: tasks.completedAt })
        .from(tasks)
        .where(eq(tasks.id, t1.id));
      expect(row1[0]?.completedAt).not.toBeNull();
    });

    it("member 批量更新含他人任务：整体回滚（all-or-nothing）", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, workspace.id, member.id, "member");
      const own = await createTask(
        { workspaceId: workspace.id, projectId: project.id, actorId: member.id, title: "member 自己的" },
        db,
      );
      const others = await createTask(
        { workspaceId: workspace.id, projectId: project.id, actorId: owner.id, title: "owner 的" },
        db,
      );

      await expect(
        updateTasks(
          {
            workspaceId: workspace.id,
            actorId: member.id,
            ids: [own.id, others.id],
            patch: { status: "done" },
          },
          db,
        ),
      ).rejects.toThrow();

      const refreshed = (await getTaskDetail(
        { workspaceId: workspace.id, taskId: own.id, actorId: member.id },
        db,
      ))!;
      expect(refreshed.status).not.toBe("done");
    });

    it("member 批量更新自己的任务：成功", async () => {
      const { workspace, project } = await setupWorkspaceWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, workspace.id, member.id, "member");
      const own = await createTask(
        { workspaceId: workspace.id, projectId: project.id, actorId: member.id, title: "member 自己的" },
        db,
      );

      const count = await updateTasks(
        {
          workspaceId: workspace.id,
          actorId: member.id,
          ids: [own.id],
          patch: { priority: "high" },
        },
        db,
      );
      expect(count).toBe(1);
    });

    it("owner 批量删除：行被删除；含不存在 id 时抛错", async () => {
      const { owner, workspace, project } = await setupWorkspaceWithProject(db);
      const t1 = await createTask(
        { workspaceId: workspace.id, projectId: project.id, actorId: owner.id, title: "删除 A" },
        db,
      );

      const count = await deleteTasks(
        { workspaceId: workspace.id, actorId: owner.id, ids: [t1.id] },
        db,
      );
      expect(count).toBe(1);

      await expect(
        deleteTasks(
          { workspaceId: workspace.id, actorId: owner.id, ids: [crypto.randomUUID()] },
          db,
        ),
      ).rejects.toThrow();
    });
  });
});

let testTaskNumberSeq = 1000;
function nextTaskNumber(): number {
  testTaskNumberSeq += 1;
  return testTaskNumberSeq;
}

let testPrefixSeq = 0;
function nextTestPrefix(): string {
  testPrefixSeq += 1;
  return `P${testPrefixSeq.toString(36).toUpperCase().padStart(2, "0")}`;
}
