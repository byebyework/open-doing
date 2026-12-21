/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import zh from "@/i18n/messages/zh.json";

import { McpSection } from "./McpSection";

class StubIntersectionObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}

const POINT_KEYS = ["tools", "bounds", "documents"] as const;
const WORKFLOW_KEYS = ["read", "act", "review"] as const;
const SECURITY_KEYS = [
  "teamBound",
  "tools",
  "whitelist",
  "privateDocuments",
  "notFound",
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
        <McpSection />
      </NextIntlClientProvider>,
    );
  });
}

describe("McpSection", () => {
  it("exposes the mcp anchor, heading, and deep-purple surface", () => {
    renderSection();

    const section = container.querySelector<HTMLElement>(
      '[data-testid="landing-mcp"]',
    );
    expect(section?.id).toBe("mcp");
    expect(section?.className).toContain("bg-[var(--purple-900)]");
    expect(container.querySelector("h2")?.textContent).toBe(
      zh.landing.mcp.title,
    );
    expect(container.textContent).toContain(zh.landing.mcp.label);
    expect(container.textContent).toContain(zh.landing.mcp.copy);
    expect(container.querySelector('[data-testid="mcp"]')).not.toBeNull();
  });

  it("renders the raw command literally and identically to the catalog", () => {
    renderSection();

    const command = container.querySelector('[data-testid="mcp-command"]');
    expect(command?.textContent).toBe(zh.landing.mcp.command.value);
    expect(command?.textContent).toContain("<origin>");
    expect(command?.textContent).toContain("<key>");
    expect(command?.className).toContain("font-mono");
  });

  it("renders three capability cards in fixed order", () => {
    renderSection();

    const points = [
      ...container.querySelectorAll<HTMLElement>("[data-mcp-point]"),
    ];
    expect(points.map((point) => point.dataset.mcpPoint)).toEqual([
      ...POINT_KEYS,
    ]);

    for (const key of POINT_KEYS) {
      const point = container.querySelector<HTMLElement>(
        `[data-mcp-point="${key}"]`,
      );
      expect(point?.textContent).toContain(zh.landing.mcp.points[key].title);
      expect(point?.textContent).toContain(zh.landing.mcp.points[key].body);
    }
  });

  it("renders every security and bounds statement from the catalog", () => {
    renderSection();

    expect(container.textContent).toContain(zh.landing.mcp.security.label);
    for (const key of SECURITY_KEYS) {
      expect(container.textContent).toContain(
        zh.landing.mcp.security.items[key],
      );
    }
  });

  it("renders the read, act, and review workflow in fixed order", () => {
    renderSection();

    const steps = [
      ...container.querySelectorAll<HTMLElement>("[data-mcp-workflow-step]"),
    ];
    expect(steps.map((step) => step.dataset.mcpWorkflowStep)).toEqual([
      ...WORKFLOW_KEYS,
    ]);

    for (const key of WORKFLOW_KEYS) {
      const step = container.querySelector<HTMLElement>(
        `[data-mcp-workflow-step="${key}"]`,
      );
      expect(step?.textContent).toContain(
        zh.landing.mcp.workflow[key].title,
      );
      expect(step?.textContent).toContain(zh.landing.mcp.workflow[key].body);
    }
  });
});
