/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import en from "@/i18n/messages/en.json";
import zh from "@/i18n/messages/zh.json";

import { VirtualTeamsSection } from "./VirtualTeamsSection";

class StubIntersectionObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}

const MEMBER_KEYS = ["human", "ai", "developer"] as const;

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", StubIntersectionObserver);
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

function renderSection(messages: typeof zh | typeof en = zh): void {
  act(() => {
    root.render(
      <NextIntlClientProvider locale={messages === zh ? "zh" : "en"} messages={messages}>
        <VirtualTeamsSection />
      </NextIntlClientProvider>,
    );
  });
}

describe("VirtualTeamsSection", () => {
  it("exposes the future anchor, heading, and exact coming-soon status", () => {
    renderSection();

    const section = container.querySelector<HTMLElement>(
      '[data-testid="landing-virtual-teams"]',
    );
    expect(section?.id).toBe("future");
    expect(container.querySelector("h2")?.textContent).toBe(
      zh.landing.virtualTeams.title,
    );
    expect(container.textContent).toContain(zh.landing.virtualTeams.copy);
    expect(
      container.querySelector('[data-testid="virtual-team-status"]')
        ?.textContent,
    ).toBe(zh.landing.virtualTeams.status);
    expect(container.querySelector('[data-testid="future"]')).not.toBeNull();
  });

  it("renders human, AI, and developer cards in fixed order", () => {
    renderSection();

    const cards = [
      ...container.querySelectorAll<HTMLElement>("[data-virtual-member]"),
    ];
    expect(cards.map((card) => card.dataset.virtualMember)).toEqual([
      ...MEMBER_KEYS,
    ]);

    for (const key of MEMBER_KEYS) {
      const card = container.querySelector<HTMLElement>(
        `[data-virtual-member="${key}"]`,
      );
      const member = zh.landing.virtualTeams.members[key];
      expect(card?.textContent).toContain(member.name);
      expect(card?.textContent).toContain(member.role);
      expect(card?.closest("a, button")).toBeNull();
      expect(card?.querySelector("a, button")).toBeNull();
    }
  });

  it("renders the English coming-soon status", () => {
    renderSection(en);

    expect(
      container.querySelector('[data-testid="virtual-team-status"]')
        ?.textContent,
    ).toBe(en.landing.virtualTeams.status);
    expect(en.landing.virtualTeams.status).toContain("Coming soon");
    expect(container.textContent).toContain("Coming soon");
  });
});
