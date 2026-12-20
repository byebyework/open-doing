/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { AppLocale } from "@open-doing/core/i18n/config";
import zh from "@/i18n/messages/zh.json";

import { updateTeamProjectAction } from "../actions";
import { TeamProjectHeaderActions } from "./TeamProjectHeaderActions";

class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}
globalThis.ResizeObserver = globalThis.ResizeObserver ?? (ResizeObserverStub as never);

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh: vi.fn(), push: vi.fn() }),
}));
vi.mock("sonner", () => ({
  toast: { success: vi.fn(), error: vi.fn() },
}));
vi.mock("../actions", async (importOriginal) => {
  const actual = await importOriginal<typeof import("../actions")>();
  return {
    ...actual,
    updateTeamProjectAction: vi.fn(),
    createTeamProjectAction: vi.fn(),
  };
});

const mockUpdate = vi.mocked(updateTeamProjectAction);
const TEAM_ID = "11111111-1111-1111-1111-111111111111";

describe("TeamProjectHeaderActions 编辑弹窗", () => {
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
    mockUpdate.mockResolvedValue({
      ok: true,
      data: {
        id: "22222222-2222-2222-2222-222222222222",
        teamId: TEAM_ID,
        ownerId: null,
        name: "Old",
        slug: "old",
        priority: "medium",
        status: "backlog",
        leadId: null,
        createdAt: "2026-11-20T00:00:00.000Z",
      },
    });
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.resetAllMocks();
  });

  it("编辑弹窗关闭后的退出保持窗口内再次提交不重复调用 action", async () => {
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <TeamProjectHeaderActions
            teamId={TEAM_ID}
            project={{
              id: "22222222-2222-2222-2222-222222222222",
              name: "Old",
              priority: "medium",
              status: "backlog",
            }}
          />
        </NextIntlClientProvider>,
      );
    });

    const trigger = document.body.querySelector<HTMLButtonElement>(
      '[data-testid="team-project-edit-trigger"]',
    )!;
    act(() => {
      trigger.click();
    });

    const submit = () =>
      document.body.querySelector<HTMLButtonElement>(
        '[data-testid="team-project-submit-button"]',
      );
    await act(async () => {
      submit()!.click();
    });
    await act(async () => {});
    await act(async () => {});
    expect(mockUpdate).toHaveBeenCalledTimes(1);

    const stillMounted = submit();
    expect(stillMounted, "form kept mounted during exit hold").not.toBeNull();
    await act(async () => {
      stillMounted!.click();
    });
    await act(async () => {});
    expect(mockUpdate).toHaveBeenCalledTimes(1);
  });
});
