import { expect, test } from "@playwright/test";

import { TEST_IDS } from "../utils/testids";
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
 * 关键流 3：看板拖卡（工作空间看板）。
 *
 * 项目页只渲染概览：任务看板在 `/space/{workspaceSlug}/tasks`（`?project={slug}`
 * 可按项目过滤，页头「新建任务」弹窗默认选中当前项目），建卡经项目页
 * 页头弹窗。用 `page.mouse` 按下 → 移动 → 释放模拟 @dnd-kit 的
 * PointerSensor，把「未开始」列的任务拖到「进行中」列，断言列归属变化，
 * 并通过刷新页面确认状态已写入数据库。
 */
test.describe("flow 3: 看板拖拽", () => {
  test("拖到下一列后任务状态持久化", async ({ page }) => {
    const username = uniqueUsername("e2e_kb");
    const slug = defaultWorkspaceSlug(username);
    const projectName = uniqueLabel("E2E board");
    const taskTitle = uniqueLabel("E2E draggable");

    await registerUser(page, username);
    await createWorkspaceProject(page, slug, projectName);

    // 任务模块看板按项目过滤：建卡助手收尾停在「列表」视图断言任务行，
    // 拖拽前回到看板视图。
    const projectSlug = workspaceProjectSlug(projectName);
    const boardPath = `/space/${slug}/tasks?project=${projectSlug}`;
    await openWorkspaceProject(page, slug, projectName);
    await createWorkspaceTask(page, {
      workspaceSlug: slug,
      projectSlug,
      title: taskTitle,
    });
    await page.goto(boardPath);

    const todoColumn = page.getByTestId(TEST_IDS.kanban.spaceColumnTodo);
    const inProgressColumn = page.getByTestId(TEST_IDS.kanban.spaceColumnInProgress);

    // 卡片以任务标题作为 aria-label（数据驱动定位，与文案无关）。
    const card = todoColumn.getByLabel(taskTitle);
    await expect(card).toBeVisible();
    await expect(inProgressColumn).toBeVisible();

    // 等待客户端水合完成（dnd-kit 的监听在挂载后才会绑定）。
    await page.waitForTimeout(500);

    const sourceBox = await card.boundingBox();
    const targetBox = await inProgressColumn.boundingBox();
    expect(sourceBox).not.toBeNull();
    expect(targetBox).not.toBeNull();

    const startX = sourceBox!.x + sourceBox!.width / 2;
    const startY = sourceBox!.y + sourceBox!.height / 2;
    const endX = targetBox!.x + targetBox!.width / 2;
    const endY = targetBox!.y + 80;

    await page.mouse.move(startX, startY);
    await page.mouse.down();
    // PointerSensor 有 6px 激活距离：先小幅移动再移动到目标列。
    await page.mouse.move(startX + 10, startY + 10, { steps: 5 });

    // 拖拽进行中原卡必须留在原位（DragOverlay 模式）：原卡跟随指针平移会
    // 飞出列容器、以半透明浮在吸顶列头上（吸顶表头/列头异常任务的问题面）。
    await expect(async () => {
      const duringBox = await card.boundingBox();
      expect(duringBox).not.toBeNull();
      expect(Math.abs(duringBox!.x - sourceBox!.x)).toBeLessThan(2);
      expect(Math.abs(duringBox!.y - sourceBox!.y)).toBeLessThan(2);
    }).toPass({ timeout: 2_000 });

    // 跟手克隆必须被钳在看板矩形内：指针拖向页面顶部远处（越过列头/顶栏），
    // 克隆不得浮到列头上方（验收口径：列头隔绝一切卡片内容）。
    await page.mouse.move(10, 10, { steps: 10 });
    await expect(async () => {
      const boardTop = (await todoColumn.boundingBox())!.y;
      const boardLeft = (await todoColumn.boundingBox())!.x;
      const ghosts = await page.getByText(taskTitle, { exact: true }).all();
      expect(ghosts.length).toBeGreaterThan(0);
      for (const ghost of ghosts) {
        const box = await ghost.boundingBox();
        expect(box).not.toBeNull();
        expect(box!.y).toBeGreaterThanOrEqual(boardTop - 6);
        expect(box!.x).toBeGreaterThanOrEqual(boardLeft - 6);
      }
    }).toPass({ timeout: 2_000 });

    await page.mouse.move(endX, endY, { steps: 20 });

    // 空目标列只能渲染一个落点槽：空列占位与列尾落点不能同时输出重复节点。
    await expect(
      inProgressColumn.getByTestId("kanban-drop-slot"),
    ).toHaveCount(1);

    await page.mouse.up();

    await expect(
      inProgressColumn.getByText(taskTitle, { exact: true }),
    ).toBeVisible();

    // 刷新后仍在「进行中」列：Server Action 已持久化。
    // 用 toPass 重试整段刷新，避免在 Server Action 落库前读取到旧的乐观状态。
    await expect(async () => {
      await page.reload();
      await expect(
        page
          .getByTestId(TEST_IDS.kanban.spaceColumnInProgress)
          .getByText(taskTitle, { exact: true }),
      ).toBeVisible();
      await expect(
        page
          .getByTestId(TEST_IDS.kanban.spaceColumnTodo)
          .getByText(taskTitle, { exact: true }),
      ).toHaveCount(0);
    }).toPass();
  });

  test("新建任务弹窗重开后不残留上次输入", async ({ page }) => {
    const username = uniqueUsername("e2e_kbreset");
    const slug = defaultWorkspaceSlug(username);
    const projectName = uniqueLabel("E2E reset board");

    await registerUser(page, username);
    await createWorkspaceProject(page, slug, projectName);
    await openWorkspaceProject(page, slug, projectName);

    // 打开 → 输入 → Esc 关闭 → 重开：标题应为空（antd resetFields 语义）。
    await page.getByTestId(TEST_IDS.tasks.newTaskButton).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await dialog.getByTestId(TEST_IDS.tasks.titleInput).fill("草稿残留检查");

    await page.keyboard.press("Escape");
    await expect(dialog).toBeHidden();

    await page.getByTestId(TEST_IDS.tasks.newTaskButton).click();
    await expect(
      page.getByRole("dialog").getByTestId(TEST_IDS.tasks.titleInput),
    ).toHaveValue("");
  });
});
