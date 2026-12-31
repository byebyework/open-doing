/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import zh from "@/i18n/messages/zh.json";

import type { TaskDetailModel } from "@open-doing/types";

const routerMock = vi.hoisted(() => ({
  push: vi.fn(),
  refresh: vi.fn(),
  replace: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => routerMock,
}));

vi.mock("../actions", () => ({
  addWorkspaceCommentAction: vi.fn(),
  addWorkspaceSubtaskAction: vi.fn(),
  deleteWorkspaceCommentAction: vi.fn(),
  deleteWorkspaceTaskAction: vi.fn(),
  removeWorkspaceSubtaskAction: vi.fn(),
  toggleWorkspaceSubtaskAction: vi.fn(),
  updateWorkspaceTaskAction: vi.fn(),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

const { updateWorkspaceTaskAction } = await import("../actions");
const { TeamTaskDetailClient } = await import("./TeamTaskDetailClient");
const { toast } = await import("sonner");

const task: TaskDetailModel = {
  identifier: "TEAM-1",
  id: "11111111-1111-1111-1111-111111111111",
  workspaceId: "66666666-6666-6666-6666-666666666666",
  workspaceSlug: "team-a",
  projectId: "22222222-2222-2222-2222-222222222222",
  title: "整理项目里程碑",
  status: "todo",
  priority: "medium",
  assigneeId: "33333333-3333-3333-3333-333333333333",
  assigneeName: "owner_smoke",
  createdAt: "2026-10-01T00:00:00.000Z",
  updatedAt: "2026-10-01T00:00:00.000Z",
  projectName: "官网改版",
  progress: 0,
  subtasks: [],
  comments: [],
  creatorName: "owner_smoke",
};

const projectOptions = [
  { id: "22222222-2222-2222-2222-222222222222", name: "官网改版", slug: "website" },
  { id: "55555555-5555-5555-5555-555555555555", name: "移动 App", slug: "mobile-app" },
];

const MILESTONE_ID = "77777777-7777-7777-7777-777777777777";

const taskWithMilestone: TaskDetailModel = {
  ...task,
  milestoneId: MILESTONE_ID,
};

const milestoneOptionsByProject = {
  "22222222-2222-2222-2222-222222222222": [{ id: MILESTONE_ID, name: "上线里程碑" }],
};

describe("TeamTaskDetailClient 保存 projectId", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    routerMock.refresh.mockClear();
    routerMock.replace.mockClear();
    vi.mocked(updateWorkspaceTaskAction).mockReset();
    vi.mocked(updateWorkspaceTaskAction).mockResolvedValue({
      ok: true,
      data: task as never,
    });
    window.HTMLElement.prototype.hasPointerCapture = vi.fn();
    window.HTMLElement.prototype.setPointerCapture = vi.fn();
    window.HTMLElement.prototype.releasePointerCapture = vi.fn();
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.resetAllMocks();
  });

  it("保存时透传 projectId 并走 refresh", async () => {
    act(() => {
      root.render(
        <NextIntlClientProvider locale="zh" messages={zh}>
          <TeamTaskDetailClient
            task={task}
            workspaceId="66666666-6666-6666-6666-666666666666"
            workspaceSlug="team-a"
            backHref="/space/team-a/projects/website"
            currentUserId="44444444-4444-4444-4444-444444444444"
            permissions={{ canEdit: true, canDelete: true, canAssign: true }}
            assigneeOptions={[]}
            milestoneOptionsByProject={{}}
            projectOptions={projectOptions}
          />
        </NextIntlClientProvider>,
      );
    });

    const openButton = document.querySelector<HTMLButtonElement>(
      '[data-testid="task-edit-open"]',
    );
    if (!openButton) throw new Error("missing task-edit-open");
    act(() => {
      openButton.click();
    });

    expect(
      document.body.querySelector('[role="dialog"]')?.textContent ?? "",
    ).toContain(zh.tasks.projectPillLabel);

    const save = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="task-edit-save"]',
    );
    if (!save) throw new Error("missing task-edit-save");
    await act(async () => {
      save.click();
    });

    expect(updateWorkspaceTaskAction).toHaveBeenCalledWith(
      task.id,
      expect.objectContaining({
        workspaceId: "66666666-6666-6666-6666-666666666666",
        projectId: task.projectId,
        title: task.title,
      }),
    );
    expect(routerMock.refresh).toHaveBeenCalledTimes(1);
    expect(routerMock.replace).not.toHaveBeenCalled();
  });

  it("改选「不属于项目」时提交 projectId: null 而非任务原项目", async () => {
    act(() => {
      root.render(
        <NextIntlClientProvider locale="zh" messages={zh}>
          <TeamTaskDetailClient
            task={taskWithMilestone}
            workspaceId="66666666-6666-6666-6666-666666666666"
            workspaceSlug="team-a"
            backHref="/space/team-a/projects/website"
            currentUserId="44444444-4444-4444-4444-444444444444"
            permissions={{ canEdit: true, canDelete: true, canAssign: true }}
            assigneeOptions={[]}
            milestoneOptionsByProject={milestoneOptionsByProject}
            projectOptions={projectOptions}
          />
        </NextIntlClientProvider>,
      );
    });

    const openButton = document.querySelector<HTMLButtonElement>(
      '[data-testid="task-edit-open"]',
    );
    if (!openButton) throw new Error("missing task-edit-open");
    act(() => {
      openButton.click();
    });

    const projectTrigger = document.body.querySelector(
      '[data-testid="task-project-select"]',
    );
    if (!projectTrigger) throw new Error("missing task-project-select");
    act(() => {
      projectTrigger.dispatchEvent(
        new MouseEvent("pointerdown", {
          bubbles: true,
          cancelable: true,
          button: 0,
        }),
      );
    });

    const noProjectOption = document.body.querySelector(
      '[data-testid="task-project-option-__none__"]',
    );
    if (!noProjectOption) throw new Error("missing task-project-option-__none__");
    act(() => {
      noProjectOption.dispatchEvent(
        new MouseEvent("click", { bubbles: true, cancelable: true }),
      );
    });

    const save = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="task-edit-save"]',
    );
    if (!save) throw new Error("missing task-edit-save");
    await act(async () => {
      save.click();
    });

    expect(updateWorkspaceTaskAction).toHaveBeenCalledWith(
      taskWithMilestone.id,
      expect.objectContaining({ projectId: null }),
    );
    expect(updateWorkspaceTaskAction).not.toHaveBeenCalledWith(
      taskWithMilestone.id,
      expect.objectContaining({ projectId: taskWithMilestone.projectId }),
    );
  });

  it("保存失败时返回原始 ActionResult、不 toast、弹窗保持打开并内联错误", async () => {
    vi.mocked(updateWorkspaceTaskAction).mockResolvedValue({
      ok: false,
      errors: { title: "标题校验失败" },
    });
    act(() => {
      root.render(
        <NextIntlClientProvider locale="zh" messages={zh}>
          <TeamTaskDetailClient
            task={task}
            workspaceId="66666666-6666-6666-6666-666666666666"
            workspaceSlug="team-a"
            backHref="/space/team-a/projects/website"
            currentUserId="44444444-4444-4444-4444-444444444444"
            permissions={{ canEdit: true, canDelete: true, canAssign: true }}
            assigneeOptions={[]}
            milestoneOptionsByProject={{}}
            projectOptions={projectOptions}
          />
        </NextIntlClientProvider>,
      );
    });

    const openButton = document.querySelector<HTMLButtonElement>(
      '[data-testid="task-edit-open"]',
    );
    if (!openButton) throw new Error("missing task-edit-open");
    act(() => {
      openButton.click();
    });

    const save = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="task-edit-save"]',
    );
    if (!save) throw new Error("missing task-edit-save");
    await act(async () => {
      save.click();
    });
    await act(async () => {
      await Promise.resolve();
    });

    const dialog = document.body.querySelector('[role="dialog"]');
    expect(dialog).not.toBeNull();
    expect(dialog!.textContent).toContain("标题校验失败");
    expect(toast.error).not.toHaveBeenCalled();
    expect(routerMock.refresh).not.toHaveBeenCalled();
    expect(routerMock.replace).not.toHaveBeenCalled();
  });
});
