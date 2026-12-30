import { expect, test, type Locator, type Page } from "@playwright/test";

import { TEST_IDS } from "../utils/testids";
import {
  createWorkspaceProject,
  createWorkspaceTask,
  defaultWorkspaceSlug,
  openDropdownMenu,
  openWorkspaceProject,
  registerUser,
  shanghaiToday,
  uniqueLabel,
  uniqueUsername,
  workspaceProjectSlug,
} from "../utils/flows";

/**
 * 关键流 8：空间级 Analysis（v1.1 M5，`/space/{spaceRef}/analysis`）。
 *
 * 覆盖（对照实现计划的 Task 5）：
 * 1. 个人分析页统计行四个 label + 六个区块标题，默认「近 30 天」高亮；
 *    新账号无数据：按标签统计 / 项目概览 / 僵尸任务断言各自空态文案；
 * 2. 切「近 7 天」写回 URL，趋势区块按新范围渲染，统计行文案不变
 *    （统计卡恒为当前快照，range 只作用于趋势区块）；用一张 10 天前到期
 *    的未完成任务让「当前逾期」= 1，证明统计行没有随 range 重过滤；
 *    个人项目概览卡片在真实数据上渲染（环形进度 + KPI 网格）；
 * 3. 非法 `?range=abc` 宽容回退「近 30 天」（沿 M4 month 同款语义）；
 * 4. 团队成员访问团队分析页：经 UI 建团队 + 项目 + 任务后，统计行
 *    「本周期完成」≥1、吞吐出现非零柱、项目概览卡片与成员负载分布有真实数据；
 *    已完成任务打标后悬停色带首段出现 tooltip，图例 chip 为「完成 / 总数」格式；
 * 5. 非成员访问团队分析页 404（不泄露团队存在性）。
 *
 * 僵尸任务只断言区块标题与空态：造一张 `in_progress` 且超过 14 天未更新的
 * 任务必须改 `updated_at`，UI 无法低成本完成，故不为其单独造 fixture
 * （该口径由 `packages/core/src/features/analysis/service.test.ts` 覆盖）。
 */

// 团队用例要建第二个账号（非成员 404 对照），比其它流多一个浏览器上下文。
test.describe.configure({ timeout: 120_000 });

/** 个人空间统计卡的四个 label（顺序即渲染顺序）。 */
const PERSONAL_STAT_LABELS = [
  "进行中",
  "本周期完成",
  "当前逾期",
  "按时率",
] as const;

/** 工作空间七个区块标题（顺序即渲染顺序）。 */
const SECTION_TITLES = [
  "完成趋势",
  "项目概览",
  "新增 vs 完成",
  "未来截止分布",
  "成员负载分布",
  "按标签统计",
  "僵尸任务",
] as const;

test.describe("flow 8: 空间级 Analysis", () => {
  test("分析页渲染统计行与七个区块，默认近 30 天", async ({ page }) => {
    const username = uniqueUsername("e2e_an1");
    const slug = defaultWorkspaceSlug(username);
    await registerUser(page, username);

    await page.goto(`/space/${slug}/analysis`);

    await expect(
      page.getByRole("heading", { name: "分析", level: 1 }),
    ).toBeVisible();

    // 统计行四张卡；新账号无任务，数值为 0 / —（按时率分母为 0）。
    for (const label of PERSONAL_STAT_LABELS) {
      await expect(statCard(page, label)).toBeVisible();
    }
    await expectStatValue(page, "进行中", "0");
    await expectStatValue(page, "本周期完成", "0");
    await expectStatValue(page, "当前逾期", "0");
    await expectStatValue(page, "按时率", "—");
    // 按时率口径恒为近 30 天（与 range 无关）。
    await expect(statCard(page, "按时率")).toContainText(
      "近 30 天 · 暂无有截止日期的已完成",
    );

    // 七个区块标题都是真实 h2。
    for (const title of SECTION_TITLES) {
      await expect(
        page.getByRole("heading", { name: title, level: 2 }),
      ).toBeVisible();
    }

    // 新账号无任务 / 无标签：三个差异槽位各自空态。
    await expect(sectionByHeading(page, "按标签统计")).toContainText(
      "暂无带标签的任务",
    );
    await expect(sectionByHeading(page, "项目概览")).toContainText("暂无项目。");
    await expect(page.getByText("暂无僵尸任务。")).toBeVisible();

    // 统一页脚口径说明徽章在个人侧同样渲染。
    await expect(page.getByText("口径说明", { exact: true })).toBeVisible();

    // 默认「近 30 天」高亮，另两个不高亮；趋势说明同步为 30 天 / 按日。
    await expect(
      page.getByTestId(TEST_IDS.analysis.range(30)),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId(TEST_IDS.analysis.range(7)),
    ).toHaveAttribute("aria-pressed", "false");
    await expect(
      page.getByTestId(TEST_IDS.analysis.range(90)),
    ).toHaveAttribute("aria-pressed", "false");
    await expect(
      page.getByText(/近 30 天 · 按日 · 共完成 0 项/),
    ).toBeVisible();
  });

  test("切换近 7 天写回 URL 且统计行文案不变", async ({ page }) => {
    const username = uniqueUsername("e2e_an2");
    const slug = defaultWorkspaceSlug(username);
    const projectName = uniqueLabel("E2E an overdue project");
    const taskTitle = uniqueLabel("E2E an overdue task");

    await registerUser(page, username);
    // 10 天前到期且未完成：落在近 30 天窗口内、近 7 天窗口外。
    // 若统计行被错误地按 range 过滤，「当前逾期」会从 1 变 0，本用例即失败。
    await createWorkspaceProject(page, slug, projectName);
    await openWorkspaceProject(page, slug, projectName);
    await createWorkspaceTask(page, {
      workspaceSlug: slug,
      projectSlug: workspaceProjectSlug(projectName),
      title: taskTitle,
      dueDate: shiftDate(shanghaiToday(), -10),
    });

    await page.goto(`/space/${slug}/analysis`);
    await expectStatValue(page, "当前逾期", "1");

    // 个人项目概览卡片：1 张未完成任务（0 完成）→ 环心 0%、KPI 全部任务 1；
    // 无标签任务，色带与图例块不渲染。
    const overview = sectionByHeading(page, "项目概览");
    const card = projectCard(overview, projectName);
    await expect(card).toBeVisible();
    await expect(
      card.getByRole("img", { name: `${projectName} 项目进度 0%` }),
    ).toBeVisible();
    await expect(
      kpiCell(card, "全部任务").getByText("1", { exact: true }),
    ).toBeVisible();
    await expect(
      kpiCell(card, "本周期完成").getByText("0", { exact: true }),
    ).toBeVisible();
    await expect(
      kpiCell(card, "未开始 / 进行中").getByText("1 · 0", { exact: true }),
    ).toBeVisible();
    await expect(card.getByText("本周期标签分布")).toHaveCount(0);

    // 切换前抓取统计行整段文案（快照口径下不随 range 变化）。
    const statsRow = statCard(page, "进行中").locator("..");
    const statsBefore = await statsRow.textContent();

    await page.getByTestId(TEST_IDS.analysis.range(7)).click();

    await expect(page).toHaveURL(new RegExp(`/space/${slug}/analysis\\?range=7$`));
    await expect(
      page.getByTestId(TEST_IDS.analysis.range(7)),
    ).toHaveAttribute("aria-pressed", "true");

    // 趋势区块确实按新范围重取（说明文案 30 天 → 7 天）。
    await expect(
      page.getByText(/近 7 天 · 按日 · 共完成 0 项/),
    ).toBeVisible();

    // 统计行文案逐字不变：range 只影响趋势区块。
    expect(
      await statCard(page, "进行中").locator("..").textContent(),
    ).toBe(statsBefore);
    // 「当前逾期」仍是 1（10 天前到期的任务没有被 7 天窗口过滤掉）。
    await expectStatValue(page, "当前逾期", "1");
    await expectStatValue(page, "按时率", "—");
  });

  test("非法 range 宽容回退近 30 天", async ({ page }) => {
    const username = uniqueUsername("e2e_an3");
    const slug = defaultWorkspaceSlug(username);
    await registerUser(page, username);

    await page.goto(`/space/${slug}/analysis?range=abc`);

    // 不 500、不报错：静默回退默认范围。
    await expect(
      page.getByRole("heading", { name: "分析", level: 1 }),
    ).toBeVisible();
    await expect(
      page.getByTestId(TEST_IDS.analysis.range(30)),
    ).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId(TEST_IDS.analysis.range(7)),
    ).toHaveAttribute("aria-pressed", "false");
    await expect(
      page.getByText(/近 30 天 · 按日 · 共完成 0 项/),
    ).toBeVisible();
  });

  test("团队成员访问团队分析页，七区块在真实数据上渲染", async ({ page }) => {
    const ownerName = uniqueUsername("e2e_an4");
    const teamName = uniqueLabel("E2E an team");
    const projectName = uniqueLabel("E2E an project");
    const doneTaskTitle = uniqueLabel("E2E an done task");
    const activeTaskTitle = uniqueLabel("E2E an active task");
    const today = shanghaiToday();

    await registerUser(page, ownerName);
    const teamSlug = await createTeam(page, teamName);

    // 任务标签：给已完成任务打标，项目概览卡才有标签色带可断言（seed 无
    // ≥5 标签的项目，「+N 个标签」截断 chip 由组件测试覆盖，此处不造）。
    const tagName = uniqueLabel("E2E an tag");
    await page.goto(`/space/${teamSlug}/tags`);
    await page.getByTestId("tags-new-button").click();
    const tagDialog = page.getByTestId("tag-form-dialog");
    await expect(tagDialog).toBeVisible();
    await tagDialog.getByTestId("tagform-name-input").fill(tagName);
    await tagDialog.getByTestId("tagform-type-task").click();
    await tagDialog.getByTestId("tagform-submit").click();
    await expect(
      page.getByTestId("tags-module-row").filter({ hasText: tagName }),
    ).toBeVisible();

    // 团队项目：一张昨天截止的任务稍后置为已完成（计入本周期完成 / 完成
    // 趋势 / 项目概览），一张未来截止的任务置为进行中（计入成员负载）。
    await page.goto(`/space/${teamSlug}/projects/new`);
    await page.getByTestId(TEST_IDS.projects.workspaceProjectNameInput).fill(projectName);
    await page.getByTestId(TEST_IDS.projects.workspaceProjectSubmitButton).click();
    await expect(
      page.getByRole("heading", { name: projectName, level: 1 }),
    ).toBeVisible({ timeout: 30_000 });

    await createTeamTask(
      page,
      {
        title: doneTaskTitle,
        dueDate: shiftDate(today, -1),
        tagNames: [tagName],
      },
      { teamSlug, projectName },
    );
    await createTeamTask(
      page,
      {
        title: activeTaskTitle,
        dueDate: shiftDate(today, 3),
      },
      { teamSlug, projectName },
    );

    // 窄屏卡内状态按钮（flow 6 同款路径，不用不稳定的 dnd 拖拽）。
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`/space/${teamSlug}/tasks`);

    const todo = page.getByTestId(TEST_IDS.kanban.spaceColumnTodo);
    const inProgress = page.getByTestId(TEST_IDS.kanban.spaceColumnInProgress);
    const done = page.getByTestId(TEST_IDS.kanban.spaceColumnDone);
    await expect(todo.getByText(doneTaskTitle, { exact: true })).toBeVisible();
    await expect(
      todo.getByText(activeTaskTitle, { exact: true }),
    ).toBeVisible();

    await cardStatusButton(page, doneTaskTitle, "done").click();
    await expect(done.getByText(doneTaskTitle, { exact: true })).toBeVisible();
    await cardStatusButton(page, activeTaskTitle, "in_progress").click();
    await expect(
      inProgress.getByText(activeTaskTitle, { exact: true }),
    ).toBeVisible();

    // 回到桌面视口，与分析页其它团队用例保持一致。
    await page.setViewportSize({ width: 1280, height: 720 });
    await page.goto(`/space/${teamSlug}/analysis`);

    await expect(
      page.getByRole("heading", { name: "分析", level: 1 }),
    ).toBeVisible();
    for (const title of SECTION_TITLES) {
      await expect(
        page.getByRole("heading", { name: title, level: 2 }),
      ).toBeVisible();
    }

    // 统计行：「本周期完成」计数来自今天完成的那张任务。
    await expectStatValue(page, "本周期完成", "1");
    // 昨天截止的任务已完成，未来截止的任务未到期：没有逾期。
    await expectStatValue(page, "当前逾期", "0");
    // 按时率卡在团队侧同样渲染：昨天截止今天完成 = 迟交（分母 1、按时 0）。
    await expectStatValue(page, "按时率", "0%");
    await expect(statCard(page, "按时率")).toContainText(
      "近 30 天 · 1 项有截止的已完成中 0 项按时",
    );

    // 完成趋势：今天格非零，悬停 title 为「今天 {date} · 完成 1 项」（0 格也带同款文案）。
    const throughput = sectionByHeading(page, "完成趋势");
    await expect(
      throughput.getByText("近 30 天 · 按日 · 共完成 1 项"),
    ).toBeVisible();
    await expect(
      throughput.getByTitle(`今天 ${today} · 完成 1 项`),
    ).toBeVisible();

    // 项目概览卡片：团队口径进度含进行中半张（1 done + 0.5 / 2 → 75%），
    // KPI 计数来自状态分布；已完成任务带标签 → 色带首段（唯一段）悬停出
    // tooltip，图例 chip 为「完成 / 总数」格式。
    const overview = sectionByHeading(page, "项目概览");
    const card = projectCard(overview, projectName);
    await expect(card).toBeVisible();
    await expect(
      card.getByRole("img", { name: `${projectName} 项目进度 75%` }),
    ).toBeVisible();
    await expect(card.getByText("75%", { exact: true })).toBeVisible();
    await expect(
      kpiCell(card, "本周期完成").getByText("1", { exact: true }),
    ).toBeVisible();
    await expect(
      kpiCell(card, "全部任务").getByText("2", { exact: true }),
    ).toBeVisible();
    await expect(
      kpiCell(card, "未开始 / 进行中").getByText("0 · 1", { exact: true }),
    ).toBeVisible();

    await expect(card.getByText("本周期标签分布")).toBeVisible();
    await card.locator("[data-tip]").first().hover();
    await expect(page.getByRole("tooltip")).toHaveText(
      `${tagName} — 完成 1 项 · 100%`,
    );
    await expect(card.getByText(`${tagName} 完成 1 / 总数 1`)).toBeVisible();

    // 成员负载分布：owner 行显示进行中计数（1 张进行中任务）。
    const memberLoad = sectionByHeading(page, "成员负载分布");
    await expect(
      memberLoad.getByTitle(`${ownerName} · 进行中 1 项`),
    ).toBeVisible();

    // 没有进行中且 14 天未更新的任务：僵尸任务区块为空态。
    // （老 `updated_at` 无法经 UI 低成本构造，不为其造专用 fixture。）
    await expect(page.getByText("暂无僵尸任务。")).toBeVisible();

    // 统一页脚口径说明徽章在团队侧同样渲染。
    await expect(page.getByText("口径说明", { exact: true })).toBeVisible();
  });

  test("非成员访问团队分析页返回 404", async ({ page, browser }) => {
    const teamName = uniqueLabel("E2E an private team");

    await registerUser(page, uniqueUsername("e2e_an5o"));
    const teamSlug = await createTeam(page, teamName);

    const outsiderContext = await browser.newContext();
    const outsiderPage = await outsiderContext.newPage();

    try {
      // 未受邀的账号访问团队分析页：404 页，不泄露团队存在性。
      await registerUser(outsiderPage, uniqueUsername("e2e_an5x"));
      const response = await outsiderPage.goto(
        `/space/${teamSlug}/analysis`,
      );
      expect(response?.status()).toBe(404);
      await expect(
        outsiderPage.getByTestId(TEST_IDS.misc.notFoundMessage),
      ).toBeVisible();
    } finally {
      await outsiderContext.close();
    }

    // 对照组：owner（团队成员）能正常打开同一地址。
    await page.goto(`/space/${teamSlug}/analysis`);
    await expect(
      page.getByRole("heading", { name: "分析", level: 1 }),
    ).toBeVisible();
  });
});

/**
 * 统计卡根节点：使用组件级稳定 testid，避免与 AppShell 内容层、
 * 项目概览 KPI 网格等同样使用 rounded-xl 的容器混淆。
 */
function statCard(page: Page, label: string) {
  return page
    .getByTestId("stat-card")
    .filter({ has: page.getByText(label, { exact: true }) });
}

/** 区块容器：h2 标题的父级卡头再上一级即 `<section>`。 */
function sectionByHeading(page: Page, title: string) {
  return page.getByRole("heading", { name: title, level: 2 }).locator("../..");
}

/** 项目概览卡：按 `project-card-{projectId}` testid 前缀 + 项目名过滤。 */
function projectCard(overview: Locator, projectName: string) {
  return overview
    .locator('[data-testid^="project-card-"]')
    .filter({ hasText: projectName });
}

/** KPI 单元格：label 文本所在 div 的父级即单元格容器（label + 数值）。 */
function kpiCell(card: Locator, label: string) {
  return card.getByText(label, { exact: true }).locator("..");
}

/**
 * 窄屏看板卡片内的状态按钮：先按卡片 aria-label（任务标题）定位卡片，
 * 再进到卡片根节点找对应状态按钮（testid 与文案无关）。
 */
function cardStatusButton(
  page: Page,
  cardTitle: string,
  status: "todo" | "in_progress" | "done",
) {
  return page
    .getByLabel(cardTitle, { exact: true })
    .locator("..")
    .getByTestId(TEST_IDS.tasks.cardStatusButton(status));
}

/**
 * 在团队项目页经「新建任务」弹窗创建任务。
 *
 * 沿 flow 6 的团队建任务路径；弹窗的截止日期需先从「更多属性」菜单展开，
 * 再 `fill("YYYY-MM-DD")`（个人任务 helper 同款）。`tagNames` 走弹窗内标签
 * 下拉勾选（flow 17 同款键盘开启 + aria-checked 重试）。项目页已收敛为
 * 概览（不渲染任务列表）：创建后到团队任务模块「列表」视图断言任务行
 * 出现，再回项目页。
 */
async function createTeamTask(
  page: Page,
  input: { title: string; dueDate?: string; tagNames?: string[] },
  context: { teamSlug: string; projectName: string },
): Promise<void> {
  const projectSlug = workspaceProjectSlug(context.projectName);

  await page.getByTestId(TEST_IDS.tasks.newTaskButton).click();

  const dialog = page.getByRole("dialog");
  await expect(dialog).toBeVisible();
  // 等弹窗 afterOpenChange 的 resetFields 完成后再填写。
  await page.waitForTimeout(500);
  await dialog.getByTestId(TEST_IDS.tasks.titleInput).fill(input.title);
  if (input.dueDate) {
    await openDropdownMenu(dialog, "task-more-props");
    await page.getByTestId("task-more-due-date").click();
    await page.waitForTimeout(150);
    await dialog.getByTestId(TEST_IDS.tasks.dueDateInput).fill(input.dueDate);
  }
  for (const tagName of input.tagNames ?? []) {
    await openDropdownMenu(dialog, "task-tag-picker-trigger");
    // 菜单 content 由 Radix portal 到 body，不在 dialog 作用域内——查询走 page。
    const option = page.getByRole("menuitemcheckbox", {
      name: tagName,
      exact: true,
    });
    await option.click();
    if ((await option.getAttribute("aria-checked")) !== "true") {
      await option.click();
    }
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

/**
 * 断言统计卡数值：在卡片范围内按精确文本定位，不依赖子节点顺序。
 *
 * label 与 hint 都是固定长文案，卡内唯一能精确等于数值的节点就是数值格。
 */
async function expectStatValue(
  page: Page,
  label: string,
  value: string,
): Promise<void> {
  await expect(
    statCard(page, label).getByText(value, { exact: true }),
  ).toBeVisible();
}

/** `YYYY-MM-DD` 加减天数（UTC 毫秒算术，与 `@open-doing/core/lib/today` 同口径）。 */
function shiftDate(date: string, days: number): string {
  const [year, month, day] = date.split("-").map(Number);
  const shifted = new Date(
    Date.UTC(year!, month! - 1, day!) + days * 86_400_000,
  );

  return shifted.toISOString().slice(0, 10);
}

/**
 * 通过 `/workspaces/new` 建团队并返回 slug。
 *
 * 沿 flow 6 / flow 7 的建队路径；创建成功后应用跳转 `/space/{slug}/settings`。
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
