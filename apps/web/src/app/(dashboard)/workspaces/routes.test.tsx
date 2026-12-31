import { isValidElement, type ReactElement } from "react";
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

vi.mock("@/features/auth/session", () => ({
  requireUser: async () => ({ id: "user-1", username: "tester" }),
}));

vi.mock("@/features/workspaces/components/CreateWorkspaceForm", () => ({
  CreateWorkspaceForm: () => null,
}));

vi.mock("@open-doing/core/features/workspaces/service", () => ({
  listWorkspacesForUser: async () => [],
}));

vi.mock("@/features/workspaces/joins/components/JoinByCodeForm", () => ({
  JoinByCodeForm: () => null,
}));

import CreateWorkspacePage from "./new/page";
import JoinWorkspacePage from "./join/page";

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
  collectElements((node.props as { children?: unknown }).children, out);
  return out;
}

describe("workspace entry pages", () => {
  it("/workspaces/new 可渲染并链接到 /workspaces/join", async () => {
    const element = await CreateWorkspacePage();
    const elements = collectElements(element);

    expect(
      elements.some(
        (el) => (el.props as { href?: string }).href === "/workspaces/join",
      ),
    ).toBe(true);
  });

  it("/workspaces/join 可渲染并链接到 /workspaces/new", async () => {
    const element = await JoinWorkspacePage();
    const elements = collectElements(element);

    expect(
      elements.some(
        (el) => (el.props as { href?: string }).href === "/workspaces/new",
      ),
    ).toBe(true);
  });
});
