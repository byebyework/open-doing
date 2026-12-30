import { expect, test } from "@playwright/test";

import { TEST_IDS } from "../utils/testids";
import {
  defaultWorkspaceSlug,
  registerUser,
  uniqueUsername,
} from "../utils/flows";

/**
 * 关键流 26：工作空间路由合并后的 URL 契约。
 *
 * - 注册后落在默认工作空间 Dashboard（/space/{workspaceSlug}/dashboard）；
 * - /space/personal 与 /teams/* 直接 404（不做重定向）；
 * - /workspaces/new 与 /workspaces/join 可访问。
 */
test.describe("flow 26: workspace routes", () => {
  test("legacy routes 404 and new workspaces entry pages are accessible", async ({ page }) => {
    const username = uniqueUsername("e2e_ws");
    const slug = defaultWorkspaceSlug(username);

    await registerUser(page, username);
    await expect(page).toHaveURL(
      new RegExp(`/space/${slug}/dashboard$`),
      { timeout: 30_000 },
    );

    const legacyPersonal = await page.goto("/space/personal/dashboard");
    expect(legacyPersonal?.status()).toBe(404);

    const legacyTeamsNew = await page.goto("/teams/new");
    expect(legacyTeamsNew?.status()).toBe(404);

    const legacyTeamsJoin = await page.goto("/teams/join");
    expect(legacyTeamsJoin?.status()).toBe(404);

    const newWorkspace = await page.goto("/workspaces/new");
    expect(newWorkspace?.status()).toBe(200);
    await expect(
      page.getByTestId(TEST_IDS.workspaces.createWorkspaceHeading),
    ).toBeVisible();

    const joinWorkspace = await page.goto("/workspaces/join");
    expect(joinWorkspace?.status()).toBe(200);
    await expect(page.getByTestId(TEST_IDS.workspaces.joinCodeInput)).toBeVisible();
  });
});
