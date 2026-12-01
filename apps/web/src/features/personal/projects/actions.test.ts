import type { Project, ProjectMilestone } from "@open-doing/types";
import { afterEach, describe, expect, it, vi } from "vitest";

import { getCurrentUser, requireUser } from "@/features/auth/session";
import { DomainError } from "@open-doing/core/lib/domain-error";

import {
  addPersonalProjectMilestoneAction,
  addProjectDependencyAction,
  createPersonalProjectAction,
  deletePersonalProjectAction,
  deletePersonalProjectMilestoneAction,
  listPersonalProjectMilestonesAction,
  removeProjectDependencyAction,
  updatePersonalProjectAction,
  updatePersonalProjectMilestoneAction,
  updatePersonalProjectStatusAction,
} from "./actions";
import {
  addPersonalProjectDependency,
  addPersonalProjectMilestone,
  createPersonalProject,
  deletePersonalProject,
  deletePersonalProjectMilestone,
  listPersonalProjectMilestones,
  removePersonalProjectDependency,
  updatePersonalProject,
  updatePersonalProjectMilestone,
  updatePersonalProjectStatus,
} from "@open-doing/core/features/personal/projects/service";

/**
 * actions 层只负责 requireUser -> userId -> service 的衔接与错误映射；
 * 服务层行为在 service.test.ts 覆盖，这里 mock 掉。
 */
vi.mock("@/features/auth/session", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/features/auth/session")>();
  return { ...actual, requireUser: vi.fn(), getCurrentUser: vi.fn() };
});

vi.mock("@open-doing/core/features/personal/projects/service", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@open-doing/core/features/personal/projects/service")>();
  return {
    ...actual,
    createPersonalProject: vi.fn(),
    updatePersonalProject: vi.fn(),
    deletePersonalProject: vi.fn(),
    addPersonalProjectMilestone: vi.fn(),
    deletePersonalProjectMilestone: vi.fn(),
    listPersonalProjectMilestones: vi.fn(),
    updatePersonalProjectMilestone: vi.fn(),
    updatePersonalProjectStatus: vi.fn(),
    addPersonalProjectDependency: vi.fn(),
    removePersonalProjectDependency: vi.fn(),
  };
});

const mockRequireUser = vi.mocked(requireUser);
const mockGetCurrentUser = vi.mocked(getCurrentUser);
const mockAddDependency = vi.mocked(addPersonalProjectDependency);
const mockRemoveDependency = vi.mocked(removePersonalProjectDependency);
const mockCreate = vi.mocked(createPersonalProject);
const mockUpdate = vi.mocked(updatePersonalProject);
const mockDelete = vi.mocked(deletePersonalProject);
const mockAddMilestone = vi.mocked(addPersonalProjectMilestone);
const mockDeleteMilestone = vi.mocked(deletePersonalProjectMilestone);
const mockListMilestones = vi.mocked(listPersonalProjectMilestones);
const mockUpdateMilestone = vi.mocked(updatePersonalProjectMilestone);
const mockUpdateStatus = vi.mocked(updatePersonalProjectStatus);

const PROJECT_ID = "00000000-0000-0000-0000-000000000001";

const fakeProject: Project = {
  id: PROJECT_ID,
  teamId: null,
  ownerId: "u1",
  name: "Learning",
  slug: "learning",
  priority: "medium",
  status: "backlog",
  leadId: null,
  createdAt: "2026-11-20T00:00:00.000Z",
};

const fakeMilestone: ProjectMilestone = {
  id: "00000000-0000-0000-0000-000000000003",
  projectId: PROJECT_ID,
  name: "上线",
  dueDate: "2026-12-20",
  createdAt: "2026-11-20T00:00:00.000Z",
};

describe("个人项目 actions", () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  it("创建/更新把 priority、milestones 与 dependencies 透传给 service", async () => {
    mockRequireUser.mockResolvedValue({ id: "u1" } as never);
    mockCreate.mockResolvedValue(fakeProject);
    mockUpdate.mockResolvedValue(fakeProject);

    await createPersonalProjectAction({
      name: "X",
      priority: "high",
      status: "planned",
      milestones: [{ name: "上线", dueDate: "2026-12-20" }],
      dependencies: { blocking: ["p1"], blockedBy: ["p2"] },
    });
    expect(mockCreate).toHaveBeenCalledWith("u1", {
      name: "X",
      priority: "high",
      status: "planned",
      milestones: [{ name: "上线", dueDate: "2026-12-20" }],
      dependencies: { blocking: ["p1"], blockedBy: ["p2"] },
    });

    await updatePersonalProjectAction(PROJECT_ID, {
      priority: "low",
      status: "completed",
      dependencies: { blocking: [], blockedBy: ["p3"] },
    });
    expect(mockUpdate).toHaveBeenCalledWith("u1", PROJECT_ID, {
      priority: "low",
      status: "completed",
      dependencies: { blocking: [], blockedBy: ["p3"] },
    });

    await updatePersonalProjectStatusAction(PROJECT_ID, "canceled");
    expect(mockUpdateStatus).toHaveBeenCalledWith("u1", PROJECT_ID, "canceled");
  });

  it("依赖环领域错误：dependencyCycle → form 且文案取 zh 目录", async () => {
    mockRequireUser.mockResolvedValue({ id: "u1" } as never);
    mockCreate.mockRejectedValue(
      new DomainError("依赖关系不能形成循环", undefined, { key: "dependencyCycle" }),
    );

    await expect(
      createPersonalProjectAction({
        name: "Loop",
        dependencies: { blocking: [], blockedBy: [] },
      }),
    ).resolves.toEqual({ ok: false, errors: { form: "依赖关系不能形成循环" } });
  });

  it("addPersonalProjectMilestoneAction：透传 + 权限外泄兜底", async () => {
    mockRequireUser.mockResolvedValue({ id: "u1" } as never);
    mockAddMilestone.mockResolvedValue(fakeMilestone);

    await expect(
      addPersonalProjectMilestoneAction(PROJECT_ID, {
        name: "上线",
        description: "发布",
        dueDate: "2026-12-20",
      }),
    ).resolves.toEqual({ ok: true, data: fakeMilestone });
    expect(mockAddMilestone).toHaveBeenCalledWith("u1", PROJECT_ID, {
      name: "上线",
      description: "发布",
      dueDate: "2026-12-20",
    });

    mockAddMilestone.mockRejectedValue(new DomainError("项目不存在或无权访问"));
    await expect(
      addPersonalProjectMilestoneAction(PROJECT_ID, { name: "X" }),
    ).resolves.toEqual({ ok: false, errors: { form: "项目不存在或无权访问" } });
  });

  it("deletePersonalProjectMilestoneAction：透传", async () => {
    mockRequireUser.mockResolvedValue({ id: "u1" } as never);
    mockDeleteMilestone.mockResolvedValue(undefined);

    await expect(
      deletePersonalProjectMilestoneAction(PROJECT_ID, fakeMilestone.id),
    ).resolves.toEqual({ ok: true, data: true });
    expect(mockDeleteMilestone).toHaveBeenCalledWith("u1", PROJECT_ID, fakeMilestone.id);
  });

  it("updatePersonalProjectMilestoneAction：透传", async () => {
    mockRequireUser.mockResolvedValue({ id: "u1" } as never);
    mockUpdateMilestone.mockResolvedValue(fakeMilestone);

    await expect(
      updatePersonalProjectMilestoneAction(PROJECT_ID, fakeMilestone.id, { name: "新名" }),
    ).resolves.toEqual({ ok: true, data: fakeMilestone });
    expect(mockUpdateMilestone).toHaveBeenCalledWith("u1", PROJECT_ID, fakeMilestone.id, {
      name: "新名",
    });
  });

  it("未登录：requireUser 的 redirect 向上冒泡，不被错误映射吞掉", async () => {
    mockRequireUser.mockRejectedValue(new Error("NEXT_REDIRECT"));
    await expect(
      createPersonalProjectAction({ name: "X" }),
    ).rejects.toThrow("NEXT_REDIRECT");
    await expect(
      addPersonalProjectMilestoneAction(PROJECT_ID, { name: "X" }),
    ).rejects.toThrow("NEXT_REDIRECT");
    expect(mockCreate).not.toHaveBeenCalled();
    expect(mockAddMilestone).not.toHaveBeenCalled();
  });

  it("listPersonalProjectMilestonesAction：透传", async () => {
    mockRequireUser.mockResolvedValue({ id: "u1" } as never);
    mockListMilestones.mockResolvedValue([]);

    await expect(
      listPersonalProjectMilestonesAction(PROJECT_ID),
    ).resolves.toEqual({ ok: true, data: [] });
    expect(mockListMilestones).toHaveBeenCalledWith("u1", PROJECT_ID);
  });

  it("删除个人项目：透传（既有行为回归）", async () => {
    mockRequireUser.mockResolvedValue({ id: "u1" } as never);
    mockDelete.mockResolvedValue(undefined);
    await expect(deletePersonalProjectAction(PROJECT_ID)).resolves.toEqual({ ok: true, data: true });
    expect(mockDelete).toHaveBeenCalledWith("u1", PROJECT_ID);
  });
});

describe("个人项目依赖即时 actions", () => {
  afterEach(() => {
    vi.resetAllMocks();
  });

  const depInput = {
    direction: "blocking" as const,
    targetId: "00000000-0000-0000-0000-000000000005",
  };

  it("未登录：两个 action 都返回「请先登录」且不触达 service", async () => {
    mockGetCurrentUser.mockResolvedValue(null);

    await expect(addProjectDependencyAction(PROJECT_ID, depInput)).resolves.toEqual({
      ok: false,
      errors: { form: "请先登录" },
    });
    await expect(removeProjectDependencyAction(PROJECT_ID, depInput)).resolves.toEqual({
      ok: false,
      errors: { form: "请先登录" },
    });

    expect(mockAddDependency).not.toHaveBeenCalled();
    expect(mockRemoveDependency).not.toHaveBeenCalled();
  });

  it("归属失败：DomainError projectNotFound → 「项目不存在或无权访问」", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: "u1" } as never);
    mockAddDependency.mockRejectedValue(
      new DomainError("项目不存在或无权访问", undefined, { key: "projectNotFound" }),
    );
    mockRemoveDependency.mockRejectedValue(
      new DomainError("项目不存在或无权访问", undefined, { key: "projectNotFound" }),
    );

    await expect(addProjectDependencyAction(PROJECT_ID, depInput)).resolves.toEqual({
      ok: false,
      errors: { form: "项目不存在或无权访问" },
    });
    await expect(removeProjectDependencyAction(PROJECT_ID, depInput)).resolves.toEqual({
      ok: false,
      errors: { form: "项目不存在或无权访问" },
    });
  });

  it("成功：返回 { ok: true, data: null } 且 direction/targetId 原样转发", async () => {
    mockGetCurrentUser.mockResolvedValue({ id: "u1" } as never);
    mockAddDependency.mockResolvedValue(undefined);
    mockRemoveDependency.mockResolvedValue(undefined);

    await expect(addProjectDependencyAction(PROJECT_ID, depInput)).resolves.toEqual({
      ok: true,
      data: null,
    });
    expect(mockAddDependency).toHaveBeenCalledWith("u1", PROJECT_ID, depInput);

    const removeInput = { ...depInput, direction: "blockedBy" as const };
    await expect(removeProjectDependencyAction(PROJECT_ID, removeInput)).resolves.toEqual({
      ok: true,
      data: null,
    });
    expect(mockRemoveDependency).toHaveBeenCalledWith("u1", PROJECT_ID, removeInput);
  });
});
