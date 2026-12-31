import { randomUUID } from "node:crypto";

import { expect, type Locator, type Page } from "@playwright/test";

import { TEST_IDS } from "./testids";

/** 五条流共用的测试密码（满足 8 位下限）。 */
export const E2E_PASSWORD = "e2e-password-123";
/**
 * Radix DropdownMenuTrigger 的 e2e 统一开启方式：键盘 focus + Enter。
 * 真实合成 click 会在 pointerdown 开菜单后被 dismissable 层关闭（pointerup/click
 * 落在 body 的 pointer-events:none 上），Playwright 的 .click() 因此超时；
 * 键盘开启让 Radix 自动聚焦首项，随后的选项 click 落在 content（pointer-events:auto）内。
 */
export async function openDropdownMenu(
  scope: Page | Locator,
  testId: string,
): Promise<void> {
  const page = "keyboard" in scope ? scope : scope.page();
  const trigger = scope.getByTestId(testId);
  await trigger.focus();
  await page.keyboard.press("Enter");
  // 等开菜单动画稳定：入场期间 item 会位移，Playwright 的 pointerdown 落空而
  // pointerup 命中，Radix 的 pointerup 补发 click + 真实 click 会双重切换。
  await page.waitForTimeout(400);
}

/**
 * 低频属性（里程碑/开始/截止）默认收进「更多属性」菜单；e2e 填值前先展开。
 */
export async function revealTaskOptionalField(
  dialog: Locator,
  field: "milestone" | "start-date" | "due-date",
): Promise<void> {
  await openDropdownMenu(dialog, "task-more-props");
  const page = dialog.page();
  await page.getByTestId(`task-more-${field}`).click();
  await page.waitForTimeout(150);
}


/**
 * e2e 注册码（封测注册必须凭码）：由 global-setup 在每次运行开始时
 * 预置进 e2e 库，全部流程共用；不在仓库其它地方重复定义。
 */
export const E2E_REGISTRATION_CODE = "E2EREGCO";

/** 生成全局唯一的用户名（2–20 字符，符合注册校验）。 */
export function uniqueUsername(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, "").slice(0, 8)}`;
}

/**
 * 由 username 推导注册时自动创建的默认工作空间 slug（与服务端
 * `defaultWorkspaceSlugBase` 同口径：小写 ASCII 字母数字，空则回退 ws）。
 */
export function defaultWorkspaceSlug(username: string): string {
  return username.toLowerCase().replace(/[^a-z0-9]+/g, "") || "ws";
}

/** 生成不会与其它用例冲突的展示名称（项目 / 工作空间 / 任务）。 */
export function uniqueLabel(prefix: string): string {
  return `${prefix} ${randomUUID().slice(0, 6)}`;
}

/**
 * 通过注册页创建账号，并等待进入默认工作空间 Dashboard。
 *
 * 所有用例都走真实 UI + Server Action + 数据库，不预置种子数据。
 * 邮箱必填（better-auth user 模型），用用户名派生一个唯一地址。
 * 昵称显式填成用户名：全站展示名取 better-auth 的 `name`，未填时注册会
 * 生成 `user_xxxxx`，会让流程中按用户名断言的展示文案失效。
 */
export async function registerUser(
  page: Page,
  username: string,
  password: string = E2E_PASSWORD,
): Promise<void> {
  await page.goto("/register");
  await page.getByTestId(TEST_IDS.auth.usernameInput).fill(username);
  await page.getByTestId(TEST_IDS.auth.emailInput).fill(`${username}@e2e.local`);
  await page.getByTestId(TEST_IDS.auth.nicknameInput).fill(username);
  await page.getByTestId(TEST_IDS.auth.passwordInput).fill(password);
  await page.getByTestId(TEST_IDS.auth.passwordConfirmInput).fill(password);
  await page.getByTestId(TEST_IDS.auth.registrationCodeInput).fill(E2E_REGISTRATION_CODE);
  await page.getByTestId(TEST_IDS.auth.agreeCheckbox).click();
  await page.getByTestId(TEST_IDS.auth.submitButton).click();

  const expected = new RegExp(
    `/space/${defaultWorkspaceSlug(username)}/dashboard$`,
  );
  await expect(page).toHaveURL(expected, {
    timeout: 30_000,
  });
  await expect(
    page.getByRole("heading", { name: "仪表盘", level: 1 }),
  ).toBeVisible();
}

/** 通过登录页登录已有账号。 */
export async function loginUser(
  page: Page,
  username: string,
  password: string = E2E_PASSWORD,
): Promise<void> {
  await page.goto("/login");
  await page.getByTestId(TEST_IDS.auth.usernameInput).fill(username);
  await page.getByTestId(TEST_IDS.auth.passwordInput).fill(password);
  await page.getByTestId(TEST_IDS.auth.submitButton).click();

  const expected = new RegExp(
    `/space/${defaultWorkspaceSlug(username)}/dashboard$`,
  );
  await expect(page).toHaveURL(expected, {
    timeout: 30_000,
  });
}


/**
 * 等待指定 testid 控件完成 React 客户端绑定。
 *
 * dev server + 全量 E2E 高负载时，Playwright 的可见/稳定检查通过仍可能早于
 * hydration；点击服务端 HTML 不会打开 Dialog/Popover。React 会在已水合的
 * DOM 节点上挂 `__reactProps$...`，用它作为事件已绑定的测试侧信号。
 */
export async function expectReactControlReady(
  page: Page,
  testId: string,
): Promise<void> {
  await page.waitForFunction(
    (id) => {
      const element = document.querySelector<HTMLElement>(
        `[data-testid="${id}"]`,
      );
      return (
        !!element &&
        Object.keys(element).some((key) => key.startsWith("__reactProps$"))
      );
    },
    testId,
    { timeout: 30_000 },
  );
}

/**
 * 等待任务三视图壳完成客户端水合。
 *
 * Playwright 的可操作性检查不会等待 React hydration；全量 E2E 高负载下，
 * 服务端输出的 Tab 可能在事件绑定前被点击。data-hydrated 是明确的就绪信号，
 * 比固定 sleep 更快也更可靠。
 */
export async function expectTasksViewTabsReady(page: Page): Promise<void> {
  await expect(page.getByTestId(TEST_IDS.kanban.viewTabs)).toHaveAttribute(
    "data-hydrated",
    "true",
    { timeout: 30_000 },
  );
}

/**
 * 等待任意定位器指向的元素完成 React 事件绑定。
 * 用于没有稳定 testid、但必须点击的链接/行元素，避免 dev 高负载下点到 SSR 静态节点。
 */
export async function expectReactLocatorReady(locator: Locator): Promise<void> {
  await expect(locator).toBeVisible({ timeout: 30_000 });
  await expect
    .poll(
      async () =>
        locator.evaluateAll((elements) =>
          elements.some((element) =>
            Object.keys(element).some((key) => key.startsWith("__reactProps$")),
          ),
        ),
      { timeout: 30_000 },
    )
    .toBe(true);
}

/**
 * 由项目名称推导工作空间项目 slug（与服务端 `generateUniqueSlug` 同口径）。
 *
 * e2e 的标签均为 ASCII 且带随机后缀（建库后不会触发 `-2` 冲突后缀），
 * 因此可以直接按同一规则算出项目页地址。
 */
export function workspaceProjectSlug(projectName: string): string {
  return (
    projectName
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "") || "project"
  );
}

/**
 * 在工作空间项目列表页经页头「新建项目」弹窗创建项目。
 *
 * 调用方必须已经停在 `/space/{workspaceSlug}/projects`：项目创建入口只
 * 在该页页头渲染（owner / admin 可见）。成功以 toast 确认（文案本身是被测行为）。
 */
export async function createProjectFromListPage(
  page: Page,
  projectName: string,
): Promise<void> {
  await expectReactControlReady(page, TEST_IDS.projects.projectsNewWorkspaceButton);
  await page.getByTestId(TEST_IDS.projects.projectsNewWorkspaceButton).click();

  const dialog = page.getByTestId(TEST_IDS.projects.projectsCreateDialog);
  await expect(dialog).toBeVisible();
  // 弹窗的 afterOpenChange 会在开启动画结束后 resetFields；等它完成再填写，
  // 否则刚填入的值会被重置（Ant Design 关闭后卸载表单的行为）。
  await page.waitForTimeout(500);
  await dialog
    .getByTestId(TEST_IDS.projects.workspaceProjectNameInput)
    .fill(projectName);
  await dialog
    .getByTestId(TEST_IDS.projects.workspaceProjectSubmitButton)
    .click();

  await expect(page.getByText("项目已创建")).toBeVisible();
  await expect(dialog).toBeHidden();
}

/** 打开工作空间项目列表页并创建项目。 */
export async function createWorkspaceProject(
  page: Page,
  workspaceSlug: string,
  projectName: string,
): Promise<void> {
  await page.goto(`/space/${workspaceSlug}/projects`);
  await createProjectFromListPage(page, projectName);
}

/** 打开工作空间项目页（按名称推导 slug，验证页面真实渲染）。 */
export async function openWorkspaceProject(
  page: Page,
  workspaceSlug: string,
  projectName: string,
): Promise<void> {
  await page.goto(
    `/space/${workspaceSlug}/projects/${workspaceProjectSlug(projectName)}`,
  );
  await expect(
    page.getByRole("heading", { name: projectName, level: 1 }).first(),
  ).toBeVisible();
}

/**
 * 在项目页经页头「＋ 新建任务」创建工作空间任务。
 *
 * `dueDate` 使用 `YYYY-MM-DD`（与应用及数据库 date 列口径一致）。
 * 项目页只渲染概览：创建成功后跳到任务模块的「列表」视图
 * （`?view=list`，带 `projectSlug` 时按项目过滤）断言任务行真实出现。
 */
export async function createWorkspaceTask(
  page: Page,
  input: {
    workspaceSlug: string;
    /** 当前项目页的 slug；用于收尾断言时按项目过滤列表。 */
    projectSlug?: string;
    title: string;
    dueDate?: string;
    priority?: "low" | "medium" | "high";
  },
): Promise<void> {
  await expectReactControlReady(page, TEST_IDS.tasks.newTaskButton);
  await page.getByTestId(TEST_IDS.tasks.newTaskButton).click();

  // 按可访问名限定：AttrPill 的 Popover content 也带 role="dialog"（forceMount 常驻）。
  const dialog = page.getByRole("dialog", { name: "新建任务" });
  // dev 全量高负载时第一次打开可能触发 TaskFormDialog 按需编译；水合就绪只保证
  // 点击事件已绑定，弹窗 chunk/动画仍可能超过默认 10s，因此这里给足冷启动时间。
  await expect(dialog).toBeVisible({ timeout: 60_000 });
  // 同上：等 afterOpenChange 的 resetFields 执行完再填写。
  await page.waitForTimeout(500);
  await dialog.getByTestId(TEST_IDS.tasks.titleInput).fill(input.title);
  if (input.priority) {
    await openDropdownMenu(dialog, TEST_IDS.tasks.prioritySelect);
    await page.getByTestId(`task-priority-option-${input.priority}`).click();
  }
  if (input.dueDate) {
    await revealTaskOptionalField(dialog, "due-date");
    await dialog.getByTestId(TEST_IDS.tasks.dueDateInput).fill(input.dueDate);
  }
  await dialog.getByTestId(TEST_IDS.tasks.createSubmitButton).click();

  await expect(dialog).toBeHidden();
  // 任务模块列表视图：任务行出现即创建已落库。
  const listPath = input.projectSlug
    ? `/space/${input.workspaceSlug}/tasks?view=list&project=${input.projectSlug}`
    : `/space/${input.workspaceSlug}/tasks?view=list`;
  await page.goto(listPath);
  await expect(
    page
      .getByTestId(TEST_IDS.kanban.taskTable)
      .getByRole("link", { name: input.title, exact: true }),
  ).toBeVisible();
}

/** 从任务列表打开任务详情。 */
export async function openWorkspaceTask(
  page: Page,
  workspaceSlug: string,
  title: string,
): Promise<void> {
  const link = page.getByRole("link", { name: title, exact: true });
  await expectReactLocatorReady(link);
  await link.click();
  // 列表行按 task-origin 契约带 ?from=tasks&view=…（见 lib/task-origin.ts），
  // 详情路径为任务编号（PREFIX-N，旧链接兼容 uuid），断言允许尾部查询串。
  await expect(page).toHaveURL(
    new RegExp(
      `/space/${workspaceSlug}/tasks/([A-Z][A-Z0-9]{1,4}-[1-9]\\d*|[0-9a-f-]+)(\\?.*)?$`,
    ),
  );
  await expect(
    page.getByRole("heading", { name: title, level: 1 }),
  ).toBeVisible();
}

/** 上海时区的今天，格式 `YYYY-MM-DD`（与 due-scan / 页面日期口径一致）。 */
export function shanghaiToday(now: Date = new Date()): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}
