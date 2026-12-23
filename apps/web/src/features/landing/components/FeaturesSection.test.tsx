/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import zh from "@/i18n/messages/zh.json";

import { FeaturesSection } from "./FeaturesSection";

vi.mock("next/image", () => ({
  default: function MockImage(props: {
    src: string | { src: string };
    alt?: string;
    className?: string;
  }) {
    const resolved =
      typeof props.src === "string" ? props.src : props.src.src;
    return (
      // eslint-disable-next-line @next/next/no-img-element -- test double for next/image
      <img
        src={resolved}
        alt={props.alt ?? ""}
        className={props.className}
      />
    );
  },
}));

class StubIntersectionObserver {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
  takeRecords(): IntersectionObserverEntry[] {
    return [];
  }
}

const FEATURE_KEYS = ["dashboard", "tasks", "calendar", "analysis"] as const;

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

function renderFeatures(): void {
  act(() => {
    root.render(
      <NextIntlClientProvider locale="zh" messages={zh}>
        <FeaturesSection />
      </NextIntlClientProvider>,
    );
  });
}

describe("FeaturesSection", () => {
  it("exposes the features anchor and system heading", () => {
    renderFeatures();

    const section = container.querySelector<HTMLElement>(
      '[data-testid="landing-features"]',
    );
    expect(section?.id).toBe("features");
    expect(section?.className).toContain("scroll-mt-16");
    expect(container.querySelector("h2")?.textContent).toBe(
      zh.landing.system.title,
    );
    expect(container.textContent).toContain(zh.landing.system.label);
    expect(container.textContent).toContain(zh.landing.system.copy);
  });

  it("renders all four module stories in fixed order", () => {
    renderFeatures();

    const cards = [
      ...container.querySelectorAll<HTMLElement>("[data-feature]"),
    ];
    expect(cards.map((card) => card.dataset.feature)).toEqual([
      ...FEATURE_KEYS,
    ]);

    const item = zh.landing.system.items.dashboard;
    const panel = container.querySelector<HTMLElement>(
      '[data-feature="dashboard"]',
    );
    const copy = container.querySelector<HTMLElement>(
      '[data-feature-copy="dashboard"]',
    );
    expect(copy?.querySelector("h3")?.textContent).toBe(item.title);
    expect(copy?.textContent).toContain(item.tag);
    expect(copy?.textContent).toContain(item.body);

    const image = panel?.querySelector("img");
    expect(image?.getAttribute("alt")).toBe(item.alt);
    expect(image?.closest("[data-feature-frame]")?.className).toContain(
      "lg:aspect-[16/9.2]",
    );
  });

  it("uses a layered dark theater with four current product previews", () => {
    renderFeatures();

    const grid = container.querySelector('[data-testid="features"]');
    expect(grid?.getAttribute("data-layout")).toBe("theater");
    expect(grid?.className).toContain("lg:h-[680px]");
    expect(grid?.className).toContain("lg:[perspective:1400px]");
    expect(container.querySelector('[role="tablist"]')).toBeNull();

    const frames = container.querySelectorAll("[data-feature-frame]");
    expect(frames).toHaveLength(4);
    expect(container.querySelectorAll("img")).toHaveLength(4);

    const dashboard = container.querySelector('[data-feature="dashboard"]');
    const tasks = container.querySelector('[data-feature="tasks"]');
    expect(dashboard?.className).toContain("lg:left-[13%]");
    expect(dashboard?.className).toContain("lg:w-[74%]");
    expect(tasks?.className).toContain("lg:-left-[2%]");
    expect(tasks?.className).toContain("rotateY(7deg)");
  });
});
