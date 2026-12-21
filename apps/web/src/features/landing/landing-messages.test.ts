import { describe, expect, it } from "vitest";

import en from "@/i18n/messages/en.json";
import zh from "@/i18n/messages/zh.json";

const LANDING_SECTIONS = [
  "hero",
  "workflow",
  "system",
  "documents",
  "mcp",
  "virtualTeams",
  "faq",
  "cta",
  "nav",
] as const;

describe("landing message catalog", () => {
  it("defines every landing section in both locales", () => {
    for (const messages of [zh, en]) {
      for (const section of LANDING_SECTIONS) {
        expect(messages.landing[section], `${section} must exist`).toBeDefined();
      }
    }
  });

  it("keeps the MCP command identical and rich-text-safe in both locales", () => {
    expect(zh.landing.mcp.command.value).toBe(en.landing.mcp.command.value);
    expect(zh.landing.mcp.command.value).toContain("<origin>");
    expect(zh.landing.mcp.command.value).toContain("<key>");
  });

  it("defines the virtual teams coming-soon status in both locales", () => {
    expect(zh.landing.virtualTeams.status).toContain("即将上线");
    expect(en.landing.virtualTeams.status).toContain("Coming soon");
  });

  it("defines the AI permission FAQ entry in both locales", () => {
    expect(zh.landing.faq.items.ai).toBeDefined();
    expect(en.landing.faq.items.ai).toBeDefined();
  });

  it("defines the hero workflow CTA in both locales", () => {
    expect(zh.landing.hero.ctaWorkflow).toBeTruthy();
    expect(en.landing.hero.ctaWorkflow).toBeTruthy();
  });
});
