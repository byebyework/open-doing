import { expect, test, type Page } from "@playwright/test";

import { TEST_IDS } from "../utils/testids";
import { defaultWorkspaceSlug, registerUser, uniqueLabel, uniqueUsername } from "../utils/flows";

/**
 * 关键流 11：工作空间切换器 + 移动端 Drawer 导航。
 *
 * 覆盖：
 * 1. 桌面：注册后切换器显示默认工作空间（「{昵称}的工作空间」）且选中；
 *    新建工作空间后经切换器进入其 Dashboard（名称 + 选中态），再切回默认工作空间；
 * 2. 移动端（375px）：汉堡按钮打开 Sheet 抽屉（与桌面同源导航树），
 *    统一 7 模块（仪表盘 / 项目 / 任务 / 日历 / 分析 / 标签 / 工作空间管理）；
 *    「时刻」为顶级模块入口，侧栏固定显示（不随空间切换），
 *    经抽屉内任务项跳转并断言页面渲染，随后可关闭抽屉。
 *
 * 切换器选择器对照 `SpaceSwitcher.tsx`：按 `space-switcher-trigger` testid 定位；
 * Radix DropdownMenu 菜单渲染在 body portal 中，按 menuitem 文本定位；
 * 选中态是自定义的 `data-selected=""` 属性。
 */

// 建团 + 多次跨路由导航在冷启动 dev server 上可能超过默认 60s。
test.describe.configure({ timeout: 120_000 });

/** 侧栏空间切换器触发按钮。 */
function switcherTrigger(page: Page) {
  return page.locator("aside").getByTestId("space-switcher-trigger");
}

/** 从 /workspaces/new 新建工作空间，落在其设置页并返回 slug。 */
async function createTeam(page: Page, teamName: string): Promise<string> {
  await page.goto("/workspaces/new");
  await expect(
    page.getByTestId(TEST_IDS.workspaces.createWorkspaceHeading),
  ).toBeVisible();

  await page.getByTestId(TEST_IDS.workspaces.workspaceNameInput).fill(teamName);
  await page.getByTestId(TEST_IDS.workspaces.createWorkspaceButton).click();
  await expect(page).toHaveURL(/\/space\/[^/]+\/settings$/, {
    timeout: 30_000,
  });

  const slug = decodeURIComponent(
    new URL(page.url()).pathname.split("/")[2] ?? "",
  );
  expect(slug).not.toBe("");
  return slug;
}

/** 打开切换器并返回下拉菜单中指定文本的菜单项。 */
async function openSwitcherAndGetItem(page: Page, name: string | RegExp) {
  await switcherTrigger(page).click();
  const item = page.getByRole("menuitem", { name });
  await expect(item).toBeVisible();
  return item;
}

test.describe("flow 11: 空间切换", () => {
  test("桌面：默认工作空间 ↔ 新建工作空间切换，选中态跟随路由", async ({ page }) => {
    const username = uniqueUsername("e2e_spc");
    const teamName = uniqueLabel("E2E space team");
    const defaultName = `${username}的工作空间`;
    const defaultSlug = defaultWorkspaceSlug(username);

    // 注册后只有默认工作空间：切换器显示其名称，菜单项选中。
    await registerUser(page, username);
    await expect(switcherTrigger(page)).toHaveText(defaultName);

    const defaultItem = await openSwitcherAndGetItem(page, defaultName);
    await expect(defaultItem).toHaveAttribute("data-selected", "");
    await expect(page.getByText("我的工作空间", { exact: true })).toBeVisible();

    // 经 /workspaces/new 新建工作空间（落其设置页）：当前空间即新工作空间。
    const teamSlug = await createTeam(page, teamName);
    await expect(switcherTrigger(page)).toHaveText(teamName);

    // 切换器菜单「我的工作空间」分组下出现该项，且为选中态。
    const teamItem = await openSwitcherAndGetItem(page, teamName);
    await expect(page.getByText("我的工作空间", { exact: true })).toBeVisible();
    await expect(teamItem).toHaveAttribute("data-selected", "");

    // 点击该项 → 其 Dashboard，切换器与选中态同步。
    await teamItem.click();
    await expect(page).toHaveURL(
      new RegExp(`/space/${teamSlug}/dashboard$`),
      { timeout: 30_000 },
    );
    await expect(
      page.getByRole("heading", { name: "仪表盘", level: 1 }),
    ).toBeVisible();
    await expect(switcherTrigger(page)).toHaveText(teamName);
    // 「时刻」是顶级模块：侧栏仍显示固定入口（不随空间切换）。
    const teamMomentsLink = page.locator("aside").getByRole("link", {
      name: "时刻",
      exact: true,
    });
    await expect(teamMomentsLink).toBeVisible();
    await expect(teamMomentsLink).toHaveAttribute("href", "/moments");

    // 再经切换器回默认工作空间 → URL 与选中态回到默认工作空间。
    const backToDefault = await openSwitcherAndGetItem(page, defaultName);
    await backToDefault.click();
    await expect(page).toHaveURL(
      new RegExp(`/space/${defaultSlug}/dashboard$`),
      { timeout: 30_000 },
    );
    await expect(
      page.getByRole("heading", { name: "仪表盘", level: 1 }),
    ).toBeVisible();
    await expect(switcherTrigger(page)).toHaveText(defaultName);
    // 回到默认工作空间后侧栏仍是同一顶级「时刻」入口。
    const personalMomentsLink = page.locator("aside").getByRole("link", {
      name: "时刻",
      exact: true,
    });
    await expect(personalMomentsLink).toBeVisible();
    await expect(personalMomentsLink).toHaveAttribute("href", "/moments");

    const defaultSelected = await openSwitcherAndGetItem(page, defaultName);
    await expect(defaultSelected).toHaveAttribute("data-selected", "");
  });

  test("系统页保持空间上下文：/documents、/about 与 /invites 不丢团队", async ({
    page,
  }) => {
    const username = uniqueUsername("e2e_ctx");
    const teamName = uniqueLabel("E2E context team");
    const defaultName = `${username}的工作空间`;

    await registerUser(page, username);
    const teamSlug = await createTeam(page, teamName);

    // 从团队空间点击侧栏系统入口（链接携带 ?space={slug}）：
    // 切换器仍显示团队名，侧栏模块链接仍指向团队空间。
    await page
      .locator("aside")
      .getByRole("link", { name: "文档", exact: true })
      .click();
    await expect(page).toHaveURL(
      new RegExp(`/documents\\?space=${teamSlug}$`),
      { timeout: 30_000 },
    );
    await expect(switcherTrigger(page)).toHaveText(teamName);
    await expect(
      page.locator(`aside a[href="/space/${teamSlug}/dashboard"]`),
    ).toBeVisible();

    await page
      .locator("aside")
      .getByRole("link", { name: "关于系统" })
      .click();
    await expect(page).toHaveURL(
      new RegExp(`/about\\?space=${teamSlug}$`),
      { timeout: 30_000 },
    );
    await expect(switcherTrigger(page)).toHaveText(teamName);
    await expect(
      page.locator(`aside a[href="/space/${teamSlug}/dashboard"]`),
    ).toBeVisible();

    await page
      .locator("aside")
      .getByRole("link", { name: "待处理邀请" })
      .click();
    await expect(page).toHaveURL(
      new RegExp(`/invites\\?space=${teamSlug}$`),
      { timeout: 30_000 },
    );
    await expect(switcherTrigger(page)).toHaveText(teamName);

    // 直达不带参数的系统页：回退默认工作空间（不高亮任何团队）。
    await page.goto("/about");
    await expect(switcherTrigger(page)).toHaveText(defaultName);
  });
});

test.describe("flow 11: 移动端 Drawer 导航", () => {
  // 375×667：侧栏隐藏（<861px），汉堡按钮接管导航入口。
  test.use({ viewport: { width: 375, height: 667 } });

  test("汉堡打开 Drawer，经模块项跳 Kanban 并可关闭", async ({ page }) => {
    const username = uniqueUsername("e2e_mob");
    // Radix Sheet 是模态抽屉：打开期间外部内容（含触发按钮）被置 aria-hidden，
    // role 查询默认跳过隐藏节点，需 includeHidden 才能在打开态读到 aria-expanded。
    const hamburger = page.getByRole("button", {
      name: "打开导航",
      includeHidden: true,
    });

    const defaultName = `${username}的工作空间`;
    const slug = defaultWorkspaceSlug(username);

    await registerUser(page, username);

    // 桌面侧栏在 375px 下隐藏，汉堡按钮出现。
    await expect(page.locator("aside")).toBeHidden();
    await expect(hamburger).toBeVisible();
    await expect(hamburger).toHaveAttribute("aria-expanded", "false");

    // 打开 Drawer：与桌面同源导航树（切换器 + 模块 + 账号分组）。
    await hamburger.click();
    await expect(hamburger).toHaveAttribute("aria-expanded", "true");

    const drawer = page.getByRole("dialog");
    await expect(drawer).toBeVisible();
    await expect(
      drawer.getByRole("button", { name: defaultName }),
    ).toBeVisible();
    // 统一 7 个模块（含「标签」与「工作空间管理」）；个人设置已上移至顶栏用户菜单（/settings）。
    for (const label of ["仪表盘", "项目", "任务", "日历", "分析", "标签", "工作空间管理"]) {
      await expect(
        drawer.getByRole("link", { name: label, exact: true }),
      ).toBeVisible();
    }
    // 「时刻」为顶级模块入口（账号分组，不随空间切换）。
    await expect(
      drawer.getByRole("link", { name: "时刻", exact: true }),
    ).toHaveAttribute("href", "/moments");
    await expect(
      drawer.getByRole("link", { name: "待处理邀请" }),
    ).toBeVisible();

    // 经 Drawer 内任务模块跳转 → URL 与页面真实渲染；路由变化自动收起 Drawer。
    await drawer.getByRole("link", { name: "任务", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/space/${slug}/tasks$`), {
      timeout: 30_000,
    });
    await expect(
      page.getByRole("heading", { name: "任务", level: 1 }),
    ).toBeVisible();
    await expect(drawer).toBeHidden();

    // 再次打开并用抽屉关闭按钮收起（vendored SheetContent 内置关闭按钮的
    // sr-only 文案已走 i18n：zh 为「关闭」，随 locale 翻译）。
    await hamburger.click();
    await expect(drawer).toBeVisible();
    await drawer.getByRole("button", { name: "关闭" }).click();
    await expect(drawer).toBeHidden();

    // 新建工作空间后落在其设置页（工作空间管理）；
    // 「时刻」为顶级入口，侧栏同样固定显示。
    await createTeam(page, uniqueLabel("E2E mobile team"));
    await expect(
      page.getByRole("heading", { name: "工作空间管理", level: 1 }),
    ).toBeVisible({ timeout: 30_000 });

    await hamburger.click();
    await expect(drawer).toBeVisible();
    for (const label of [
      "仪表盘",
      "项目",
      "任务",
      "日历",
      "分析",
      "标签",
      "工作空间管理",
    ]) {
      await expect(
        drawer.getByRole("link", { name: label, exact: true }),
      ).toBeVisible();
    }
    await expect(
      drawer.getByRole("link", { name: "时刻", exact: true }),
    ).toHaveAttribute("href", "/moments");
    await drawer.getByRole("button", { name: "关闭" }).click();
    await expect(drawer).toBeHidden();
  });
});
