/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppLocale } from "@open-doing/core/i18n/config";
import zh from "@/i18n/messages/zh.json";

const { inviteMemberAction } = vi.hoisted(() => ({
  inviteMemberAction: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("../invites/actions", () => ({ inviteMemberAction }));

const { InviteMemberForm } = await import("./InviteMemberForm");

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}


const PROJECT_OPTIONS = [
  { id: "22222222-2222-2222-2222-222222222222", name: "官网改版" },
  { id: "55555555-5555-5555-5555-555555555555", name: "移动 App" },
];

function find<T extends HTMLElement>(selector: string): T {
  const el = document.body.querySelector<T>(selector) ?? container.querySelector<T>(selector);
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
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.mocked(inviteMemberAction).mockReset();
});

function render(
  assignableRoles: ("admin" | "member" | "guest")[] = ["admin", "member", "guest"],
): void {
  act(() => {
    root.render(
      <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
        <InviteMemberForm
          workspaceId="workspace-1"
          assignableRoles={assignableRoles}
          projectOptions={PROJECT_OPTIONS}
        />
      </NextIntlClientProvider>,
    );
  });
}

const ROLE_LABELS = {
  admin: zh.teams.roleAdmin,
  member: zh.teams.roleMember,
  guest: zh.teams.roleGuest,
} as const;

async function selectRole(role: "admin" | "member" | "guest"): Promise<void> {
  await act(async () => {
    find<HTMLButtonElement>('[data-testid="invite-role-select"]').click();
  });
  const option = [...document.body.querySelectorAll<HTMLElement>('[role="option"]')].find(
    (item) => item.textContent === ROLE_LABELS[role],
  );
  if (!option) throw new Error(`role option ${role} missing`);

  await act(async () => {
    option.click();
  });
}

function typeUid(value: string): void {
  const input = find<HTMLInputElement>('[data-testid="invite-uid-input"]');
  // WHY: React 受控 input 需经原生 setter 赋值，值追踪器才会放行 input 事件。
  const setter = Object.getOwnPropertyDescriptor(
    HTMLInputElement.prototype,
    "value",
  )!.set!;
  setter.call(input, value);
  input.dispatchEvent(new Event("input", { bubbles: true }));
}

async function submit(): Promise<void> {
  await act(async () => {
    find<HTMLButtonElement>('[data-testid="invite-send-button"]').click();
  });
  await act(async () => {
    await Promise.resolve();
  });
}

describe("InviteMemberForm 挂载聚焦", () => {
  it("无人持有焦点时挂载即聚焦输入框", () => {
    render();

    expect(document.activeElement).toBe(find('[data-testid="invite-uid-input"]'));
  });

  it("已有元素持有焦点时不抢焦点", () => {
    const menu = document.createElement("div");
    menu.tabIndex = -1;
    document.body.appendChild(menu);
    menu.focus();

    render();

    expect(document.activeElement).toBe(menu);
  });
});

describe("InviteMemberForm 角色与游客项目", () => {
  it("角色选项按服务端裁剪：admin 视角不含管理员", () => {
    render(["member", "guest"]);

    act(() => {
      find<HTMLButtonElement>('[data-testid="invite-role-select"]').click();
    });

    const labels = [...document.body.querySelectorAll<HTMLElement>('[role="option"]')].map(
      (item) => item.textContent,
    );
    expect(labels).toContain(zh.teams.roleMember);
    expect(labels).toContain(zh.teams.roleGuest);
    expect(labels).not.toContain(zh.teams.roleAdmin);
  });

  it("默认 member 角色提交：不带项目白名单", async () => {
    vi.mocked(inviteMemberAction).mockResolvedValue({
      ok: true,
      data: { id: "invite-1" } as never,
    });
    render();
    typeUid("x7k2m9");

    await submit();

    expect(inviteMemberAction).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      uid: "doing_x7k2m9",
      role: "member",
      projectIds: undefined,
    });
  });

  it("guest 角色未选项目提交被拦截：不调 action 且展示必选文案", async () => {
    render();
    await selectRole("guest");
    await submit();

    expect(inviteMemberAction).not.toHaveBeenCalled();
    expect(container.textContent).toContain(zh.teams.guestProjectsRequired);
  });

  it("guest 角色勾选项目后提交：携带白名单", async () => {
    vi.mocked(inviteMemberAction).mockResolvedValue({
      ok: true,
      data: { id: "invite-1" } as never,
    });
    render();
    typeUid("x7k2m9");
    await selectRole("guest");

    await act(async () => {
      find<HTMLButtonElement>(
        `[data-testid="guest-project-option-${PROJECT_OPTIONS[0]!.id}"]`,
      ).click();
    });
    await submit();

    expect(inviteMemberAction).toHaveBeenCalledWith({
      workspaceId: "workspace-1",
      uid: "doing_x7k2m9",
      role: "guest",
      projectIds: [PROJECT_OPTIONS[0]!.id],
    });
  });

  it("角色切回 member 后提交不再携带项目白名单", async () => {
    vi.mocked(inviteMemberAction).mockResolvedValue({
      ok: true,
      data: { id: "invite-1" } as never,
    });
    render();
    typeUid("x7k2m9");
    await selectRole("guest");
    await act(async () => {
      find<HTMLButtonElement>(
        `[data-testid="guest-project-option-${PROJECT_OPTIONS[0]!.id}"]`,
      ).click();
    });
    await selectRole("member");
    await submit();

    expect(inviteMemberAction).toHaveBeenCalledWith(
      expect.objectContaining({ role: "member", projectIds: undefined }),
    );
  });
});
