import { expect, test } from "@playwright/test";

import zhMessages from "../../src/i18n/messages/zh.json";
import { TEST_IDS } from "../utils/testids";
import {
  createProjectFromListPage,
  defaultWorkspaceSlug,
  registerUser,
  uniqueLabel,
  uniqueUsername,
} from "../utils/flows";

/**
 * 关键流 20：(dashboard)/loading.tsx 路由骨架。
 * A：CDP 限速 1KB/s 拉开 RSC 流中 loading 外壳与页面内容的到达窗口，
 *    断言点击侧栏后骨架先于内容出现（边界层级放错则永不触发）。
 * B：MutationObserver 全程监听，创建项目触发的 router.refresh() 不得挂载骨架
 *    （全仓 90 处乐观更新依赖 refresh 不闪加载态）。
 */
test.describe.configure({ timeout: 120_000 });

test.describe("flow 20: route loading skeleton", () => {
  test("module switch shows skeleton before content", async ({ page }) => {
    const username = uniqueUsername("e2e_skel");
    const slug = defaultWorkspaceSlug(username);
    await registerUser(page, username);

    // WHY: 先整页预热目标路由——dev 按需编译，冷编译若落在限速窗口内会让
    // 骨架断言（默认 10s 超时）在字节开始流动前就失败。
    await page.goto(`/space/${slug}/projects`);
    await page.goto(`/space/${slug}/dashboard`);

    const cdp = await page.context().newCDPSession(page);
    await cdp.send("Network.enable");
    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 100,
      downloadThroughput: 1024,
      uploadThroughput: 1024,
    });

    await page
      .getByRole("link", { name: zhMessages.nav.projects, exact: true })
      .click();
    // WHY: 显式 30s 而非默认 10s——1KB/s 下骨架要等 layout+外壳字节全部
    // 到齐才挂载，布局 flight 数据较大时可能超过 10s；窗口下限见文末机制说明。
    await expect(page.getByTestId(TEST_IDS.loading.skeleton)).toBeVisible({
      timeout: 30_000,
    });

    await cdp.send("Network.emulateNetworkConditions", {
      offline: false,
      latency: 0,
      downloadThroughput: -1,
      uploadThroughput: -1,
    });
    await expect(page).toHaveURL(new RegExp(`/space/${slug}/projects$`), {
      timeout: 30_000,
    });
    await expect(
      page.getByTestId(TEST_IDS.projects.projectsListPage),
    ).toBeVisible();
  });

  test("refresh after create does not flash skeleton", async ({ page }) => {
    const username = uniqueUsername("e2e_refr");
    const slug = defaultWorkspaceSlug(username);
    await registerUser(page, username);

    // 项目创建入口在列表页页头：先落到列表页并等流式内容渲染完，
    // 再装观察器（整页导航会重置 window 标记，初始骨架也会被误判为 refresh 闪烁）。
    await page.goto(`/space/${slug}/projects`);
    await expect(
      page.getByTestId(TEST_IDS.projects.projectsListPage),
    ).toBeVisible();

    await page.evaluate(() => {
      const w = window as unknown as { __skeletonSeen?: boolean };
      w.__skeletonSeen = false;
      new MutationObserver(() => {
        if (document.querySelector('[data-testid="route-loading-skeleton"]')) {
          w.__skeletonSeen = true;
        }
      }).observe(document.body, { childList: true, subtree: true });
    });

    await createProjectFromListPage(page, uniqueLabel("E2E refresh"));
    // WHY: toast 可见时 action 已返回但 router.refresh() 往返可能仍在飞；
    // 2s 覆盖本地 RSC 往返数倍（dashboard 路由已在 registerUser 时编译），
    // 读取观察标记前不留竞态窗口。
    await page.waitForTimeout(2000);

    const seen = await page.evaluate(
      () => (window as unknown as { __skeletonSeen?: boolean }).__skeletonSeen,
    );
    expect(seen).toBe(false);
  });
});
