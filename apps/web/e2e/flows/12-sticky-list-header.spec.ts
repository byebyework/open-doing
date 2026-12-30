import { expect, test } from "@playwright/test";

import {
  createWorkspaceProject,
  createWorkspaceTask,
  defaultWorkspaceSlug,
  openWorkspaceProject,
  registerUser,
  uniqueLabel,
  uniqueUsername,
  workspaceProjectSlug,
} from "../utils/flows";

/**
 * 关键流 12：任务模块吸顶表头（列表视图）。
 *
 * 吸顶断裂发生在 CSS 层（变体类缺规则时 DOM className 照常存在，组件
 * 测试测不出），只能对真实滚动断言：列表向下滚过表头自然位置后，
 * 首个 th 必须钉在 <main>（唯一滚动容器）顶部正下方。
 */
test.describe("flow 12: 列表吸顶表头", () => {
  test("列表视图向下滚动后表头吸顶在顶栏下方", async ({ page }) => {
    const username = uniqueUsername("e2e_sticky");
    const slug = defaultWorkspaceSlug(username);
    const projectName = uniqueLabel("E2E sticky");

    await registerUser(page, username);
    await createWorkspaceProject(page, slug, projectName);

    // 造出超过一页（默认每页 10 条）的任务；建卡助手从项目页取项目上下文。
    for (let i = 0; i < 11; i += 1) {
      await openWorkspaceProject(page, slug, projectName);
      await createWorkspaceTask(page, {
        workspaceSlug: slug,
        projectSlug: workspaceProjectSlug(projectName),
        title: uniqueLabel("E2E sticky task"),
      });
    }

    // 矮视口拉宽「已越过表头自然位置、表格仍远未到底」的滚动窗口：
    // 滚到接近表底时 sticky 会被表格底边钳位上推（正常约束，非吸顶失效）。
    await page.setViewportSize({ width: 1280, height: 400 });
    await page.goto(`/space/${slug}/tasks?view=list`);
    const table = page.getByTestId("space-task-table");
    await expect(table).toBeVisible();
    const firstHeader = table.locator("thead th").first();
    const main = page.locator("main");

    // 未滚动：表头在自然位置（<main> 顶部之下）。
    const mainBox = await main.boundingBox();
    const naturalBox = await firstHeader.boundingBox();
    expect(mainBox).not.toBeNull();
    expect(naturalBox).not.toBeNull();
    expect(naturalBox!.y).toBeGreaterThan(mainBox!.y);

    await main.evaluate((el) => el.scrollTo(0, 500));
    await expect(async () => {
      const stuckBox = await firstHeader.boundingBox();
      expect(stuckBox).not.toBeNull();
      expect(Math.abs(stuckBox!.y - mainBox!.y)).toBeLessThan(2);
    }).toPass({ timeout: 2_000 });
  });

  test("窄窗口（表格横向溢出）下表头依旧吸顶", async ({ page }) => {
    // 复现用户窗口：收起侧栏 + ~1000px 视口 → 容器 ≈866px（内嵌画布外边距 /
    // 描边 / 主区左右内边距计入后共 ~134px），落在「桌面断点已放开裁剪、表格
    // min-w 920 尚未装下」的区间——表格由主区横向滚动承接，吸顶必须照常生效
    // （此前 976/1160 门控在此区间失效）。
    await page.addInitScript(() => {
      localStorage.setItem("od-sidebar-collapsed", "1");
    });

    const username = uniqueUsername("e2e_sticky2");
    const slug = defaultWorkspaceSlug(username);
    const projectName = uniqueLabel("E2E sticky narrow");

    await registerUser(page, username);
    await createWorkspaceProject(page, slug, projectName);
    for (let i = 0; i < 11; i += 1) {
      await openWorkspaceProject(page, slug, projectName);
      await createWorkspaceTask(page, {
        workspaceSlug: slug,
        projectSlug: workspaceProjectSlug(projectName),
        title: uniqueLabel("E2E sticky task"),
      });
    }

    await page.setViewportSize({ width: 1000, height: 400 });
    await page.goto(`/space/${slug}/tasks?view=list`);
    const table = page.getByTestId("space-task-table");
    await expect(table).toBeVisible();
    const firstHeader = table.locator("thead th").first();
    const main = page.locator("main");
    const mainBox = await main.boundingBox();
    expect(mainBox).not.toBeNull();

    await main.evaluate((el) => el.scrollTo(0, 500));
    await expect(async () => {
      const stuckBox = await firstHeader.boundingBox();
      expect(stuckBox).not.toBeNull();
      expect(Math.abs(stuckBox!.y - mainBox!.y)).toBeLessThan(2);
    }).toPass({ timeout: 2_000 });
  });
});
