/**
 * @vitest-environment jsdom
 */

import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { TagWithUsage } from "@open-doing/types";
import type { AppLocale } from "@open-doing/core/i18n/config";
import zh from "@/i18n/messages/zh.json";

const { refresh, deleteTagAction, deleteTagsAction, toastError, toastSuccess } = vi.hoisted(
  () => ({
    refresh: vi.fn(),
    deleteTagAction: vi.fn(),
    deleteTagsAction: vi.fn(),
    toastError: vi.fn(),
    toastSuccess: vi.fn(),
  }),
);

vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh }),
}));

vi.mock("sonner", () => ({
  toast: { error: toastError, success: toastSuccess },
}));

vi.mock("../actions", () => ({ deleteTagAction, deleteTagsAction }));

// 表单弹层不属于本组表格测试，避免挂载无关的 Radix 表单树。
vi.mock("./TagFormDialog", () => ({ TagFormDialog: () => null }));

const { TagsModuleView } = await import("./TagsModuleView");

function tag(id: string, name: string, type: "project" | "task"): TagWithUsage {
  return {
    id,
    name,
    type,
    color: "purple",
    description: `${name} description`,
    usageCount: 1,
    ownerId: "user-1",
    teamId: null,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-20T00:00:00.000Z",
  };
}

const initialTags = [
  tag("tag-a", "调研", "task"),
  tag("tag-b", "增长", "project"),
];

describe("TagsModuleView", () => {
  let container: HTMLDivElement;
  let root: Root;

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

  function render(
    canManage = true,
    space: { kind: "personal" } | { kind: "team"; teamId: string } = { kind: "personal" },
  ): void {
    act(() => {
      root.render(
        <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
          <TagsModuleView
            space={space}
            initialTags={initialTags}
            canManage={canManage}
          />
        </NextIntlClientProvider>,
      );
    });
  }

  function click(testId: string): void {
    const element = document.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
    if (!element) throw new Error(`Missing test id: ${testId}`);
    act(() => element.click());
  }

  it("uses DataTable rows and keeps type tabs filtering", () => {
    render();

    expect(document.querySelectorAll('[data-testid="tags-module-row"]')).toHaveLength(2);
    expect(document.querySelector('[data-testid="tags-table"] thead')).not.toBeNull();

    const panel = document.querySelector('[data-testid="tags-module-page"] > section');
    expect(panel?.className).toContain("rounded-xl");
    expect(panel?.className).toContain("border-[var(--border-default)]");
    expect(panel?.className).toContain("bg-[var(--surface-white)]");
    expect(panel?.className).not.toContain("shadow-[var(--shadow-rest)]");

    click("tags-tab-project");

    const rows = Array.from(document.querySelectorAll('[data-testid="tags-module-row"]'));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.textContent).toContain("增长");
    expect(rows[0]?.textContent).not.toContain("调研");
  });

  it("deletes selected tags after batch confirmation", async () => {
    deleteTagsAction.mockResolvedValue({ ok: true, data: { count: 2 } });
    render();

    click("tags-select-all");
    expect(document.querySelector('[data-testid="tags-batch-bar"]')).not.toBeNull();

    click("tags-batch-delete");
    click("batch-confirm-button");
    await act(async () => {});
    await act(async () => {});

    expect(deleteTagsAction).toHaveBeenCalledWith({ ids: ["tag-a", "tag-b"] });
    expect(toastSuccess).toHaveBeenCalled();
    expect(refresh).toHaveBeenCalled();
    expect(document.querySelectorAll('[data-testid="tags-module-row"]')).toHaveLength(0);
  });

  it("passes the team scope to batch deletion", async () => {
    deleteTagsAction.mockResolvedValue({ ok: true, data: { count: 1 } });
    render(true, { kind: "team", teamId: "team-1" });

    click("tags-row-select-tag-a");
    click("tags-batch-delete");
    click("batch-confirm-button");
    await act(async () => {});
    await act(async () => {});

    expect(deleteTagsAction).toHaveBeenCalledWith({
      ids: ["tag-a"],
      teamId: "team-1",
    });
  });

  it("does not render selection or management controls for read-only members", () => {
    render(false);

    expect(document.querySelector('[data-testid="tags-select-all"]')).toBeNull();
    expect(document.querySelector('[data-testid="tags-new-button"]')).toBeNull();
    expect(document.querySelector('[data-testid="tags-edit-tag-a"]')).toBeNull();
    expect(document.querySelector('[data-testid="tags-delete-tag-a"]')).toBeNull();
  });
});
