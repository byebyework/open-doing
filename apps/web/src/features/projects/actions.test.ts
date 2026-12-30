import type { Project } from "@open-doing/types";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getCurrentUser } from "@/features/auth/session";
import { WorkspacePermissionError } from "@open-doing/core/features/workspaces/permissions";
import { DomainError } from "@open-doing/core/lib/domain-error";

import {
  addProjectCommentAction,
  addProjectDependencyAction,
  addWorkspaceProjectMilestoneAction,
  createWorkspaceProjectAction,
  deleteProjectCommentAction,
  deleteWorkspaceProjectAction,
  deleteWorkspaceProjectMilestoneAction,
  listWorkspaceProjectMilestonesAction,
  removeProjectDependencyAction,
  updateWorkspaceProjectAction,
  updateWorkspaceProjectMilestoneAction,
  updateWorkspaceProjectStatusAction,
} from "./actions";
import {
  addProjectComment,
  addProjectDependency,
  addProjectMilestone,
  createProject,
  deleteProjectComment,
  deleteProject,
  deleteProjectMilestone,
  listProjectMilestones,
  removeProjectDependency,
  updateProject,
  updateProjectMilestone,
  updateProjectStatus,
} from "@open-doing/core/features/projects/service";

/**
 * actions 层只负责 session -> actorId -> service 的衔接与错误映射；
 * 服务层行为在 service.test.ts 覆盖，这里 mock 掉。
 */
vi.mock("@/features/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/auth/session")>();
  return { ...actual, getCurrentUser: vi.fn() };
});

vi.mock("@open-doing/core/features/projects/service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@open-doing/core/features/projects/service")>();
  return {
    ...actual,
    createProject: vi.fn(),
    updateProject: vi.fn(),
    deleteProject: vi.fn(),
    addProjectMilestone: vi.fn(),
    deleteProjectMilestone: vi.fn(),
    listProjectMilestones: vi.fn(),
    updateProjectMilestone: vi.fn(),
    updateProjectStatus: vi.fn(),
    addProjectComment: vi.fn(),
    deleteProjectComment: vi.fn(),
    addProjectDependency: vi.fn(),
    removeProjectDependency: vi.fn(),
  };
});

const mockGetCurrentUser = vi.mocked(getCurrentUser);
const mockCreate = vi.mocked(createProject);
const mockUpdate = vi.mocked(updateProject);
const mockDelete = vi.mocked(deleteProject);
const mockAddMilestone = vi.mocked(addProjectMilestone);
const mockDeleteMilestone = vi.mocked(deleteProjectMilestone);
const mockListMilestones = vi.mocked(listProjectMilestones);
const mockUpdateMilestone = vi.mocked(updateProjectMilestone);
const mockUpdateStatus = vi.mocked(updateProjectStatus);
const mockAddComment = vi.mocked(addProjectComment);
const mockDeleteComment = vi.mocked(deleteProjectComment);
const mockAddDependency = vi.mocked(addProjectDependency);
const mockRemoveDependency = vi.mocked(removeProjectDependency);

const WORKSPACE_ID = "00000000-0000-0000-0000-000000000002";

const fakeProject: Project = {
  id: "00000000-0000-0000-0000-000000000001",
  workspaceId: WORKSPACE_ID,
  name: "Website Revamp",
  slug: "website-revamp",
  description: undefined,
  priority: "medium",
  status: "backlog",
  leadId: null,
  createdAt: "2026-10-23T00:00:00.000Z",
};

const fakeMilestone = {
  id: "00000000-0000-0000-0000-000000000003",
  projectId: fakeProject.id,
  name: "上线",
  description: undefined,
  dueDate: "2026-12-20",
  createdAt: "2026-11-20T00:00:00.000Z",
};

describe("工作空间项目 actions", () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  it("未登录：返回 form 错误「请先登录」，且不触达 service", async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    await expect(
      createWorkspaceProjectAction({ workspaceId: WORKSPACE_ID, name: "X" }),
    ).resolves.toEqual({ ok: false, errors: { form: "请先登录" } });
    await expect(
      updateWorkspaceProjectAction({ workspaceId: WORKSPACE_ID, projectId: fakeProject.id, name: "X" }),
    ).resolves.toEqual({ ok: false, errors: { form: "请先登录" } });
    await expect(
      deleteWorkspaceProjectAction({ workspaceId: WORKSPACE_ID, projectId: fakeProject.id }),
    ).resolves.toEqual({ ok: false, errors: { form: "请先登录" } });

    expect(mockCreate).not.toHaveBeenCalled();
    expect(mockUpdate).not.toHaveBeenCalled();
    expect(mockDelete).not.toHaveBeenCalled();
  });

  it("权限错误：映射为 form「没有权限执行该操作」", async () => {
    mockGetCurrentUser.mockResolvedValue({
      id: "u1",
      uid: "doing_x",
      username: "alice",
      nickname: null,
      gender: null,
      email: null,
      phone: null,
      isAdmin: false,
      isDisabled: false,
      createdAt: "",
    });
    mockCreate.mockRejectedValue(new WorkspacePermissionError("workspace:manage_projects"));

    await expect(
      createWorkspaceProjectAction({ workspaceId: WORKSPACE_ID, name: "X" }),
    ).resolves.toEqual({ ok: false, errors: { form: "没有权限执行该操作" } });
  });

  it("领域错误：按字段映射", async () => {
    mockGetCurrentUser.mockResolvedValue({
      id: "u1",
      uid: "doing_x",
      username: "alice",
      nickname: null,
      gender: null,
      email: null,
      phone: null,
      isAdmin: false,
      isDisabled: false,
      createdAt: "",
    });
    mockCreate.mockRejectedValue(new DomainError("请输入项目名称", "name"));

    await expect(
      createWorkspaceProjectAction({ workspaceId: WORKSPACE_ID, name: "" }),
    ).resolves.toEqual({ ok: false, errors: { name: "请输入项目名称" } });
  });

  it("依赖环领域错误：dependencyCycle → form 且文案取 zh 目录", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: "u1" } as never);
    mockCreate.mockRejectedValue(
      new DomainError("依赖关系不能形成循环", undefined, { key: "dependencyCycle" }),
    );

    await expect(
      createWorkspaceProjectAction({
        workspaceId: WORKSPACE_ID,
        name: "Loop",
        dependencies: { blocking: [], blockedBy: [] },
      }),
    ).resolves.toEqual({ ok: false, errors: { form: "依赖关系不能形成循环" } });
  });

  it("未知异常：只返回通用文案", async () => {
    mockGetCurrentUser.mockResolvedValue({
      id: "u1",
      uid: "doing_x",
      username: "alice",
      nickname: null,
      gender: null,
      email: null,
      phone: null,
      isAdmin: false,
      isDisabled: false,
      createdAt: "",
    });
    mockDelete.mockRejectedValue(new Error("boom"));

    await expect(
      deleteWorkspaceProjectAction({ workspaceId: WORKSPACE_ID, projectId: fakeProject.id }),
    ).resolves.toEqual({ ok: false, errors: { form: "操作失败，请稍后重试" } });
  });

  it("成功：返回 ok 与数据", async () => {
    mockGetCurrentUser.mockResolvedValue({
      id: "u1",
      uid: "doing_x",
      username: "alice",
      nickname: null,
      gender: null,
      email: null,
      phone: null,
      isAdmin: false,
      isDisabled: false,
      createdAt: "",
    });
    mockCreate.mockResolvedValue(fakeProject);
    mockUpdate.mockResolvedValue(fakeProject);
    mockDelete.mockResolvedValue(undefined);

    await expect(
      createWorkspaceProjectAction({ workspaceId: WORKSPACE_ID, name: "Website Revamp" }),
    ).resolves.toEqual({ ok: true, data: fakeProject });
    await expect(
      updateWorkspaceProjectAction({ workspaceId: WORKSPACE_ID, projectId: fakeProject.id, name: "New" }),
    ).resolves.toEqual({ ok: true, data: fakeProject });
    await expect(
      deleteWorkspaceProjectAction({ workspaceId: WORKSPACE_ID, projectId: fakeProject.id }),
    ).resolves.toEqual({ ok: true, data: true });

    expect(mockCreate).toHaveBeenCalledWith(
      { workspaceId: WORKSPACE_ID, actorId: "u1", name: "Website Revamp" },
    );
    expect(mockDelete).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      projectId: fakeProject.id,
      actorId: "u1",
    });
  });
});

describe("工作空间项目 actions：优先级与里程碑透传", () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  it("创建/更新把 priority 与 milestones 透传给 service", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: "u1" } as never);
    mockCreate.mockResolvedValue(fakeProject);
    mockUpdate.mockResolvedValue(fakeProject);

    await createWorkspaceProjectAction({
      workspaceId: WORKSPACE_ID,
      name: "X",
      priority: "high",
      status: "planned",
      leadId: "lead-1",
      memberIds: ["m1"],
      milestones: [{ name: "上线", dueDate: "2026-12-20" }],
      dependencies: { blocking: ["p1"], blockedBy: ["p2"] },
    });
    expect(mockCreate).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      actorId: "u1",
      name: "X",
      priority: "high",
      status: "planned",
      leadId: "lead-1",
      memberIds: ["m1"],
      milestones: [{ name: "上线", dueDate: "2026-12-20" }],
      dependencies: { blocking: ["p1"], blockedBy: ["p2"] },
    });

    await updateWorkspaceProjectAction({
      workspaceId: WORKSPACE_ID,
      projectId: fakeProject.id,
      priority: "low",
      status: "completed",
      memberIds: ["m1", "m2"],
      dependencies: { blocking: [], blockedBy: ["p3"] },
    });
    expect(mockUpdate).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      projectId: fakeProject.id,
      actorId: "u1",
      priority: "low",
      status: "completed",
      memberIds: ["m1", "m2"],
      dependencies: { blocking: [], blockedBy: ["p3"] },
    });
  });

  it("addWorkspaceProjectMilestoneAction：透传 + 未登录 + 权限错误", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: "u1" } as never);
    mockAddMilestone.mockResolvedValue(fakeMilestone);

    await expect(
      addWorkspaceProjectMilestoneAction({
        workspaceId: WORKSPACE_ID,
        projectId: fakeProject.id,
        name: "上线",
        description: "发布",
        dueDate: "2026-12-20",
      }),
    ).resolves.toEqual({ ok: true, data: fakeMilestone });
    expect(mockAddMilestone).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      projectId: fakeProject.id,
      actorId: "u1",
      name: "上线",
      description: "发布",
      dueDate: "2026-12-20",
    });

    mockGetCurrentUser.mockResolvedValue(null);
    await expect(
      addWorkspaceProjectMilestoneAction({ workspaceId: WORKSPACE_ID, projectId: fakeProject.id, name: "X" }),
    ).resolves.toEqual({ ok: false, errors: { form: "请先登录" } });

    mockGetCurrentUser.mockResolvedValue({ id: "u1" } as never);
    mockAddMilestone.mockRejectedValue(new WorkspacePermissionError("workspace:manage_projects"));
    await expect(
      addWorkspaceProjectMilestoneAction({ workspaceId: WORKSPACE_ID, projectId: fakeProject.id, name: "X" }),
    ).resolves.toEqual({ ok: false, errors: { form: "没有权限执行该操作" } });
  });

  it("listWorkspaceProjectMilestonesAction：透传 + 未登录", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: "u1" } as never);
    mockListMilestones.mockResolvedValue([]);

    await expect(
      listWorkspaceProjectMilestonesAction({ workspaceId: WORKSPACE_ID, projectId: fakeProject.id }),
    ).resolves.toEqual({ ok: true, data: [] });
    expect(mockListMilestones).toHaveBeenCalledWith(WORKSPACE_ID, fakeProject.id, "u1");

    mockGetCurrentUser.mockResolvedValue(null);
    await expect(
      listWorkspaceProjectMilestonesAction({ workspaceId: WORKSPACE_ID, projectId: fakeProject.id }),
    ).resolves.toEqual({ ok: false, errors: { form: "请先登录" } });
  });

  it("updateWorkspaceProjectStatusAction：透传 + 未登录", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: "u1" } as never);
    mockUpdateStatus.mockResolvedValue({ ...fakeProject, status: "canceled" });

    await expect(
      updateWorkspaceProjectStatusAction({ workspaceId: WORKSPACE_ID, projectId: fakeProject.id, status: "canceled" }),
    ).resolves.toEqual({ ok: true, data: { ...fakeProject, status: "canceled" } });
    expect(mockUpdateStatus).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      projectId: fakeProject.id,
      actorId: "u1",
      status: "canceled",
    });

    mockGetCurrentUser.mockResolvedValue(null);
    await expect(
      updateWorkspaceProjectStatusAction({ workspaceId: WORKSPACE_ID, projectId: fakeProject.id, status: "planned" }),
    ).resolves.toEqual({ ok: false, errors: { form: "请先登录" } });
  });

  it("updateWorkspaceProjectMilestoneAction：透传", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: "u1" } as never);
    mockUpdateMilestone.mockResolvedValue(fakeMilestone);

    await expect(
      updateWorkspaceProjectMilestoneAction({
        workspaceId: WORKSPACE_ID,
        projectId: fakeProject.id,
        milestoneId: fakeMilestone.id,
        name: "新名",
        dueDate: null,
      }),
    ).resolves.toEqual({ ok: true, data: fakeMilestone });
    expect(mockUpdateMilestone).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      projectId: fakeProject.id,
      milestoneId: fakeMilestone.id,
      actorId: "u1",
      name: "新名",
      dueDate: null,
    });
  });

  it("deleteWorkspaceProjectMilestoneAction：透传 + 未登录", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: "u1" } as never);
    mockDeleteMilestone.mockResolvedValue(undefined);

    await expect(
      deleteWorkspaceProjectMilestoneAction({
        workspaceId: WORKSPACE_ID,
        projectId: fakeProject.id,
        milestoneId: fakeMilestone.id,
      }),
    ).resolves.toEqual({ ok: true, data: true });
    expect(mockDeleteMilestone).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      projectId: fakeProject.id,
      milestoneId: fakeMilestone.id,
      actorId: "u1",
    });

    mockGetCurrentUser.mockResolvedValue(null);
    await expect(
      deleteWorkspaceProjectMilestoneAction({
        workspaceId: WORKSPACE_ID,
        projectId: fakeProject.id,
        milestoneId: fakeMilestone.id,
      }),
    ).resolves.toEqual({ ok: false, errors: { form: "请先登录" } });
  });
});

describe("项目依赖即时 actions", () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  const fakeUser = {
    id: "u1",
    uid: "doing_x",
    username: "alice",
    nickname: null,
    gender: null,
    email: null,
    phone: null,
    isAdmin: false,
    isDisabled: false,
    createdAt: "",
  };
  const depInput = {
    workspaceId: WORKSPACE_ID,
    projectId: fakeProject.id,
    direction: "blocking" as const,
    targetId: "00000000-0000-0000-0000-000000000005",
  };

  it("未登录：两个 action 都返回「请先登录」且不触达 service", async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    await expect(addProjectDependencyAction(depInput)).resolves.toEqual({
      ok: false,
      errors: { form: "请先登录" },
    });
    await expect(removeProjectDependencyAction(depInput)).resolves.toEqual({
      ok: false,
      errors: { form: "请先登录" },
    });

    expect(mockAddDependency).not.toHaveBeenCalled();
    expect(mockRemoveDependency).not.toHaveBeenCalled();
  });

  it("权限错误：WorkspacePermissionError → 「没有权限执行该操作」", async () => {
    mockGetCurrentUser.mockResolvedValue(fakeUser);
    mockAddDependency.mockRejectedValue(new WorkspacePermissionError("workspace:manage_projects"));
    mockRemoveDependency.mockRejectedValue(new WorkspacePermissionError("workspace:manage_projects"));

    await expect(addProjectDependencyAction(depInput)).resolves.toEqual({
      ok: false,
      errors: { form: "没有权限执行该操作" },
    });
    await expect(removeProjectDependencyAction(depInput)).resolves.toEqual({
      ok: false,
      errors: { form: "没有权限执行该操作" },
    });
  });

  it("成功：返回 { ok: true, data: null } 且 direction/targetId 原样转发", async () => {
    mockGetCurrentUser.mockResolvedValue(fakeUser);
    mockAddDependency.mockResolvedValue(undefined);
    mockRemoveDependency.mockResolvedValue(undefined);

    await expect(addProjectDependencyAction(depInput)).resolves.toEqual({ ok: true, data: null });
    expect(mockAddDependency).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      projectId: fakeProject.id,
      actorId: "u1",
      direction: "blocking",
      targetId: depInput.targetId,
    });

    const removeInput = { ...depInput, direction: "blockedBy" as const };
    await expect(removeProjectDependencyAction(removeInput)).resolves.toEqual({
      ok: true,
      data: null,
    });
    expect(mockRemoveDependency).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      projectId: fakeProject.id,
      actorId: "u1",
      direction: "blockedBy",
      targetId: depInput.targetId,
    });
  });
});

describe("项目评论 actions", () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  const fakeComment = {
    id: "00000000-0000-0000-0000-000000000009",
    projectId: fakeProject.id,
    authorId: "u1",
    authorName: "alice",
    content: "hello",
    createdAt: "2026-11-24T00:00:00.000Z",
  };

  it("未登录：两个 action 都返回「请先登录」且不触达 service", async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    await expect(
      addProjectCommentAction({ projectId: fakeProject.id, content: "hi" }),
    ).resolves.toEqual({ ok: false, errors: { form: "请先登录" } });
    await expect(
      deleteProjectCommentAction({ projectId: fakeProject.id, commentId: fakeComment.id }),
    ).resolves.toEqual({ ok: false, errors: { form: "请先登录" } });

    expect(mockAddComment).not.toHaveBeenCalled();
    expect(mockDeleteComment).not.toHaveBeenCalled();
  });

  it("add 成功：透传 actorId 并返回数据", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: "u1" } as never);
    mockAddComment.mockResolvedValue(fakeComment);

    await expect(
      addProjectCommentAction({ projectId: fakeProject.id, content: "hello" }),
    ).resolves.toEqual({ ok: true, data: fakeComment });
    expect(mockAddComment).toHaveBeenCalledWith({
      projectId: fakeProject.id,
      content: "hello",
      actorId: "u1",
    });
  });

  it("add 回复：parentId 透传给 service", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: "u1" } as never);
    mockAddComment.mockResolvedValue(fakeComment);

    await expect(
      addProjectCommentAction({
        projectId: fakeProject.id,
        content: "reply",
        parentId: "00000000-0000-0000-0000-000000000009",
      }),
    ).resolves.toEqual({ ok: true, data: fakeComment });
    expect(mockAddComment).toHaveBeenCalledWith({
      projectId: fakeProject.id,
      content: "reply",
      parentId: "00000000-0000-0000-0000-000000000009",
      actorId: "u1",
    });
  });

  it("delete 领域错误 commentNotFound → form 中文文案", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: "u1" } as never);
    mockDeleteComment.mockRejectedValue(
      new DomainError("评论不存在或无权删除", undefined, { key: "commentNotFound" }),
    );

    await expect(
      deleteProjectCommentAction({ projectId: fakeProject.id, commentId: fakeComment.id }),
    ).resolves.toEqual({ ok: false, errors: { form: "评论不存在或无权删除" } });
  });

  it("delete 成功返回 data: true", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: "u1" } as never);
    mockDeleteComment.mockResolvedValue(undefined);

    await expect(
      deleteProjectCommentAction({ projectId: fakeProject.id, commentId: fakeComment.id }),
    ).resolves.toEqual({ ok: true, data: true });
  });
});
