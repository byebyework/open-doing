import { and, eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { addDays, type NotificationType } from "@open-doing/types";

import { createPersonalProject } from "../personal/projects/service";
import { createPersonalTask, updatePersonalTask } from "../personal/tasks/service";
import { addTeamProjectMilestone, createTeamProject } from "../projects/service";
import { projectMilestones } from "../../server/db/schema";
import { createTag } from "../tags/service";
import { createTeam } from "../teams/service";
import { DomainError } from "../../lib/domain-error";
import { todayInShanghai } from "../../lib/today";
import { generateUid } from "../../lib/uid";
import type { DbClient } from "../../server/db/client";
import {
  comments,
  notifications,
  subtasks,
  taskTags,
  tasks,
  teamMemberships,
  users,
} from "../../server/db/schema";
import { closeTestDb, setupTestDb } from "../../server/db/testing";

import { TaskPermissionError } from "./permissions";
import {
  addTeamComment,
  addTeamSubtask,
  createTeamTask,
  deleteTeamComment,
  deleteTeamTask,
  getTeamTaskDetail,
  listMyTasks,
  listTeamProjectTasks,
  removeTeamSubtask,
  resolveVisibleTask,
  setTeamTaskTags,
  toggleTeamSubtask,
  updateTeamTask,
  updateTeamTasks,
  deleteTeamTasks,
} from "./service";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[tasks/service.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL 执行 `pnpm test`。",
  );
}

/** 直插用户，避免每个用例都走 better-auth 密码哈希；昵称与用户名区分，覆盖展示名规则。 */
async function createUser(
  db: DbClient,
  username: string,
): Promise<{ id: string; username: string; nickname: string }> {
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

/** 同一用例内多次建团队时用户名需唯一，用递增序号兜底。 */
let sequence = 0;

function uniqueName(prefix: string): string {
  sequence += 1;
  return `${prefix}-${sequence}`;
}

interface TeamFixture {
  owner: { id: string; username: string; nickname: string };
  team: { id: string; slug: string };
  project: { id: string; slug: string };
}

/** 建团队 + 一个团队项目（owner 由 createTeam 自动写入成员关系）。 */
async function setupTeamWithProject(db: DbClient): Promise<TeamFixture> {
  const owner = await createUser(db, uniqueName("owner"));
  const team = await createTeam({ name: uniqueName("Team") }, owner.id, db);
  const project = await createTeamProject(
    { teamId: team.id, actorId: owner.id, name: uniqueName("Project") },
    db,
  );
  return { owner, team, project };
}

/** 直插成员关系（owner 由 createTeam 自动建立，其他角色用本函数）。 */
async function addMember(
  db: DbClient,
  teamId: string,
  userId: string,
  role: "owner" | "admin" | "member",
): Promise<void> {
  await db.insert(teamMemberships).values({ teamId, userId, role });
}

/** 统计某任务的某类通知条数。 */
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

describe.skipIf(!hasTestDatabase)("团队任务 service", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  describe("创建任务", () => {
    it("member 可创建：spaceType 为 team、默认指派自己、字段已清洗", async () => {
      const { team, project } = await setupTeamWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, team.id, member.id, "member");

      const task = await createTeamTask(
        {
          teamId: team.id,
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
        projectId: project.id,
        spaceType: "team",
        title: "写周报",
        description: "本周进展",
        status: "todo",
        assigneeId: member.id,
        startDate: "2026-10-28",
        dueDate: "2026-10-30",
      });
      expect(await countNotifications(db, task.id, "task_assigned")).toBe(0);
    });

    it("指派他人：落库并给责任人发 task_assigned（字段完整）", async () => {
      const { owner, team, project } = await setupTeamWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, team.id, member.id, "member");

      const task = await createTeamTask(
        {
          teamId: team.id,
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
        teamId: team.id,
        projectId: project.id,
        taskId: task.id,
        actorId: owner.id,
        read: false,
      });
    });

    it("指派非团队成员：按字段 assigneeId 拒绝", async () => {
      const { owner, team, project } = await setupTeamWithProject(db);
      const outsider = await createUser(db, uniqueName("outsider"));

      await expect(
        createTeamTask(
          {
            teamId: team.id,
            projectId: project.id,
            actorId: owner.id,
            title: "越权指派",
            assigneeId: outsider.id,
          },
          db,
        ),
      ).rejects.toMatchObject({ name: "DomainError", field: "assigneeId" });
    });

    it("指派者就是自己时不发通知", async () => {
      const { owner, team, project } = await setupTeamWithProject(db);

      const task = await createTeamTask(
        {
          teamId: team.id,
          projectId: project.id,
          actorId: owner.id,
          title: "自派任务",
          assigneeId: owner.id,
        },
        db,
      );

      expect(await countNotifications(db, task.id, "task_assigned")).toBe(0);
    });

    it("非成员不能建任务", async () => {
      const { team, project } = await setupTeamWithProject(db);
      const outsider = await createUser(db, uniqueName("outsider"));

      await expect(
        createTeamTask(
          { teamId: team.id, projectId: project.id, actorId: outsider.id, title: "外部任务" },
          db,
        ),
      ).rejects.toBeInstanceOf(DomainError);
    });
  });

  describe("编辑与改派", () => {
    it("member 改自己负责的任务成功", async () => {
      const { team, project } = await setupTeamWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, team.id, member.id, "member");
      const task = await createTeamTask(
        { teamId: team.id, projectId: project.id, actorId: member.id, title: "旧标题" },
        db,
      );

      const updated = await updateTeamTask(
        { teamId: team.id, taskId: task.id, actorId: member.id, title: "新标题", status: "in_progress" },
        db,
      );

      expect(updated).toMatchObject({ title: "新标题", status: "in_progress" });
    });

    it("member 改他人任务被拒绝", async () => {
      const { owner, team, project } = await setupTeamWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, team.id, member.id, "member");
      const task = await createTeamTask(
        { teamId: team.id, projectId: project.id, actorId: owner.id, title: "owner 的任务", assigneeId: owner.id },
        db,
      );

      await expect(
        updateTeamTask({ teamId: team.id, taskId: task.id, actorId: member.id, title: "篡改" }, db),
      ).rejects.toBeInstanceOf(TaskPermissionError);
    });

    it("owner 改他人任务：成功且原责任人收到 task_changed_by_admin", async () => {
      const { owner, team, project } = await setupTeamWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, team.id, member.id, "member");
      const task = await createTeamTask(
        { teamId: team.id, projectId: project.id, actorId: owner.id, title: "待办", assigneeId: member.id },
        db,
      );

      await updateTeamTask(
        { teamId: team.id, taskId: task.id, actorId: owner.id, title: "已调整", dueDate: "2026-11-01" },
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

      expect(row).toMatchObject({ userId: member.id, actorId: owner.id });
    });

    it("优先级：创建可带三档，更新未传不改、非法值拒绝", async () => {
      const { team, project } = await setupTeamWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, team.id, member.id, "member");

      const task = await createTeamTask(
        {
          teamId: team.id,
          projectId: project.id,
          actorId: member.id,
          title: "带优先级",
          priority: "high",
        },
        db,
      );
      expect(task.priority).toBe("high");

      const lowered = await updateTeamTask(
        {
          teamId: team.id,
          taskId: task.id,
          actorId: member.id,
          priority: "low",
        },
        db,
      );
      expect(lowered.priority).toBe("low");

      const untouched = await updateTeamTask(
        { teamId: team.id, taskId: task.id, actorId: member.id, title: "改名" },
        db,
      );
      expect(untouched.priority).toBe("low");

      await expect(
        updateTeamTask(
          {
            teamId: team.id,
            taskId: task.id,
            actorId: member.id,
            priority: "urgent" as never,
          },
          db,
        ),
      ).rejects.toMatchObject({ field: "priority" });
    });

    it("owner 原样保存（字段值未变）不产生 task_changed_by_admin，也不推进 updatedAt", async () => {
      const { owner, team, project } = await setupTeamWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, team.id, member.id, "member");
      const task = await createTeamTask(
        {
          teamId: team.id,
          projectId: project.id,
          actorId: owner.id,
          title: "待办",
          description: "原始描述",
          dueDate: "2026-11-01",
          assigneeId: member.id,
        },
        db,
      );

      // 编辑弹窗会原样回传全部字段：值都没变时不应算作「管理员改动」。
      const saved = await updateTeamTask(
        {
          teamId: team.id,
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
      const { owner, team, project } = await setupTeamWithProject(db);
      const task = await createTeamTask(
        { teamId: team.id, projectId: project.id, actorId: owner.id, title: "自己的" },
        db,
      );

      await updateTeamTask({ teamId: team.id, taskId: task.id, actorId: owner.id, title: "改过" }, db);

      expect(await countNotifications(db, task.id, "task_changed_by_admin")).toBe(0);
    });

    it("owner 改派：新责任人收到 task_assigned", async () => {
      const { owner, team, project } = await setupTeamWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, team.id, member.id, "member");
      const task = await createTeamTask(
        { teamId: team.id, projectId: project.id, actorId: owner.id, title: "改派", assigneeId: owner.id },
        db,
      );

      const updated = await updateTeamTask(
        { teamId: team.id, taskId: task.id, actorId: owner.id, assigneeId: member.id },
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

      expect(row).toMatchObject({ userId: member.id, actorId: owner.id });
    });

    it("member 改派自己的任务成功并通知新责任人", async () => {
      const { owner, team, project } = await setupTeamWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      const teammate = await createUser(db, uniqueName("teammate"));
      await addMember(db, team.id, member.id, "member");
      await addMember(db, team.id, teammate.id, "member");
      const task = await createTeamTask(
        { teamId: team.id, projectId: project.id, actorId: member.id, title: "转交" },
        db,
      );

      const updated = await updateTeamTask(
        { teamId: team.id, taskId: task.id, actorId: member.id, assigneeId: teammate.id },
        db,
      );

      expect(updated.assigneeId).toBe(teammate.id);
      expect(await countNotifications(db, task.id, "task_assigned")).toBe(1);
      expect(owner.id).toBeTruthy();
    });

    it("member 改派他人任务被拒绝", async () => {
      const { owner, team, project } = await setupTeamWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, team.id, member.id, "member");
      const task = await createTeamTask(
        { teamId: team.id, projectId: project.id, actorId: owner.id, title: "别人的", assigneeId: owner.id },
        db,
      );

      await expect(
        updateTeamTask(
          { teamId: team.id, taskId: task.id, actorId: member.id, assigneeId: member.id },
          db,
        ),
      ).rejects.toBeInstanceOf(TaskPermissionError);
    });

    it("改派给非成员：按字段 assigneeId 拒绝", async () => {
      const { owner, team, project } = await setupTeamWithProject(db);
      const outsider = await createUser(db, uniqueName("outsider"));
      const task = await createTeamTask(
        { teamId: team.id, projectId: project.id, actorId: owner.id, title: "任务" },
        db,
      );

      await expect(
        updateTeamTask(
          { teamId: team.id, taskId: task.id, actorId: owner.id, assigneeId: outsider.id },
          db,
        ),
      ).rejects.toMatchObject({ field: "assigneeId" });
    });

    it("状态翻 done 写 completed_at，重开清空，done→done 不变", async () => {
      const { owner, team, project } = await setupTeamWithProject(db);
      const task = await createTeamTask(
        { teamId: team.id, projectId: project.id, actorId: owner.id, title: "状态流转" },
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

      await updateTeamTask(
        { teamId: team.id, taskId: task.id, actorId: owner.id, status: "done" },
        db,
      );
      const doneAt = await readCompletedAt();
      expect(doneAt).not.toBeNull();
      expect(Math.abs(doneAt!.getTime() - Date.now())).toBeLessThan(60_000);

      await updateTeamTask(
        { teamId: team.id, taskId: task.id, actorId: owner.id, status: "todo" },
        db,
      );
      expect(await readCompletedAt()).toBeNull();

      await updateTeamTask(
        { teamId: team.id, taskId: task.id, actorId: owner.id, status: "done" },
        db,
      );
      const t1 = await readCompletedAt();
      expect(t1).not.toBeNull();

      await updateTeamTask(
        { teamId: team.id, taskId: task.id, actorId: owner.id, status: "done" },
        db,
      );
      expect((await readCompletedAt())!.getTime()).toBe(t1!.getTime());
    });
  });

  describe("评论", () => {
    it("评论他人任务通知责任人；评论自己的任务不通知", async () => {
      const { owner, team, project } = await setupTeamWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, team.id, member.id, "member");
      const task = await createTeamTask(
        { teamId: team.id, projectId: project.id, actorId: owner.id, title: "讨论", assigneeId: member.id },
        db,
      );

      await addTeamComment(
        { teamId: team.id, taskId: task.id, actorId: owner.id, content: "  进度如何？  " },
        db,
      );

      expect(await countNotifications(db, task.id, "task_commented")).toBe(1);

      await addTeamComment(
        { teamId: team.id, taskId: task.id, actorId: member.id, content: "已完成" },
        db,
      );

      expect(await countNotifications(db, task.id, "task_commented")).toBe(1);
    });

    it("幂等撞车：两名成员先后评论同一任务，评论两条、task_commented 一条", async () => {
      const { owner, team, project } = await setupTeamWithProject(db);
      const assignee = await createUser(db, uniqueName("assignee"));
      const first = await createUser(db, uniqueName("first"));
      const second = await createUser(db, uniqueName("second"));
      await addMember(db, team.id, assignee.id, "member");
      await addMember(db, team.id, first.id, "member");
      await addMember(db, team.id, second.id, "member");
      const task = await createTeamTask(
        { teamId: team.id, projectId: project.id, actorId: owner.id, title: "多人评论", assigneeId: assignee.id },
        db,
      );

      await addTeamComment({ teamId: team.id, taskId: task.id, actorId: first.id, content: "一" }, db);
      await addTeamComment({ teamId: team.id, taskId: task.id, actorId: second.id, content: "二" }, db);

      const commentRows = await db.select().from(comments).where(eq(comments.taskId, task.id));
      expect(commentRows).toHaveLength(2);
      expect(await countNotifications(db, task.id, "task_commented")).toBe(1);
    });

    it("非成员不能评论", async () => {
      const { owner, team, project } = await setupTeamWithProject(db);
      const outsider = await createUser(db, uniqueName("outsider"));
      const task = await createTeamTask(
        { teamId: team.id, projectId: project.id, actorId: owner.id, title: "任务" },
        db,
      );

      await expect(
        addTeamComment({ teamId: team.id, taskId: task.id, actorId: outsider.id, content: "路过" }, db),
      ).rejects.toBeInstanceOf(DomainError);
    });

    it("只能删除自己的评论：删除他人的被拒绝，删除自己的成功", async () => {
      const { owner, team, project } = await setupTeamWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, team.id, member.id, "member");
      const task = await createTeamTask(
        { teamId: team.id, projectId: project.id, actorId: owner.id, title: "任务" },
        db,
      );
      const comment = await addTeamComment(
        { teamId: team.id, taskId: task.id, actorId: member.id, content: "我的评论" },
        db,
      );

      await expect(
        deleteTeamComment(
          { teamId: team.id, taskId: task.id, actorId: owner.id, commentId: comment.id },
          db,
        ),
      ).rejects.toBeInstanceOf(DomainError);

      await deleteTeamComment(
        { teamId: team.id, taskId: task.id, actorId: member.id, commentId: comment.id },
        db,
      );
      expect(await db.select().from(comments).where(eq(comments.id, comment.id))).toHaveLength(0);
    });
  });

  describe("子任务", () => {
    it("member 不能在他人任务上加子任务", async () => {
      const { owner, team, project } = await setupTeamWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, team.id, member.id, "member");
      const task = await createTeamTask(
        { teamId: team.id, projectId: project.id, actorId: owner.id, title: "任务", assigneeId: owner.id },
        db,
      );

      await expect(
        addTeamSubtask({ teamId: team.id, taskId: task.id, actorId: member.id, title: "拆解" }, db),
      ).rejects.toBeInstanceOf(TaskPermissionError);
    });

    it("在自己的任务上加 / 勾 / 删子任务成功；勾选不改主任务状态与 updatedAt", async () => {
      const { team, project } = await setupTeamWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, team.id, member.id, "member");
      const task = await createTeamTask(
        { teamId: team.id, projectId: project.id, actorId: member.id, title: "任务" },
        db,
      );

      const subtask = await addTeamSubtask(
        { teamId: team.id, taskId: task.id, actorId: member.id, title: "第一步" },
        db,
      );
      expect(subtask).toMatchObject({ taskId: task.id, title: "第一步", completed: false });

      const toggled = await toggleTeamSubtask(
        { teamId: team.id, taskId: task.id, actorId: member.id, subtaskId: subtask.id, completed: true },
        db,
      );
      expect(toggled.completed).toBe(true);
      expect(toggled.completedAt).toBeTruthy();

      const [taskRow] = await db.select().from(tasks).where(eq(tasks.id, task.id));
      expect(taskRow!.status).toBe("todo");
      expect(taskRow!.updatedAt.toISOString()).toBe(task.updatedAt);

      await removeTeamSubtask(
        { teamId: team.id, taskId: task.id, actorId: member.id, subtaskId: subtask.id },
        db,
      );
      expect(await db.select().from(subtasks).where(eq(subtasks.id, subtask.id))).toHaveLength(0);
    });
  });

  describe("可见性", () => {
    it("非成员列表为空、详情为 null", async () => {
      const { owner, team, project } = await setupTeamWithProject(db);
      const outsider = await createUser(db, uniqueName("outsider"));
      const task = await createTeamTask(
        { teamId: team.id, projectId: project.id, actorId: owner.id, title: "私有" },
        db,
      );

      await expect(
        listTeamProjectTasks({ teamId: team.id, projectId: project.id, actorId: outsider.id }, db),
      ).resolves.toEqual([]);
      await expect(
        getTeamTaskDetail({ teamId: team.id, taskId: task.id, actorId: outsider.id }, db),
      ).resolves.toBeNull();
    });

    it("个人任务不能被团队详情查到", async () => {
      const { owner, team } = await setupTeamWithProject(db);
      const personalTask = { id: crypto.randomUUID() };
      await db.insert(tasks).values({
        id: personalTask.id,
        spaceType: "personal",
        title: "个人任务",
        assigneeId: owner.id,
        createdById: owner.id,
      });

      await expect(
        getTeamTaskDetail({ teamId: team.id, taskId: personalTask.id, actorId: owner.id }, db),
      ).resolves.toBeNull();
    });

    it("跨团队操作被拒绝", async () => {
      const first = await setupTeamWithProject(db);
      const second = await setupTeamWithProject(db);
      const task = await createTeamTask(
        { teamId: first.team.id, projectId: first.project.id, actorId: first.owner.id, title: "跨团队" },
        db,
      );

      await expect(
        deleteTeamTask(
          { teamId: second.team.id, taskId: task.id, actorId: second.owner.id },
          db,
        ),
      ).rejects.toBeInstanceOf(DomainError);
    });

    it("列表按创建时间升序并带子任务与责任人名", async () => {
      const { owner, team, project } = await setupTeamWithProject(db);
      const first = await createTeamTask(
        { teamId: team.id, projectId: project.id, actorId: owner.id, title: "第一" },
        db,
      );
      await addTeamSubtask({ teamId: team.id, taskId: first.id, actorId: owner.id, title: "子" }, db);
      const second = await createTeamTask(
        { teamId: team.id, projectId: project.id, actorId: owner.id, title: "第二" },
        db,
      );

      // 显式错开创建时间，固定列表排序语义（避免同一时刻创建导致顺序不确定）。
      await db
        .update(tasks)
        .set({ createdAt: new Date("2026-01-01T00:00:00Z") })
        .where(eq(tasks.id, first.id));
      await db
        .update(tasks)
        .set({ createdAt: new Date("2026-01-01T00:00:01Z") })
        .where(eq(tasks.id, second.id));

      const rows = await listTeamProjectTasks(
        { teamId: team.id, projectId: project.id, actorId: owner.id },
        db,
      );

      expect(rows.map((row) => row.title)).toEqual(["第一", "第二"]);
      expect(rows[0]!.assigneeName).toBe(owner.nickname);
      expect(rows[0]!.subtasks).toHaveLength(1);
    });
  });

  describe("未指派任务", () => {
    it("直插 assignee_id=null：列表 assigneeName 为 null，member 不可编辑，owner 可改派", async () => {
      const { owner, team, project } = await setupTeamWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, team.id, member.id, "member");

      const row = { id: crypto.randomUUID() };
      await db.insert(tasks).values({
        id: row.id,
        projectId: project.id,
        spaceType: "team",
        title: "孤儿任务",
        assigneeId: null,
        createdById: owner.id,
      });

      const rows = await listTeamProjectTasks(
        { teamId: team.id, projectId: project.id, actorId: owner.id },
        db,
      );
      expect(rows.find((item) => item.id === row.id)!.assigneeName).toBeNull();

      await expect(
        updateTeamTask(
          { teamId: team.id, taskId: row.id, actorId: member.id, title: "认领" },
          db,
        ),
      ).rejects.toBeInstanceOf(TaskPermissionError);

      const updated = await updateTeamTask(
        { teamId: team.id, taskId: row.id, actorId: owner.id, assigneeId: member.id },
        db,
      );
      expect(updated.assigneeId).toBe(member.id);
    });
  });

  describe("详情", () => {
    it("组装责任人 / 项目 / 创建人 / 进度与评论作者名", async () => {
      const { owner, team, project } = await setupTeamWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, team.id, member.id, "member");
      const task = await createTeamTask(
        { teamId: team.id, projectId: project.id, actorId: owner.id, title: "详情", assigneeId: member.id },
        db,
      );
      const done = await addTeamSubtask(
        { teamId: team.id, taskId: task.id, actorId: owner.id, title: "已完成" },
        db,
      );
      const pending = await addTeamSubtask(
        { teamId: team.id, taskId: task.id, actorId: owner.id, title: "未完成" },
        db,
      );
      // 显式错开创建时间，固定列表排序语义（避免同一时刻创建导致顺序不确定）。
      await db
        .update(subtasks)
        .set({ createdAt: new Date("2026-01-01T00:00:00Z") })
        .where(eq(subtasks.id, done.id));
      await db
        .update(subtasks)
        .set({ createdAt: new Date("2026-01-01T00:00:01Z") })
        .where(eq(subtasks.id, pending.id));
      await toggleTeamSubtask(
        { teamId: team.id, taskId: task.id, actorId: owner.id, subtaskId: done.id, completed: true },
        db,
      );
      await addTeamComment({ teamId: team.id, taskId: task.id, actorId: owner.id, content: "评论" }, db);
      // 负责人信息处邮箱：详情读模型随责任人一并下发。
      await db
        .update(users)
        .set({ email: "member@example.com" })
        .where(eq(users.id, member.id));

      const detail = await getTeamTaskDetail(
        { teamId: team.id, taskId: task.id, actorId: member.id },
        db,
      );

      expect(detail).toMatchObject({
        id: task.id,
        spaceType: "team",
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
    });
  });

  describe("开始时间校验", () => {
    it("创建：格式非法与开始晚于截止都按字段 startDate 拒绝", async () => {
      const { owner, team, project } = await setupTeamWithProject(db);

      await expect(
        createTeamTask(
          { teamId: team.id, projectId: project.id, actorId: owner.id, title: "格式", startDate: "2026/10/28" },
          db,
        ),
      ).rejects.toMatchObject({ field: "startDate" });
      await expect(
        createTeamTask(
          {
            teamId: team.id,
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
    });

    it("更新：把截止时间改早于已有开始时间被拦截，同时提前开始时间则放行", async () => {
      const { owner, team, project } = await setupTeamWithProject(db);
      const task = await createTeamTask(
        {
          teamId: team.id,
          projectId: project.id,
          actorId: owner.id,
          title: "日期联动",
          startDate: "2026-10-01",
          dueDate: "2026-10-31",
        },
        db,
      );

      await expect(
        updateTeamTask({ teamId: team.id, taskId: task.id, actorId: owner.id, dueDate: "2026-09-30" }, db),
      ).rejects.toMatchObject({ field: "startDate" });

      const updated = await updateTeamTask(
        {
          teamId: team.id,
          taskId: task.id,
          actorId: owner.id,
          startDate: "2026-09-01",
          dueDate: "2026-09-30",
        },
        db,
      );
      expect(updated).toMatchObject({ startDate: "2026-09-01", dueDate: "2026-09-30" });
    });
  });
});

describe.skipIf(!hasTestDatabase)("团队任务打标 service", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  /** 每用例独立造数：团队 + 项目 + 一个 owner 建的任务。 */
  async function setupTask() {
    const fixture = await setupTeamWithProject(db);
    const task = await createTeamTask(
      {
        teamId: fixture.team.id,
        actorId: fixture.owner.id,
        projectId: fixture.project.id,
        title: uniqueName("Tagged"),
      },
      db,
    );
    return { ...fixture, task };
  }

  it("设置并全量覆写标签；空数组清空", async () => {
    const { owner, team, task } = await setupTask();
    const tagA = await createTag({ teamId: team.id, actorId: owner.id, name: uniqueName("A"), color: "purple" }, db);
    const tagB = await createTag({ teamId: team.id, actorId: owner.id, name: uniqueName("B"), color: "mint" }, db);

    await setTeamTaskTags({ teamId: team.id, taskId: task.id, actorId: owner.id, tagIds: [tagA.id] }, db);
    let rows = await db.select().from(taskTags).where(eq(taskTags.taskId, task.id));
    expect(rows.map((r) => r.tagId)).toEqual([tagA.id]);

    await setTeamTaskTags({ teamId: team.id, taskId: task.id, actorId: owner.id, tagIds: [tagB.id, tagA.id] }, db);
    rows = await db.select().from(taskTags).where(eq(taskTags.taskId, task.id));
    expect(new Set(rows.map((r) => r.tagId))).toEqual(new Set([tagA.id, tagB.id]));

    await setTeamTaskTags({ teamId: team.id, taskId: task.id, actorId: owner.id, tagIds: [] }, db);
    rows = await db.select().from(taskTags).where(eq(taskTags.taskId, task.id));
    expect(rows).toHaveLength(0);
  });

  it("仅标签变更不推进 updated_at（完成日代理口径）", async () => {
    const { owner, team, task } = await setupTask();
    const tag = await createTag({ teamId: team.id, actorId: owner.id, name: uniqueName("K"), color: "sky" }, db);

    const before = await db.select().from(tasks).where(eq(tasks.id, task.id)).limit(1);
    const updatedAtBefore = before[0]!.updatedAt;

    await setTeamTaskTags({ teamId: team.id, taskId: task.id, actorId: owner.id, tagIds: [tag.id] }, db);

    const after = await db.select().from(tasks).where(eq(tasks.id, task.id)).limit(1);
    expect(after[0]!.updatedAt.getTime()).toBe(updatedAtBefore.getTime());
  });

  it("越界 tagId（其他空间的标签）被拒", async () => {
    const { owner, team, task } = await setupTask();
    const personalTag = await createTag({ ownerId: owner.id, name: uniqueName("Mine"), color: "coral" }, db);

    await expect(
      setTeamTaskTags({ teamId: team.id, taskId: task.id, actorId: owner.id, tagIds: [personalTag.id] }, db),
    ).rejects.toMatchObject({ i18n: { key: "tagInvalidForSpace" }, field: "tags" });
  });

  it("member 可给被指派任务打标；他人任务被拒（task:edit）", async () => {
    const fixture = await setupTeamWithProject(db);
    const member = await createUser(db, uniqueName("member"));
    await addMember(db, fixture.team.id, member.id, "member");
    const mine = await createTeamTask(
      { teamId: fixture.team.id, actorId: fixture.owner.id, projectId: fixture.project.id, title: "Mine", assigneeId: member.id },
      db,
    );
    const others = await createTeamTask(
      { teamId: fixture.team.id, actorId: fixture.owner.id, projectId: fixture.project.id, title: "Others" },
      db,
    );
    const tag = await createTag({ teamId: fixture.team.id, actorId: fixture.owner.id, name: uniqueName("M"), color: "mint" }, db);

    await expect(
      setTeamTaskTags({ teamId: fixture.team.id, taskId: mine.id, actorId: member.id, tagIds: [tag.id] }, db),
    ).resolves.toBeTruthy();

    await expect(
      setTeamTaskTags({ teamId: fixture.team.id, taskId: others.id, actorId: member.id, tagIds: [] }, db),
    ).rejects.toBeInstanceOf(TaskPermissionError);
  });
});

describe.skipIf(!hasTestDatabase)("任务打标边界修复（终审）", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("member 不能借 updateTeamTask 仅标签路径改他人任务（task:edit）", async () => {
    const fixture = await setupTeamWithProject(db);
    const member = await createUser(db, uniqueName("member"));
    await addMember(db, fixture.team.id, member.id, "member");
    const others = await createTeamTask(
      { teamId: fixture.team.id, actorId: fixture.owner.id, projectId: fixture.project.id, title: "Owners" },
      db,
    );

    await expect(
      updateTeamTask(
        { teamId: fixture.team.id, taskId: others.id, actorId: member.id, tagIds: [] },
        db,
      ),
    ).rejects.toBeInstanceOf(TaskPermissionError);
  });

  it("不存在的 tagId 报领域错误（而非外键裸错误）", async () => {
    const fixture = await setupTeamWithProject(db);
    const task = await createTeamTask(
      { teamId: fixture.team.id, actorId: fixture.owner.id, projectId: fixture.project.id, title: uniqueName("Ghost") },
      db,
    );

    await expect(
      setTeamTaskTags(
        { teamId: fixture.team.id, taskId: task.id, actorId: fixture.owner.id, tagIds: [crypto.randomUUID()] },
        db,
      ),
    ).rejects.toMatchObject({ i18n: { key: "tagInvalidForSpace" }, field: "tags" });
  });
});

describe.skipIf(!hasTestDatabase)("任务打标类型收紧（T3）", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("给任务提交 project 类型标签 → tagTypeMismatch", async () => {
    const fixture = await setupTeamWithProject(db);
    const pTag = await createTag(
      { teamId: fixture.team.id, actorId: fixture.owner.id, name: uniqueName("PT"), color: "mint", type: "project" },
      db,
    );
    const task = await createTeamTask(
      { teamId: fixture.team.id, actorId: fixture.owner.id, projectId: fixture.project.id, title: uniqueName("T") },
      db,
    );

    await expect(
      setTeamTaskTags({ teamId: fixture.team.id, taskId: task.id, actorId: fixture.owner.id, tagIds: [pTag.id] }, db),
    ).rejects.toMatchObject({ i18n: { key: "tagTypeMismatch" }, field: "tags" });
  });
});

describe.skipIf(!hasTestDatabase)("任务里程碑关联", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  /** 直插团队项目里程碑（返回单个，便于解构）。 */
  async function createTeamProjectMilestone(
    fixture: { team: { id: string }; project: { id: string }; owner: { id: string } },
    name: string,
  ) {
    const milestone = await addTeamProjectMilestone(
      {
        teamId: fixture.team.id,
        projectId: fixture.project.id,
        actorId: fixture.owner.id,
        name,
        dueDate: "2026-12-20",
      },
      db,
    );
    return [milestone];
  }

  it("create/update 接受本项目 milestoneId；他项目里程碑 → milestoneInvalid", async () => {
    const fixture = await setupTeamWithProject(db);
    const other = await setupTeamWithProject(db);

    const [ownMilestone] = await createTeamProjectMilestone(fixture, "本项节点");
    const [foreignMilestone] = await createTeamProjectMilestone(other, "外部节点");

    const task = await createTeamTask(
      {
        teamId: fixture.team.id,
        projectId: fixture.project.id,
        actorId: fixture.owner.id,
        title: "带里程碑",
        milestoneId: ownMilestone.id,
      },
      db,
    );
    expect(task.milestoneId).toBe(ownMilestone.id);

    // 他项目里程碑 → 拒绝
    await expect(
      createTeamTask(
        {
          teamId: fixture.team.id,
          projectId: fixture.project.id,
          actorId: fixture.owner.id,
          title: "外部里程碑",
          milestoneId: foreignMilestone.id,
        },
        db,
      ),
    ).rejects.toMatchObject({ field: "milestoneId", i18n: { key: "milestoneInvalid" } });

    // update 设置与清空
    const updated = await updateTeamTask(
      { teamId: fixture.team.id, taskId: task.id, actorId: fixture.owner.id, milestoneId: null },
      db,
    );
    expect(updated.milestoneId).toBeUndefined();
    const setAgain = await updateTeamTask(
      { teamId: fixture.team.id, taskId: task.id, actorId: fixture.owner.id, milestoneId: ownMilestone.id },
      db,
    );
    expect(setAgain.milestoneId).toBe(ownMilestone.id);
  });

  it("里程碑删除后任务脱钩（FK set null）", async () => {
    const fixture = await setupTeamWithProject(db);
    const [milestone] = await createTeamProjectMilestone(fixture, "将删除");
    const task = await createTeamTask(
      {
        teamId: fixture.team.id,
        projectId: fixture.project.id,
        actorId: fixture.owner.id,
        title: "挂钩任务",
        milestoneId: milestone.id,
      },
      db,
    );

    await db
      .delete(projectMilestones)
      .where(eq(projectMilestones.id, milestone.id));

    const rows = await db.select().from(tasks).where(eq(tasks.id, task.id));
    expect(rows[0]!.milestoneId).toBeNull();
  });
});

describe.skipIf(!hasTestDatabase)("团队任务换项目", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("换项目：projectId 变更写入新项目并清空里程碑", async () => {
    const { owner, team, project } = await setupTeamWithProject(db);
    const target = await createTeamProject(
      { teamId: team.id, actorId: owner.id, name: uniqueName("Target") },
      db,
    );
    const milestone = await addTeamProjectMilestone(
      {
        teamId: team.id,
        projectId: project.id,
        actorId: owner.id,
        name: uniqueName("M"),
        dueDate: "2026-12-20",
      },
      db,
    );
    const task = await createTeamTask(
      {
        teamId: team.id,
        projectId: project.id,
        actorId: owner.id,
        title: uniqueName("T"),
        milestoneId: milestone.id,
      },
      db,
    );

    const updated = await updateTeamTask(
      { teamId: team.id, taskId: task.id, actorId: owner.id, projectId: target.id },
      db,
    );

    expect(updated.projectId).toBe(target.id);
    expect(updated.milestoneId).toBeUndefined();
  });

  it("换项目：他团队的项目 → projectNotFound", async () => {
    const { owner, team, project } = await setupTeamWithProject(db);
    const other = await setupTeamWithProject(db);
    const task = await createTeamTask(
      { teamId: team.id, projectId: project.id, actorId: owner.id, title: uniqueName("T") },
      db,
    );

    await expect(
      updateTeamTask(
        { teamId: team.id, taskId: task.id, actorId: owner.id, projectId: other.project.id },
        db,
      ),
    ).rejects.toMatchObject({ field: "projectId", i18n: { key: "projectNotFound" } });
  });

  it("member 换他人任务的项目 → TaskPermissionError", async () => {
    const { owner, team, project } = await setupTeamWithProject(db);
    const member = await createUser(db, uniqueName("member"));
    await addMember(db, team.id, member.id, "member");
    const target = await createTeamProject(
      { teamId: team.id, actorId: owner.id, name: uniqueName("Target") },
      db,
    );
    const task = await createTeamTask(
      {
        teamId: team.id,
        projectId: project.id,
        actorId: owner.id,
        title: uniqueName("T"),
        assigneeId: owner.id,
      },
      db,
    );

    await expect(
      updateTeamTask(
        { teamId: team.id, taskId: task.id, actorId: member.id, projectId: target.id },
        db,
      ),
    ).rejects.toBeInstanceOf(TaskPermissionError);
  });

  it("projectId 传 null → projectNotFound", async () => {
    const { owner, team, project } = await setupTeamWithProject(db);
    const task = await createTeamTask(
      { teamId: team.id, projectId: project.id, actorId: owner.id, title: uniqueName("T") },
      db,
    );

    await expect(
      updateTeamTask(
        { teamId: team.id, taskId: task.id, actorId: owner.id, projectId: null as unknown as string },
        db,
      ),
    ).rejects.toMatchObject({ field: "projectId", i18n: { key: "projectNotFound" } });
  });

  it("换项目：带旧项目 milestoneId → milestoneInvalid", async () => {
    const { owner, team, project } = await setupTeamWithProject(db);
    const target = await createTeamProject(
      { teamId: team.id, actorId: owner.id, name: uniqueName("Target") },
      db,
    );
    const milestone = await addTeamProjectMilestone(
      {
        teamId: team.id,
        projectId: project.id,
        actorId: owner.id,
        name: uniqueName("M"),
        dueDate: "2026-12-20",
      },
      db,
    );
    const task = await createTeamTask(
      {
        teamId: team.id,
        projectId: project.id,
        actorId: owner.id,
        title: uniqueName("T"),
        milestoneId: milestone.id,
      },
      db,
    );

    await expect(
      updateTeamTask(
        {
          teamId: team.id,
          taskId: task.id,
          actorId: owner.id,
          projectId: target.id,
          milestoneId: milestone.id,
        },
        db,
      ),
    ).rejects.toMatchObject({ field: "milestoneId", i18n: { key: "milestoneInvalid" } });
  });

  it("projectId 传原值：不写库、updatedAt 不变", async () => {
    const { owner, team, project } = await setupTeamWithProject(db);
    const task = await createTeamTask(
      { teamId: team.id, projectId: project.id, actorId: owner.id, title: uniqueName("T") },
      db,
    );

    const updated = await updateTeamTask(
      { teamId: team.id, taskId: task.id, actorId: owner.id, projectId: project.id },
      db,
    );

    expect(updated.updatedAt).toBe(task.updatedAt);
    expect(updated.projectId).toBe(project.id);
  });

  it("member 传原值 projectId 也走权限门 → TaskPermissionError", async () => {
    const { owner, team, project } = await setupTeamWithProject(db);
    const member = await createUser(db, uniqueName("member"));
    await addMember(db, team.id, member.id, "member");
    const task = await createTeamTask(
      {
        teamId: team.id,
        projectId: project.id,
        actorId: owner.id,
        title: uniqueName("T"),
        assigneeId: owner.id,
      },
      db,
    );

    await expect(
      updateTeamTask(
        { teamId: team.id, taskId: task.id, actorId: member.id, projectId: project.id },
        db,
      ),
    ).rejects.toBeInstanceOf(TaskPermissionError);
  });
});

describe.skipIf(!hasTestDatabase)("resolveVisibleTask", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("他人 personal 任务、非成员团队任务、随机与非法 id 一律 null", async () => {
    const actor = await createUser(db, uniqueName("actor"));
    const stranger = await createUser(db, uniqueName("stranger"));
    const strangerPersonal = await createPersonalTask(
      stranger.id,
      { title: "Stranger notes" },
      db,
    );
    const foreign = await setupTeamWithProject(db);
    const foreignTask = await createTeamTask(
      {
        teamId: foreign.team.id,
        projectId: foreign.project.id,
        actorId: foreign.owner.id,
        title: "Foreign task",
      },
      db,
    );

    expect(await resolveVisibleTask(actor.id, strangerPersonal.id, db)).toBeNull();
    expect(await resolveVisibleTask(actor.id, foreignTask.id, db)).toBeNull();
    expect(await resolveVisibleTask(actor.id, crypto.randomUUID(), db)).toBeNull();
    expect(await resolveVisibleTask(actor.id, "not-a-uuid", db)).toBeNull();
  });

  it("本人 personal 任务返回 personal；团队成员（非 assignee）返回 teamId/teamSlug", async () => {
    const actor = await createUser(db, uniqueName("actor"));
    const own = await createPersonalTask(actor.id, { title: "Mine" }, db);
    expect(await resolveVisibleTask(actor.id, own.id, db)).toEqual({ kind: "personal" });

    const { owner, team, project } = await setupTeamWithProject(db);
    await addMember(db, team.id, actor.id, "member");
    const teammateTask = await createTeamTask(
      {
        teamId: team.id,
        projectId: project.id,
        actorId: owner.id,
        assigneeId: owner.id,
        title: "Owner task",
      },
      db,
    );
    expect(await resolveVisibleTask(actor.id, teammateTask.id, db)).toEqual({
      kind: "team",
      teamId: team.id,
      teamSlug: team.slug,
    });
  });
});

describe.skipIf(!hasTestDatabase)("listMyTasks", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("合并 personal owner 与团队 assignee 任务，排除他人与非本团队任务", async () => {
    const actor = await createUser(db, uniqueName("actor"));
    const stranger = await createUser(db, uniqueName("stranger"));

    const personalProject = await createPersonalProject(
      actor.id,
      { name: uniqueName("Personal Proj") },
      db,
    );
    const personal = await createPersonalTask(
      actor.id,
      { title: "Personal in", projectId: personalProject.id, dueDate: "2026-12-15" },
      db,
    );
    const personalNoProject = await createPersonalTask(
      actor.id,
      { title: "Personal loose" },
      db,
    );
    const strangerPersonal = await createPersonalTask(
      stranger.id,
      { title: "Stranger", dueDate: "2026-12-15" },
      db,
    );

    const { owner, team, project } = await setupTeamWithProject(db);
    await addMember(db, team.id, actor.id, "member");
    const teamMine = await createTeamTask(
      { teamId: team.id, projectId: project.id, actorId: actor.id, title: "Team mine", dueDate: "2026-12-16" },
      db,
    );
    const teamTheirs = await createTeamTask(
      {
        teamId: team.id,
        projectId: project.id,
        actorId: owner.id,
        assigneeId: owner.id,
        title: "Team theirs",
        dueDate: "2026-12-17",
      },
      db,
    );

    const foreign = await setupTeamWithProject(db);
    const [foreignAssigned] = await db
      .insert(tasks)
      .values({
        projectId: foreign.project.id,
        spaceType: "team",
        title: "Foreign assigned",
        status: "todo",
        assigneeId: actor.id,
        createdById: foreign.owner.id,
        dueDate: "2026-12-18",
      })
      .returning({ id: tasks.id });

    const items = await listMyTasks(actor.id, {}, db);
    const ids = items.map((item) => item.id);

    expect(ids).toHaveLength(3);
    expect(ids).toEqual(expect.arrayContaining([personal.id, personalNoProject.id, teamMine.id]));
    expect(ids).not.toContain(strangerPersonal.id);
    expect(ids).not.toContain(teamTheirs.id);
    expect(ids).not.toContain(foreignAssigned!.id);

    const byId = new Map(items.map((item) => [item.id, item]));
    expect(byId.get(personal.id)).toMatchObject({
      spaceKind: "personal",
      spaceRef: "personal",
      projectSlug: personalProject.slug,
      assigneeId: actor.id,
      dueDate: "2026-12-15",
      status: "todo",
      priority: "medium",
    });
    expect(byId.get(personalNoProject.id)).toMatchObject({
      spaceKind: "personal",
      spaceRef: "personal",
      projectSlug: null,
      dueDate: null,
    });
    expect(byId.get(teamMine.id)).toMatchObject({
      spaceKind: "team",
      spaceRef: team.slug,
      projectSlug: project.slug,
      assigneeId: actor.id,
      dueDate: "2026-12-16",
    });
    expect(Object.keys(byId.get(personal.id)!).sort()).toEqual([
      "assigneeId",
      "completedAt",
      "description",
      "dueDate",
      "id",
      "priority",
      "projectSlug",
      "spaceKind",
      "spaceRef",
      "startDate",
      "status",
      "title",
      "updatedAt",
    ]);
    expect(typeof byId.get(personal.id)!.updatedAt).toBe("string");
    expect(byId.get(personal.id)!.completedAt).toBeNull();
  });

  it("from/to 按 due_date 含端点过滤：窗内与端点命中，窗外与无截止排除", async () => {
    const actor = await createUser(db, uniqueName("actor"));
    const onFrom = await createPersonalTask(
      actor.id,
      { title: "On from", dueDate: "2026-12-10" },
      db,
    );
    const inside = await createPersonalTask(
      actor.id,
      { title: "Inside", dueDate: "2026-12-15" },
      db,
    );
    const onTo = await createPersonalTask(
      actor.id,
      { title: "On to", dueDate: "2026-12-20" },
      db,
    );
    const before = await createPersonalTask(
      actor.id,
      { title: "Before", dueDate: "2026-12-09" },
      db,
    );
    const after = await createPersonalTask(
      actor.id,
      { title: "After", dueDate: "2026-12-21" },
      db,
    );
    const noDue = await createPersonalTask(actor.id, { title: "No due" }, db);

    const items = await listMyTasks(actor.id, { from: "2026-12-10", to: "2026-12-20" }, db);
    const ids = items.map((item) => item.id);

    expect(ids).toHaveLength(3);
    expect(ids).toEqual(expect.arrayContaining([onFrom.id, inside.id, onTo.id]));
    expect(ids).not.toContain(before.id);
    expect(ids).not.toContain(after.id);
    expect(ids).not.toContain(noDue.id);
  });

  it("overdue / dueSoon / status 过滤按服务端上海今日判定", async () => {
    const actor = await createUser(db, uniqueName("actor"));
    const today = todayInShanghai();

    const overdue = await createPersonalTask(
      actor.id,
      { title: "Late", dueDate: addDays(today, -2) },
      db,
    );
    const dueToday = await createPersonalTask(
      actor.id,
      { title: "Today", dueDate: today },
      db,
    );
    const dueTomorrow = await createPersonalTask(
      actor.id,
      { title: "Tomorrow", dueDate: addDays(today, 1) },
      db,
    );
    const donePast = await createPersonalTask(
      actor.id,
      { title: "Done late", dueDate: addDays(today, -3) },
      db,
    );
    await updatePersonalTask(actor.id, donePast.id, { status: "done" }, db);
    const future = await createPersonalTask(
      actor.id,
      { title: "Future", dueDate: addDays(today, 5) },
      db,
    );

    const overdueItems = await listMyTasks(actor.id, { overdue: true }, db);
    expect(overdueItems.map((item) => item.id)).toEqual([overdue.id]);

    const dueSoonItems = await listMyTasks(actor.id, { dueSoon: true }, db);
    expect(dueSoonItems.map((item) => item.id).sort()).toEqual(
      [dueToday.id, dueTomorrow.id].sort(),
    );

    const doneItems = await listMyTasks(actor.id, { status: "done" }, db);
    expect(doneItems.map((item) => item.id)).toEqual([donePast.id]);

    const futureIds = (await listMyTasks(actor.id, {}, db)).map((item) => item.id);
    expect(futureIds).toContain(future.id);
  });

  it("teamId / projectIds 范围参数把结果压到指定团队与项目", async () => {
    const actor = await createUser(db, uniqueName("actor"));
    const teamA = await setupTeamWithProject(db);
    await addMember(db, teamA.team.id, actor.id, "member");
    const teamB = await setupTeamWithProject(db);
    await addMember(db, teamB.team.id, actor.id, "member");

    const personal = await createPersonalTask(actor.id, { title: uniqueName("Personal") }, db);
    const inA1 = await createTeamTask(
      {
        teamId: teamA.team.id,
        projectId: teamA.project.id,
        actorId: actor.id,
        title: uniqueName("A1"),
      },
      db,
    );
    const projectA2 = await createTeamProject(
      { teamId: teamA.team.id, actorId: teamA.owner.id, name: uniqueName("ProjA2") },
      db,
    );
    const inA2 = await createTeamTask(
      { teamId: teamA.team.id, projectId: projectA2.id, actorId: actor.id, title: uniqueName("A2") },
      db,
    );
    const inB = await createTeamTask(
      {
        teamId: teamB.team.id,
        projectId: teamB.project.id,
        actorId: actor.id,
        title: uniqueName("B1"),
      },
      db,
    );

    const unscoped = await listMyTasks(actor.id, {}, db);
    expect(unscoped.map((item) => item.id)).toEqual(
      expect.arrayContaining([personal.id, inA1.id, inA2.id, inB.id]),
    );

    const byTeam = await listMyTasks(actor.id, { teamId: teamA.team.id }, db);
    expect(byTeam.map((item) => item.id).sort()).toEqual([inA1.id, inA2.id].sort());

    const byProject = await listMyTasks(
      actor.id,
      { teamId: teamA.team.id, projectIds: [projectA2.id] },
      db,
    );
    expect(byProject.map((item) => item.id)).toEqual([inA2.id]);

    const byEmptyWhitelist = await listMyTasks(
      actor.id,
      { teamId: teamA.team.id, projectIds: [] },
      db,
    );
    expect(byEmptyWhitelist).toEqual([]);
  });
  describe("批量更新与批量删除", () => {
    it("owner 批量改状态：全部行更新、count 正确、done 语义落 completedAt", async () => {
      const { owner, team, project } = await setupTeamWithProject(db);
      const t1 = await createTeamTask({ teamId: team.id, projectId: project.id, actorId: owner.id, title: "批量 A" }, db);
      const t2 = await createTeamTask({ teamId: team.id, projectId: project.id, actorId: owner.id, title: "批量 B" }, db);

      const count = await updateTeamTasks(
        { teamId: team.id, actorId: owner.id, ids: [t1.id, t2.id], patch: { status: "done" } },
        db,
      );

      expect(count).toBe(2);
      const refreshed1 = (await getTeamTaskDetail({ teamId: team.id, taskId: t1.id, actorId: owner.id }, db))!;
      expect(refreshed1.status).toBe("done");
      const row1 = await db.select({ completedAt: tasks.completedAt }).from(tasks).where(eq(tasks.id, t1.id));
      expect(row1[0]?.completedAt).not.toBeNull();
    });

    it("member 批量更新含他人任务：整体回滚（all-or-nothing）", async () => {
      const { owner, team, project } = await setupTeamWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, team.id, member.id, "member");
      const own = await createTeamTask({ teamId: team.id, projectId: project.id, actorId: member.id, title: "member 自己的" }, db);
      const others = await createTeamTask({ teamId: team.id, projectId: project.id, actorId: owner.id, title: "owner 的" }, db);

      await expect(
        updateTeamTasks(
          { teamId: team.id, actorId: member.id, ids: [own.id, others.id], patch: { status: "done" } },
          db,
        ),
      ).rejects.toThrow();

      const refreshed = (await getTeamTaskDetail({ teamId: team.id, taskId: own.id, actorId: member.id }, db))!;
      expect(refreshed.status).not.toBe("done");
    });

    it("member 批量更新自己的任务：成功", async () => {
      const { owner, team, project } = await setupTeamWithProject(db);
      const member = await createUser(db, uniqueName("member"));
      await addMember(db, team.id, member.id, "member");
      const own = await createTeamTask({ teamId: team.id, projectId: project.id, actorId: member.id, title: "member 自己的" }, db);

      const count = await updateTeamTasks(
        { teamId: team.id, actorId: member.id, ids: [own.id], patch: { priority: "high" } },
        db,
      );
      expect(count).toBe(1);
    });

    it("owner 批量删除：行被删除；含不存在 id 时抛错", async () => {
      const { owner, team, project } = await setupTeamWithProject(db);
      const t1 = await createTeamTask({ teamId: team.id, projectId: project.id, actorId: owner.id, title: "删除 A" }, db);

      const count = await deleteTeamTasks({ teamId: team.id, actorId: owner.id, ids: [t1.id] }, db);
      expect(count).toBe(1);

      await expect(
        deleteTeamTasks({ teamId: team.id, actorId: owner.id, ids: [crypto.randomUUID()] }, db),
      ).rejects.toThrow();
    });
  });
});
