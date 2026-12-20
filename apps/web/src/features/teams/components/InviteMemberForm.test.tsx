/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppLocale } from "@open-doing/core/i18n/config";
import zh from "@/i18n/messages/zh.json";

const { createInviteAction } = vi.hoisted(() => ({
  createInviteAction: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn() }),
}));

vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));

vi.mock("../invites/actions", () => ({ createInviteAction }));

const { InviteMemberForm } = await import("./InviteMemberForm");

describe("InviteMemberForm 挂载聚焦", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    document.body.innerHTML = "";
  });

  function render(): void {
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <InviteMemberForm teamId="team-1" />
        </NextIntlClientProvider>,
      );
    });
  }

  it("无人持有焦点时挂载即聚焦输入框", () => {
    render();

    expect(document.activeElement).toBe(
      container.querySelector('[data-testid="invite-uid-input"]'),
    );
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
