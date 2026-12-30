import { expect, test, type Page } from "@playwright/test";

import { TEST_IDS } from "../utils/testids";
import {
  openDropdownMenu,
  createWorkspaceProject,
  createWorkspaceTask,
  defaultWorkspaceSlug,
  expectReactControlReady,
  openWorkspaceProject,
  openWorkspaceTask,
  registerUser,
  shanghaiToday,
  uniqueLabel,
  uniqueUsername,
  workspaceProjectSlug,
} from "../utils/flows";

/**
 * 关键流 7：空间级 Calendar（v1.1 M4，`/space/{spaceRef}/calendar`）。
 *
 * 覆盖（对照实现计划的 Task 5）：
 * 1. 个人日历渲染当月，任务 chip 落在正确的日期格；
 * 2. 侧栏「本周任务」叠加本周任务，done 划线保留原位；
 * 3. `?month=` 翻月、非法月份静默回当月、「今天」按钮回当月；
 * 4. 个人「N 项任务没有截止日期 →」入口可见并跳 Dashboard；
 * 5. 团队日历 chip 带负责人头像，未指派任务渲染「未指派」tag；
 * 6. 非成员访问团队日历 404。
 *
 * 日期一律以 `shanghaiToday()`（与页面 `todayInShanghai()` 同口径）为基准
 * 派生出相对日期，不在用例里散落 `Date.now()`，避免与服务端日期漂移。
 */

// 团队用例要建第二个账号（邀请 + 移除），比其它流多一个浏览器上下文。
test.describe.configure({ timeout: 120_000 });

test.describe("flow 7: 空间级 Calendar", () => {
  test("个人日历渲染当月且 chip 落在正确日期格", async ({ page }) => {
    const username = uniqueUsername("e2e_cal1");
    const slug = defaultWorkspaceSlug(username);
    const projectName = uniqueLabel("E2E cal project");
    const taskTitle = uniqueLabel("E2E cal task");
    const today = shanghaiToday();

    await seedWorkspaceTask(page, {
      username,
      projectName,
      taskTitle,
      dueDate: today,
    });

    await page.goto(`/space/${slug}/calendar`);

    // 默认渲染当前月，固定 42 格（6 周）网格。
    await expect(
      page.getByText(monthHeading(today.slice(0, 7)), { exact: true }),
    ).toBeVisible();
    await expect(page.locator("td[title]")).toHaveCount(42);

    // chip 只在今天对应的日期格内，相邻日期格不出现。
    const todayCell = dayCell(page, today);
    await expect(todayCell.getByText(taskTitle, { exact: true })).toBeVisible();
    const nextDayCell = dayCell(page, shiftDate(today, 1));
    await expect(
      nextDayCell.getByText(taskTitle, { exact: true }),
    ).toHaveCount(0);
  });

  test("侧栏本周清单含 done 任务并保持划线", async ({ page }) => {
    const username = uniqueUsername("e2e_cal2");
    const slug = defaultWorkspaceSlug(username);
    const projectName = uniqueLabel("E2E cal done project");
    const taskTitle = uniqueLabel("E2E cal done task");
    const today = shanghaiToday();

    await seedWorkspaceTask(page, {
      username,
      projectName,
      taskTitle,
      dueDate: today,
    });

    // 详情页把任务标记完成（个人任务恒有编辑权）。
    await openWorkspaceTask(page, slug, taskTitle);
    await page.getByTestId(TEST_IDS.tasks.statusToggle).click();
    // 标记成功后按钮切换为「标记为未完成」（文案是被测行为）。
    await expect(page.getByTestId(TEST_IDS.tasks.statusToggle)).toHaveText(
      "标记为未完成",
    );
    // 按钮文案是乐观翻转（changeStatus 先行 setStatus）；按钮重新可用才是
    // Server Action 落库完成的信号，否则 goto 日历可能读到未提交的 done=false。
    await expect(page.getByTestId(TEST_IDS.tasks.statusToggle)).toBeEnabled();

    await page.goto(`/space/${slug}/calendar`);

    const weekCard = page.getByTestId(TEST_IDS.calendar.weekCard);
    await expect(
      weekCard.getByText(`今天 · ${weekdayLabel(today)} ${today}`),
    ).toBeVisible();

    // done 任务留在本周清单原位，标题划线 + 右侧「已完成」。
    const weekTask = weekCard.getByRole("link", {
      name: taskTitle,
      exact: true,
    });
    await expect(weekTask).toBeVisible();
    await expect(weekTask).toHaveCSS(
      "text-decoration-line",
      "line-through",
    );
    await expect(
      weekCard.getByText("已完成", { exact: true }),
    ).toBeVisible();
  });

  test("翻月到无任务月、非法月份回退与「今天」按钮", async ({ page }) => {
    const username = uniqueUsername("e2e_cal3");
    const slug = defaultWorkspaceSlug(username);
    const projectName = uniqueLabel("E2E cal month project");
    const taskTitle = uniqueLabel("E2E cal month task");
    const today = shanghaiToday();
    const currentMonth = today.slice(0, 7);
    const taskMonth = shiftMonth(currentMonth, 1);
    const emptyMonth = shiftMonth(currentMonth, 3);
    const taskDate = `${taskMonth}-15`;

    await seedWorkspaceTask(page, {
      username,
      projectName,
      taskTitle,
      dueDate: taskDate,
    });

    // `?month=` 直接落到指定月份，任务落在 15 日的格子里。
    await page.goto(`/space/${slug}/calendar?month=${taskMonth}`);
    await expect(
      page.getByText(monthHeading(taskMonth), { exact: true }),
    ).toBeVisible();
    await expect(
      dayCell(page, taskDate).getByText(taskTitle, { exact: true }),
    ).toBeVisible();

    // 无任务月：网格清空；侧栏锚定「今天」（不随翻月），本周 / 本月均无任务。
    await page.goto(`/space/${slug}/calendar?month=${emptyMonth}`);
    await expect(
      page.getByText(monthHeading(emptyMonth), { exact: true }),
    ).toBeVisible();
    await expect(page.getByText(taskTitle, { exact: true })).toHaveCount(0);
    await expect(page.getByText("本周没有要截止的任务")).toBeVisible();
    await expect(
      page.getByText("本月暂无即将到期的任务"),
    ).toBeVisible();

    // 非法 `?month=xx` 静默回退当前月（不 500、不报错）。
    await page.goto(`/space/${slug}/calendar?month=xx`);
    await expect(
      page.getByText(monthHeading(currentMonth), { exact: true }),
    ).toBeVisible();
    await expect(page.getByText(taskTitle, { exact: true })).toHaveCount(0);

    // 「下个月」按当前月翻到任务月，chip 回来。
    await page.getByTestId(TEST_IDS.calendar.nextMonth).click();
    await expect(page).toHaveURL(
      new RegExp(`/space/${slug}/calendar\\?month=${taskMonth}$`),
    );
    await expect(
      page.getByText(monthHeading(taskMonth), { exact: true }),
    ).toBeVisible();
    await expect(
      dayCell(page, taskDate).getByText(taskTitle, { exact: true }),
    ).toBeVisible();

    // 「今天」按钮回到无参数的本月地址。
    await page.getByTestId(TEST_IDS.calendar.today).click();
    await expect(page).toHaveURL(new RegExp(`/space/${slug}/calendar$`));
    await expect(
      page.getByText(monthHeading(currentMonth), { exact: true }),
    ).toBeVisible();
  });

  test("指定日期跳转:popover 选日期落到所在月", async ({ page }) => {
    const username = uniqueUsername("e2e_cal8");
    const slug = defaultWorkspaceSlug(username);
    const projectName = uniqueLabel("E2E cal jump project");
    const taskTitle = uniqueLabel("E2E cal jump task");
    const today = shanghaiToday();
    const targetMonth = shiftMonth(today.slice(0, 7), 2);
    const targetDate = `${targetMonth}-15`;

    await seedWorkspaceTask(page, {
      username,
      projectName,
      taskTitle,
      dueDate: targetDate,
    });

    await page.goto(`/space/${slug}/calendar`);
    await expectReactControlReady(page, TEST_IDS.calendar.jumpDate);

    // 打开「跳转到指定日期」popover:面板内是迷你月历。
    await page.getByTestId(TEST_IDS.calendar.jumpDate).click();
    const popover = page.getByRole("dialog");
    await expect(popover).toBeVisible();

    // Esc 关闭不得产生导航(URL 仍无 ?month=)。
    await page.keyboard.press("Escape");
    await expect(popover).toBeHidden();
    await expect(page).toHaveURL(new RegExp(`/space/${slug}/calendar$`));

    // 重新打开:面板内翻两个月后选 15 日。
    await page.getByTestId(TEST_IDS.calendar.jumpDate).click();
    await expect(popover).toBeVisible();
    await popover.getByRole("button", { name: "下个月" }).click();
    await popover.getByRole("button", { name: "下个月" }).click();
    // RDP v10 日格按钮的可访问名是完整本地化日期(文本才是日号),只能子串匹配
    // "15";showOutsideDays=false 令面板内 role=button 中 "15" 唯一(strict 兜底)。
    await popover.getByRole("button", { name: "15" }).click();

    // 三重断言:URL、月标题、15 日格 chip(shiftMonth 跨年自然进位)。
    await expect(page).toHaveURL(
      new RegExp(`/space/${slug}/calendar\\?month=${targetMonth}$`),
    );
    // 限定 h2：同文案的 aria-live 月指示 span 会造成 strict violation。
    await expect(
      page.locator("h2").filter({ hasText: monthHeading(targetMonth) }),
    ).toBeVisible();
    await expect(
      dayCell(page, targetDate).getByText(taskTitle, { exact: true }),
    ).toBeVisible();
  });

  test("个人无截止日期入口可见并跳 Dashboard", async ({ page }) => {
    const username = uniqueUsername("e2e_cal4");
    const slug = defaultWorkspaceSlug(username);
    const projectName = uniqueLabel("E2E cal nodue project");
    const taskTitle = uniqueLabel("E2E cal nodue task");

    // 新建一条无截止日期的任务：无 due_date 不进日历，只留计数入口。
    await seedWorkspaceTask(page, { username, projectName, taskTitle });

    await page.goto(`/space/${slug}/calendar`);

    // 「N 项任务没有截止日期」为计数文案，计数是被测行为。
    const noDueLink = page.getByRole("link", {
      name: /1 项任务没有截止日期/,
    });
    await expect(noDueLink).toBeVisible();
    await expect(page.getByText("(在仪表盘查看)")).toBeVisible();

    await noDueLink.click();
    await expect(page).toHaveURL(new RegExp(`/space/${slug}/dashboard$`));
  });

  test("团队日历 chip 带负责人头像与未指派 tag", async ({
    page,
    browser,
  }) => {
    const ownerName = uniqueUsername("e2e_cal5o");
    const guestName = uniqueUsername("e2e_cal5g");
    const teamName = uniqueLabel("E2E cal team");
    const projectName = uniqueLabel("E2E cal team project");
    const ownerTask = uniqueLabel("E2E cal owner task");
    const unassignedTask = uniqueLabel("E2E cal unassigned task");
    const today = shanghaiToday();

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

    const guestContext = await browser.newContext();
    const guestPage = await guestContext.newPage();

    try {
      // 第二个用户接受邀请，成为可被指派的团队成员。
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

      // 新建团队项目，建两张同一天截止的任务：一张归 owner，一张归 guest。
      await page.goto(`/space/${teamSlug}/projects/new`);
      await page.getByTestId(TEST_IDS.projects.workspaceProjectNameInput).fill(projectName);
      await page.getByTestId(TEST_IDS.projects.workspaceProjectSubmitButton).click();
      await expect(
        page.getByRole("heading", { name: projectName, level: 1 }),
      ).toBeVisible({ timeout: 30_000 });

      await createTeamTask(
        page,
        { title: ownerTask, dueDate: today },
        { teamSlug, projectName },
      );
      await createTeamTask(
        page,
        {
          title: unassignedTask,
          dueDate: today,
          assignee: guestName,
        },
        { teamSlug, projectName },
      );

      // 移除 guest：其负责的任务按既有语义置空为「未指派」。
      await page.goto(`/space/${teamSlug}/settings`);
      const guestRow = page.getByRole("row", { name: new RegExp(guestName) });
      await guestRow.getByTestId(TEST_IDS.workspaces.memberRemoveButton).click();

      const confirmDialog = page.getByRole("dialog");
      await expect(confirmDialog).toBeVisible();
      await confirmDialog
        .getByTestId(TEST_IDS.workspaces.memberRemoveConfirmButton)
        .click();
      await expect(page.getByText("已移除成员")).toBeVisible();
    } finally {
      await guestContext.close();
    }

    await page.goto(`/space/${teamSlug}/calendar`);

    const todayCell = dayCell(page, today);
    await expect(
      todayCell.getByText(ownerTask, { exact: true }),
    ).toBeVisible();
    // 有负责人：chip 前缀是带 aria-label 的头像（首字 + 定色盘底色）。
    await expect(
      todayCell.getByRole("img", { name: ownerName }),
    ).toBeVisible();
    // 成员被移除后任务保留，chip 渲染「未指派」描边 tag。
    await expect(
      todayCell.getByText(unassignedTask, { exact: true }),
    ).toBeVisible();
    await expect(
      todayCell.getByText("未指派", { exact: true }),
    ).toBeVisible();
    await expect(
      todayCell.getByRole("img", { name: guestName }),
    ).toHaveCount(0);
  });

  test("非成员访问团队日历返回 404", async ({ page, browser }) => {
    const ownerName = uniqueUsername("e2e_cal6o");
    const outsiderName = uniqueUsername("e2e_cal6x");
    const teamName = uniqueLabel("E2E cal private team");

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

    // 未受邀的账号访问团队日历：404 页，不泄露团队存在性。
    const outsiderContext = await browser.newContext();
    const outsiderPage = await outsiderContext.newPage();

    try {
      await registerUser(outsiderPage, outsiderName);
      const response = await outsiderPage.goto(
        `/space/${teamSlug}/calendar`,
      );
      expect(response?.status()).toBe(404);
      await expect(
        outsiderPage.getByTestId(TEST_IDS.misc.notFoundMessage),
      ).toBeVisible();
    } finally {
      await outsiderContext.close();
    }

    // 对照组：owner 能正常打开同一地址。
    await page.goto(`/space/${teamSlug}/calendar`);
    await expect(
      page.getByRole("heading", { name: "日历", level: 1 }),
    ).toBeVisible();
  });

  test("无空格超长任务标题不撑宽月格（table-fixed）", async ({ page }) => {
    const username = uniqueUsername("e2e_cal7");
    const slug = defaultWorkspaceSlug(username);
    const projectName = uniqueLabel("E2E cal long project");
    // 200 字符无空格串（合法上限）：auto table layout 下列宽会被它撑开。
    const taskTitle = "1".repeat(200);
    const today = shanghaiToday();

    await seedWorkspaceTask(page, {
      username,
      projectName,
      taskTitle,
      dueDate: today,
    });

    await page.goto(`/space/${slug}/calendar`);

    const todayCell = dayCell(page, today);
    await expect(todayCell.getByText(taskTitle, { exact: false })).toBeVisible();

    // 布局断言：月格表格宽度不超过其滚动容器（table-fixed 后列宽均分，
    // 长串在 chip 层截断，容器不出现内容性横向溢出）。
    const overflow = await page
      .getByTestId(TEST_IDS.calendar.gridScroll)
      .evaluate((el) => el.scrollWidth - el.clientWidth);
    expect(overflow).toBeLessThanOrEqual(1);
  });
});

/** 注册账号 → 在默认工作空间建项目 → 建任务（可带 `YYYY-MM-DD` 截止日期）。 */
async function seedWorkspaceTask(
  page: Page,
  input: {
    username: string;
    projectName: string;
    taskTitle: string;
    dueDate?: string;
  },
): Promise<void> {
  const slug = defaultWorkspaceSlug(input.username);
  await registerUser(page, input.username);
  await createWorkspaceProject(page, slug, input.projectName);
  await openWorkspaceProject(page, slug, input.projectName);
  await createWorkspaceTask(page, {
    workspaceSlug: slug,
    projectSlug: workspaceProjectSlug(input.projectName),
    title: input.taskTitle,
    dueDate: input.dueDate,
  });
}

/**
 * 在团队项目页新建任务（责任人默认当前用户；传入 `assignee` 时改选成员）。
 *
 * 与 flow 6 同款操作路径；额外填「截止日期」，让任务落进日历。
 * 项目页已收敛为概览（不渲染任务列表）：创建后到团队任务模块「列表」视图
 * 断言任务行出现，再回项目页继续下一步。
 */
async function createTeamTask(
  page: Page,
  input: { title: string; dueDate: string; assignee?: string },
  context: { teamSlug: string; projectName: string },
): Promise<void> {
  const projectSlug = workspaceProjectSlug(context.projectName);

  await page.getByTestId(TEST_IDS.tasks.newTaskButton).click();

  // 按可访问名限定：AttrPill 的 Popover content 也带 role="dialog"（forceMount 常驻）。
  const dialog = page.getByRole("dialog", { name: "新建任务" });
  await expect(dialog).toBeVisible();
  // 等弹窗动效与初始值同步完成后再填写。
  await page.waitForTimeout(500);
  await dialog.getByTestId(TEST_IDS.tasks.titleInput).fill(input.title);
  await openDropdownMenu(dialog, "task-more-props");
  await page.getByTestId("task-more-due-date").click();
  await page.waitForTimeout(150);
  await dialog.getByTestId(TEST_IDS.tasks.dueDateInput).fill(input.dueDate);

  if (input.assignee) {
    // 胶囊 popover：trigger 走 testid，选项为 plain button + testid。
    await openDropdownMenu(dialog, "task-assignee-select");
    await page
      .locator('[data-testid^="task-assignee-option-"]')
      .filter({ hasText: input.assignee })
      .click();
  }

  await dialog.getByTestId(TEST_IDS.tasks.createSubmitButton).click();

  await expect(dialog).toBeHidden();
  await page.goto(
    `/space/${context.teamSlug}/tasks?view=list&project=${projectSlug}`,
  );
  await expect(
    page
      .getByTestId(TEST_IDS.kanban.taskTable)
      .getByRole("link", { name: input.title, exact: true }),
  ).toBeVisible();
  await page.goto(`/space/${context.teamSlug}/projects/${projectSlug}`);
}

/** 月历日期格：antd 在 `td` 上写 `title="YYYY-MM-DD"`。 */
function dayCell(page: Page, date: string) {
  return page.locator(`td[title="${date}"]`);
}

/** 月历标题文案（组件内为 `${year} 年 ${month} 月`）。 */
function monthHeading(month: string): string {
  const [year, monthIndex] = month.split("-").map(Number);

  return `${year} 年 ${monthIndex} 月`;
}

/** `YYYY-MM-DD` 加减天数（UTC 毫秒算术，与 `@open-doing/core/lib/today` 同口径）。 */
function shiftDate(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const shifted = new Date(
    Date.UTC(year!, month! - 1, day!) + days * 86_400_000,
  );

  return formatUtcDate(shifted);
}

/** `YYYY-MM` 加减月份（跨年自然进位）。 */
function shiftMonth(month: string, delta: number): string {
  const [year, monthIndex] = month.split("-").map(Number);
  const shifted = new Date(Date.UTC(year!, monthIndex! - 1 + delta, 1));

  return formatUtcDate(shifted).slice(0, 7);
}

/** `Date`（UTC 字段）→ `YYYY-MM-DD`。 */
function formatUtcDate(date: Date): string {
  const month = String(date.getUTCMonth() + 1).padStart(2, "0");
  const day = String(date.getUTCDate()).padStart(2, "0");

  return `${date.getUTCFullYear()}-${month}-${day}`;
}

/** `YYYY-MM-DD` → 「周X」（与页面 `weekdayLabel` 同口径）。 */
function weekdayLabel(date: string): string {
  const [year, month, day] = date.split("-").map(Number);
  const labels = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
  const weekday = new Date(Date.UTC(year!, month! - 1, day!)).getUTCDay();

  return labels[weekday]!;
}
