import { expect, test } from "@playwright/test";
import postgres from "postgres";

import { E2E_DATABASE_URL, assertE2EDatabaseUrl } from "../utils/env";
import { TEST_IDS } from "../utils/testids";
import {
  openDropdownMenu,
  createWorkspaceProject,
  createWorkspaceTask,
  defaultWorkspaceSlug,
  expectReactControlReady,
  expectTasksViewTabsReady,
  openWorkspaceProject,
  registerUser,
  uniqueLabel,
  uniqueUsername,
  workspaceProjectSlug,
} from "../utils/flows";

/**
 * 关键流 6：空间级 Kanban（v1.1 M3，`/space/{spaceRef}/tasks`）。
 *
 * 覆盖（对照实现计划的 Task 6、不测 dnd-kit 拖拽本体）：
 * 1. 个人看板三列 + 卡片项目 tag + `?project=` 深链接刷新还原；
 * 2. 团队看板「全部任务 / 未指派」筛选（URL 写入 + 刷新还原）；
 * 3. 移动端（375px）卡内状态按钮流转 + done「查看更早」原地展开可逆。
 *
 * 拖拽逻辑由 flow 3 的空间看板回归覆盖（项目页已收敛为概览，任务看板在
 * `/space/{spaceRef}/tasks`）：dnd-kit 的 PointerSensor 在 Playwright 下
 * 不稳定，空间看板只验证移动端按钮路径。
 */

// 团队用例要建第二个账号（邀请 + 移除），比其它流多一个浏览器上下文。
test.describe.configure({ timeout: 120_000 });

test.describe("flow 6: 空间级 Kanban", () => {
  test("个人看板三列与 ?project 深链接还原", async ({ page }) => {
    const username = uniqueUsername("e2e_kb6");
    const slug = defaultWorkspaceSlug(username);
    const projectA = uniqueLabel("E2E kb A");
    const projectB = uniqueLabel("E2E kb B");
    const taskA = uniqueLabel("E2E kb task A");
    const taskB = uniqueLabel("E2E kb task B");

    await registerUser(page, username);

    // 两个项目各一张卡，才能证明 ?project= 是「只留一项」而不是碰巧全空。
    await createWorkspaceProject(page, slug, projectA);
    await openWorkspaceProject(page, slug, projectA);
    await createWorkspaceTask(page, { workspaceSlug: slug, title: taskA });

    await page.goto(`/space/${slug}/dashboard`);
    await createWorkspaceProject(page, slug, projectB);
    await openWorkspaceProject(page, slug, projectB);
    await createWorkspaceTask(page, { workspaceSlug: slug, title: taskB });

    await page.goto(`/space/${slug}/tasks`);

    // 三列（待办 / 进行中 / 已完成）都是真实 section。
    for (const column of [
      TEST_IDS.kanban.spaceColumnTodo,
      TEST_IDS.kanban.spaceColumnInProgress,
      TEST_IDS.kanban.spaceColumnDone,
    ]) {
      await expect(page.getByTestId(column)).toBeVisible();
    }

    const todo = page.getByTestId(TEST_IDS.kanban.spaceColumnTodo);
    await expect(todo.getByText(taskA, { exact: true })).toBeVisible();
    await expect(todo.getByText(taskB, { exact: true })).toBeVisible();

    // 卡片携带项目 tag：tag 在卡片 aria-label 容器内（即同一张卡）。
    await expect(
      todo.getByLabel(taskA, { exact: true }).getByText(projectA, {
        exact: true,
      }),
    ).toBeVisible();
    await expect(
      todo.getByLabel(taskB, { exact: true }).getByText(projectB, {
        exact: true,
      }),
    ).toBeVisible();
    // 计数是被测行为：筛选条常驻提示已移除，改锚定列表行数
    // （双视图两面板常驻挂载，行数 = 当前筛选下的全部任务）。
    const table = page.getByTestId(TEST_IDS.kanban.taskTable);
    await expect(table.locator("tbody tr")).toHaveCount(2);

    // 深链接：直接带 ?project= 进入，只保留该项目；刷新后仍是同一视图。
    // 双视图后看板卡片与列表行同屏（非激活面板常驻），标题断言需锚定看板面板。
    const filteredPath = `/space/${slug}/tasks?project=${workspaceProjectSlug(projectA)}`;
    const board = page.getByTestId(TEST_IDS.kanban.viewPanelBoard);
    await page.goto(filteredPath);
    await expect(table.locator("tbody tr")).toHaveCount(1);
    await expect(board.getByText(taskA, { exact: true })).toBeVisible();
    await expect(page.getByText(taskB, { exact: true })).toHaveCount(0);

    await page.reload();
    await expect(table.locator("tbody tr")).toHaveCount(1);
    await expect(board.getByText(taskA, { exact: true })).toBeVisible();
    await expect(page.getByText(taskB, { exact: true })).toHaveCount(0);

    // 非法 slug 静默回退为全部（不 500、不报错），与页面契约一致。
    await page.goto(`/space/${slug}/tasks?project=not-a-real-project`);
    await expect(table.locator("tbody tr")).toHaveCount(2);
    await expect(board.getByText(taskA, { exact: true })).toBeVisible();
    await expect(board.getByText(taskB, { exact: true })).toBeVisible();

    // 项目筛选交还服务端 URL 驱动（TaskProjectFilter）的用例见
    // 「项目筛选 URL 驱动接管」；此处深链/回退语义保持不变。
  });

  test("团队看板未指派筛选", async ({ page, browser }) => {
    const ownerName = uniqueUsername("e2e_kbt");
    const guestName = uniqueUsername("e2e_kbg");
    const teamName = uniqueLabel("E2E kb team");
    const projectName = uniqueLabel("E2E kb project");
    const ownerTask = uniqueLabel("E2E kb owner task");
    const orphanTask = uniqueLabel("E2E kb orphan task");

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

    async function createTeamTask(title: string, assignee?: string) {
      await expectReactControlReady(page, TEST_IDS.tasks.newTaskButton);
      await page.getByTestId(TEST_IDS.tasks.newTaskButton).click();

      // 按可访问名限定：AttrPill 的 Popover content 也带 role="dialog"（forceMount 常驻）。
      const dialog = page.getByRole("dialog", { name: "新建任务" });
      await expect(dialog).toBeVisible();
      // 等弹窗动效与初始值同步完成后再填写。
      await page.waitForTimeout(500);
      await dialog.getByTestId(TEST_IDS.tasks.titleInput).fill(title);
      if (assignee) {
        // 胶囊 popover：trigger 走 testid，选项为 plain button + testid。
        await openDropdownMenu(dialog, "task-assignee-select");
        await page
          .locator('[data-testid^="task-assignee-option-"]')
          .filter({ hasText: assignee })
          .click();
        // 指派是否正确由后续「移除成员 → 未指派筛选」断言兜底（该卡若仍
        // 归 owner，移除 guest 后不会出现在未指派视图里）。
      }
      await dialog.getByTestId(TEST_IDS.tasks.createSubmitButton).click();

      await expect(dialog).toBeHidden();
      // 项目页已收敛为概览（不渲染任务列表）：到团队任务模块「列表」视图
      // 断言任务行出现，再回项目页继续下一张卡的创建。
      await page.goto(
        `/space/${teamSlug}/tasks?view=list&project=${workspaceProjectSlug(projectName)}`,
      );
      await expect(
        page
          .getByTestId(TEST_IDS.kanban.taskTable)
          .getByRole("link", { name: title, exact: true }),
      ).toBeVisible();
      await page.goto(`/space/${teamSlug}/projects/${workspaceProjectSlug(projectName)}`);
    }

    try {
      // 第二个用户接受邀请，成为可被指派的任务责任人。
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
      // 接受成功 → 待处理清零（空态文案是被测行为）。
      await expect(guestPage.getByText("没有待处理的邀请。")).toBeVisible();

      // 新建团队项目，并建两张卡：一张归 owner，一张指派给 guest。
      await page.goto(`/space/${teamSlug}/projects/new`);
      await page.getByTestId(TEST_IDS.projects.workspaceProjectNameInput).fill(projectName);
      await page.getByTestId(TEST_IDS.projects.workspaceProjectSubmitButton).click();
      await expect(
        page.getByRole("heading", { name: projectName, level: 1 }),
      ).toBeVisible({ timeout: 30_000 });

      await createTeamTask(ownerTask);
      await createTeamTask(orphanTask, guestName);

      // 移除 guest：其负责的任务按既有语义置空为「未指派」，是 UI 上唯一
      // 能产出未指派任务的真实路径（新建弹窗的责任人只能选团队成员）。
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

    // 团队看板：默认「全部任务」= 两张卡；被移除成员的任务显示未指派 tag。
    // 计数断言锚定列表行数（筛选条常驻提示已移除；本用例无已完成任务，
    // 行数 = 未完成任务数）。
    await page.goto(`/space/${teamSlug}/tasks`);
    const todo = page.getByTestId(TEST_IDS.kanban.spaceColumnTodo);
    const table = page.getByTestId(TEST_IDS.kanban.taskTable);
    await expect(table.locator("tbody tr")).toHaveCount(2);
    await expect(todo.getByText(ownerTask, { exact: true })).toBeVisible();
    await expect(todo.getByText(orphanTask, { exact: true })).toBeVisible();
    await expect(
      todo.getByLabel(orphanTask, { exact: true }).getByText("未指派", {
        exact: true,
      }),
    ).toBeVisible();

    // 切「未指派」：只剩被置空的那张卡，URL 写入契约参数。
    const filterBar = page.getByTestId(TEST_IDS.kanban.assigneeFilter);
    await filterBar.getByText("未指派", { exact: true }).click();
    await expect(page).toHaveURL(
      new RegExp(`/space/${teamSlug}/tasks\\?assignee=unassigned$`),
    );
    await expect(table.locator("tbody tr")).toHaveCount(1);
    await expect(todo.getByText(orphanTask, { exact: true })).toBeVisible();
    await expect(todo.getByText(ownerTask, { exact: true })).toHaveCount(0);

    // 刷新还原同一筛选视图（RSC 按 query 重新过滤）。
    await page.reload();
    await expect(table.locator("tbody tr")).toHaveCount(1);
    await expect(todo.getByText(orphanTask, { exact: true })).toBeVisible();
    await expect(todo.getByText(ownerTask, { exact: true })).toHaveCount(0);

    // 切回「全部任务」：URL 回到干净地址，两张卡都回来。
    await filterBar.getByText("全部任务", { exact: true }).click();
    await expect(page).toHaveURL(new RegExp(`/space/${teamSlug}/tasks$`));
    await expect(table.locator("tbody tr")).toHaveCount(2);
    await expect(todo.getByText(ownerTask, { exact: true })).toBeVisible();
    await expect(todo.getByText(orphanTask, { exact: true })).toBeVisible();

    // 项目 × 未指派组合：先选项目，再切未指派——assignee 切换只动自己的
    // 参数，project= 必须保留（回归：曾按 props 重建 URL 丢掉 project）。
    await page.getByTestId(TEST_IDS.kanban.taskFilterProject).click();
    await page
      .getByRole("menuitem", { name: new RegExp(`^${projectName}`) })
      .click();
    await expect(page).toHaveURL(new RegExp(`project=${workspaceProjectSlug(projectName)}`));
    await filterBar.getByText("未指派", { exact: true }).click();
    await expect(page).toHaveURL(/project=/);
    await expect(page).toHaveURL(/assignee=unassigned/);
    await filterBar.getByText("全部任务", { exact: true }).click();
    await expect(page).toHaveURL(/project=/);
    await expect(page).not.toHaveURL(/assignee=/);
  });

  test("移动端状态按钮与 done 查看更早展开可逆", async ({ page }) => {
    const username = uniqueUsername("e2e_kbm");
    const slug = defaultWorkspaceSlug(username);
    const projectName = uniqueLabel("E2E kb mobile");
    const taskTitle = uniqueLabel("E2E kb mobile task");

    await registerUser(page, username);
    await createWorkspaceProject(page, slug, projectName);
    await openWorkspaceProject(page, slug, projectName);
    await createWorkspaceTask(page, { workspaceSlug: slug, title: taskTitle });

    // 375px：看板单列堆叠，拖拽关闭，卡内状态按钮可达。
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`/space/${slug}/tasks`);

    const todo = page.getByTestId(TEST_IDS.kanban.spaceColumnTodo);
    const inProgress = page.getByTestId(TEST_IDS.kanban.spaceColumnInProgress);
    const done = page.getByTestId(TEST_IDS.kanban.spaceColumnDone);

    await expect(todo.getByText(taskTitle, { exact: true })).toBeVisible();

    // 待办 → 进行中（按钮位于卡片内，跟随 router.refresh 重渲染）。
    await todo
      .getByTestId(TEST_IDS.tasks.cardStatusButton("in_progress"))
      .click();
    await expect(
      inProgress.getByText(taskTitle, { exact: true }),
    ).toBeVisible();
    await expect(todo.getByText("暂无任务")).toBeVisible();

    // 进行中 → 已完成。
    await inProgress
      .getByTestId(TEST_IDS.tasks.cardStatusButton("done"))
      .click();
    await expect(done.getByText(taskTitle, { exact: true })).toBeVisible();
    await expect(inProgress.getByText("暂无任务")).toBeVisible();

    // 把完成时间挪到 7 天窗口外，构造「更早」块（UI 无改完成时间的入口，
    // 只能直接改 e2e 库的 updated_at；其它状态字段不动）。
    await ageCompletedTask(taskTitle, 10);
    await page.reload();

    await expect(done.getByText(taskTitle, { exact: true })).toHaveCount(0);
    // 「查看更早 N 项」为计数文案，计数是被测行为。
    const expander = done.getByRole("button", {
      name: /查看更早 1 项已完成/,
    });
    await expect(expander).toBeVisible();

    // 原地展开：更早的卡出现，链接变「收起」。
    await expander.click();
    await expect(done.getByText(taskTitle, { exact: true })).toBeVisible();
    const collapse = done.getByRole("button", {
      name: /已显示全部 1 项 · 收起/,
    });
    await expect(collapse).toBeVisible();

    // 收起：恢复近 7 天视图，链接复原（可逆）。
    await collapse.click();
    await expect(done.getByText(taskTitle, { exact: true })).toHaveCount(0);
    await expect(
      done.getByRole("button", { name: /查看更早 1 项已完成/ }),
    ).toBeVisible();
  });
});

/**
 * 把指定已完成任务的完成时间前移 N 天。
 *
 * done 列的「近 7 天」窗口按真实 `completed_at` 计算（`updated_at` 仅表示
 * 内容更新），而任何 UI 完成操作都会写入当前 `completed_at`；e2e 需要一张
 * 「7 天前完成」的卡来验证「查看更早」，因此仅在 e2e 库上做这一处窄定位
 * 更新（标题全局唯一，行数保护见 assert）。
 */
async function ageCompletedTask(title: string, days: number): Promise<void> {
  assertE2EDatabaseUrl(E2E_DATABASE_URL);

  const client = postgres(E2E_DATABASE_URL, { max: 1, onnotice: () => {} });
  try {
    const updated = await client`
      UPDATE tasks
      SET
        completed_at = now() - ${`${days} days`}::interval,
        updated_at = now() - ${`${days} days`}::interval
      WHERE title = ${title}
        AND status = 'done'
      RETURNING id
    `;
    expect(updated.length).toBe(1);
  } finally {
    await client.end({ timeout: 5 });
  }
}

/**
 * 统计带（统计即筛选）：点击已逾期 chip 写入 `?overdue=1`，看板只剩逾期卡；
 * 激活 chip 以 aria-pressed 标记，再点取消回到干净地址。日期取远过去 /
 * 远未来，不依赖真实时钟。
 */
test.describe("flow 6: 看板统计带", () => {
  test("点击已逾期 chip 即筛选：URL 契约、只剩逾期卡、aria-pressed 激活", async ({
    page,
  }) => {
    const username = uniqueUsername("e2e_kstat");
    const slug = defaultWorkspaceSlug(username);
    const projectName = uniqueLabel("E2E kb stat");
    const overdueTask = uniqueLabel("E2E kb stat overdue");
    const futureTask = uniqueLabel("E2E kb stat future");

    await registerUser(page, username);
    await createWorkspaceProject(page, slug, projectName);
    await openWorkspaceProject(page, slug, projectName);
    await createWorkspaceTask(page, { workspaceSlug: slug, title: overdueTask, dueDate: "2020-01-01" });
    await createWorkspaceTask(page, { workspaceSlug: slug, title: futureTask, dueDate: "2099-01-01" });

    await page.goto(`/space/${slug}/tasks`);

    const overdueChip = page.locator('[data-filter="overdue"]');
    await expect(overdueChip).toHaveAttribute("aria-pressed", "false");

    // 点击即筛选：URL 写入契约参数，激活态翻转。
    await overdueChip.click();
    await expect(page).toHaveURL(new RegExp(`/space/${slug}/tasks\\?overdue=1$`));
    await expect(overdueChip).toHaveAttribute("aria-pressed", "true");

    // 看板只剩逾期卡，未来到期卡被筛掉。
    const todo = page.getByTestId(TEST_IDS.kanban.spaceColumnTodo);
    await expect(todo.getByText(overdueTask, { exact: true })).toBeVisible();
    await expect(todo.getByText(futureTask, { exact: true })).toHaveCount(0);

    // 刷新还原同一筛选视图（RSC 按 query 重新过滤）。
    await page.reload();
    await expect(todo.getByText(overdueTask, { exact: true })).toBeVisible();
    await expect(todo.getByText(futureTask, { exact: true })).toHaveCount(0);

    // 再点取消：参数删除，URL 回到干净地址，两张卡都回来。
    await overdueChip.click();
    await expect(page).toHaveURL(new RegExp(`/space/${slug}/tasks$`));
    await expect(overdueChip).toHaveAttribute("aria-pressed", "false");
    await expect(todo.getByText(overdueTask, { exact: true })).toBeVisible();
    await expect(todo.getByText(futureTask, { exact: true })).toBeVisible();
  });

  test("激活已逾期视角后切换项目，统计参数保留", async ({ page }) => {
    const username = uniqueUsername("e2e_kstat2");
    const slug = defaultWorkspaceSlug(username);
    const projectName = uniqueLabel("E2E kb stat keep");
    const overdueTask = uniqueLabel("E2E kb stat keep overdue");

    await registerUser(page, username);
    await createWorkspaceProject(page, slug, projectName);
    await openWorkspaceProject(page, slug, projectName);
    await createWorkspaceTask(page, { workspaceSlug: slug, title: overdueTask, dueDate: "2020-01-01" });

    await page.goto(`/space/${slug}/tasks`);
    const overdueChip = page.locator('[data-filter="overdue"]');
    await overdueChip.click();
    await expect(page).toHaveURL(new RegExp(`/space/${slug}/tasks\\?overdue=1$`));

    // 视角内细化：切到项目 A，已逾期视角必须跟着走（URL 仍带 overdue=1，chip 仍激活）。
    // 项目筛选已由 tab 行右侧的 TaskProjectFilter 接管（DropdownMenu 菜单项）。
    await page.getByTestId(TEST_IDS.kanban.taskFilterProject).click();
    await page
      .getByRole("menuitem", { name: new RegExp(`^${projectName}`) })
      .click();

    await expect(page).toHaveURL(
      new RegExp(`project=${workspaceProjectSlug(projectName)}`),
    );
    await expect(page).toHaveURL(/overdue=1/);
    await expect(overdueChip).toHaveAttribute("aria-pressed", "true");
  });
});

/**
 * 任务页三视图（看板 / 列表 / 甘特图，TasksViewTabs + SpaceTaskTable + SpaceGantt）。
 *
 * 覆盖（对照实现计划的 Task 5）：
 * 1. 默认看板且 URL 无 view；2. tab 切列表 + ?view=list 入 URL + Tab 遍历
 * 不落入看板面板（inert）；3. ?view=list 深链接刷新首屏即列表；
 * 4. 统计 chip 导航保留 view=list（view 贯通）；
 * 5. 窗口外已完成（updatedAt > 7 天）入列表、看板 done 列（未展开）不可见；
 * 6. 团队：member 会话可见「新建任务」并经弹窗创建成功出现在列表；
 * 7. 项目筛选 URL 驱动接管：两视图常驻、列表保留 view、看板随 ?project= 过滤；
 * 8. 甘特图（plan Task 6）：tab 切换 / ?view=gantt 深链刷新 / 统计 chip 保参 /
 * 档位切换 / 回看板清参。
 */
test.describe("flow 6: 任务页三视图", () => {
  test("个人任务页：tab 切换、深链接刷新、统计保留 view、更早已完成入列表", async ({
    page,
  }) => {
    const username = uniqueUsername("e2e_kv");
    const slug = defaultWorkspaceSlug(username);
    const projectName = uniqueLabel("E2E kv project");
    const todoTask = uniqueLabel("E2E kv todo task");
    const doneTask = uniqueLabel("E2E kv done task");

    await registerUser(page, username);
    await createWorkspaceProject(page, slug, projectName);
    await openWorkspaceProject(page, slug, projectName);
    await createWorkspaceTask(page, { workspaceSlug: slug, title: doneTask });

    // 预置一张近 7 天完成的卡：卡内状态按钮仅移动端布局渲染
    // （`min-[861px]:hidden`），借 375px 视口走真实按钮路径（todo 列此刻
    // 只有这张卡，无需卡片级定位）。
    await page.setViewportSize({ width: 375, height: 812 });
    await page.goto(`/space/${slug}/tasks`);
    await expectTasksViewTabsReady(page);
    await page
      .getByTestId(TEST_IDS.kanban.spaceColumnTodo)
      .getByTestId(TEST_IDS.tasks.cardStatusButton("done"))
      .click();
    const done = page.getByTestId(TEST_IDS.kanban.spaceColumnDone);
    await expect(done.getByText(doneTask, { exact: true })).toBeVisible();

    // 回到桌面视口，补建第二张卡（后续用例不再点卡内按钮）。
    await page.setViewportSize({ width: 1280, height: 720 });
    await openWorkspaceProject(page, slug, projectName);
    await createWorkspaceTask(page, { workspaceSlug: slug, title: todoTask });

    // 1. 默认看板：面板可见，URL 无 view。
    await page.goto(`/space/${slug}/tasks`);
    await expect(page.getByTestId(TEST_IDS.kanban.viewPanelBoard)).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/space/${slug}/tasks$`));
    await expectTasksViewTabsReady(page);

    // 2. 切列表：表格可见、?view=list 入 URL；Tab 遍历不落入看板面板。
    await page.getByTestId(TEST_IDS.kanban.viewTabList).click();
    const table = page.getByTestId(TEST_IDS.kanban.taskTable);
    await expect(table).toBeVisible();
    await expect(page).toHaveURL(new RegExp(`/space/${slug}/tasks\\?view=list$`));

    await page.getByTestId(TEST_IDS.kanban.viewTabList).focus();
    const focusInside = (testid: string) =>
      page.evaluate(
        (panelTestid) =>
          !!document.activeElement?.closest(
            `[data-testid="${panelTestid}"]`,
          ),
        testid,
      );
    // tab 行右侧的筛选工具栏位于 tab 与面板之间，Tab 顺序会先穿过它；
    // 关键契约是「遍历过程不落入 inert 的看板面板」，并最终到达列表面板。
    let landedInList = false;
    for (let step = 0; step < 8 && !landedInList; step += 1) {
      await page.keyboard.press("Tab");
      expect(await focusInside(TEST_IDS.kanban.viewPanelBoard)).toBe(false);
      landedInList = await focusInside(TEST_IDS.kanban.viewPanelList);
    }
    expect(landedInList).toBe(true);

    // 3. 深链接：直开 ?view=list，刷新后首屏仍是列表。
    await page.goto(`/space/${slug}/tasks?view=list`);
    await expect(page.getByTestId(TEST_IDS.kanban.taskTable)).toBeVisible();
    await page.reload();
    await expect(page.getByTestId(TEST_IDS.kanban.taskTable)).toBeVisible();
    await expect(table.getByText(todoTask, { exact: true })).toBeVisible();

    // 4. 统计 chip 导航保留 view：URL 同时含筛选参数与 view=list。
    await page.locator('[data-filter="status:todo"]').click();
    await expect(page).toHaveURL(
      new RegExp(`/space/${slug}/tasks\\?status=todo&view=list$`),
    );
    await expect(page.getByTestId(TEST_IDS.kanban.taskTable)).toBeVisible();

    // 5. 窗口外已完成：列表可见，看板 done 列（未展开）不可见。
    await page.goto(`/space/${slug}/tasks?view=list`);
    await ageCompletedTask(doneTask, 10);
    await page.reload();
    await expect(table.getByText(doneTask, { exact: true })).toBeVisible();
    await expect(page.getByTestId(TEST_IDS.kanban.spaceColumnDone).getByText(doneTask, { exact: true })).toHaveCount(0);
    await expect(table.getByText(todoTask, { exact: true })).toBeVisible();
  });

  test("个人任务页：甘特图 tab 切换、深链接、统计 chip 保参、档位切换", async ({
    page,
  }) => {
    const username = uniqueUsername("e2e_kg");
    const slug = defaultWorkspaceSlug(username);
    const projectName = uniqueLabel("E2E kg project");
    const taskTitle = uniqueLabel("E2E kg task");

    await registerUser(page, username);
    await createWorkspaceProject(page, slug, projectName);
    await openWorkspaceProject(page, slug, projectName);
    // WHY: a far-future due date widens the gantt range so the week-scale
    // timeline overflows the scroller — without overflow scrollLeft cannot
    // change and the drag-pan assertion is vacuous.
    await createWorkspaceTask(page, { workspaceSlug: slug, title: taskTitle, dueDate: "2099-01-01" });

    // 1. 默认看板 → 切甘特 tab：?view=gantt 入 URL，甘特面板 + space-gantt 可见，
    //    任务标题出现在甘特行内（三面板常驻，标题断言锚定甘特面板）。
    await page.goto(`/space/${slug}/tasks`);
    await expect(page).toHaveURL(new RegExp(`/space/${slug}/tasks$`));
    await expectTasksViewTabsReady(page);
    const ganttTab = page.getByTestId(TEST_IDS.kanban.viewTabGantt);
    const ganttPanel = page.getByTestId(TEST_IDS.kanban.viewPanelGantt);
    const gantt = page.getByTestId(TEST_IDS.kanban.ganttPanel);
    await expect(
      page.getByTestId(TEST_IDS.kanban.viewTabBoard),
    ).toHaveAttribute("aria-selected", "true");
    await ganttTab.click();
    await expect(page).toHaveURL(new RegExp(`/space/${slug}/tasks\\?view=gantt$`));
    await expect(ganttTab).toHaveAttribute("aria-selected", "true");
    await expect(ganttPanel).toBeVisible();
    await expect(gantt).toBeVisible();
    await expect(gantt.getByText(taskTitle, { exact: true })).toBeVisible();

    // 2. 深链接：直开 ?view=gantt，刷新后首屏仍是甘特。
    await page.goto(`/space/${slug}/tasks?view=gantt`);
    await expect(ganttTab).toHaveAttribute("aria-selected", "true");
    await page.reload();
    await expect(ganttTab).toHaveAttribute("aria-selected", "true");
    await expect(gantt.getByText(taskTitle, { exact: true })).toBeVisible();

    // 3. 统计 chip 导航保留 view：URL 同时含 status=todo 与 view=gantt。
    await page.locator('[data-filter="status:todo"]').click();
    await expect(page).toHaveURL(
      new RegExp(`/space/${slug}/tasks\\?status=todo&view=gantt$`),
    );
    await expect(ganttTab).toHaveAttribute("aria-selected", "true");

    // 4. 档位切换：默认 month 激活，点 year 后 aria-pressed 跟迁，URL 不动。
    await expect(
      page.getByTestId(TEST_IDS.kanban.ganttScale("month")),
    ).toHaveAttribute("aria-pressed", "true");
    const yearScale = page.getByTestId(TEST_IDS.kanban.ganttScale("year"));
    await yearScale.click();
    await expect(yearScale).toHaveAttribute("aria-pressed", "true");
    await expect(page).toHaveURL(/view=gantt/);

    // 5. 周刻度下画布拖拽平移真实生效（行不可原生拖拽，dragstart 被抑制）。
    await page.getByTestId(TEST_IDS.kanban.ganttScale("week")).click();
    const scroller = page.getByTestId("gantt-scroll");
    const before = await scroller.evaluate((el) => el.scrollLeft);
    const box = (await scroller.boundingBox())!;
    await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(box.x + box.width / 2 - i * 20, box.y + box.height / 2, { steps: 2 });
    await page.mouse.up();
    const after = await scroller.evaluate((el) => el.scrollLeft);
    // WHY: 左拖使 scrollLeft 增大；`not.toBe` 会被 15px 的垂死手势骗过，必须钉死幅度。
    expect(after - before).toBeGreaterThanOrEqual(100);
    expect(await page.locator('[data-testid="gantt-row"]').first().getAttribute("draggable")).toBe("false");

    // 6. 回看板：view/page 参数清空（status 保留），看板 tab 重新激活。
    await page.getByTestId(TEST_IDS.kanban.viewTabBoard).click();
    await expect(page).not.toHaveURL(/view=/);
    await expect(page).not.toHaveURL(/page=/);
    await expect(page).not.toHaveURL(/size=/);
    await expect(
      page.getByTestId(TEST_IDS.kanban.viewTabBoard),
    ).toHaveAttribute("aria-selected", "true");

    // 7. 行点击导航。
    // WHY: pointerdown 提前 setPointerCapture 会把兼容 mouseup/click 重定向到滚动容器，行 <a> 的 Next-Link onClick 永远不触发。
    await page.goto(`/space/${slug}/tasks?view=gantt`);
    await expectTasksViewTabsReady(page);
    const row = gantt.locator('[data-testid="gantt-row"]', { hasText: taskTitle });
    await expect(row).toHaveCount(1);
    const rowHref = await row.getAttribute("href");
    expect(rowHref).toBeTruthy();
    await row.getByTestId("gantt-title").click();
    await expect(page).toHaveURL(rowHref!);
  });

  test("团队任务页：member 会话可见新建任务，经弹窗创建成功出现在列表", async ({
    page,
    browser,
  }) => {
    const ownerName = uniqueUsername("e2e_kvto");
    const memberName = uniqueUsername("e2e_kvtm");
    const teamName = uniqueLabel("E2E kvt team");
    const projectName = uniqueLabel("E2E kvt project");
    const taskTitle = uniqueLabel("E2E kvt task");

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

    const memberContext = await browser.newContext();
    const memberPage = await memberContext.newPage();

    try {
      // 邀请第二账号入队（member 角色，验证新建任务入口不被权限门槛挡住）。
      await registerUser(memberPage, memberName);
      await memberPage.goto("/invites");
      const uid = (
        await memberPage.getByTestId(TEST_IDS.workspaces.accountUid).innerText()
      ).trim();

      await page
        .getByTestId(TEST_IDS.workspaces.inviteUidInput)
        .fill(uid.replace(/^doing_/, ""));
      await page.getByTestId(TEST_IDS.workspaces.inviteSendButton).click();
      await expect(
        page.getByTestId(TEST_IDS.workspaces.invitePendingHeading),
      ).toContainText("1");

      await memberPage.goto("/invites");
      await memberPage.getByTestId(TEST_IDS.workspaces.inviteAcceptButton).click();
      await expect(memberPage.getByText("没有待处理的邀请。")).toBeVisible();

      // owner 建一个团队项目，保证弹窗的项目下拉有可选项。
      await page.goto(`/space/${teamSlug}/projects/new`);
      await page
        .getByTestId(TEST_IDS.projects.workspaceProjectNameInput)
        .fill(projectName);
      await page.getByTestId(TEST_IDS.projects.workspaceProjectSubmitButton).click();
      await expect(
        page.getByRole("heading", { name: projectName, level: 1 }),
      ).toBeVisible({ timeout: 30_000 });

      // member 会话进团队任务页：新建任务可见。
      await memberPage.goto(`/space/${teamSlug}/tasks`);
      const newTaskButton = memberPage.getByRole("button", {
        name: "新建任务",
        exact: true,
      });
      await expect(newTaskButton).toBeVisible();

      // 经弹窗创建任务（项目 / 责任人走默认值：唯一项目 / 自己）。
      await newTaskButton.click();
      const dialog = memberPage.getByRole("dialog");
      await expect(dialog).toBeVisible();
      // 等弹窗动效与初始值同步完成后再填写。
      await memberPage.waitForTimeout(500);
      await dialog.getByTestId(TEST_IDS.tasks.titleInput).fill(taskTitle);
      await dialog.getByTestId(TEST_IDS.tasks.createSubmitButton).click();
      await expect(dialog).toBeHidden();

      // 成功后出现在列表视图（router.refresh 已带回新数据）。
      await expectTasksViewTabsReady(memberPage);
      await memberPage.getByTestId(TEST_IDS.kanban.viewTabList).click();
      await expect(
        memberPage
          .getByTestId(TEST_IDS.kanban.taskTable)
          .getByText(taskTitle, { exact: true }),
      ).toBeVisible();
    } finally {
      await memberContext.close();
    }
  });

  test("项目筛选 URL 驱动接管：两视图常驻、列表保留 view、看板随 ?project= 过滤", async ({
    page,
  }) => {
    const username = uniqueUsername("e2e_kpf");
    const slug = defaultWorkspaceSlug(username);
    const projectName = uniqueLabel("E2E kb pf project");
    const projectTask = uniqueLabel("E2E kb pf in-project");
    const looseTask = uniqueLabel("E2E kb pf loose");

    await registerUser(page, username);
    await createWorkspaceProject(page, slug, projectName);
    await openWorkspaceProject(page, slug, projectName);
    await createWorkspaceTask(page, { workspaceSlug: slug, title: projectTask });
    // 散任务（无项目）作为对照组：项目筛选激活时必须被筛掉。
    await page.goto(`/space/${slug}/tasks`);
    await createWorkspaceTask(page, { workspaceSlug: slug, title: looseTask });

    // 列表视图选项目：URL 写 project= 且 view=list 保留，行只剩项目内任务。
    await page.goto(`/space/${slug}/tasks?view=list`);
    const listTable = page.getByTestId(TEST_IDS.kanban.taskTable);
    await expect(listTable.locator("tbody tr")).toHaveCount(2);
    const projectSlug = workspaceProjectSlug(projectName);
    await page.getByTestId("task-filter-entry").click();
    await page.getByTestId(TEST_IDS.kanban.taskFilterProject).click();
    await page
      .getByTestId(`task-filter-project-option-${projectSlug}`)
      .click();
    await expect(page).toHaveURL(new RegExp(`project=${projectSlug}`));
    await expect(page).toHaveURL(/view=list/);
    await expect(page.getByTestId("task-filter-chip-project")).toContainText(
      projectName,
    );
    await expect(listTable.locator("tbody tr")).toHaveCount(1);
    await expect(
      listTable.getByRole("link", { name: projectTask, exact: true }),
    ).toBeVisible();
    await expect(
      listTable.getByRole("link", { name: looseTask, exact: true }),
    ).toHaveCount(0);

    // 刷新还原同一服务端筛选（深链语义不变）。
    await page.reload();
    await expect(listTable.locator("tbody tr")).toHaveCount(1);
    await expectTasksViewTabsReady(page);

    // 切看板：项目筛选仍在，看板列只剩项目内任务卡（URL 未被 tab 切换改动）。
    await page.getByTestId(TEST_IDS.kanban.viewTabBoard).click();
    await expect(page).toHaveURL(/project=/);
    const todo = page.getByTestId(TEST_IDS.kanban.spaceColumnTodo);
    await expect(todo.getByText(projectTask, { exact: true })).toBeVisible();
    await expect(todo.getByText(looseTask, { exact: true })).toHaveCount(0);
    await expect(
      page.getByTestId(TEST_IDS.kanban.taskFilterProject),
    ).toBeVisible();

    // 选「全部」：project= 删除，两视图数据恢复全量。
    await page.getByTestId(TEST_IDS.kanban.taskFilterProject).click();
    await page
      .getByRole("menuitem", { name: /^全部/ })
      .click();
    await expect(page).not.toHaveURL(/project=/);
    await expect(todo.getByText(looseTask, { exact: true })).toBeVisible();
  });

  test("列表分页：默认 10 条、可切每页条数，详情「返回任务」回到同一页", async ({
    page,
  }) => {
    const username = uniqueUsername("e2e_pg6");
    const slug = defaultWorkspaceSlug(username);
    const titles = Array.from({ length: 12 }, (_, index) =>
      uniqueLabel(`E2E pg task ${index + 1}`),
    );

    await registerUser(page, username);
    // 12 条用 SQL 预置：逐条走 UI 建任务太慢，分页只关心行数与页码。
    await seedWorkspaceTasks(username, titles);

    await page.goto(`/space/${slug}/tasks?view=list`);
    const table = page.getByTestId(TEST_IDS.kanban.taskTable);
    await expect(table.locator("tbody tr")).toHaveCount(10);
    await expect(page.getByTestId(TEST_IDS.kanban.taskPageInfo)).toContainText(
      "第 1 / 2 页",
    );
    await expect(page.getByTestId(TEST_IDS.kanban.taskPageInfo)).toContainText(
      "共 12 个任务",
    );

    // 下一页：剩余 2 行，上一页可用、下一页禁用。
    await page.getByTestId(TEST_IDS.kanban.taskPageNext).click();
    await expect(table.locator("tbody tr")).toHaveCount(2);
    await expect(page.getByTestId(TEST_IDS.kanban.taskPagePrev)).toBeEnabled();
    await expect(page.getByTestId(TEST_IDS.kanban.taskPageNext)).toBeDisabled();

    // 任务模块来源：顶部面包屑的「任务」层级带回列表同一页。
    await table.locator("tbody tr td:nth-child(2) a").first().click();
    const breadcrumb = page.getByRole("navigation", { name: "面包屑" });
    const backToTasks = breadcrumb.getByRole("link", { name: "任务" });
    await expect(backToTasks).toBeVisible();
    await expect(page).toHaveURL(/from=tasks&view=list&page=2$/);

    await backToTasks.click();
    await expect(page).toHaveURL(new RegExp(`/space/${slug}/tasks\\?view=list&page=2$`));
    await expect(page.getByTestId(TEST_IDS.kanban.taskTable).locator("tbody tr")).toHaveCount(2);

    // 每页 20 条：12 条一页装下，分页行保留（否则无法切回 10 条/页）。
    await page.getByTestId(TEST_IDS.kanban.taskPageSize).click();
    await page.getByTestId("task-list-page-size-20").click();
    await expect(
      page.getByTestId(TEST_IDS.kanban.taskTable).locator("tbody tr"),
    ).toHaveCount(12);
    await expect(page.getByTestId(TEST_IDS.kanban.taskPageInfo)).toContainText(
      "第 1 / 1 页",
    );
  });
});

/**
 * 给指定账号的默认工作空间预置 N 条任务（无项目、无截止日期）。
 *
 * 分页夹具需要 10 条以上数据，逐条走 UI 建任务太慢；仅在 e2e 库上按
 * `created_by_id` 写入（标题唯一，行数保护见 count 断言）。
 */
async function seedWorkspaceTasks(
  username: string,
  titles: string[],
): Promise<void> {
  assertE2EDatabaseUrl(E2E_DATABASE_URL);

  const client = postgres(E2E_DATABASE_URL, { max: 1, onnotice: () => {} });
  try {
    const users = await client`SELECT id, default_workspace_id FROM users WHERE username = ${username}`;
    expect(users.length).toBe(1);
    const userId = users[0]!.id as string;
    const workspaceId = users[0]!.default_workspace_id as string;

    for (const title of titles) {
      await client`
        INSERT INTO tasks (workspace_id, title, created_by_id, assignee_id)
        VALUES (${workspaceId}, ${title}, ${userId}, ${userId})
      `;
    }
  } finally {
    await client.end({ timeout: 5 });
  }
}
