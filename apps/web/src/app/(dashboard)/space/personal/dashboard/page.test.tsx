import { isValidElement, type ReactElement } from "react";
import { describe, expect, it, vi } from "vitest";

const { listMomentsMock } = vi.hoisted(() => ({
  listMomentsMock: vi.fn(async () => []),
}));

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

vi.mock("@/features/auth/session", () => ({
  requireUser: async () => ({
    id: "user-1",
    uid: "doing_0001",
    username: "tester",
    nickname: "Tester",
    gender: null,
    email: null,
    phone: null,
    isAdmin: false,
    isDisabled: false,
    createdAt: "2026-01-01T00:00:00.000Z",
  }),
}));

vi.mock("@/features/dashboard/my-tasks/service", () => ({
  getMyTaskStats: async () => ({
    inProgress: 0,
    inProgressPersonal: 0,
    inProgressTeam: 0,
    dueSoon: 0,
    dueToday: 0,
    overdue: 0,
    doneThisWeek: 0,
  }),
  getTodayBoard: async () => ({ tasks: [], total: 0 }),
  getWeekStart: () => "2026-11-16",
  listCrossSpaceProjects: async () => [],
}));

vi.mock("@/features/moments/service", () => ({
  listMoments: listMomentsMock,
}));

vi.mock("@open-doing/core/features/personal/projects/service", () => ({
  listPersonalProjects: async () => [],
  listPersonalProjectMilestones: async () => [],
}));

vi.mock("@open-doing/core/features/projects/service", () => ({
  listTeamProjectMilestones: async () => [],
}));

vi.mock("@open-doing/core/features/tags/service", () => ({
  listTags: async () => [],
}));

vi.mock("@open-doing/core/features/teams/service", () => ({
  listTeamsForUser: async () => [],
  listMembers: async () => [],
}));

import PersonalDashboardPage from "./page";

function collectElements(
  node: unknown,
  out: ReactElement[] = [],
): ReactElement[] {
  if (Array.isArray(node)) {
    for (const child of node) collectElements(child, out);
    return out;
  }
  if (!isValidElement(node)) return out;

  out.push(node);
  collectElements(
    (node.props as { children?: unknown }).children,
    out,
  );
  return out;
}

describe("PersonalDashboardPage", () => {
  it("does not fetch or render moments", async () => {
    const element = await PersonalDashboardPage();
    const elements = collectElements(element);

    expect(listMomentsMock).not.toHaveBeenCalled();
    expect(
      elements.some(
        (el) => (el.type as { name?: string } | null)?.name === "MomentsWidget",
      ),
    ).toBe(false);
    expect(
      elements.some(
        (el) => el.props !== null && typeof el.props === "object" && "moments" in el.props,
      ),
    ).toBe(false);
  });
});
