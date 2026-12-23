/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { TargetAndTransition } from "motion/react";
import type { AppLocale } from "@open-doing/core/i18n/config";

import en from "@/i18n/messages/en.json";
import zh from "@/i18n/messages/zh.json";

import { OD_EASE } from "../../../components/ui/overlay-motion";
import { fadeUp, staggerContainer } from "../motion-presets";
import { HeroAnimated, type HeroCopy } from "./HeroAnimated";

vi.mock("next/image", () => ({
  default: function MockImage(props: {
    src: string | { src: string };
    alt?: string;
    className?: string;
    priority?: boolean;
    loading?: "eager" | "lazy";
  }) {
    const resolved =
      typeof props.src === "string" ? props.src : props.src.src;
    return (
      // eslint-disable-next-line @next/next/no-img-element -- test double for next/image
      <img
        src={resolved}
        alt={props.alt ?? ""}
        className={props.className}
        data-priority={props.priority ? "true" : undefined}
        data-loading={props.loading}
      />
    );
  },
}));

function toHeroCopy(messages: typeof zh | typeof en): HeroCopy {
  return {
    ...messages.landing.hero,
    command: messages.landing.mcp.command.value,
  };
}

const heroCopy = toHeroCopy(zh);
const englishCopy = toHeroCopy(en);

let container: HTMLDivElement;
let root: ReturnType<typeof createRoot>;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.clearAllMocks();
});

function renderHero(
  copy: HeroCopy = heroCopy,
  locale: AppLocale = "zh",
): void {
  act(() => {
    root.render(<HeroAnimated copy={copy} locale={locale} />);
  });
}

describe("HeroAnimated", () => {
  it("renders the catalog title with Chinese display tracking", () => {
    renderHero();

    expect(
      container.querySelector('[data-testid="landing-hero"]'),
    ).not.toBeNull();

    const h1 = container.querySelector("h1");
    expect(h1?.getAttribute("aria-label")).toBe(
      zh.landing.hero.title.replaceAll("\n", " "),
    );
    expect(h1?.textContent?.replaceAll(/\s/g, "")).toBe(
      zh.landing.hero.title.replaceAll(/\s/g, ""),
    );
    expect(h1?.className).toContain("leading-[1.18]");
    expect(h1?.className).toContain("tracking-[-0.012em]");
    expect(h1?.className).toContain("text-balance");
    expect(
      [...(h1?.querySelectorAll("span span") ?? [])].map(
        (line) => line.textContent,
      ),
    ).toEqual(["让 AI", "进入项目，", "而不是", "复制上下文"]);
    expect(
      h1?.querySelector('[data-hero-title-accent]')?.textContent,
    ).toBe(
      zh.landing.hero.title
        .split(/[，,]\s*/)[1]
        ?.replaceAll("\n", ""),
    );
  });

  it("switches to English display tracking", () => {
    renderHero(englishCopy, "en");

    const h1 = container.querySelector("h1");
    expect(h1?.textContent).toBe(en.landing.hero.title);
    expect(h1?.className).toContain("tracking-[-0.036em]");
  });

  it("links the register and workflow CTAs", () => {
    renderHero();

    const register = container.querySelector<HTMLAnchorElement>(
      'a[href="/register"]',
    );
    expect(register?.getAttribute("data-testid")).toBe(
      "landing-register-hero",
    );
    expect(register?.textContent).toBe(heroCopy.ctaStart);

    const workflow = container.querySelector<HTMLAnchorElement>(
      'a[href="#workflow"]',
    );
    expect(workflow).not.toBeNull();
    expect(workflow?.textContent).toBe(heroCopy.ctaWorkflow);
  });

  it("renders exactly one priority dashboard image in a fixed-ratio frame", () => {
    renderHero();

    const images = container.querySelectorAll("img");
    expect(images).toHaveLength(1);

    const image = images[0];
    expect(image?.getAttribute("alt")).toBe(heroCopy.dashboardAlt);
    expect(image?.getAttribute("data-priority")).toBe("true");
    expect(image?.getAttribute("data-loading")).toBe("eager");

    const frame = image?.closest('[data-testid="hero-visual-frame"]');
    expect(frame?.className).toContain("aspect-[16/9]");
  });

  it("uses the prototype split offer and perspective command deck", () => {
    renderHero();

    const offer = container.querySelector('[data-testid="hero-offer"]');
    expect(offer?.className).toContain("max-w-[540px]");

    const stage = container.querySelector('[data-testid="hero-command-deck"]');
    expect(stage?.className).toContain("lg:h-[520px]");

    const consolePanel = container.querySelector(
      '[data-testid="hero-console"]',
    );
    expect(consolePanel?.className).toContain(
      "lg:[transform:perspective(1000px)_rotateY(-12deg)_rotateX(6deg)]",
    );
  });

  it("renders the prototype metrics and three floating HUD panels", () => {
    renderHero();

    expect(container.querySelectorAll("[data-hero-metric]")).toHaveLength(3);
    expect(container.querySelectorAll("[data-hero-hud]")).toHaveLength(3);
    expect(container.textContent).toContain(heroCopy.consoleTitle);
    expect(container.textContent).toContain(heroCopy.taskStatus);
    expect(container.textContent).toContain(heroCopy.taskDue);
    expect(container.textContent).toContain(heroCopy.aiViaMcp);
  });

  it("renders the literal MCP command and floating cards from props", () => {
    renderHero();

    expect(
      container.querySelector('[data-testid="hero-command-deck"]'),
    ).not.toBeNull();
    expect(
      container.querySelector('[data-testid="hero-mcp-command"]')?.textContent,
    ).toBe(heroCopy.command);
    expect(
      container.querySelector('[data-testid="hero-reminder"]')?.textContent,
    ).toBe(heroCopy.reminderCard);
    expect(
      container.querySelector('[data-testid="hero-ai"]')?.textContent,
    ).toBe(heroCopy.aiCard);
    expect(container.textContent).toContain(heroCopy.mcpReady);
  });

  it("takes all visible copy from props", () => {
    const customCopy: HeroCopy = {
      ...heroCopy,
      badge: "copy-badge",
      title: "copy-title",
      subtitle: "copy-subtitle",
      ctaStart: "copy-cta-start",
      ctaWorkflow: "copy-cta-workflow",
      trust: "copy-fact",
      mcpReady: "copy-mcp-ready",
      dashboardAlt: "copy-dashboard-alt",
      command: "copy-command <origin> <key>",
      reminderCard: "copy-reminder-card",
      aiCard: "copy-ai-card",
    };

    renderHero(customCopy);

    expect(container.querySelector("h1")?.textContent).toBe("copy-title");
    expect(container.textContent).toContain("copy-badge");
    expect(container.textContent).toContain("copy-subtitle");
    expect(container.textContent).toContain("copy-fact");
    expect(container.textContent).toContain("copy-mcp-ready");
    expect(container.textContent).toContain("copy-reminder-card");
    expect(container.textContent).toContain("copy-ai-card");
    expect(
      container.querySelector('a[href="/register"]')?.textContent,
    ).toBe("copy-cta-start");
    expect(
      container.querySelector('a[href="#workflow"]')?.textContent,
    ).toBe("copy-cta-workflow");
  });
});

describe("landing motion presets", () => {
  it("fadeUp moves 24px up into place with the decelerate curve", () => {
    const hidden = fadeUp.hidden as TargetAndTransition;
    const visible = fadeUp.visible as TargetAndTransition;

    expect(hidden).toMatchObject({ opacity: 0, y: 24 });
    expect(visible).toMatchObject({ opacity: 1, y: 0 });
    expect(visible.transition).toMatchObject({ ease: OD_EASE.decelerate });
  });

  it("staggerContainer triggers children every 80ms", () => {
    const visible = staggerContainer.visible as TargetAndTransition;
    expect(visible.transition).toMatchObject({ staggerChildren: 0.08 });
  });
});
