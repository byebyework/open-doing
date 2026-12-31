import { expect, test, type Page } from "@playwright/test";

import { TEST_IDS } from "../utils/testids";
import {
  expectReactLocatorReady,
  registerUser,
  uniqueLabel,
  uniqueUsername,
} from "../utils/flows";

/**
 * 关键流 21：任务编辑弹窗更改所属项目（纠错场景）。
 *
 * 覆盖：建任务选项目 A → 编辑改到项目 B → 详情保持统一任务路由、
 * 返回链接指向 B、A 的任务列表不再含该任务、B 的列表出现。
 */

test.describe.configure({ timeout: 120_000 });

/** 注册后从 /workspaces/new 建团，落在设置页并返回团队 slug。 */
async function createTeam(page: Page, teamName: string): Promise<string> {
  await page.goto("/workspaces/new");
  await expect(page.getByTestId(TEST_IDS.workspaces.createWorkspaceHeading)).toBeVisible();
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

/** 新建团队项目并返回其 slug（落地项目概览页）。 */
async function createTeamProject(
  page: Page,
  teamSlug: string,
  projectName: string,
): Promise<string> {
  await page.goto(`/space/${teamSlug}/projects/new`);
  await page
    .getByTestId(TEST_IDS.projects.workspaceProjectNameInput)
    .fill(projectName);
  await page
    .getByTestId(TEST_IDS.projects.workspaceProjectSubmitButton)
    .click();
  // WHY: 提交是异步跳转，`/projects/new` 本身也能匹配 `projects/[^/]+$`，
  // 必须先等 URL 离开 /new 再取 slug，否则 slug 被提成 "new"。
  await expect(page).not.toHaveURL(/\/projects\/new/, { timeout: 30_000 });
  await expect(page).toHaveURL(/\/space\/[^/]+\/projects\/[^/]+$/, {
    timeout: 30_000,
  });
  const projectSlug = decodeURIComponent(
    new URL(page.url()).pathname.split("/")[4] ?? "",
  );
  expect(projectSlug).not.toBe("");
  expect(projectSlug).not.toBe("new");
  return projectSlug;
}

test.describe("flow 21: 任务换项目", () => {
  test("编辑弹窗把任务从项目 A 挪到项目 B", async ({ page }) => {
    const username = uniqueUsername("e2e_mvp");
    const teamName = uniqueLabel("E2E move team");
    const projectA = uniqueLabel("E2E proj A");
    const projectB = uniqueLabel("E2E proj B");
    const taskTitle = uniqueLabel("E2E move task");

    await registerUser(page, username);
    const teamSlug = await createTeam(page, teamName);
    const slugA = await createTeamProject(page, teamSlug, projectA);

    await page.locator('[data-testid="project-detail-tab-tasks"]').click();
    await expect(page).toHaveURL(/tab=tasks/);
    await page.getByTestId(TEST_IDS.tasks.newTaskButton).click();
    const createDialog = page.getByRole("dialog");
    await expect(createDialog).toBeVisible();
    await createDialog.getByTestId(TEST_IDS.tasks.titleInput).fill(taskTitle);
    await createDialog.getByTestId(TEST_IDS.tasks.createSubmitButton).click();
    await expect(createDialog).toBeHidden();
    await expect(page.getByText(taskTitle)).toBeVisible({ timeout: 30_000 });

    const slugB = await createTeamProject(page, teamSlug, projectB);

    await page.goto(`/space/${teamSlug}/projects/${slugA}?tab=tasks`);
    const taskLink = page
      .locator("a")
      .filter({ hasText: taskTitle })
      .first();
    await expectReactLocatorReady(taskLink);
    await taskLink.click();
    await expect(page).toHaveURL(
      new RegExp(`/space/${teamSlug}/tasks/([A-Z][A-Z0-9]{1,4}-[1-9]\\d*|[0-9a-f-]+)`),
    );
    await expect(
      page.getByRole("heading", { name: taskTitle, level: 1 }),
    ).toBeVisible();

    await page.getByTestId(TEST_IDS.tasks.editOpenButton).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog
      .getByTestId(TEST_IDS.tasks.editTaskProjectSelect)
      .click();
    await page.getByRole("menuitem", { name: projectB }).click();
    await dialog.getByTestId("task-edit-save").click();

    await expect(page).toHaveURL(
      new RegExp(`/space/${teamSlug}/tasks/([A-Z][A-Z0-9]{1,4}-[1-9]\\d*|[0-9a-f-]+)`),
      { timeout: 30_000 },
    );
    await expect(
      page.getByRole("heading", { name: taskTitle, level: 1 }),
    ).toBeVisible();
    const breadcrumb = page.getByRole("navigation", { name: "面包屑" });
    const back = breadcrumb.getByRole("link", { name: projectB });
    await expect(back).toHaveAttribute(
      "href",
      new RegExp(`/space/${teamSlug}/projects/${slugB}(\\?|$)`),
    );

    await page.goto(`/space/${teamSlug}/projects/${slugA}?tab=tasks`);
    await expect(page.getByText(taskTitle)).toBeHidden({ timeout: 30_000 });

    await page.goto(`/space/${teamSlug}/projects/${slugB}?tab=tasks`);
    await expect(page.getByText(taskTitle)).toBeVisible({ timeout: 30_000 });
  });
});
