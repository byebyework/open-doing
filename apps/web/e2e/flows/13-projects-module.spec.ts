import { expect, test } from "@playwright/test";

import { TEST_IDS } from "../utils/testids";
import {
  createWorkspaceProject,
  defaultWorkspaceSlug,
  registerUser,
  uniqueLabel,
  uniqueUsername,
} from "../utils/flows";

/**
 * 关键流 13：空间级「项目」模块（v1.2，`/space/{spaceRef}/projects`）。
 *
 * 覆盖（对照实现计划 Task 8、spec 验收清单）：
 * 1. 项目列表：侧栏「项目」入口可达、卡片可见、点卡进详情；空态可见；
 * 2. owner：列表可达、有「新建项目」入口、建项目后卡片出现；
 * 3. 非成员 404（不泄露存在性）+ member 无新建入口、卡片可见。
 */
test.describe.configure({ timeout: 120_000 });

test.describe("flow 13: 项目模块", () => {
  test("项目列表:侧栏入口、卡片、点卡进详情、空态", async ({ page }) => {
    const username = uniqueUsername("e2e_prj13");
    const slug = defaultWorkspaceSlug(username);
    const projectA = uniqueLabel("E2E prj A");
    const projectB = uniqueLabel("E2E prj B");

    // 空态:全新用户直接访问列表页。
    await registerUser(page, username);
    await page.goto(`/space/${slug}/projects`);
    await expect(page.getByTestId(TEST_IDS.projects.projectsListPage)).toBeVisible();
    await expect(page.getByText("还没有项目")).toBeVisible();

    // 建 2 个项目(页头弹窗)后列表出现两张卡。
    await createWorkspaceProject(page, slug, projectA);
    await createWorkspaceProject(page, slug, projectB);

    // 侧栏「项目」入口导航到列表页。
    await page.goto(`/space/${slug}/dashboard`);
    await page.getByRole("link", { name: "项目", exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/space/${slug}/projects$`), {
      timeout: 30_000,
    });
    const projectRows = page.getByTestId(TEST_IDS.projects.projectsListRow);
    await expect(projectRows.filter({ hasText: projectA })).toBeVisible();
    await expect(projectRows.filter({ hasText: projectB })).toBeVisible();

    // 点项目行（名称链接）进详情页。
    await projectRows.filter({ hasText: projectA }).locator("a").first().click();
    await expect(page).toHaveURL(
      new RegExp(
        `/space/${slug}/projects/${projectA
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, "-")
          .replace(/^-+|-+$/g, "")}$`,
      ),
      { timeout: 30_000 },
    );
  });

  test("团队 owner:列表可达、可新建项目、卡片出现", async ({ page }) => {
    const ownerName = uniqueUsername("e2e_prj13o");
    const teamName = uniqueLabel("E2E prj team");
    const projectName = uniqueLabel("E2E prj site");

    await registerUser(page, ownerName);
    await page.goto("/workspaces/new");
    await page.getByTestId(TEST_IDS.workspaces.workspaceNameInput).fill(teamName);
    await page.getByTestId(TEST_IDS.workspaces.createWorkspaceButton).click();
    await expect(page).toHaveURL(/\/space\/[^/]+\/settings$/, {
      timeout: 30_000,
    });
    const teamSlug = decodeURIComponent(
      new URL(page.url()).pathname.split("/")[2] ?? "",
    );
    expect(teamSlug).not.toBe("");

    // owner 可见「新建项目」,点击打开弹窗（对照原型 projects-create-dialog）。
    await page.goto(`/space/${teamSlug}/projects`);
    await expect(page.getByTestId(TEST_IDS.projects.projectsListPage)).toBeVisible();
    await page.getByTestId(TEST_IDS.projects.projectsNewWorkspaceButton).click();
    const createDialog = page.getByTestId(TEST_IDS.projects.projectsCreateDialog);
    await expect(createDialog).toBeVisible();

    // 弹窗内建项目,成功后留在列表页,新项目行即时出现。
    await createDialog.getByTestId(TEST_IDS.projects.workspaceProjectNameInput).fill(projectName);
    await createDialog.getByTestId(TEST_IDS.projects.workspaceProjectSubmitButton).click();
    await expect(createDialog).toBeHidden();
    await expect(
      page
        .getByTestId(TEST_IDS.projects.projectsListRow)
        .filter({ hasText: projectName }),
    ).toBeVisible({ timeout: 30_000 });
  });

  test("团队项目依赖：创建时声明、详情行展示与移除", async ({ page }) => {
    const ownerName = uniqueUsername("e2e_prj13d");
    const teamName = uniqueLabel("E2E prj dep team");
    const projectA = uniqueLabel("E2E dep A");
    const projectB = uniqueLabel("E2E dep B");

    await registerUser(page, ownerName);
    await page.goto("/workspaces/new");
    await page.getByTestId(TEST_IDS.workspaces.workspaceNameInput).fill(teamName);
    await page.getByTestId(TEST_IDS.workspaces.createWorkspaceButton).click();
    await expect(page).toHaveURL(/\/space\/[^/]+\/settings$/, {
      timeout: 30_000,
    });
    const teamSlug = decodeURIComponent(
      new URL(page.url()).pathname.split("/")[2] ?? "",
    );
    expect(teamSlug).not.toBe("");

    // 建项目 A(既有新建对话框路径),作为 B 的依赖候选。
    await page.goto(`/space/${teamSlug}/projects`);
    await expect(page.getByTestId(TEST_IDS.projects.projectsListPage)).toBeVisible();
    await page.getByTestId(TEST_IDS.projects.projectsNewWorkspaceButton).click();
    const createDialog = page.getByTestId(TEST_IDS.projects.projectsCreateDialog);
    await expect(createDialog).toBeVisible();
    await createDialog
      .getByTestId(TEST_IDS.projects.workspaceProjectNameInput)
      .fill(projectA);
    await createDialog.getByTestId(TEST_IDS.projects.workspaceProjectSubmitButton).click();
    await expect(createDialog).toBeHidden();
    await expect(
      page
        .getByTestId(TEST_IDS.projects.projectsListRow)
        .filter({ hasText: projectA }),
    ).toBeVisible({ timeout: 30_000 });

    // 新建对话框里建 B,并在依赖菜单勾选 A(被阻塞)。
    await page.getByTestId(TEST_IDS.projects.projectsNewWorkspaceButton).click();
    await expect(createDialog).toBeVisible();
    await createDialog
      .getByTestId(TEST_IDS.projects.workspaceProjectNameInput)
      .fill(projectB);
    await createDialog
      .getByTestId(TEST_IDS.projects.workspaceProjectDependenciesTrigger)
      .click();
    await page
      .getByTestId(TEST_IDS.projects.workspaceProjectDependenciesBlockedBySub)
      .click();
    // 池内只有 A 一个候选,前缀选择器即命中 A。
    const optionA = page.locator(
      '[data-testid^="workspace-project-dependencies-option-blockedBy-"]',
    );
    await expect(optionA).toHaveCount(1);
    await optionA.click();
    // 勾选不关菜单(Radix modal 挡外部点击):Esc 先收子菜单、再收根菜单。
    await page.keyboard.press("Escape");
    await page.keyboard.press("Escape");
    await expect(optionA).toBeHidden();
    await createDialog.getByTestId(TEST_IDS.projects.workspaceProjectSubmitButton).click();
    await expect(createDialog).toBeHidden();
    await expect(
      page
        .getByTestId(TEST_IDS.projects.projectsListRow)
        .filter({ hasText: projectB }),
    ).toBeVisible({ timeout: 30_000 });

    // 进 B 详情,属性卡「被阻塞」行出现 A 名称 chip。
    await page
      .getByTestId(TEST_IDS.projects.projectsListRow)
      .filter({ hasText: projectB })
      .locator("a")
      .first()
      .click();
    await expect(page).toHaveURL(
      /\/space\/[^/]+\/projects\/[^/]+$/,
      { timeout: 30_000 },
    );
    const blockedByRow = page.getByTestId(
      TEST_IDS.projects.propertiesDependenciesBlockedByRow,
    );
    await expect(blockedByRow).toBeVisible({ timeout: 30_000 });
    await expect(blockedByRow).toContainText(projectA);

    // 点 chip 的 × 移除依赖,chip 消失。
    const removeA = page.locator(
      '[data-testid^="properties-dependency-remove-blockedBy-"]',
    );
    await expect(removeA).toHaveCount(1);
    await removeA.click();
    await expect(removeA).toHaveCount(0, { timeout: 30_000 });
    await expect(blockedByRow).not.toContainText(projectA);
  });

  test("非成员 404;member 无新建入口、卡片可见", async ({ page, browser }) => {
    const ownerName = uniqueUsername("e2e_prj13m");
    const guestName = uniqueUsername("e2e_prj13g");
    const teamName = uniqueLabel("E2E prj member team");
    const projectName = uniqueLabel("E2E prj shared");

    await registerUser(page, ownerName);
    await page.goto("/workspaces/new");
    await page.getByTestId(TEST_IDS.workspaces.workspaceNameInput).fill(teamName);
    await page.getByTestId(TEST_IDS.workspaces.createWorkspaceButton).click();
    await expect(page).toHaveURL(/\/space\/[^/]+\/settings$/, {
      timeout: 30_000,
    });
    const teamSlug = decodeURIComponent(
      new URL(page.url()).pathname.split("/")[2] ?? "",
    );
    expect(teamSlug).not.toBe("");

    // owner 先建一个团队项目,member 场景才有卡可看。
    await page.goto(`/space/${teamSlug}/projects/new`);
    await page.getByTestId(TEST_IDS.projects.workspaceProjectNameInput).fill(projectName);
    await page.getByTestId(TEST_IDS.projects.workspaceProjectSubmitButton).click();
    await expect(page).toHaveURL(/\/space\/[^/]+\/projects\/[^/]+$/, {
      timeout: 30_000,
    });

    // B:独立上下文注册。
    const guestContext = await browser.newContext();
    const guestPage = await guestContext.newPage();

    try {
      await registerUser(guestPage, guestName);

      // 受邀前访问团队列表:404,不泄露存在性。
      const response = await guestPage.goto(`/space/${teamSlug}/projects`);
      expect(response?.status()).toBe(404);
      await expect(
        guestPage.getByTestId(TEST_IDS.misc.notFoundMessage),
      ).toBeVisible();

      // 邀请 + 接受。
      await guestPage.goto("/invites");
      const uid = (
        await guestPage.getByTestId(TEST_IDS.workspaces.accountUid).innerText()
      ).trim();
      await page.goto(`/space/${teamSlug}/settings`);
      await page
        .getByTestId(TEST_IDS.workspaces.inviteUidInput)
        .fill(uid.replace(/^doing_/, ""));
      await page.getByTestId(TEST_IDS.workspaces.inviteSendButton).click();
      await expect(
        page.getByTestId(TEST_IDS.workspaces.invitePendingHeading),
      ).toContainText("1");

      await guestPage.goto("/invites");
      await guestPage.getByTestId(TEST_IDS.workspaces.inviteAcceptButton).click();
      await expect(guestPage.getByText("没有待处理的邀请。")).toBeVisible();

      // member 视角:卡片可见,但无「新建项目」。
      await guestPage.goto(`/space/${teamSlug}/projects`);
      await expect(
        guestPage
          .getByTestId(TEST_IDS.projects.projectsListRow)
          .filter({ hasText: projectName }),
      ).toBeVisible();
      await expect(
        guestPage.getByTestId(TEST_IDS.projects.projectsNewWorkspaceButton),
      ).toHaveCount(0);
    } finally {
      await guestContext.close();
    }
  });

  // WHY: 模块 loading 边界先以 200 冲刷外壳，页面里的 notFound() 已无法改写
  // 状态码（Next 改注入 noindex）——坏 slug 直连返回 200 + not-found UI 是被
  // 接受的流式权衡；成员资格 404 仍在 layout 层决定（见上一用例，不泄露存在性）。
  test("missing project slug direct load renders not-found UI", async ({
    page,
  }) => {
    const username = uniqueUsername("e2e_prj13s");
    const slug = defaultWorkspaceSlug(username);
    await registerUser(page, username);

    const response = await page.goto(
      `/space/${slug}/projects/e2e-no-such-project`,
    );
    expect(response?.status()).toBe(200);
    await expect(
      page.getByTestId(TEST_IDS.misc.notFoundMessage),
    ).toBeVisible();
  });
});
