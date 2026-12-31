import { describe, expect, it } from "vitest";
import {
  addDays,
  aggregateProjectProgress,
  displayName,
  getTaskProgress,
  isDueSoon,
  isOverdue,
  TASK_PRIORITIES,
  PROJECT_STATUSES,
  type TaskDetailModel,
  type Workspace,
  type WorkspaceInvite,
  type WorkspaceJoinRequest,
  type WorkspaceMembership,
  type WorkspaceRole,
} from "./index";

// @ts-expect-error Team 已由 Workspace 取代
import type { Team } from "./index";
// @ts-expect-error TeamMembership 已由 WorkspaceMembership 取代
import type { TeamMembership } from "./index";
// @ts-expect-error TeamInvite 已由 WorkspaceInvite 取代
import type { TeamInvite } from "./index";
// @ts-expect-error TeamJoinRequest 已由 WorkspaceJoinRequest 取代
import type { TeamJoinRequest } from "./index";
// @ts-expect-error SpaceType 已移除，任务按 workspaceId 归属
import type { SpaceType } from "./index";

describe("TASK_PRIORITIES", () => {
  it("三档按 low → medium → high 排列", () => {
    expect(TASK_PRIORITIES).toEqual(["low", "medium", "high"]);
  });
});

const completed = { completed: true };
const pending = { completed: false };

describe("getTaskProgress", () => {
  it("有子任务时按已完成比例计算", () => {
    expect(
      getTaskProgress({
        status: "todo",
        subtasks: [completed, completed, completed, pending, pending],
      }),
    ).toBe(0.6);
  });

  it("空子任务数组且状态为 todo 时返回 0（非 NaN）", () => {
    const progress = getTaskProgress({ status: "todo", subtasks: [] });
    expect(progress).toBe(0);
    expect(Number.isNaN(progress)).toBe(false);
  });

  it("无子任务时按状态映射 todo=0、in_progress=0.5、done=1", () => {
    expect(getTaskProgress({ status: "todo", subtasks: [] })).toBe(0);
    expect(getTaskProgress({ status: "in_progress", subtasks: [] })).toBe(0.5);
    expect(getTaskProgress({ status: "done", subtasks: [] })).toBe(1);
  });
});

describe("aggregateProjectProgress", () => {
  it("空项目返回 0", () => {
    expect(aggregateProjectProgress([], 0)).toBe(0);
  });

  it("多任务取进度简单平均", () => {
    expect(aggregateProjectProgress([0.6, 0.2, 1], 3)).toBe(0.6);
  });

  it("单任务返回其自身进度", () => {
    expect(aggregateProjectProgress([0.5], 1)).toBe(0.5);
  });
});

describe("addDays", () => {
  it("跨年：2026-12-31 + 1 天 = 2027-01-01", () => {
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
  });

  it("跨月：2026-10-31 + 1 天 = 2026-11-01", () => {
    expect(addDays("2026-10-31", 1)).toBe("2026-11-01");
  });
});

describe("isOverdue / isDueSoon（today = 2026-10-21）", () => {
  const today = "2026-10-21";

  it("昨天未完成：逾期但不临期", () => {
    expect(isOverdue("2026-10-20", "todo", today)).toBe(true);
    expect(isDueSoon("2026-10-20", "todo", today)).toBe(false);
  });

  it("今天未完成：临期但不逾期", () => {
    expect(isOverdue("2026-10-21", "todo", today)).toBe(false);
    expect(isDueSoon("2026-10-21", "todo", today)).toBe(true);
  });

  it("明天未完成：临期", () => {
    expect(isDueSoon("2026-10-22", "todo", today)).toBe(true);
  });

  it("明天未完成且进行中：临期", () => {
    expect(isDueSoon("2026-10-22", "in_progress", today)).toBe(true);
  });

  it("今天已完成：逾期与临期均不触发", () => {
    expect(isOverdue("2026-10-21", "done", today)).toBe(false);
    expect(isDueSoon("2026-10-21", "done", today)).toBe(false);
  });

  it("更早且已完成：逾期与临期均不触发", () => {
    expect(isOverdue("2026-10-19", "done", today)).toBe(false);
    expect(isDueSoon("2026-10-19", "done", today)).toBe(false);
  });
});

describe("isDueSoon 跨月边界（today = 2026-10-31）", () => {
  it("2026-11-01 为明天：临期", () => {
    expect(isDueSoon("2026-11-01", "in_progress", "2026-10-31")).toBe(true);
  });
});

describe("displayName", () => {
  it("已设置昵称时使用昵称", () => {
    expect(displayName({ nickname: "阿岚", username: "u1" })).toBe("阿岚");
  });

  it("昵称为空时回退到用户名", () => {
    expect(displayName({ nickname: null, username: "u1" })).toBe("u1");
  });
});

describe("ProjectStatus（Linear 五态）", () => {
  it("PROJECT_STATUSES 顺序与长度锁定", () => {
    expect(PROJECT_STATUSES).toEqual(["backlog", "planned", "in_progress", "completed", "canceled"]);
    expect(PROJECT_STATUSES).toHaveLength(5);
  });
});

describe("Workspace 共享类型", () => {
  const now = "2026-01-01T00:00:00.000Z";

  it("WorkspaceRole 覆盖四档角色", () => {
    const roles: WorkspaceRole[] = ["owner", "admin", "member", "guest"];
    expect(roles).toEqual(["owner", "admin", "member", "guest"]);
  });

  it("Workspace / WorkspaceMembership 字段", () => {
    const workspace: Workspace = {
      id: "w1",
      name: "工作空间",
      slug: "ws",
      prefix: "WS",
      ownerId: "u1",
      createdAt: now,
    };
    const membership: WorkspaceMembership = {
      id: "m1",
      workspaceId: "w1",
      userId: "u1",
      role: "owner",
      joinedAt: now,
    };
    expect(workspace).toMatchObject({ id: "w1", slug: "ws", ownerId: "u1" });
    expect(membership).toMatchObject({ workspaceId: "w1", role: "owner" });
  });

  it("WorkspaceInvite 携带角色与游客项目白名单", () => {
    const invite: WorkspaceInvite = {
      id: "i1",
      workspaceId: "w1",
      inviteeId: "u2",
      invitedById: "u1",
      status: "pending",
      role: "guest",
      projectIds: ["p1"],
      createdAt: now,
      respondedAt: null,
    };
    expect(invite).toMatchObject({ role: "guest", projectIds: ["p1"], respondedAt: null });
  });

  it("WorkspaceJoinRequest 携带角色、白名单与审批人", () => {
    const request: WorkspaceJoinRequest = {
      id: "j1",
      workspaceId: "w1",
      userId: "u2",
      status: "pending",
      role: "member",
      projectIds: [],
      createdAt: now,
      respondedAt: null,
      respondedById: null,
    };
    expect(request).toMatchObject({
      status: "pending",
      role: "member",
      projectIds: [],
      respondedAt: null,
      respondedById: null,
    });
  });

  it("TaskDetailModel 以 workspaceId / workspaceSlug 取代 spaceType", () => {
    const identity: Pick<TaskDetailModel, "workspaceId" | "workspaceSlug"> = {
      workspaceId: "w1",
      workspaceSlug: "ws",
    };
    expect(identity.workspaceSlug).toBe("ws");
    // @ts-expect-error spaceType 已从 TaskDetailModel 移除
    expect(({} as TaskDetailModel).spaceType).toBeUndefined();
  });
});
