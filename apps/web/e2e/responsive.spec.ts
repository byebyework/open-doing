import { expect, test, type Page } from "@playwright/test";

import { TEST_IDS } from "./utils/testids";
import {
  E2E_PASSWORD,
  createPersonalProject,
  createPersonalTask,
  openPersonalProject,
  openPersonalTask,
  registerUser,
  uniqueLabel,
  uniqueUsername,
} from "./utils/flows";

/**
 * 375px 响应式断言（Track X X-3 / Task 4）。
 *
 * 目标：全部已实现页面在 375×667 下 `document.documentElement.scrollWidth
 * <= window.innerWidth`，即页面本身不横向溢出。
 *
 * 豁免清单（均为仓库既有的「卡内横滚」模式：`min-w-0 overflow-x-auto`
 * 包裹宽于容器的表格，表格在卡片内横向滚动，页面本身不横向溢出）：
 *
 * - `/space/{spaceRef}/tasks?view=list`（个人 / 团队任务模块列表视图）：一张
 *   `SpaceTaskTable`（`min-w-[920px]` 表格 + overflow-x-auto）；
 * - `/space/[teamSlug]/settings`：一张 `MemberList` 成员表（同模式包裹）。
 *
 * 项目页已收敛为概览（任务列表 / 看板在任务模块），其 375px 覆盖相应改为
 * 项目概览页本体 + 任务模块的看板 / 列表两个视图。
 *
 * v1.1 的 `/space/personal/dashboard` 改为统计卡 +「今天」任务列表，
 * 不再有表格，因此不再需要豁免。
 *
 * 除断言页面不溢出外，豁免路由还断言容器确实存在且可横向滚动——
 * 避免容器被误删后「恰好没有内容溢出」而让豁免悄悄过期。
 */

/** 卡内横滚豁免：容器选择器 + 该路由上应有的数量 + 理由。 */
interface InCardScrollExemption {
  /** 仓库既有模式：`min-w-0 overflow-x-auto` 的包裹层。 */
  container: string;
  /** 该路由上应有的包裹层数量。 */
  count: number;
  /** 豁免理由（与上方清单一致）。 */
  reason: string;
}

/** `/space/{spaceRef}/tasks?view=list`：一张卡内横滚表格。 */
const SPACE_TASK_TABLE: InCardScrollExemption = {
  // 甘特面板也常驻挂载且自带横向滚动器；这里只校验当前列表面板的表格。
  container: '[data-testid="tasks-view-panel-list"] div.overflow-x-auto',
  count: 1,
  reason:
    "SpaceTaskTable 在卡片内横向滚动（min-w-[920px]/[1040px] 表格 + overflow-x-auto），页面不横向溢出",
};

/** `/space/[teamSlug]/settings`：成员表（同一卡内横滚模式）。 */
const TEAM_SETTINGS_MEMBERS: InCardScrollExemption = {
  container: "div.overflow-x-auto",
  count: 1,
  reason:
    "MemberList 成员表在卡片内横向滚动（overflow-x-auto 包裹），页面不横向溢出",
};

/** 越界元素快照（仅用于失败信息，便于定位具体元素）。 */
interface OverflowOffender {
  tag: string;
  className: string;
  text: string;
  left: number;
  right: number;
}

/**
 * 测量当前视口的横向溢出。
 *
 * 只取有实际尺寸的元素；`left < -1` 同时覆盖向左越界（负边距 / 位移）。
 */
async function measureHorizontalOverflow(page: Page): Promise<{
  scrollWidth: number;
  innerWidth: number;
  offenders: OverflowOffender[];
}> {
  return page.evaluate(() => {
    const root = document.documentElement;
    const offenders: OverflowOffender[] = Array.from(
      document.querySelectorAll<HTMLElement>("body *"),
    )
      .map((element) => ({ element, rect: element.getBoundingClientRect() }))
      .filter(
        ({ rect }) =>
          rect.width > 0 &&
          (rect.right > window.innerWidth + 1 || rect.left < -1),
      )
      .slice(0, 8)
      .map(({ element, rect }) => ({
        tag: element.tagName.toLowerCase(),
        className:
          typeof element.className === "string"
            ? element.className.slice(0, 120)
            : "",
        text: (element.textContent ?? "").trim().slice(0, 40),
        left: Math.round(rect.left),
        right: Math.round(rect.right),
      }));

    return {
      scrollWidth: root.scrollWidth,
      innerWidth: window.innerWidth,
      offenders,
    };
  });
}

/**
 * 断言页面在 375px 下不横向溢出，并校验豁免的卡内横滚容器仍然成立。
 *
 * 容器必须同时满足：数量符合预期、`overflow-x` 为 auto/scroll、内容确实
 * 宽于容器（说明豁免仍被真实使用，而不是无人使用的死代码）。
 */
async function assertNoPageOverflow(
  page: Page,
  label: string,
  exemptions: InCardScrollExemption[] = [],
): Promise<void> {
  // 等字体加载完成：字体替换会改变文本宽度，避免测量到中间态。
  await page.evaluate(() => document.fonts.ready);
  // 等两个渲染帧，让 antd 客户端组件（Badge / Segmented 等）完成布局。
  await page.evaluate(
    () =>
      new Promise<void>((resolve) => {
        requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
      }),
  );

  for (const exemption of exemptions) {
    const containers = page.locator(exemption.container);
    await expect(
      containers,
      `${label}：豁免容器 ${exemption.container} 数量应为 ${exemption.count}（${exemption.reason}）`,
    ).toHaveCount(exemption.count);

    const scrollState = await containers.first().evaluate((element) => ({
      scrollWidth: element.scrollWidth,
      clientWidth: element.clientWidth,
      overflowX: getComputedStyle(element).overflowX,
    }));

    expect(
      scrollState.overflowX,
      `${label}：豁免容器必须是横向滚动容器（${exemption.reason}）`,
    ).toMatch(/auto|scroll/);
    expect(
      scrollState.scrollWidth,
      `${label}：豁免容器内的表格应宽于容器（${exemption.reason}）`,
    ).toBeGreaterThan(scrollState.clientWidth);
  }

  const { scrollWidth, innerWidth, offenders } =
    await measureHorizontalOverflow(page);

  expect(
    scrollWidth,
    `${label} 在 375px 下横向溢出：scrollWidth=${scrollWidth} > innerWidth=${innerWidth}；越界元素=${JSON.stringify(
      offenders,
    )}`,
  ).toBeLessThanOrEqual(innerWidth);
}

/** 账号 A（主账号：个人项目 / 团队 / 任务 / 邀请的载体）。 */
const ACCOUNT_A = {
  username: uniqueUsername("e2e_rsp_a"),
  password: E2E_PASSWORD,
};

/** 账号 B：作为邀请对手方，让 A 的邀请页与设置页都有真实内容。 */
const ACCOUNT_B = {
  username: uniqueUsername("e2e_rsp_b"),
  password: E2E_PASSWORD,
};

/** 共享账号下的数据快照：beforeAll 通过真实 UI 创建，供各路由断言复用。 */
const data = {
  personalProjectName: uniqueLabel("E2E responsive personal"),
  personalTaskTitle: uniqueLabel("E2E responsive personal task"),
  teamName: uniqueLabel("E2E responsive team"),
  teamProjectName: uniqueLabel("E2E responsive team project"),
  teamTaskTitle: uniqueLabel("E2E responsive team task"),
  personalProjectPath: "",
  personalTaskPath: "",
  teamPath: "",
  teamProjectPath: "",
  teamTaskPath: "",
};

/** 用共享账号 A 登录（每个用例独立 context，状态不会串联）。 */
async function loginSharedAccount(page: Page): Promise<void> {
  await page.goto("/login");
  await page.getByTestId(TEST_IDS.auth.usernameInput).fill(ACCOUNT_A.username);
  await page.getByTestId(TEST_IDS.auth.passwordInput).fill(ACCOUNT_A.password);
  await page.getByTestId(TEST_IDS.auth.submitButton).click();
  await expect(page).toHaveURL(/\/space\/personal\/dashboard$/, {
    timeout: 30_000,
  });
}

/** 从当前地址取路径片段（避免把 origin 带进跳转）。 */
function pathOf(page: Page): string {
  return new URL(page.url()).pathname;
}

/**
 * 通过注册 UI 建两个账号，并用真实页面把响应式用例需要的数据全部建好：
 *
 * - A：个人项目 + 个人任务、团队 + 团队项目 + 团队任务、向 B 发出 1 条邀请；
 * - B：创建团队并向 A 发出 1 条邀请（让 A 的 `/invites` 有待处理卡片）。
 *
 * 不使用数据库直写，保证断言覆盖的是真实渲染路径。
 */
test.describe("375px 无横向溢出", () => {
  test.use({ viewport: { width: 375, height: 667 } });

  test.describe("未登录", () => {
    test("375px 无横向溢出：/login", async ({ page }) => {
      await page.goto("/login");
      await expect(page.getByRole("heading", { name: "欢迎回来" })).toBeVisible();
      await assertNoPageOverflow(page, "/login");
    });

    test("375px 无横向溢出：/register", async ({ page }) => {
      await page.goto("/register");
      await expect(page.getByRole("heading", { name: "创建账号" })).toBeVisible();
      await assertNoPageOverflow(page, "/register");
    });

    test("375px 无横向溢出：/invites（未登录重定向到 /login）", async ({
      page,
    }) => {
      await page.goto("/invites");
      await expect(page).toHaveURL(/\/login$/);
      await expect(page.getByRole("heading", { name: "欢迎回来" })).toBeVisible();
      await assertNoPageOverflow(page, "/invites（未登录）");
    });

    test("375px 无横向溢出：404 未命中路由", async ({ page }) => {
      const response = await page.goto("/this-route-does-not-exist");
      expect(response?.status()).toBe(404);
      await expect(page.getByText("抱歉，你访问的页面不存在。")).toBeVisible();
      await assertNoPageOverflow(page, "404");
    });
  });

  test.describe("已登录", () => {
    test.beforeAll(async ({ browser }) => {
      test.setTimeout(240_000);

      // 数据准备走桌面视口：团队设置页等桌面信息密度更高；响应式断言本身
      // 仍由外层 `test.use` 固定为 375px。
      const desktopViewport = { width: 1280, height: 720 };

      const contextA = await browser.newContext({
        viewport: desktopViewport,
      });
      const pageA = await contextA.newPage();

      try {
        // A：注册 → 个人项目 + 个人任务。
        await registerUser(pageA, ACCOUNT_A.username, ACCOUNT_A.password);

        await createPersonalProject(pageA, data.personalProjectName);
        await openPersonalProject(pageA, data.personalProjectName);
        data.personalProjectPath = pathOf(pageA);
        expect(data.personalProjectPath).toMatch(
          /\/space\/personal\/projects\/[^/]+$/,
        );

        await createPersonalTask(pageA, { title: data.personalTaskTitle });
        await openPersonalTask(pageA, data.personalTaskTitle);
        data.personalTaskPath = pathOf(pageA);
        // 列表行按 task-origin 契约带 ?from=tasks&view=…（允许尾部查询串）。
        expect(data.personalTaskPath).toMatch(
          /\/space\/personal\/tasks\/[0-9a-f-]+(\?.*)?$/,
        );

        // A：团队 → 团队项目 → 团队任务。
        await pageA.goto("/teams/new");
        await pageA.getByTestId(TEST_IDS.teams.teamNameInput).fill(data.teamName);
        await pageA.getByTestId(TEST_IDS.teams.createTeamButton).click();
        await expect(pageA).toHaveURL(/\/space\/[^/]+\/settings$/, {
          timeout: 30_000,
        });
        const teamSlug = decodeURIComponent(pathOf(pageA).split("/")[2] ?? "");
        expect(teamSlug).not.toBe("");
        data.teamPath = `/space/${encodeURIComponent(teamSlug)}`;

        await pageA.goto(`${data.teamPath}/projects/new`);
        await pageA.getByTestId(TEST_IDS.projects.teamProjectNameInput).fill(data.teamProjectName);
        await pageA.getByTestId(TEST_IDS.projects.teamProjectSubmitButton).click();
        // 只等 URL 会误判：点击前地址已经是 `/projects/new`，同样匹配
        // `/projects/[slug]`。必须等新项目页的标题出现，再记录真实路径。
        await expect(
          pageA.getByRole("heading", {
            name: data.teamProjectName,
            level: 1,
          }),
        ).toBeVisible({ timeout: 30_000 });
        data.teamProjectPath = pathOf(pageA);
        expect(data.teamProjectPath).not.toMatch(/\/projects\/new$/);

        await pageA.getByTestId(TEST_IDS.tasks.newTaskButton).click();
        const teamTaskDialog = pageA.getByRole("dialog");
        await expect(teamTaskDialog).toBeVisible();
        await pageA.waitForTimeout(500);
        await teamTaskDialog.getByTestId(TEST_IDS.tasks.titleInput).fill(data.teamTaskTitle);
        await teamTaskDialog.getByTestId(TEST_IDS.tasks.createSubmitButton).click();
        await expect(teamTaskDialog).toBeHidden();

        // 项目页已收敛为概览（不渲染任务列表）：到团队任务模块「列表」视图
        // 点任务链接。
        await pageA.goto(`${data.teamPath}/tasks?view=list`);
        await pageA
          .getByTestId(TEST_IDS.kanban.taskTable)
          .getByRole("link", { name: data.teamTaskTitle, exact: true })
          .click();
        await expect(pageA).toHaveURL(
          /\/space\/[^/]+\/projects\/[^/]+\/tasks\/[0-9a-f-]+(\?.*)?$/,
        );
        data.teamTaskPath = pathOf(pageA);
      } finally {
        await contextA.close();
      }

      const contextB = await browser.newContext({
        viewport: desktopViewport,
      });
      const pageB = await contextB.newPage();

      try {
        // B：注册后先读自己的 UID（用于 A 的邀请）。
        await registerUser(pageB, ACCOUNT_B.username, ACCOUNT_B.password);
        await pageB.goto("/invites");
        const uidB = (
          await pageB.getByTestId(TEST_IDS.teams.accountUid).innerText()
        ).trim();
        expect(uidB).toMatch(/^doing_[a-z0-9]+$/);

        // A 向 B 发出邀请：让 A 的团队设置页渲染「已发出 · 待处理」行。
        const contextA2 = await browser.newContext({
          viewport: desktopViewport,
        });
        const pageA2 = await contextA2.newPage();
        try {
          await loginSharedAccount(pageA2);
          await pageA2.goto(`${data.teamPath}/settings`);
          await pageA2
            .getByTestId(TEST_IDS.teams.inviteUidInput)
            .fill(uidB.replace(/^doing_/, ""));
          await pageA2.getByTestId(TEST_IDS.teams.inviteSendButton).click();
          await expect(
            pageA2.getByTestId(TEST_IDS.teams.invitePendingHeading),
          ).toContainText("1");
        } finally {
          await contextA2.close();
        }

        // B 建团队并邀请 A：让 A 的 /invites 有待处理卡片。
        await pageB.goto("/teams/new");
        await pageB.getByTestId(TEST_IDS.teams.teamNameInput).fill(uniqueLabel("E2E inviter team"));
        await pageB.getByTestId(TEST_IDS.teams.createTeamButton).click();
        await expect(pageB).toHaveURL(/\/space\/[^/]+\/settings$/, {
          timeout: 30_000,
        });

        // A 的 UID 从 A 自己的邀请页读取（只读 UI，不查库）。
        const contextA3 = await browser.newContext({
          viewport: desktopViewport,
        });
        const pageA3 = await contextA3.newPage();
        let uidA = "";
        try {
          await loginSharedAccount(pageA3);
          await pageA3.goto("/invites");
          uidA = (
            await pageA3.getByTestId(TEST_IDS.teams.accountUid).innerText()
          ).trim();
        } finally {
          await contextA3.close();
        }
        expect(uidA).toMatch(/^doing_[a-z0-9]+$/);

        await pageB.getByTestId(TEST_IDS.teams.inviteUidInput).fill(uidA.replace(/^doing_/, ""));
        await pageB.getByTestId(TEST_IDS.teams.inviteSendButton).click();
        await expect(
          pageB.getByTestId(TEST_IDS.teams.invitePendingHeading),
        ).toContainText("1");
      } finally {
        await contextB.close();
      }
    });

    /**
     * 已登录路由清单。
     *
     * `path` 用函数形式在用例执行时读取 beforeAll 写入的 slug / id，
     * 测试名保持稳定的路由模板，失败时能直接对应到路由。
     */
    const routes: {
      name: string;
      path: () => string;
      exemptions?: InCardScrollExemption[];
    }[] = [
      {
        name: "/space/personal/dashboard",
        path: () => "/space/personal/dashboard",
      },
      {
        name: "/space/personal/projects/[projectSlug]（概览）",
        path: () => data.personalProjectPath,
      },
      {
        name: "/space/personal/tasks?view=list（列表）",
        path: () => "/space/personal/tasks?view=list",
        exemptions: [SPACE_TASK_TABLE],
      },
      {
        name: "/space/personal/tasks（看板）",
        path: () => "/space/personal/tasks",
      },
      {
        name: "/space/personal/tasks/[taskId]",
        path: () => data.personalTaskPath,
      },
      {
        name: "/invites",
        path: () => "/invites",
      },
      {
        name: "/teams/new",
        path: () => "/teams/new",
      },
      {
        name: "/space/[teamSlug]/dashboard（团队 Dashboard）",
        path: () => `${data.teamPath}/dashboard`,
      },
      {
        name: "/space/[teamSlug]/settings",
        path: () => `${data.teamPath}/settings`,
        exemptions: [TEAM_SETTINGS_MEMBERS],
      },
      {
        name: "/space/[teamSlug]/projects/new",
        path: () => `${data.teamPath}/projects/new`,
      },
      {
        name: "/space/[teamSlug]/projects/[projectSlug]（概览）",
        path: () => data.teamProjectPath,
      },
      {
        name: "/space/[teamSlug]/tasks?view=list（列表）",
        path: () => `${data.teamPath}/tasks?view=list`,
        exemptions: [SPACE_TASK_TABLE],
      },
      {
        name: "/space/[teamSlug]/tasks（看板）",
        path: () => `${data.teamPath}/tasks`,
      },
      {
        name: "/space/[teamSlug]/projects/[projectSlug]/tasks/[taskId]",
        path: () => data.teamTaskPath,
      },
    ];

    // 每个已登录路由的关键内容：等内容出现再测量，避免测到 RSC 流式渲染
    // 的中间态（骨架还没有内容，宽度自然不溢出，等于白测）。
    const readyByRoute: Record<string, (page: Page) => Promise<void>> = {
      "/space/personal/dashboard": async (page) => {
        await expect(
          page.getByRole("heading", { name: "仪表盘", level: 1 }),
        ).toBeVisible();
        // 统计卡与「今天」列表都是 v1.1 新 Dashboard 的骨架。
        await expect(page.getByText("本周已完成", { exact: true })).toBeVisible();
        await expect(
          page.getByRole("heading", { name: /^今天 · / }),
        ).toBeVisible();
      },
      "/space/personal/projects/[projectSlug]（概览）": async (page) => {
        await expect(
          page.getByRole("heading", {
            name: data.personalProjectName,
            level: 1,
          }),
        ).toBeVisible();
      },
      "/space/personal/tasks?view=list（列表）": async (page) => {
        const table = page.getByTestId(TEST_IDS.kanban.taskTable);
        await expect(table).toBeVisible();
        await expect(
          table.getByRole("link", {
            name: data.personalTaskTitle,
            exact: true,
          }),
        ).toBeVisible();
      },
      "/space/personal/tasks（看板）": async (page) => {
        await expect(
          page.getByTestId(TEST_IDS.kanban.spaceColumnTodo),
        ).toBeVisible();
        // 双视图后看板卡片与列表行同屏（非激活面板常驻）：锚定看板面板。
        await expect(
          page
            .getByTestId(TEST_IDS.kanban.viewPanelBoard)
            .getByText(data.personalTaskTitle, { exact: true }),
        ).toBeVisible();
      },
      "/space/personal/tasks/[taskId]": async (page) => {
        await expect(
          page.getByRole("heading", {
            name: data.personalTaskTitle,
            level: 1,
          }),
        ).toBeVisible();
      },
      "/invites": async (page) => {
        await expect(
          page.getByRole("heading", { name: "待处理邀请", level: 1 }),
        ).toBeVisible();
        // A 收到 B 的邀请：待处理卡片（含接受 / 拒绝按钮）必须真实渲染。
        await expect(page.getByText("待处理（1）")).toBeVisible();
        await expect(
          page.getByTestId(TEST_IDS.teams.inviteAcceptButton),
        ).toBeVisible();
      },
      "/teams/new": async (page) => {
        await expect(
          page.getByRole("heading", { name: "创建团队", level: 1 }),
        ).toBeVisible();
      },
      "/space/[teamSlug]/dashboard（团队 Dashboard）": async (page) => {
        await expect(
          page.getByRole("heading", { name: "仪表盘", level: 1 }),
        ).toBeVisible();
        await expect(
          page.getByRole("heading", { name: "项目健康度", level: 2 }),
        ).toBeVisible();
        await expect(
          page.getByRole("heading", { name: "重要节点", level: 2 }),
        ).toBeVisible();
        await expect(
          page.getByRole("heading", { name: "成员负载", level: 2 }),
        ).toBeVisible();
      },
      "/space/[teamSlug]/settings": async (page) => {
        await expect(
          page.getByRole("heading", { name: "团队管理", level: 1 }),
        ).toBeVisible();
        // 成员表 + 已发出邀请行：375px 下最容易溢出的两处长内容。
        await expect(page.getByText(`成员（1）`)).toBeVisible();
        await expect(page.getByText("已发出 · 待处理（1）")).toBeVisible();
      },
      "/space/[teamSlug]/projects/new": async (page) => {
        await expect(
          page.getByRole("heading", { name: "新建项目", level: 1 }),
        ).toBeVisible();
      },
      "/space/[teamSlug]/projects/[projectSlug]（概览）": async (page) => {
        await expect(
          page.getByRole("heading", {
            name: data.teamProjectName,
            level: 1,
          }),
        ).toBeVisible();
      },
      "/space/[teamSlug]/tasks?view=list（列表）": async (page) => {
        const table = page.getByTestId(TEST_IDS.kanban.taskTable);
        await expect(table).toBeVisible();
        await expect(
          table.getByRole("link", { name: data.teamTaskTitle, exact: true }),
        ).toBeVisible();
      },
      "/space/[teamSlug]/tasks（看板）": async (page) => {
        await expect(
          page.getByTestId(TEST_IDS.kanban.spaceColumnTodo),
        ).toBeVisible();
        // 双视图后看板卡片与列表行同屏（非激活面板常驻）：锚定看板面板。
        await expect(
          page
            .getByTestId(TEST_IDS.kanban.viewPanelBoard)
            .getByText(data.teamTaskTitle, { exact: true }),
        ).toBeVisible();
      },
      "/space/[teamSlug]/projects/[projectSlug]/tasks/[taskId]": async (
        page,
      ) => {
        await expect(
          page.getByRole("heading", { name: data.teamTaskTitle, level: 1 }),
        ).toBeVisible();
      },
    };

    for (const route of routes) {
      test(`375px 无横向溢出：${route.name}`, async ({ page }) => {
        await loginSharedAccount(page);
        await page.goto(route.path());
        await readyByRoute[route.name](page);
        await assertNoPageOverflow(page, route.name, route.exemptions ?? []);
      });
    }

    /**
     * 团队 Calendar 的 P4 滚动修复响应式守卫。
     *
     * 375px 下 7 列月网格（内容 min-w-[560px]）必须在卡内横向滚动且
     * 「最后一列始终可到达」，同时页面本身不横向溢出。断言保持容忍：
     * 仅当 `scrollWidth > clientWidth`（确有溢出）时才校验滚动行为，
     * 避免后续样式调整让窄视口不再溢出时用例反而失败。
     */
    test("375px 无横向溢出：/space/[teamSlug]/calendar（月网格卡内横滚）", async ({
      page,
    }) => {
      await loginSharedAccount(page);
      await page.goto(`${data.teamPath}/calendar`);
      await expect(
        page.getByRole("heading", { name: "日历", level: 1 }),
      ).toBeVisible();
      const grid = page.getByTestId(TEST_IDS.calendar.gridScroll);
      await expect(grid).toBeVisible();
      await assertNoPageOverflow(page, "/space/[teamSlug]/calendar");

      const { scrollWidth, clientWidth } = await grid.evaluate((element) => ({
        scrollWidth: element.scrollWidth,
        clientWidth: element.clientWidth,
      }));
      if (scrollWidth <= clientWidth) return;

      // 确有溢出：右缘滚动阴影提示可滚；滚到最右能到达最后一列，阴影消失。
      await expect(page.getByTestId(TEST_IDS.calendar.scrollShadow)).toBeVisible();
      await grid.evaluate((element) => {
        element.scrollLeft = element.scrollWidth;
      });
      const { scrollLeft, maxScrollLeft } = await grid.evaluate((element) => ({
        scrollLeft: element.scrollLeft,
        maxScrollLeft: element.scrollWidth - element.clientWidth,
      }));
      expect(
        scrollLeft,
        "375px 下月网格滚到最右应能到达最后一列",
      ).toBeGreaterThanOrEqual(maxScrollLeft - 1);
      await expect(page.getByTestId(TEST_IDS.calendar.scrollShadow)).toBeHidden();
    });
  });
});

test.describe("auth workspace layout", () => {
  test("keeps registration field rows aligned, including after validation errors", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 1000 });
    await page.goto("/register");
    await expect(page.getByTestId("auth-submit-button")).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(550);

    const tops = async () =>
      page.evaluate(() => {
        const top = (selector: string) => {
          const element = document.querySelector<HTMLElement>(selector);
          if (!element) throw new Error(`Missing ${selector}`);
          return element.getBoundingClientRect().top;
        };
        return {
          username: top("#register-username"),
          nickname: top("#register-nickname"),
          password: top("#register-password"),
          phone: top("#register-phone"),
          confirm: top("#register-confirm-password"),
          gender: top("[data-auth-gender-control]"),
          email: top("#register-email"),
          code: top("#register-registration-code"),
        };
      });

    const initial = await tops();
    expect(Math.abs(initial.username - initial.nickname)).toBeLessThanOrEqual(1);
    expect(Math.abs(initial.password - initial.phone)).toBeLessThanOrEqual(1);
    expect(Math.abs(initial.confirm - initial.gender)).toBeLessThanOrEqual(1);
    expect(Math.abs(initial.email - initial.code)).toBeLessThanOrEqual(1);
    expect(initial.password).toBeGreaterThan(initial.username + 60);
    expect(initial.confirm).toBeGreaterThan(initial.password + 60);
    expect(initial.email).toBeGreaterThan(initial.confirm + 60);

    await page.getByTestId("auth-submit-button").click();
    await expect(page.locator("#register-username-error")).toBeVisible();
    await page.waitForTimeout(550);
    const withErrors = await tops();
    expect(Math.abs(withErrors.password - withErrors.phone)).toBeLessThanOrEqual(1);

    const usernameError = await page.locator("#register-username-error").boundingBox();
    const passwordLabel = await page.locator('label[for="register-password"]').boundingBox();
    expect(usernameError).not.toBeNull();
    expect(passwordLabel).not.toBeNull();
    if (usernameError && passwordLabel) {
      expect(usernameError.y + usernameError.height).toBeLessThanOrEqual(
        passwordLabel.y + 1,
      );
    }
  });

  test("keeps registration helper and counter text above WCAG AA contrast", async ({
    page,
  }) => {
    await page.goto("/register");
    await expect(page.locator("#register-username-extra")).toBeVisible();

    const contrasts = await page.evaluate(() => {
      const parse = (value: string) =>
        value.match(/[\d.]+/g)?.slice(0, 3).map(Number) ?? [0, 0, 0];
      const luminance = (rgb: number[]) => {
        const channels = rgb.map((channel) => {
          const normalized = channel / 255;
          return normalized <= 0.04045
            ? normalized / 12.92
            : ((normalized + 0.055) / 1.055) ** 2.4;
        });
        return 0.2126 * channels[0] + 0.7152 * channels[1] + 0.0722 * channels[2];
      };
      const selectors = [
        "#register-username-extra",
        '[data-auth-field="username"] .tabular-nums',
        '[data-auth-field="nickname"] .tabular-nums',
        '[data-auth-column="profile"] h2 span:last-child',
      ];
      return selectors.map((selector) => {
        const element = document.querySelector<HTMLElement>(selector);
        if (!element) throw new Error(`Missing ${selector}`);
        const color = getComputedStyle(element).color;
        // The panel is 84% white over the pale page; white is the conservative
        // brightest backdrop for judging dark-text contrast.
        const ratio = (1.05) / (luminance(parse(color)) + 0.05);
        return { selector, color, ratio };
      });
    });

    for (const result of contrasts) {
      expect(result.ratio, `${result.selector}: ${result.color}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  test("has no horizontal overflow and keeps submit reachable at every auth breakpoint", async ({
    page,
  }) => {
    for (const width of [1440, 1024, 768, 390, 320]) {
      await page.setViewportSize({ width, height: 800 });
      for (const route of ["/login", "/register"]) {
        await page.goto(route);
        await expect(page.getByTestId("auth-submit-button")).toBeVisible();
        await page.evaluate(() => document.fonts.ready);
        const overflow = await measureHorizontalOverflow(page);
        expect(
          overflow.scrollWidth,
          `${route} at ${width}px overflowed: ${JSON.stringify(overflow.offenders)}`,
        ).toBeLessThanOrEqual(overflow.innerWidth);

        const submit = page.getByTestId("auth-submit-button");
        await submit.scrollIntoViewIfNeeded();
        await expect(submit).toBeVisible();
        await expect(submit).toBeEnabled();
      }
    }

    await page.setViewportSize({ width: 390, height: 800 });
    await page.goto("/register");
    const columns = await page.evaluate(() => {
      const account = document.querySelector<HTMLElement>('[data-auth-column="account"]');
      const profile = document.querySelector<HTMLElement>('[data-auth-column="profile"]');
      const grid = document.querySelector<HTMLElement>("[data-auth-register-grid]");
      if (!account || !profile || !grid) throw new Error("Missing register columns");
      const accountRect = account.getBoundingClientRect();
      const profileRect = profile.getBoundingClientRect();
      return {
        columns: getComputedStyle(grid).gridTemplateColumns.split(" ").length,
        accountBottom: accountRect.bottom,
        profileTop: profileRect.top,
      };
    });
    expect(columns.columns).toBe(1);
    expect(columns.accountBottom).toBeLessThanOrEqual(columns.profileTop + 1);

    await page.context().addCookies([
      { name: "od_locale", value: "en", domain: "127.0.0.1", path: "/" },
    ]);
    await page.setViewportSize({ width: 320, height: 760 });
    for (const route of ["/login", "/register"]) {
      await page.goto(route);
      await expect(page.getByTestId("auth-submit-button")).toBeVisible();
      const overflow = await measureHorizontalOverflow(page);
      expect(
        overflow.scrollWidth,
        `English ${route} at 320px overflowed: ${JSON.stringify(overflow.offenders)}`,
      ).toBeLessThanOrEqual(overflow.innerWidth);
    }
  });

  test("does not let the auth orbit create vertical scrolling on login", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1134, height: 846 });
    await page.goto("/login");
    await expect(page.getByTestId("auth-submit-button")).toBeVisible();
    await page.waitForTimeout(550);

    const dimensions = await page.evaluate(() => ({
      scrollHeight: document.documentElement.scrollHeight,
      innerHeight: window.innerHeight,
    }));

    expect(dimensions.scrollHeight).toBeLessThanOrEqual(dimensions.innerHeight);
  });

  test("keeps registration in the viewport after switching on a compact desktop", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1215, height: 818 });
    await page.goto("/login");
    await expect(page.getByTestId("auth-submit-button")).toBeVisible();
    await page.locator('a[href="/register"]').click();
    await expect(page).toHaveURL(/\/register$/);
    await expect(page.getByTestId("auth-submit-button")).toBeVisible();
    await page.waitForTimeout(550);

    const dimensions = await page.evaluate(() => ({
      scrollHeight: document.documentElement.scrollHeight,
      innerHeight: window.innerHeight,
    }));

    expect(dimensions.scrollHeight).toBeLessThanOrEqual(dimensions.innerHeight);
  });

  test("keeps keyboard focus and the recovery popover usable", async ({ page }) => {
    const hydrationErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error" && message.text().includes("hydrated")) {
        hydrationErrors.push(message.text());
      }
    });
    await page.goto("/login");
    await page.locator("#login-username").focus();
    await page.keyboard.press("Shift+Tab");
    await page.keyboard.press("Tab");
    await expect(page.locator("#login-username")).toBeFocused();
    const focusStyle = await page.locator("#login-username").evaluate((element) => {
      const style = getComputedStyle(element);
      return { boxShadow: style.boxShadow, outlineStyle: style.outlineStyle };
    });
    expect(focusStyle.boxShadow).not.toBe("none");

    await page.getByRole("button", { name: "密码找回说明" }).click();
    const popover = page.locator('[data-slot="popover-content"]');
    await expect(popover).toBeVisible();
    const panelBox = await page.locator("[data-auth-panel]").boundingBox();
    const popoverBox = await popover.boundingBox();
    expect(panelBox).not.toBeNull();
    expect(popoverBox).not.toBeNull();
    if (panelBox && popoverBox) {
      expect(popoverBox.x).toBeGreaterThanOrEqual(0);
      expect(popoverBox.x + popoverBox.width).toBeLessThanOrEqual(1440);
      expect(popoverBox.y + popoverBox.height).toBeLessThanOrEqual(800);
    }
    expect(hydrationErrors).toEqual([]);
  });

  test("renders immediately and settles after rapid route changes with reduced motion", async ({
    page,
  }) => {
    const hydrationErrors: string[] = [];
    page.on("console", (message) => {
      if (message.type() === "error" && message.text().includes("hydrated")) {
        hydrationErrors.push(message.text());
      }
    });
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const route of ["/login", "/register"]) {
      await page.goto(route);
      await expect(page.locator("#auth-title")).toBeVisible();
      await expect(page.locator('input[autocomplete]').first()).toBeVisible();
      await expect(page.locator("[data-auth-panel]")).toHaveCSS("opacity", "1");
    }

    await page.goto("/login");
    await page.getByRole("link", { name: "立即注册" }).click();
    await expect(page).toHaveURL(/\/register$/);
    await page.getByRole("link", { name: "直接登录" }).click();
    await expect(page).toHaveURL(/\/login$/);
    await page.waitForTimeout(300);
    await expect(page.locator("[data-auth-panel]")).toHaveCSS("opacity", "1");
    const running = await page.locator("[data-auth-panel]").evaluate((panel) =>
      panel
        .getAnimations({ subtree: true })
        .filter((animation) => animation.playState === "running").length,
    );
    expect(running).toBe(0);
    expect(hydrationErrors).toEqual([]);
  });
});

test.describe("app shell document scrolling", () => {
  test("scrolls the window instead of the dashboard main region", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1280, height: 500 });
    await registerUser(page, uniqueUsername("e2e_shell"));
    await page.goto("/space/personal/dashboard");
    await expect(
      page.getByRole("heading", { name: "仪表盘", level: 1 }),
    ).toBeVisible();

    const main = page.locator("main").first();
    await expect(main).toBeVisible();

    const dimensions = await page.evaluate(() => ({
      documentHeight: document.documentElement.scrollHeight,
      viewportHeight: window.innerHeight,
    }));
    expect(dimensions.documentHeight).toBeGreaterThan(dimensions.viewportHeight);

    const mainScroll = await main.evaluate((element) => ({
      clientHeight: element.clientHeight,
      scrollHeight: element.scrollHeight,
      overflowY: getComputedStyle(element).overflowY,
    }));
    expect(mainScroll.overflowY).not.toBe("auto");
    expect(mainScroll.overflowY).not.toBe("scroll");
    expect(mainScroll.scrollHeight).toBeLessThanOrEqual(
      mainScroll.clientHeight + 1,
    );

    await page.evaluate(() => window.scrollTo(0, 240));
    await expect
      .poll(() => page.evaluate(() => window.scrollY))
      .toBeGreaterThan(0);
    expect(await main.evaluate((element) => element.scrollTop)).toBe(0);

    const topbar = page.locator("header").first();
    const sidebar = page.getByRole("complementary").first();
    await expect(topbar).toBeVisible();
    await expect(sidebar).toBeVisible();
    const topbarBox = await topbar.boundingBox();
    const sidebarBox = await sidebar.boundingBox();
    expect(topbarBox?.y).toBe(8);
    expect(sidebarBox?.y).toBe(0);
  });
});
