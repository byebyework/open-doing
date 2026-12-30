import { expect, test, type Page } from "@playwright/test";

import {
  expectReactControlReady,
  expectTasksViewTabsReady,
  openDropdownMenu,
  workspaceProjectSlug,
  registerUser,
  uniqueLabel,
  uniqueUsername,
} from "../utils/flows";
import { TEST_IDS } from "../utils/testids";

/**
 * 关键流 24：文档模块（线性风编辑器 + 索引页 + 详情页挂靠卡片）。
 *
 * 覆盖：
 * 1. 「+ 新建文档」直接进入编辑页（标题占位「无标题文档」）→ 输入标题 / 正文
 *    → 防抖自动保存回到「已保存」→ 索引页「位置」列显示私有；
 * 2. 齿轮 / 漏斗冒烟：分组切「按位置」出现分组行，漏斗按位置筛选行保留；
 * 3. 团队项目详情页「挂靠文档」选中文档（含私有）→ 私有升级确认弹窗
 *    「私有文档将共享」→ 卡片出现且索引页位置变项目 → 解除挂靠 → 卡片行消失；
 *    同时断言团队任务详情页不再渲染文档挂靠区域；
 * 4. 编辑器 ⋯ 菜单删除文档（二次确认）→ 回索引页空态；
 * 5. 父文档「添加子页面」→ 子文档编辑页 → 父页「子页面」区块出现；
 * 6. 编辑器图片上传（工具栏 hidden input setInputFiles）→ 正文出现
 *    `/api/documents/images/` 图片且可回源（MinIO round-trip）；
 * 7. 双用户：受邀队友视角不可见他人私有文档（列表为空 + 直链 not-found）。
 *
 * 弹窗 / 菜单操作遵循既有流惯例（键盘开 Radix 菜单、等待自动保存落库）。
 */

test.describe.configure({ timeout: 120_000 });

/** 1x1 透明 PNG（base64），仅用于触发图片上传链路（服务端只校验扩展名）。 */
const PNG_1PX = Buffer.from(
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=",
  "base64",
);

/** 索引页文档行（`docs-row-<id>`，组件侧硬编码）。 */
function docRow(page: Page, documentId: string) {
  return page.getByTestId(`${TEST_IDS.documents.rowPrefix}${documentId}`);
}

/** 详情页文档卡片里的已挂文档行 / 锁图标 / 解除按钮。 */
function cardRow(page: Page, documentId: string) {
  return page.getByTestId(`${TEST_IDS.documents.cardRowPrefix}${documentId}`);
}

function cardLock(page: Page, documentId: string) {
  return page.getByTestId(`${TEST_IDS.documents.cardLockPrefix}${documentId}`);
}

/**
 * 建团队（/workspaces/new）并返回团队 slug（URL 第 2 段）。
 * 与 flow 07 同口径：创建成功后落在团队设置页。
 */
async function createTeam(page: Page, teamName: string): Promise<string> {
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
  return teamSlug;
}

/** 建团队项目并等待项目详情页渲染。 */
async function createTeamProject(
  page: Page,
  teamSlug: string,
  projectName: string,
): Promise<void> {
  await page.goto(`/space/${teamSlug}/projects/new`);
  await page.getByTestId(TEST_IDS.projects.workspaceProjectNameInput).fill(projectName);
  await page.getByTestId(TEST_IDS.projects.workspaceProjectSubmitButton).click();
  await expect(
    page.getByRole("heading", { name: projectName, level: 1 }),
  ).toBeVisible({ timeout: 30_000 });
}

/** 团队项目页新建任务，再从任务模块列表视图打开详情页（返回详情 URL）。 */
async function openTeamTaskDetail(
  page: Page,
  input: { teamSlug: string; projectName: string; taskTitle: string },
): Promise<string> {
  await page.goto(
    `/space/${input.teamSlug}/projects/${workspaceProjectSlug(input.projectName)}`,
  );
  await expectReactControlReady(page, TEST_IDS.tasks.newTaskButton);
  await page.getByTestId(TEST_IDS.tasks.newTaskButton).click();

  // 按可访问名限定：AttrPill 的 Popover content 也带 role="dialog"（forceMount 常驻）。
  const dialog = page.getByRole("dialog", { name: "新建任务" });
  await expect(dialog).toBeVisible({ timeout: 60_000 });
  // 等弹窗动效与初始值同步完成后再填写（沿既有流惯例）。
  await page.waitForTimeout(500);
  await dialog.getByTestId(TEST_IDS.tasks.titleInput).fill(input.taskTitle);
  await dialog.getByTestId(TEST_IDS.tasks.createSubmitButton).click();
  await expect(dialog).toBeHidden();

  await page.goto(
    `/space/${input.teamSlug}/tasks?view=list&project=${workspaceProjectSlug(input.projectName)}`,
  );
  await expectTasksViewTabsReady(page);
  await page
    .getByRole("link", { name: input.taskTitle, exact: true })
    .click();
  await expect(
    page.getByRole("heading", { name: input.taskTitle, level: 1 }),
  ).toBeVisible();
  return page.url();
}

/** 注册 → 新建文档 → 进入编辑页，返回文档 id。 */
async function createDocument(page: Page): Promise<string> {
  await page.goto("/documents");
  await page.getByTestId(TEST_IDS.documents.newButton).click();
  await expect(page).toHaveURL(/\/documents\/[0-9a-f-]{36}$/);
  return new URL(page.url()).pathname.split("/").pop()!;
}

test.describe("flow 24: 文档模块", () => {
  test("新建 → 编辑 → 私有位置 → 团队项目挂靠（私有升级）→ 解除 → 删除 → 空态", async ({
    page,
  }) => {
    const username = uniqueUsername("e2e_doc");
    const docTitle = uniqueLabel("E2E doc main");
    const bodyText = "E2E document body paragraph without slash";
    const teamName = uniqueLabel("E2E doc team");
    const projectName = uniqueLabel("E2E doc team project");
    const taskTitle = uniqueLabel("E2E doc team task");

    await registerUser(page, username);

    // ① 索引页空态：置顶空态引导 + 列表空态 + 侧栏「文档」入口。
    await page.goto("/documents");
    await expect(
      page.getByRole("heading", { name: "文档", level: 1 }),
    ).toBeVisible();
    await expect(page.getByTestId(TEST_IDS.documents.pinEmpty)).toBeVisible();
    await expect(page.getByTestId(TEST_IDS.documents.empty)).toBeVisible();
    await expect(
      page.locator("aside").getByRole("link", { name: "文档" }),
    ).toBeVisible();

    // ② 新建文档直接进入编辑页：标题占位「无标题文档」。
    const docId = await createDocument(page);
    const titleInput = page.getByTestId(TEST_IDS.documents.titleInput);
    await expect(titleInput).toHaveAttribute("placeholder", "无标题文档");
    await expect(titleInput).toHaveValue("");

    // ③ 输入标题 / 正文：防抖自动保存先「编辑中」再「已保存」。
    await titleInput.fill(docTitle);
    const editorArea = page.locator(".docs-editor-area");
    await expect(editorArea).toBeVisible();
    await editorArea.click();
    await page.keyboard.type(bodyText);
    await expect(page.getByTestId(TEST_IDS.documents.saveChip)).toContainText(
      "编辑中",
    );
    await expect(page.getByTestId(TEST_IDS.documents.saveChip)).toContainText(
      "已保存",
    );

    // ④ 索引页「位置」列 = 私有；齿轮分组切「按位置」出现分组行；
    //    漏斗按位置筛选后私有行保留。
    await page.goto("/documents");
    const row = docRow(page, docId);
    await expect(row).toBeVisible();
    await expect(row).toContainText(docTitle);
    await expect(row).toContainText("私有");

    await page.getByTestId(TEST_IDS.documents.settingsTrigger).click();
    await page.getByTestId(TEST_IDS.documents.groupMode("location")).click();
    await expect(page.getByTestId(TEST_IDS.documents.groupRow)).toContainText(
      "私有",
    );
    await page.keyboard.press("Escape");

    await page.getByTestId(TEST_IDS.documents.filterTrigger).click();
    await page.getByTestId(TEST_IDS.documents.filterOptionPrivate).click();
    await expect(row).toBeVisible();
    await page.keyboard.press("Escape");

    // ⑤ 团队 + 团队项目 + 团队任务。
    const teamSlug = await createTeam(page, teamName);
    await createTeamProject(page, teamSlug, projectName);
    const projectUrl = `/space/${teamSlug}/projects/${workspaceProjectSlug(projectName)}`;
    const taskDetailUrl = await openTeamTaskDetail(page, {
      teamSlug,
      projectName,
      taskTitle,
    });

    // ⑥ 任务详情已取消文档挂靠入口；项目详情仍保留完整挂靠 / 私有升级流程。
    await expect(page).toHaveURL(taskDetailUrl);
    await expect(page.getByTestId("detail-documents-slot")).toHaveCount(0);
    await expect(page.getByTestId(TEST_IDS.documents.linkOpen)).toHaveCount(0);
    await page.goto(projectUrl);
    await expect(
      page.getByRole("heading", { name: projectName, level: 1 }),
    ).toBeVisible();
    await page.getByTestId(TEST_IDS.documents.linkOpen).scrollIntoViewIfNeeded();
    await page.getByTestId(TEST_IDS.documents.linkOpen).click();
    const option = page.getByTestId(
      `${TEST_IDS.documents.linkOptionPrefix}${docId}`,
    );
    await expect(option).toBeVisible();
    await expect(option).toHaveAttribute("aria-checked", "false");
    await option.click();
    await expect(option).toHaveAttribute("aria-checked", "true");
    await page.getByTestId(TEST_IDS.documents.linkConfirm).click();

    // ⑦ 私有文档升级确认弹窗 → 确认挂靠。
    const upgradeDialog = page.getByRole("dialog", { name: "私有文档将共享" });
    await expect(upgradeDialog).toBeVisible();
    await page.getByTestId(TEST_IDS.documents.upgradeConfirm).click();
    await expect(page.getByText("文档已挂靠")).toBeVisible();

    // ⑧ 卡片行出现且不再是私有（锁图标不渲染）。
    await expect(cardRow(page, docId)).toBeVisible();
    await expect(cardLock(page, docId)).toHaveCount(0);

    // ⑨ 索引页位置由私有变项目（挂靠升级迁移 location）。
    await page.goto("/documents");
    await expect(row).toContainText(projectName);
    await expect(row).not.toContainText("私有");

    // ⑩ 解除挂靠：项目卡片行消失。
    await page.goto(projectUrl);
    await page.getByTestId(`${TEST_IDS.documents.cardUnlinkPrefix}${docId}`).click();
    await expect(page.getByText("已解除挂靠")).toBeVisible();
    await expect(cardRow(page, docId)).toHaveCount(0);

    // ⑪ 编辑器 ⋯ 菜单删除（二次确认）→ 回索引页空态。
    await page.goto(`/documents/${docId}`);
    // 等 tiptap 客户端挂载完成（hydration 重建 DOM 会丢焦点）再键盘开菜单。
    await expect(page.locator(".docs-editor-area")).toBeVisible();
    await openDropdownMenu(page.locator("body"), TEST_IDS.documents.more);
    await page.getByTestId(TEST_IDS.documents.menuDelete).click();
    const deleteDialog = page.getByRole("dialog", {
      name: `删除「${docTitle}」？`,
    });
    await expect(deleteDialog).toBeVisible();
    await page.getByTestId(TEST_IDS.documents.deleteConfirm).click();
    await expect(page).toHaveURL(/\/documents$/);
    await expect(page.getByTestId(TEST_IDS.documents.empty)).toBeVisible();
    await expect(docRow(page, docId)).toHaveCount(0);
  });

  test("父文档「添加子页面」→ 子编辑页 → 父页「子页面」区块出现", async ({
    page,
  }) => {
    const username = uniqueUsername("e2e_docson");
    const parentTitle = uniqueLabel("E2E doc parent");
    const childTitle = uniqueLabel("E2E doc child");

    await registerUser(page, username);

    const parentId = await createDocument(page);
    const titleInput = page.getByTestId(TEST_IDS.documents.titleInput);
    await titleInput.fill(parentTitle);
    // 先确认脏态再等落库，避免初始「已保存」态让断言空转（子页跳转依赖标题已保存）。
    await expect(page.getByTestId(TEST_IDS.documents.saveChip)).toContainText(
      "编辑中",
    );
    await expect(page.getByTestId(TEST_IDS.documents.saveChip)).toContainText(
      "已保存",
    );

    // 添加子页面：直接跳到子文档编辑页（面包屑当前节点为无标题占位）。
    await page.getByTestId(TEST_IDS.documents.addChild).click();
    // 等地址真正离开父文档（父地址同样匹配 /documents/<uuid>，不能只断言形态）。
    await expect(page).not.toHaveURL(new RegExp(`/documents/${parentId}$`), {
      timeout: 30_000,
    });
    const childId = new URL(page.url()).pathname.split("/").pop()!;
    expect(childId).not.toBe(parentId);
    await expect(page.getByTestId("doc-crumb-current")).toContainText(
      "无标题文档",
    );
    await page.getByTestId(TEST_IDS.documents.titleInput).fill(childTitle);
    await expect(page.getByTestId(TEST_IDS.documents.saveChip)).toContainText(
      "编辑中",
    );
    await expect(page.getByTestId(TEST_IDS.documents.saveChip)).toContainText(
      "已保存",
    );

    // 父编辑页「子页面」区块出现子文档行。
    await page.goto(`/documents/${parentId}`);
    await expect(page.getByText("子页面", { exact: true })).toBeVisible();
    const childRow = page.getByTestId(
      `${TEST_IDS.documents.childRowPrefix}${childId}`,
    );
    await expect(childRow).toBeVisible();
    await expect(childRow).toContainText(childTitle);

    // 子文档面包屑回链父文档（父链由 parent_id 派生）。
    await page.goto(`/documents/${childId}`);
    await expect(
      page.getByRole("link", { name: parentTitle }),
    ).toBeVisible();
  });

  test("编辑器图片上传：正文出现 /api/documents/images/ 图片且可回源", async ({
    page,
  }) => {
    const username = uniqueUsername("e2e_docimg");

    await registerUser(page, username);
    await createDocument(page);

    // 工具栏图片入口背后的 hidden input：setInputFiles 触发上传链路。
    await page
      .getByTestId(TEST_IDS.documents.imageInput)
      .setInputFiles({
        name: "e2e-doc-image.png",
        mimeType: "image/png",
        buffer: PNG_1PX,
      });

    const image = page.locator(".docs-editor-area img");
    await expect(image).toHaveCount(1);
    const src = await image.getAttribute("src");
    expect(src).toContain("/api/documents/images/");

    // 上传完自动插入正文并触发自动保存；图片直链可回源（MinIO round-trip）。
    await expect(page.getByTestId(TEST_IDS.documents.saveChip)).toContainText(
      "已保存",
    );
    const response = await page.request.get(src!);
    expect(response.status()).toBe(200);
    expect(response.headers()["content-type"]).toBe("image/png");
  });

  test("队友视角不可见他人私有文档（列表为空 + 直链 not-found）", async ({
    page,
    browser,
  }) => {
    const ownerName = uniqueUsername("e2e_docown");
    const guestName = uniqueUsername("e2e_docpal");
    const teamName = uniqueLabel("E2E doc privacy team");
    const docTitle = uniqueLabel("E2E doc private");

    await registerUser(page, ownerName);

    // 私有文档（新建默认位置，不改共享设置）。
    const docId = await createDocument(page);
    await page.getByTestId(TEST_IDS.documents.titleInput).fill(docTitle);
    await expect(page.getByTestId(TEST_IDS.documents.saveChip)).toContainText(
      "编辑中",
    );
    await expect(page.getByTestId(TEST_IDS.documents.saveChip)).toContainText(
      "已保存",
    );

    await createTeam(page, teamName);

    // 第二个用户注册并接受邀请，成为同队成员。
    const guestContext = await browser.newContext();
    const guestPage = await guestContext.newPage();

    try {
      await registerUser(guestPage, guestName);
      await guestPage.goto("/invites");
      const uid = (
        await guestPage.getByTestId(TEST_IDS.workspaces.accountUid).innerText()
      ).trim();

      await page.getByTestId(TEST_IDS.workspaces.inviteUidInput).fill(uid.replace(/^doing_/, ""));
      await page.getByTestId(TEST_IDS.workspaces.inviteSendButton).click();
      await expect(
        page.getByTestId(TEST_IDS.workspaces.invitePendingHeading),
      ).toContainText("1");

      await guestPage.goto("/invites");
      await guestPage.getByTestId(TEST_IDS.workspaces.inviteAcceptButton).click();
      await expect(guestPage.getByText("没有待处理的邀请。")).toBeVisible();

      // 同队队友：索引页仍为空态，看不到 owner 的私有文档；直链 not-found。
      await guestPage.goto("/documents");
      await expect(
        guestPage.getByTestId(TEST_IDS.documents.empty),
      ).toBeVisible();
      await expect(
        guestPage.getByTestId(`${TEST_IDS.documents.rowPrefix}${docId}`),
      ).toHaveCount(0);

      await guestPage.goto(`/documents/${docId}`);
      await expect(
        guestPage.getByTestId(TEST_IDS.misc.notFoundMessage),
      ).toBeVisible();
    } finally {
      await guestContext.close();
    }
  });
});
