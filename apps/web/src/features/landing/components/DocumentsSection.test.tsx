/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import zh from "@/i18n/messages/zh.json";

import { DocumentsSection } from "./DocumentsSection";

class StubIntersectionObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}

const POINT_KEYS = ["location", "private", "links", "pins"] as const;
const FORBIDDEN_CLAIMS = [
  "\u5b9e\u65f6\u534f\u4f5c",
  "\u7248\u672c\u5386\u53f2",
  "real-time collaboration",
  "version history",
];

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
        <DocumentsSection />
      </NextIntlClientProvider>,
    );
  });
}

describe("DocumentsSection", () => {
  it("exposes the documents anchor and catalog heading", () => {
    renderSection();

    const section = container.querySelector<HTMLElement>(
      '[data-testid="landing-documents"]',
    );
    expect(section?.id).toBe("documents");
    expect(container.querySelector("h2")?.textContent).toBe(
      zh.landing.documents.title,
    );
    expect(container.textContent).toContain(zh.landing.documents.label);
    expect(container.textContent).toContain(zh.landing.documents.copy);
    expect(container.querySelector('[data-testid="documents"]')).not.toBeNull();
  });

  it("renders four document points in fixed order with catalog copy", () => {
    renderSection();

    const points = [
      ...container.querySelectorAll<HTMLElement>("[data-document-point]"),
    ];
    expect(points.map((point) => point.dataset.documentPoint)).toEqual([
      ...POINT_KEYS,
    ]);

    for (const key of POINT_KEYS) {
      const point = container.querySelector<HTMLElement>(
        `[data-document-point="${key}"]`,
      );
      const item = zh.landing.documents.points[key];
      expect(point?.textContent).toContain(item.title);
      expect(point?.textContent).toContain(item.body);
    }
  });

  it("previews the document location and both pure-link targets", () => {
    renderSection();

    const preview = container.querySelector('[data-testid="document-preview"]');
    const copy = zh.landing.documents.preview;
    expect(preview?.textContent).toContain(copy.label);
    expect(preview?.textContent).toContain(copy.title);
    expect(preview?.textContent).toContain(copy.location);
    expect(preview?.textContent).toContain(copy.heading);
    expect(preview?.textContent).toContain(copy.body);
    expect(preview?.textContent).toContain(copy.linkedTask);
    expect(preview?.textContent).toContain(copy.linkedProject);
  });

  it("does not claim real-time collaboration or version history", () => {
    renderSection();

    const text = container.textContent?.toLowerCase() ?? "";
    for (const claim of FORBIDDEN_CLAIMS) {
      expect(text).not.toContain(claim.toLowerCase());
    }
  });

  it("uses the accessible secondary-text token for the preview label", () => {
    renderSection();

    const label = container.querySelector(
      '[data-testid="document-preview"] span',
    );
    expect(label?.className).toContain("text-[var(--ink-500)]");
  });
});
