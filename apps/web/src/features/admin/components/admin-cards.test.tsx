import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it, vi } from "vitest";

vi.mock("next-intl/server", async (importOriginal) => {
  const actual = await importOriginal<typeof import("next-intl/server")>();
  const { createTranslator } = await import("next-intl");
  const { default: zhMessages } = await import("@/i18n/messages/zh.json");

  return {
    ...actual,
    getTranslations: async (namespace: string) =>
      createTranslator({
        locale: "zh",
        messages: zhMessages as never,
        namespace: namespace as never,
      }),
  };
});

import zh from "@/i18n/messages/zh.json";

import type { AdminOverviewStats } from "../service";
import { OverviewCards } from "./overview-cards";
import { WorkspacesCard } from "./detail-cards";

const overview: AdminOverviewStats = {
  userCount: 5,
  adminCount: 1,
  disabledCount: 0,
  workspaceCount: 6,
  membershipCount: 8,
  projectCount: 3,
  projectWorkspaceCount: 2,
  taskCount: 10,
  overdueTaskCount: 1,
  regCodeCount: 0,
  regCodeTotalQuota: 0,
  regCodeUsed: 0,
  regCodeRemaining: 0,
};

describe("admin overview workspace stats", () => {
  it("renders workspace counts and memberships across workspaces", async () => {
    const markup = renderToStaticMarkup(
      await OverviewCards({ overview, codes: [] }),
    );

    expect(markup).toContain(zh.admin.statWorkspaces);
    expect(markup).toContain("成员关系 8 条");
    expect(markup).toContain("分布于 2 个工作空间");
  });
});

describe("admin user workspace membership card", () => {
  it("lists default workspace and maps guest role copy", async () => {
    const markup = renderToStaticMarkup(
      await WorkspacesCard({
        workspaces: [
          {
            id: "ws-default",
            name: "阿岚的工作空间",
            role: "owner",
            joinedAt: "2026-11-01T00:00:00.000Z",
          },
          {
            id: "ws-guest",
            name: "Alpha Squad",
            role: "guest",
            joinedAt: "2026-11-03T00:00:00.000Z",
          },
        ],
      }),
    );

    expect(markup).toContain(zh.admin.detailWorkspacesTitle);
    expect(markup).toContain("阿岚的工作空间");
    expect(markup).toContain("Alpha Squad");
    expect(markup).toContain(zh.teams.roleGuest);
  });
});
