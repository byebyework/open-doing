import type { TaskStatus } from "@open-doing/types";
import { eq } from "drizzle-orm";
import { afterAll, beforeEach, describe, expect, it } from "vitest";

import { addPersonalProjectMilestone, createPersonalProject } from "../projects/service";
import { createTag } from "../../tags/service";
import { DomainError } from "../../../lib/domain-error";
import { generateUid } from "../../../lib/uid";
import type { DbClient } from "../../../server/db/client";
import { comments, projectMilestones, subtasks, taskTags, tasks, users } from "../../../server/db/schema";
import { closeTestDb, setupTestDb } from "../../../server/db/testing";

import {
  addPersonalComment,
  addPersonalSubtask,
  createPersonalTask,
  deletePersonalComment,
  deletePersonalTask,
  getPersonalTaskDetail,
  listPersonalProjectTasks,
  removePersonalSubtask,
  setPersonalTaskTags,
  togglePersonalSubtask,
  updatePersonalTask,
} from "./service";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[personal/tasks/service.test] 未设置 TEST_DATABASE_URL，数据库用例已跳过。先运行 `docker compose up -d`，再设置 TEST_DATABASE_URL=postgres://open-doing:open-doing@localhost:5433/open_doing_test 执行 `pnpm test`。",
  );
}

describe.skipIf(!hasTestDatabase)("个人任务 / 子任务 / 评论 service", () => {
  let db: DbClient;
  let userSeq = 0;

  beforeEach(async () => {
    db = await setupTestDb();
    userSeq = 0;
  });

  afterAll(async () => {
    await closeTestDb();
  });

  async function createUser(
    username = `user_${(userSeq += 1)}`,
    nickname: string | null = null,
  ) {
    const id = crypto.randomUUID();
    await db.insert(users).values({
      id,
      uid: generateUid(),
      username,
      name: nickname ?? username,
      email: `${id}@test.local`,
      displayUsername: username,
    });
    return id;
  }

  it("创建任务：默认字段齐全，assignee=创建人且 spaceType='personal'", async () => {
    const userId = await createUser();
    const project = await createPersonalProject(userId, { name: "阅读" }, db);

    const task = await createPersonalTask(
      userId,
      {
        title: "  读完《项目管理实战》  ",
        description: "第 4–6 章",
        startDate: "2026-10-28",
        dueDate: "2026-11-01",
        projectId: project.id,
      },
      db,
    );

    expect(task).toMatchObject({
      projectId: project.id,
      spaceType: "personal",
      title: "读完《项目管理实战》",
      description: "第 4–6 章",
      status: "todo",
      assigneeId: userId,
      startDate: "2026-10-28",
      dueDate: "2026-11-01",
    });
    expect(Number.isNaN(Date.parse(task.createdAt))).toBe(false);
    expect(Number.isNaN(Date.parse(task.updatedAt))).toBe(false);

    const [row] = await db.select().from(tasks);
    expect(row).toMatchObject({
      projectId: project.id,
      spaceType: "personal",
      assigneeId: userId,
      createdById: userId,
      status: "todo",
      startDate: "2026-10-28",
      dueDate: "2026-11-01",
    });

    const loose = await createPersonalTask(userId, { title: "零散任务" }, db);
    expect(loose).toMatchObject({
      projectId: null,
      spaceType: "personal",
      status: "todo",
      assigneeId: userId,
    });
    expect(loose.description).toBeUndefined();
    expect(loose.dueDate).toBeUndefined();
  });

  it("优先级：创建可选三档，更新未传不改、非法值拒绝", async () => {
    const userId = await createUser();
    const task = await createPersonalTask(
      userId,
      { title: "带优先级", priority: "high" },
      db,
    );
    expect(task.priority).toBe("high");

    const detail = await getPersonalTaskDetail(userId, task.id, db);
    expect(detail?.priority).toBe("high");

    const lowered = await updatePersonalTask(
      userId,
      task.id,
      { priority: "low" },
      db,
    );
    expect(lowered.priority).toBe("low");

    // 未传 priority 的更新不改既有值。
    const untouched = await updatePersonalTask(
      userId,
      task.id,
      { title: "改名不改优先级" },
      db,
    );
    expect(untouched.priority).toBe("low");

    await expect(
      updatePersonalTask(userId, task.id, { priority: "urgent" as never }, db),
    ).rejects.toMatchObject({ field: "priority" });
  });

  it("创建到他人项目：抛出 DomainError 且不落库", async () => {
    const owner = await createUser("owner");
    const other = await createUser("other");
    const project = await createPersonalProject(owner, { name: "Mine" }, db);

    await expect(
      createPersonalTask(
        other,
        { title: "偷建任务", projectId: project.id },
        db,
      ),
    ).rejects.toMatchObject({ field: "projectId" });

    expect(await db.select().from(tasks)).toHaveLength(0);
  });

  it("归属断言：他人读详情为 null，更新 / 删除 / 子任务 / 评论均抛 DomainError", async () => {
    const owner = await createUser("owner");
    const other = await createUser("other");
    const task = await createPersonalTask(owner, { title: "只属于我" }, db);

    await expect(getPersonalTaskDetail(other, task.id, db)).resolves.toBeNull();
    // 非 UUID 的 taskId 不应触发数据库错误，同样按「不存在」处理。
    await expect(
      getPersonalTaskDetail(other, "not-a-uuid", db),
    ).resolves.toBeNull();

    await expect(
      updatePersonalTask(other, task.id, { title: "Hijacked" }, db),
    ).rejects.toBeInstanceOf(DomainError);
    await expect(
      deletePersonalTask(other, task.id, db),
    ).rejects.toBeInstanceOf(DomainError);
    await expect(
      addPersonalSubtask(other, task.id, "偷加子任务", db),
    ).rejects.toBeInstanceOf(DomainError);
    await expect(
      addPersonalComment(other, task.id, "偷加评论", db),
    ).rejects.toBeInstanceOf(DomainError);

    expect(await db.select().from(tasks)).toHaveLength(1);
    expect(await db.select().from(subtasks)).toHaveLength(0);
    expect(await db.select().from(comments)).toHaveLength(0);
  });

  it("切换子任务：只改 completed / completedAt，主任务 status 与 updatedAt 不变", async () => {
    const userId = await createUser();
    const task = await createPersonalTask(userId, { title: "状态不动" }, db);
    await updatePersonalTask(userId, task.id, { status: "in_progress" }, db);

    const subtask = await addPersonalSubtask(userId, task.id, "子任务", db);

    const [beforeToggle] = await db
      .select()
      .from(tasks)
      .where(eq(tasks.id, task.id));

    const completed = await togglePersonalSubtask(
      userId,
      task.id,
      subtask.id,
      true,
      db,
    );
    expect(completed.completed).toBe(true);
    expect(completed.completedAt).toBeTruthy();
    expect(Number.isNaN(Date.parse(completed.completedAt!))).toBe(false);

    const [afterToggle] = await db
      .select()
      .from(tasks)
      .where(eq(tasks.id, task.id));
    expect(afterToggle!.status).toBe("in_progress");
    expect(afterToggle!.updatedAt.getTime()).toBe(
      beforeToggle!.updatedAt.getTime(),
    );

    const reopened = await togglePersonalSubtask(
      userId,
      task.id,
      subtask.id,
      false,
      db,
    );
    expect(reopened.completed).toBe(false);
    expect(reopened.completedAt).toBeUndefined();

    const [storedSubtask] = await db
      .select()
      .from(subtasks)
      .where(eq(subtasks.id, subtask.id));
    expect(storedSubtask!.completed).toBe(false);
    expect(storedSubtask!.completedAt).toBeNull();
  });

  it("详情组装：task 字段 + 子任务 + 评论 authorName + projectName + progress(3/5)", async () => {
    // 昵称与用户名区分：详情展示名必须优先取昵称。
    const owner = await createUser("alice", "爱丽丝");
    const project = await createPersonalProject(owner, { name: "读书" }, db);
    const task = await createPersonalTask(
      owner,
      {
        title: "读一章",
        description: "第一章",
        dueDate: "2026-11-01",
        projectId: project.id,
      },
      db,
    );

    const createdSubtasks = [];
    for (let index = 0; index < 5; index += 1) {
      createdSubtasks.push(
        await addPersonalSubtask(owner, task.id, `子任务 ${index + 1}`, db),
      );
    }
    for (const subtask of createdSubtasks.slice(0, 3)) {
      await togglePersonalSubtask(owner, task.id, subtask.id, true, db);
    }

    const comment = await addPersonalComment(
      owner,
      task.id,
      "  记录一下  ",
      db,
    );

    const detail = await getPersonalTaskDetail(owner, task.id, db);
    expect(detail).not.toBeNull();
    expect(detail).toMatchObject({
      id: task.id,
      projectId: project.id,
      spaceType: "personal",
      title: "读一章",
      description: "第一章",
      status: "todo",
      assigneeId: owner,
      assigneeName: "爱丽丝",
      dueDate: "2026-11-01",
      projectName: "读书",
      subtasks: expect.arrayContaining([
        expect.objectContaining({ id: createdSubtasks[0]!.id, completed: true }),
      ]),
      comments: [
        {
          id: comment.id,
          taskId: task.id,
          authorId: owner,
          authorName: "爱丽丝",
          content: "记录一下",
        },
      ],
    });
    expect(detail!.subtasks).toHaveLength(5);
    expect(detail!.subtasks.filter((item) => item.completed)).toHaveLength(3);
    expect(detail!.progress).toBeCloseTo(0.6, 10);
    expect(Number.isNaN(Date.parse(detail!.comments[0]!.createdAt))).toBe(
      false,
    );
  });

  it("详情：无子任务时 progress 按状态计算，无项目时 projectName 为 null", async () => {
    const userId = await createUser();
    const task = await createPersonalTask(userId, { title: "散任务" }, db);

    const todoDetail = await getPersonalTaskDetail(userId, task.id, db);
    expect(todoDetail!.projectName).toBeNull();
    expect(todoDetail!.progress).toBe(0);

    await updatePersonalTask(userId, task.id, { status: "in_progress" }, db);
    const inProgressDetail = await getPersonalTaskDetail(userId, task.id, db);
    expect(inProgressDetail!.progress).toBe(0.5);
  });

  it("更新任务：只改传入字段、清空描述/截止日期、刷新 updatedAt", async () => {
    const userId = await createUser();
    const task = await createPersonalTask(
      userId,
      {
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

    const updated = await updatePersonalTask(
      userId,
      task.id,
      {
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

    const cleared = await updatePersonalTask(
      userId,
      task.id,
      { description: "   ", dueDate: null, startDate: null },
      db,
    );
    expect(cleared.description).toBeUndefined();
    expect(cleared.dueDate).toBeUndefined();
    expect(cleared.startDate).toBeUndefined();
  });

  it("更新任务：开始时间晚于新截止时间被拦截；未改日期时沿用原值校验", async () => {
    const userId = await createUser();
    const task = await createPersonalTask(
      userId,
      { title: "日期联动", startDate: "2026-10-01", dueDate: "2026-10-31" },
      db,
    );

    // 直接把截止时间改早于已有开始时间 -> 拦截。
    await expect(
      updatePersonalTask(userId, task.id, { dueDate: "2026-09-30" }, db),
    ).rejects.toMatchObject({ field: "startDate" });

    // 同时把开始时间提前则放行。
    const updated = await updatePersonalTask(
      userId,
      task.id,
      { startDate: "2026-09-01", dueDate: "2026-09-30" },
      db,
    );
    expect(updated).toMatchObject({ startDate: "2026-09-01", dueDate: "2026-09-30" });
  });

  it("状态翻 done 写 completed_at，重开清空，done→done 不变", async () => {
    const userId = await createUser();
    const task = await createPersonalTask(userId, { title: "状态流转" }, db);

    const readCompletedAt = async (): Promise<Date | null> => {
      const [row] = await db
        .select({ completedAt: tasks.completedAt })
        .from(tasks)
        .where(eq(tasks.id, task.id))
        .limit(1);
      return row!.completedAt;
    };

    expect(await readCompletedAt()).toBeNull();

    await updatePersonalTask(userId, task.id, { status: "done" }, db);
    const doneAt = await readCompletedAt();
    expect(doneAt).not.toBeNull();
    expect(Math.abs(doneAt!.getTime() - Date.now())).toBeLessThan(60_000);

    await updatePersonalTask(userId, task.id, { status: "todo" }, db);
    expect(await readCompletedAt()).toBeNull();

    await updatePersonalTask(userId, task.id, { status: "done" }, db);
    const t1 = await readCompletedAt();
    expect(t1).not.toBeNull();

    await updatePersonalTask(userId, task.id, { status: "done" }, db);
    expect((await readCompletedAt())!.getTime()).toBe(t1!.getTime());
  });

  it("评论：添加后可按作者删除，非作者删除抛 DomainError", async () => {
    const owner = await createUser("owner");
    const other = await createUser("other");
    const task = await createPersonalTask(owner, { title: "备注任务" }, db);

    const comment = await addPersonalComment(
      owner,
      task.id,
      "  第一条备注  ",
      db,
    );
    expect(comment).toMatchObject({
      taskId: task.id,
      authorId: owner,
      content: "第一条备注",
    });

    // 防御性用例：即便库里出现他人评论，本人也不可删除。
    const foreignId = crypto.randomUUID();
    await db
      .insert(comments)
      .values({ id: foreignId, taskId: task.id, authorId: other, content: "他人评论" });

    await expect(
      deletePersonalComment(owner, task.id, foreignId, db),
    ).rejects.toBeInstanceOf(DomainError);
    expect(await db.select().from(comments)).toHaveLength(2);

    await deletePersonalComment(owner, task.id, comment.id, db);
    expect((await db.select().from(comments)).map((row) => row.id)).toEqual([
      foreignId,
    ]);
  });

  it("删除任务：子任务与评论级联消失", async () => {
    const userId = await createUser();
    const task = await createPersonalTask(userId, { title: "将被删除" }, db);

    await addPersonalSubtask(userId, task.id, "子任务一", db);
    await addPersonalSubtask(userId, task.id, "子任务二", db);
    await addPersonalComment(userId, task.id, "备注", db);

    await deletePersonalTask(userId, task.id, db);

    expect(await db.select().from(tasks)).toHaveLength(0);
    expect(await db.select().from(subtasks)).toHaveLength(0);
    expect(await db.select().from(comments)).toHaveLength(0);
  });

  it("子任务：新增 / 删除；跨任务删除抛 DomainError", async () => {
    const userId = await createUser();
    const task = await createPersonalTask(userId, { title: "任务 A" }, db);
    const otherTask = await createPersonalTask(userId, { title: "任务 B" }, db);

    const subtask = await addPersonalSubtask(userId, task.id, "可删", db);
    await db.insert(subtasks).values({ taskId: otherTask.id, title: "另一个" });

    const [otherSubtask] = await db
      .select()
      .from(subtasks)
      .where(eq(subtasks.taskId, otherTask.id));

    await expect(
      removePersonalSubtask(userId, task.id, otherSubtask!.id, db),
    ).rejects.toBeInstanceOf(DomainError);

    await removePersonalSubtask(userId, task.id, subtask.id, db);
    expect((await db.select().from(subtasks)).map((row) => row.id)).toEqual([
      otherSubtask!.id,
    ]);
  });

  it("列表：他人项目为空；本人项目按 createdAt 升序并嵌套子任务", async () => {
    const owner = await createUser("owner");
    const other = await createUser("other");
    const project = await createPersonalProject(owner, { name: "本人项目" }, db);
    const otherProject = await createPersonalProject(
      other,
      { name: "他人项目" },
      db,
    );

    const later = await createPersonalTask(
      owner,
      { title: "Later", projectId: project.id },
      db,
    );
    const earlier = await createPersonalTask(
      owner,
      { title: "Earlier", projectId: project.id },
      db,
    );
    await createPersonalTask(
      other,
      { title: "他人任务", projectId: otherProject.id },
      db,
    );

    await db
      .update(tasks)
      .set({ createdAt: new Date("2026-10-01T00:00:00.000Z") })
      .where(eq(tasks.id, earlier.id));
    await db
      .update(tasks)
      .set({ createdAt: new Date("2026-10-02T00:00:00.000Z") })
      .where(eq(tasks.id, later.id));

    const subtask = await addPersonalSubtask(
      owner,
      earlier.id,
      "第一个子任务",
      db,
    );

    const ownList = await listPersonalProjectTasks(owner, project.id, db);
    expect(ownList.map((task) => task.title)).toEqual(["Earlier", "Later"]);
    expect(ownList[0]!.subtasks.map((item) => item.id)).toEqual([subtask.id]);
    expect(ownList[1]!.subtasks).toEqual([]);

    await expect(
      listPersonalProjectTasks(owner, otherProject.id, db),
    ).resolves.toEqual([]);
    await expect(
      listPersonalProjectTasks(owner, "not-a-uuid", db),
    ).resolves.toEqual([]);
  });

  it("校验：标题 1–200 字、截止日期 YYYY-MM-DD、评论 1–2000 字、状态合法", async () => {
    const userId = await createUser();

    await expect(
      createPersonalTask(userId, { title: "   " }, db),
    ).rejects.toMatchObject({ field: "title" });
    await expect(
      createPersonalTask(userId, { title: "a".repeat(201) }, db),
    ).rejects.toMatchObject({ field: "title" });
    await expect(
      createPersonalTask(userId, { title: "合法", dueDate: "2026/11/01" }, db),
    ).rejects.toMatchObject({ field: "dueDate" });
    await expect(
      createPersonalTask(userId, { title: "合法", dueDate: "2026-02-31" }, db),
    ).rejects.toMatchObject({ field: "dueDate" });
    await expect(
      createPersonalTask(userId, { title: "合法", startDate: "2026/10/28" }, db),
    ).rejects.toMatchObject({ field: "startDate" });
    // 开始时间晚于截止时间被拦截。
    await expect(
      createPersonalTask(
        userId,
        { title: "合法", startDate: "2026-11-02", dueDate: "2026-11-01" },
        db,
      ),
    ).rejects.toMatchObject({ field: "startDate" });

    const task = await createPersonalTask(userId, { title: "合法" }, db);

    await expect(
      addPersonalComment(userId, task.id, "   ", db),
    ).rejects.toMatchObject({ field: "content" });
    await expect(
      addPersonalComment(userId, task.id, "b".repeat(2001), db),
    ).rejects.toMatchObject({ field: "content" });
    await expect(
      addPersonalSubtask(userId, task.id, "   ", db),
    ).rejects.toMatchObject({ field: "title" });
    await expect(
      updatePersonalTask(
        userId,
        task.id,
        { status: "blocked" as TaskStatus },
        db,
      ),
    ).rejects.toMatchObject({ field: "status" });
  });
});

describe.skipIf(!hasTestDatabase)("个人任务打标 service", () => {
  let db: DbClient;
  let userSeq = 0;

  beforeEach(async () => {
    db = await setupTestDb();
    userSeq += 1000;
  });

  afterAll(async () => {
    await closeTestDb();
  });

  async function createUser(): Promise<string> {
    const id = crypto.randomUUID();
    await db.insert(users).values({
      id,
      uid: generateUid(),
      username: `tag-user-${userSeq}-${id.slice(0, 8)}`,
      name: `tag-user-${userSeq}`,
      email: `${id}@test.local`,
      displayUsername: `tag-user-${userSeq}`,
    });
    return id;
  }

  it("设置并覆写标签；仅标签变更不推进 updated_at", async () => {
    const userId = await createUser();
    const otherId = await createUser();
    const task = await createPersonalTask(userId, { title: "带标签的任务" }, db);
    const mine = await createTag({ ownerId: userId, name: "Mine", color: "purple" }, db);
    const foreign = await createTag({ ownerId: otherId, name: "Foreign", color: "mint" }, db);

    const before = await db.select().from(tasks).where(eq(tasks.id, task.id)).limit(1);
    const updatedAtBefore = before[0]!.updatedAt;

    await expect(
      setPersonalTaskTags({ taskId: task.id, actorId: userId, tagIds: [foreign.id] }, db),
    ).rejects.toMatchObject({ i18n: { key: "tagInvalidForSpace" }, field: "tags" });

    await setPersonalTaskTags({ taskId: task.id, actorId: userId, tagIds: [mine.id] }, db);
    let rows = await db.select().from(taskTags).where(eq(taskTags.taskId, task.id));
    expect(rows.map((r) => r.tagId)).toEqual([mine.id]);

    await setPersonalTaskTags({ taskId: task.id, actorId: userId, tagIds: [] }, db);
    rows = await db.select().from(taskTags).where(eq(taskTags.taskId, task.id));
    expect(rows).toHaveLength(0);

    const after = await db.select().from(tasks).where(eq(tasks.id, task.id)).limit(1);
    expect(after[0]!.updatedAt.getTime()).toBe(updatedAtBefore.getTime());
  });

  it("他人任务被拒（owner-only）", async () => {
    const owner = await createUser();
    const stranger = await createUser();
    const task = await createPersonalTask(owner, { title: "Owner only" }, db);

    await expect(
      setPersonalTaskTags({ taskId: task.id, actorId: stranger, tagIds: [] }, db),
    ).rejects.toMatchObject({ i18n: { key: "taskNotFound" } });
  });
});

describe.skipIf(!hasTestDatabase)("个人任务里程碑关联", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  async function createUser(): Promise<string> {
    const id = crypto.randomUUID();
    await db
      .insert(users)
      .values({ id, uid: generateUid(), username: `milestone_${id.slice(0, 8)}`, name: "里程碑用户", email: `${id}@test.local`, displayUsername: `milestone_${id.slice(0, 8)}` });
    return id;
  }

  it("挂项目里程碑可创建/更新；无项目任务挂里程碑被拒；他项目里程碑被拒", async () => {
    const userId = await createUser();
    const project = await createPersonalProject(userId, { name: "M项目" }, db);
    const milestone = await addPersonalProjectMilestone(
      userId,
      project.id,
      { name: "节点", dueDate: "2026-12-20" },
      db,
    );

    const task = await createPersonalTask(
      userId,
      { title: "带里程碑", projectId: project.id, milestoneId: milestone.id },
      db,
    );
    expect(task.milestoneId).toBe(milestone.id);

    // 无项目的零散任务挂里程碑 → 拒绝
    await expect(
      createPersonalTask(userId, { title: "零散", milestoneId: milestone.id }, db),
    ).rejects.toMatchObject({ field: "milestoneId", i18n: { key: "milestoneInvalid" } });

    // 他项目里程碑 → 拒绝
    const other = await createPersonalProject(userId, { name: "另一项目" }, db);
    const otherMilestone = await addPersonalProjectMilestone(
      userId,
      other.id,
      { name: "外部节点", dueDate: "2026-12-25" },
      db,
    );
    await expect(
      updatePersonalTask(userId, task.id, { milestoneId: otherMilestone.id }, db),
    ).rejects.toMatchObject({ field: "milestoneId", i18n: { key: "milestoneInvalid" } });

    // 更新清空
    const cleared = await updatePersonalTask(userId, task.id, { milestoneId: null }, db);
    expect(cleared.milestoneId).toBeUndefined();
  });
});

describe.skipIf(!hasTestDatabase)("个人任务换项目", () => {
  let db: DbClient;
  let userSeq = 0;

  beforeEach(async () => {
    db = await setupTestDb();
    userSeq = 0;
  });

  afterAll(async () => {
    await closeTestDb();
  });

  async function createUser(): Promise<string> {
    const id = crypto.randomUUID();
    userSeq += 1;
    await db.insert(users).values({
      id,
      uid: generateUid(),
      username: `mover_${userSeq}_${id.slice(0, 8)}`,
      name: "换项目用户",
      email: `${id}@test.local`,
      displayUsername: `mover_${userSeq}_${id.slice(0, 8)}`,
    });
    return id;
  }

  it("换项目：写入新项目并清空里程碑", async () => {
    const userId = await createUser();
    const projectA = await createPersonalProject(userId, { name: "A" }, db);
    const projectB = await createPersonalProject(userId, { name: "B" }, db);
    const milestone = await addPersonalProjectMilestone(
      userId,
      projectA.id,
      { name: "节点", dueDate: "2026-12-20" },
      db,
    );
    const task = await createPersonalTask(
      userId,
      { title: "搬家任务", projectId: projectA.id, milestoneId: milestone.id },
      db,
    );

    const updated = await updatePersonalTask(
      userId,
      task.id,
      { projectId: projectB.id },
      db,
    );

    expect(updated.projectId).toBe(projectB.id);
    expect(updated.milestoneId).toBeUndefined();
  });

  it("挪出项目：projectId null → 无项目且里程碑清空", async () => {
    const userId = await createUser();
    const project = await createPersonalProject(userId, { name: "A" }, db);
    const milestone = await addPersonalProjectMilestone(
      userId,
      project.id,
      { name: "节点", dueDate: "2026-12-20" },
      db,
    );
    const task = await createPersonalTask(
      userId,
      { title: "零散化任务", projectId: project.id, milestoneId: milestone.id },
      db,
    );

    const updated = await updatePersonalTask(
      userId,
      task.id,
      { projectId: null },
      db,
    );

    expect(updated.projectId).toBeNull();
    expect(updated.milestoneId).toBeUndefined();
  });

  it("他人的项目 → projectNotFound", async () => {
    const userId = await createUser();
    const stranger = await createUser();
    const foreign = await createPersonalProject(stranger, { name: "别人的" }, db);
    const task = await createPersonalTask(userId, { title: "我的任务" }, db);

    await expect(
      updatePersonalTask(userId, task.id, { projectId: foreign.id }, db),
    ).rejects.toMatchObject({ field: "projectId", i18n: { key: "projectNotFound" } });
  });

  it("换项目：带旧项目 milestoneId → milestoneInvalid", async () => {
    const userId = await createUser();
    const projectA = await createPersonalProject(userId, { name: "A" }, db);
    const projectB = await createPersonalProject(userId, { name: "B" }, db);
    const milestone = await addPersonalProjectMilestone(
      userId,
      projectA.id,
      { name: "节点", dueDate: "2026-12-20" },
      db,
    );
    const task = await createPersonalTask(
      userId,
      { title: "任务", projectId: projectA.id, milestoneId: milestone.id },
      db,
    );

    await expect(
      updatePersonalTask(
        userId,
        task.id,
        { projectId: projectB.id, milestoneId: milestone.id },
        db,
      ),
    ).rejects.toMatchObject({ field: "milestoneId", i18n: { key: "milestoneInvalid" } });
  });
});
