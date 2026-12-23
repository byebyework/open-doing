/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import zh from "@/i18n/messages/zh.json";

import { WorkflowSection } from "./WorkflowSection";

class StubIntersectionObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}

const CARD_KEYS = [
  "task",
  "milestone",
  "mcp",
  "analysis",
  "document",
  "virtual",
] as const;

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

function renderSection(): void {
  act(() => {
    root.render(
      <NextIntlClientProvider locale="zh" messages={zh}>
        <WorkflowSection />
      </NextIntlClientProvider>,
    );
  });
}

describe("WorkflowSection", () => {
  it("exposes the workflow anchor and catalog heading", () => {
    renderSection();

    const section = container.querySelector<HTMLElement>(
      '[data-testid="landing-workflow"]',
    );
    expect(section?.id).toBe("workflow");
    expect(section?.className).toContain("scroll-mt-16");
    expect(container.querySelector("h2")?.textContent).toBe(
      zh.landing.workflow.title,
    );
    expect(container.textContent).toContain(zh.landing.workflow.label);
    expect(container.textContent).toContain(zh.landing.workflow.copy);
  });

  it("renders six catalog cards in the fixed narrative order", () => {
    renderSection();

    const cards = [
      ...container.querySelectorAll<HTMLElement>("[data-workflow-card]"),
    ];
    expect(cards).toHaveLength(6);
    expect(cards.map((card) => card.dataset.workflowCard)).toEqual([
      ...CARD_KEYS,
    ]);

    for (const key of CARD_KEYS) {
      const card = container.querySelector<HTMLElement>(
        `[data-workflow-card="${key}"]`,
      );
      const item = zh.landing.workflow.items[key];
      expect(card?.textContent).toContain(item.label);
      expect(card?.textContent).toContain(item.title);
      expect(card?.textContent).toContain(item.body);
    }
  });

  it("clips the animated track and renders cards as non-interactive content", () => {
    renderSection();

    const track = container.querySelector('[data-testid="workflow"]');
    expect(track?.className).toContain("overflow-hidden");

    for (const card of container.querySelectorAll("[data-workflow-card]")) {
      expect(card.closest("a, button")).toBeNull();
      expect(card.querySelector("a, button")).toBeNull();
    }
  });

  it("uses the accessible secondary-text token for micro labels", () => {
    renderSection();

    for (const key of CARD_KEYS) {
      const label = container.querySelector(
        `[data-workflow-card="${key}"] p`,
      );
      expect(label?.className).toContain("text-[var(--ink-500)]");
    }
  });
});
