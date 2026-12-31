import type { Comment, Subtask, Task } from "@open-doing/types";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getCurrentUser } from "@/features/auth/session";
import { WorkspacePermissionError } from "@open-doing/core/features/workspaces/permissions";
import { DomainError } from "@open-doing/core/lib/domain-error";

import {
  addWorkspaceCommentAction,
  addWorkspaceSubtaskAction,
  createWorkspaceTaskAction,
  deleteWorkspaceCommentAction,
  deleteWorkspaceTaskAction,
  removeWorkspaceSubtaskAction,
  setWorkspaceTaskTagsAction,
  toggleWorkspaceSubtaskAction,
  updateWorkspaceTaskAction,
} from "./actions";
import { TaskPermissionError } from "@open-doing/core/features/tasks/permissions";
import {
  addComment,
  addSubtask,
  createTask,
  deleteComment,
  deleteTask,
  removeSubtask,
  setTaskTags,
  toggleSubtask,
  updateTask,
} from "@open-doing/core/features/tasks/service";

/**
 * actions 层只负责 session -> actorId -> service 的衔接与错误映射；
 * 服务层行为在 service.test.ts 覆盖，这里 mock 掉。
 */
vi.mock("@/features/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/auth/session")>();
  return { ...actual, getCurrentUser: vi.fn() };
});

vi.mock("@open-doing/core/features/tasks/service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@open-doing/core/features/tasks/service")>();
  return {
    ...actual,
    createTask: vi.fn(),
    updateTask: vi.fn(),
    deleteTask: vi.fn(),
    addSubtask: vi.fn(),
    removeSubtask: vi.fn(),
    toggleSubtask: vi.fn(),
    addComment: vi.fn(),
    deleteComment: vi.fn(),
    setTaskTags: vi.fn(),
  };
});

const mockGetCurrentUser = vi.mocked(getCurrentUser);
const mockCreate = vi.mocked(createTask);
const mockUpdate = vi.mocked(updateTask);
const mockDelete = vi.mocked(deleteTask);
const mockAddSubtask = vi.mocked(addSubtask);
const mockRemoveSubtask = vi.mocked(removeSubtask);
const mockToggleSubtask = vi.mocked(toggleSubtask);
const mockAddComment = vi.mocked(addComment);
const mockDeleteComment = vi.mocked(deleteComment);
const mockSetTags = vi.mocked(setTaskTags);

const WORKSPACE_ID = "00000000-0000-0000-0000-000000000002";
const PROJECT_ID = "00000000-0000-0000-0000-000000000003";
const TASK_ID = "00000000-0000-0000-0000-000000000004";
const MEMBER_ID = "00000000-0000-0000-0000-000000000005";

const fakeTask: Task = {
  id: TASK_ID,
  workspaceId: WORKSPACE_ID,
  number: 1,
  projectId: PROJECT_ID,
  title: "写周报",
  description: undefined,
  status: "todo",
  priority: "medium",
  assigneeId: MEMBER_ID,
  dueDate: undefined,
  createdAt: "2026-10-23T00:00:00.000Z",
  updatedAt: "2026-10-23T00:00:00.000Z",
  completedAt: null,
};

const fakeSubtask: Subtask = {
  id: "00000000-0000-0000-0000-000000000006",
  taskId: TASK_ID,
  title: "第一步",
  completed: false,
  createdAt: "2026-10-23T00:00:00.000Z",
};

const fakeComment: Comment = {
  id: "00000000-0000-0000-0000-000000000007",
  taskId: TASK_ID,
  authorId: MEMBER_ID,
  content: "收到",
  createdAt: "2026-10-23T00:00:00.000Z",
};

const sessionUser = {
  id: MEMBER_ID,
  uid: "doing_member",
  username: "alice",
  nickname: null,
  gender: null,
  email: null,
  phone: null,
  isAdmin: false,
  isDisabled: false,
  createdAt: "",
};

/** 覆盖全部 action 的调用形式（未登录用例共用）。 */
const allActions = [
  () => createWorkspaceTaskAction({ workspaceId: WORKSPACE_ID, projectId: PROJECT_ID, title: "X" }),
  () => updateWorkspaceTaskAction(TASK_ID, { workspaceId: WORKSPACE_ID, title: "X" }),
  () => deleteWorkspaceTaskAction({ workspaceId: WORKSPACE_ID, taskId: TASK_ID }),
  () => addWorkspaceSubtaskAction({ workspaceId: WORKSPACE_ID, taskId: TASK_ID, title: "子" }),
  () =>
    removeWorkspaceSubtaskAction({
      workspaceId: WORKSPACE_ID,
      taskId: TASK_ID,
      subtaskId: fakeSubtask.id,
    }),
  () =>
    toggleWorkspaceSubtaskAction({
      workspaceId: WORKSPACE_ID,
      taskId: TASK_ID,
      subtaskId: fakeSubtask.id,
      completed: true,
    }),
  () =>
    addWorkspaceCommentAction({ workspaceId: WORKSPACE_ID, taskId: TASK_ID, content: "评论" }),
  () =>
    deleteWorkspaceCommentAction({
      workspaceId: WORKSPACE_ID,
      taskId: TASK_ID,
      commentId: fakeComment.id,
    }),
  () =>
    setWorkspaceTaskTagsAction({ workspaceId: WORKSPACE_ID, taskId: TASK_ID, tagIds: [] }),
];

const mockedServices = [
  mockCreate,
  mockUpdate,
  mockDelete,
  mockAddSubtask,
  mockRemoveSubtask,
  mockToggleSubtask,
  mockAddComment,
  mockDeleteComment,
];

describe("工作空间任务 actions", () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  it("未登录：全部返回 form 错误「请先登录」，且不触达 service", async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    for (const action of allActions) {
      await expect(action()).resolves.toEqual({
        ok: false,
        errors: { form: "请先登录" },
      });
    }

    for (const service of mockedServices) {
      expect(service).not.toHaveBeenCalled();
    }
  });

  it("任务权限错误：映射为 form「没有权限执行该操作」", async () => {
    mockGetCurrentUser.mockResolvedValue(sessionUser);
    mockUpdate.mockRejectedValue(new TaskPermissionError("task:edit"));

    await expect(
      updateWorkspaceTaskAction(TASK_ID, { workspaceId: WORKSPACE_ID, title: "X" }),
    ).resolves.toEqual({ ok: false, errors: { form: "没有权限执行该操作" } });
  });

  it("工作空间权限错误：映射为 form「没有权限执行该操作」", async () => {
    mockGetCurrentUser.mockResolvedValue(sessionUser);
    mockDelete.mockRejectedValue(new WorkspacePermissionError("workspace:manage_projects"));

    await expect(
      deleteWorkspaceTaskAction({ workspaceId: WORKSPACE_ID, taskId: TASK_ID }),
    ).resolves.toEqual({ ok: false, errors: { form: "没有权限执行该操作" } });
  });

  it("领域错误：按字段映射", async () => {
    mockGetCurrentUser.mockResolvedValue(sessionUser);
    mockCreate.mockRejectedValue(new DomainError("请输入任务标题", "title"));

    await expect(
      createWorkspaceTaskAction({ workspaceId: WORKSPACE_ID, projectId: PROJECT_ID, title: "" }),
    ).resolves.toEqual({ ok: false, errors: { title: "请输入任务标题" } });
  });

  it("未知异常：只返回通用文案", async () => {
    mockGetCurrentUser.mockResolvedValue(sessionUser);
    mockAddComment.mockRejectedValue(new Error("boom"));

    await expect(
      addWorkspaceCommentAction({ workspaceId: WORKSPACE_ID, taskId: TASK_ID, content: "评论" }),
    ).resolves.toEqual({ ok: false, errors: { form: "操作失败，请稍后重试" } });
  });

  it("成功：透传数据，并以当前用户作为 actorId 调用 service", async () => {
    mockGetCurrentUser.mockResolvedValue(sessionUser);
    mockCreate.mockResolvedValue(fakeTask);
    mockDelete.mockResolvedValue(undefined);

    await expect(
      createWorkspaceTaskAction({
        workspaceId: WORKSPACE_ID,
        projectId: PROJECT_ID,
        title: "写周报",
      }),
    ).resolves.toEqual({ ok: true, data: fakeTask });
    await expect(
      deleteWorkspaceTaskAction({ workspaceId: WORKSPACE_ID, taskId: TASK_ID }),
    ).resolves.toEqual({ ok: true, data: true });

    expect(mockCreate).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      projectId: PROJECT_ID,
      title: "写周报",
      actorId: MEMBER_ID,
    });
    expect(mockDelete).toHaveBeenCalledWith({
      workspaceId: WORKSPACE_ID,
      taskId: TASK_ID,
      actorId: MEMBER_ID,
    });
  });

  it("updateWorkspaceTaskAction 透传 projectId", async () => {
    mockGetCurrentUser.mockResolvedValue(sessionUser);
    mockUpdate.mockResolvedValue(fakeTask);

    const result = await updateWorkspaceTaskAction(TASK_ID, {
      workspaceId: WORKSPACE_ID,
      projectId: PROJECT_ID,
    });

    expect(result.ok).toBe(true);
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ projectId: PROJECT_ID }),
    );
  });

  it("updateWorkspaceTaskAction 忽略入参夹带的 taskId：可信 id 优先", async () => {
    mockGetCurrentUser.mockResolvedValue(sessionUser);
    mockUpdate.mockResolvedValue(fakeTask);

    const smuggled = {
      workspaceId: WORKSPACE_ID,
      title: "X",
      taskId: "00000000-0000-0000-0000-00000000000f",
      actorId: "00000000-0000-0000-0000-00000000000e",
    } as Parameters<typeof updateWorkspaceTaskAction>[1];

    const result = await updateWorkspaceTaskAction(TASK_ID, smuggled);

    expect(result.ok).toBe(true);
    expect(mockUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ taskId: TASK_ID, actorId: MEMBER_ID }),
    );
  });

  it("updateWorkspaceTaskAction 把 projectNotFound 映射到 projectId 字段错误", async () => {
    mockGetCurrentUser.mockResolvedValue(sessionUser);
    mockUpdate.mockRejectedValue(
      new DomainError("项目不存在或无权访问", "projectId", { key: "projectNotFound" }),
    );

    const result = await updateWorkspaceTaskAction(TASK_ID, {
      workspaceId: WORKSPACE_ID,
      projectId: PROJECT_ID,
    });

    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.errors.projectId).toBeTruthy();
    }
  });

  it("打标 action：标签领域错误映射到 tags 域文案（field 保留）", async () => {
    mockGetCurrentUser.mockResolvedValue(sessionUser);
    mockSetTags.mockRejectedValue(
      new DomainError("越界标签", "tags", { key: "tagInvalidForSpace" }),
    );

    const result = await setWorkspaceTaskTagsAction({
      workspaceId: WORKSPACE_ID,
      taskId: TASK_ID,
      tagIds: ["00000000-0000-0000-0000-000000000009"],
    });

    expect(result).toMatchObject({ ok: false, errors: { tags: expect.any(String) } });
  });
});
