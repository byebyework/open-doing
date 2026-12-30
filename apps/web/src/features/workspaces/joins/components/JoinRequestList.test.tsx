/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppLocale } from "@open-doing/core/i18n/config";
import zh from "@/i18n/messages/zh.json";
import type { User } from "@open-doing/types";

const { approveJoinRequestAction, declineJoinRequestAction, refresh } = vi.hoisted(() => ({
  approveJoinRequestAction: vi.fn(),
  declineJoinRequestAction: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("../actions", () => ({ approveJoinRequestAction, declineJoinRequestAction }));

const { JoinRequestList } = await import("./JoinRequestList");

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}


const REQUEST_ID = "99999999-1111-1111-1111-111111111111";
const PROJECT_OPTIONS = [
  { id: "22222222-2222-2222-2222-222222222222", name: "官网改版" },
  { id: "55555555-5555-5555-5555-555555555555", name: "移动 App" },
];

const applicant: User = {
  id: "88888888-8888-8888-8888-888888888888",
  uid: "doing_a1b2c3",
  username: "applicant",
  nickname: "申请人",
  gender: null,
  email: null,
  phone: null,
  isAdmin: false,
  isDisabled: false,
  createdAt: "2026-01-01T00:00:00.000Z",
};

const view = {
  request: {
    id: REQUEST_ID,
    workspaceId: "workspace-1",
    userId: applicant.id,
    status: "pending" as const,
    role: "member" as const,
    projectIds: [],
    createdAt: "2026-01-02T00:00:00.000Z",
    respondedAt: null,
    respondedById: null,
  },
  user: applicant,
};

function find<T extends HTMLElement>(selector: string): T {
  const el =
    document.body.querySelector<T>(selector) ?? container.querySelector<T>(selector);
  if (!el) throw new Error(`missing ${selector}`);
  return el;
}

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
    // WHY: jsdom 不实现 pointer capture / scrollIntoView——Radix Select 的
    // trigger/item 事件与挂载期 effect 会读取它们，缺失即抛 TypeError。
    const elementProto = Element.prototype as unknown as Record<string, unknown>;
    elementProto.hasPointerCapture ??= () => false;
    elementProto.setPointerCapture ??= () => {};
    elementProto.releasePointerCapture ??= () => {};
    elementProto.scrollIntoView ??= () => {};
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
    vi.useFakeTimers();
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  refresh.mockClear();
  vi.mocked(approveJoinRequestAction).mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function render(assignableRoles: ("admin" | "member" | "guest")[] = ["admin", "member", "guest"]): void {
  act(() => {
    root.render(
      <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
        <JoinRequestList
          workspaceId="workspace-1"
          requests={[view]}
          assignableRoles={assignableRoles}
          projectOptions={PROJECT_OPTIONS}
        />
      </NextIntlClientProvider>,
    );
  });
}

async function openApprove(): Promise<void> {
  await act(async () => {
    find<HTMLButtonElement>(`[data-testid="join-approve-button-${REQUEST_ID}"]`).click();
  });
}

async function selectRole(role: "admin" | "member" | "guest"): Promise<void> {
  await act(async () => {
    find<HTMLButtonElement>('[data-testid="join-approve-role-select"]').click();
  });
  const labels = {
    admin: zh.teams.roleAdmin,
    member: zh.teams.roleMember,
    guest: zh.teams.roleGuest,
  } as const;
  const option = [...document.body.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (item) => item.textContent === labels[role],
  );
  if (!option) throw new Error(`role option ${role} missing`);

  await act(async () => {
    option.click();
  });
}

async function confirmApprove(): Promise<void> {
  await act(async () => {
    find<HTMLButtonElement>('[data-testid="join-approve-confirm-button"]').click();
  });
  await act(async () => {
    await Promise.resolve();
  });
}

describe("JoinRequestList 审批", () => {
  it("默认 member 通过：action 不带项目白名单", async () => {
    vi.mocked(approveJoinRequestAction).mockResolvedValue({
      ok: true,
      data: view.request as never,
    });
    render();
    await openApprove();
    await confirmApprove();

    expect(approveJoinRequestAction).toHaveBeenCalledWith({
      requestId: REQUEST_ID,
      role: "member",
      projectIds: undefined,
    });
    expect(refresh).toHaveBeenCalled();
    // 冲刷 overlay 退出保持窗口（150-300ms）后弹窗才真正卸载。
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });

  it("guest 角色未选项目时确认被拦截：不调 action 且展示必选文案", async () => {
    render();
    await openApprove();
    await selectRole("guest");
    await confirmApprove();

    expect(approveJoinRequestAction).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain(zh.teams.guestProjectsRequired);
  });

  it("guest 角色勾选项目后通过：action 携带白名单", async () => {
    vi.mocked(approveJoinRequestAction).mockResolvedValue({
      ok: true,
      data: view.request as never,
    });
    render();
    await openApprove();
    await selectRole("guest");

    await act(async () => {
      find<HTMLButtonElement>(
        `[data-testid="guest-project-option-${PROJECT_OPTIONS[1]!.id}"]`,
      ).click();
    });
    await confirmApprove();

    expect(approveJoinRequestAction).toHaveBeenCalledWith({
      requestId: REQUEST_ID,
      role: "guest",
      projectIds: [PROJECT_OPTIONS[1]!.id],
    });
  });

  it("admin 视角的角色选项不含管理员", async () => {
    render(["member", "guest"]);
    await openApprove();
    await act(async () => {
      find<HTMLButtonElement>('[data-testid="join-approve-role-select"]').click();
    });

    const labels = [...document.body.querySelectorAll<HTMLElement>('[role="option"]')].map(
      (item) => item.textContent,
    );
    expect(labels).not.toContain(zh.teams.roleAdmin);
  });
});
