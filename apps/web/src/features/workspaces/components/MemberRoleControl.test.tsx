/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppLocale } from "@open-doing/core/i18n/config";
import zh from "@/i18n/messages/zh.json";

const { changeMemberRoleAction, refresh } = vi.hoisted(() => ({
  changeMemberRoleAction: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("../members/actions", () => ({ changeMemberRoleAction }));

const { MemberRoleControl } = await import("./MemberRoleControl");
const { toast } = await import("sonner");

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}


const USER_ID = "33333333-3333-3333-3333-333333333333";
const PROJECT_OPTIONS = [
  { id: "22222222-2222-2222-2222-222222222222", name: "官网改版" },
  { id: "55555555-5555-5555-5555-555555555555", name: "移动 App" },
];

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
  vi.mocked(changeMemberRoleAction).mockReset();
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function render(
  assignableRoles: ("admin" | "member" | "guest")[],
  currentRole: "admin" | "member" | "guest" = "member",
): void {
  act(() => {
    root.render(
      <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
        <MemberRoleControl
          workspaceSlug="growth"
          userId={USER_ID}
          userName="林夏"
          currentRole={currentRole}
          assignableRoles={assignableRoles}
          projectOptions={PROJECT_OPTIONS}
        />
      </NextIntlClientProvider>,
    );
  });
}

async function openDialog(): Promise<void> {
  await act(async () => {
    find<HTMLButtonElement>(`[data-testid="member-role-button-${USER_ID}"]`).click();
  });
}

async function selectRole(role: "admin" | "member" | "guest"): Promise<void> {
  await act(async () => {
    find<HTMLButtonElement>(`[data-testid="member-role-select-${USER_ID}"]`).click();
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

async function confirm(): Promise<void> {
  await act(async () => {
    find<HTMLButtonElement>('[data-testid="member-role-confirm-button"]').click();
  });
  await act(async () => {
    await Promise.resolve();
  });
}

describe("MemberRoleControl", () => {
  it("选项只含服务端裁剪后的可任命角色", async () => {
    render(["member", "guest"]);
    await openDialog();
    await act(async () => {
      find<HTMLButtonElement>(`[data-testid="member-role-select-${USER_ID}"]`).click();
    });

    const labels = [...document.body.querySelectorAll<HTMLElement>('[role="option"]')].map(
      (item) => item.textContent,
    );
    expect(labels).toContain(zh.teams.roleMember);
    expect(labels).toContain(zh.teams.roleGuest);
    expect(labels).not.toContain(zh.teams.roleAdmin);
  });

  it("目标 guest 未选项目时确认被拦截：不调 action 且展示必选文案", async () => {
    render(["admin", "member", "guest"]);
    await openDialog();
    await selectRole("guest");
    await confirm();

    expect(changeMemberRoleAction).not.toHaveBeenCalled();
    expect(document.body.textContent).toContain(zh.teams.guestProjectsRequired);
  });

  it("guest + 勾选项目提交：action 携带白名单，成功后关闭弹窗并刷新", async () => {
    vi.mocked(changeMemberRoleAction).mockResolvedValue({ ok: true, data: null });
    render(["admin", "member", "guest"]);
    await openDialog();
    await selectRole("guest");

    await act(async () => {
      find<HTMLButtonElement>(
        `[data-testid="guest-project-option-${PROJECT_OPTIONS[0]!.id}"]`,
      ).click();
    });
    await confirm();

    expect(changeMemberRoleAction).toHaveBeenCalledWith({
      workspaceSlug: "growth",
      userId: USER_ID,
      role: "guest",
      projectIds: [PROJECT_OPTIONS[0]!.id],
    });
    expect(toast.success).toHaveBeenCalledWith(zh.teams.roleChangeSaved);
    expect(refresh).toHaveBeenCalled();
    // 冲刷 overlay 退出保持窗口（150-300ms）后弹窗才真正卸载。
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(document.body.querySelector('[role="dialog"]')).toBeNull();
  });

  it("非 guest 角色提交不携带项目白名单", async () => {
    vi.mocked(changeMemberRoleAction).mockResolvedValue({ ok: true, data: null });
    render(["admin", "member", "guest"], "guest");
    await openDialog();
    await selectRole("member");
    await confirm();

    expect(changeMemberRoleAction).toHaveBeenCalledWith({
      workspaceSlug: "growth",
      userId: USER_ID,
      role: "member",
      projectIds: undefined,
    });
  });
});
