import { expect, test } from "@playwright/test";

import { TEST_IDS } from "../utils/testids";
import { openDropdownMenu,  registerUser, uniqueLabel, uniqueUsername  } from "../utils/flows";

/**
 * 关键流 22：`/mcp-integration` 页的 token 生命周期。
 *
 * 覆盖（spec §9 e2e 行）：登录 → 团队空间 → 生成（默认只读 → 切协作预填 / 90 天默认）
 * → 列表出现团队/权限/状态徽章 → 删除后行消失。
 */
test.describe.configure({ timeout: 120_000 });

test.describe("flow 22: MCP 集成", () => {
  test("团队空间生成 token、列表徽章、删除", async ({ page }) => {
    const username = uniqueUsername("e2e_mcp22");
    const teamName = uniqueLabel("E2E mcp");
    const tokenName = uniqueLabel("E2E tok");

    await registerUser(page, username);

    await page.goto("/workspaces/new");
    await page.getByTestId(TEST_IDS.workspaces.workspaceNameInput).fill(teamName);
    await page.getByTestId(TEST_IDS.workspaces.createWorkspaceButton).click();
    await expect(page).toHaveURL(/\/space\/[^/]+\/settings$/, {
      timeout: 30_000,
    });

    // 侧栏账号分组入口携带团队上下文（?space=）。
    await page
      .getByRole("link", { name: "MCP 集成", exact: true })
      .click();
    await expect(page).toHaveURL(/\/mcp-integration\?space=/, {
      timeout: 30_000,
    });
    await expect(
      page.getByRole("heading", { name: "MCP 集成服务", level: 1 }),
    ).toBeVisible();
    await expect(page.getByTestId("mcp-enabled-switch")).toBeVisible();

    // 生成：手选团队（无 ambient 默认）+ 任务协作预设 + 默认 90 天。
    await page.getByTestId("mcp-generate-trigger").click();
    const generateDialog = page.getByRole("dialog");
    await expect(generateDialog).toBeVisible();
    await expect(generateDialog).toContainText("90 天");
    await generateDialog.getByTestId("generate-token-name-input").fill(tokenName);
    await openDropdownMenu(generateDialog, "generate-workspace-select");
    await page.getByRole("option", { name: teamName, exact: true }).click();
    await expect(
      generateDialog.getByTestId("generate-tool-get_task"),
    ).toBeChecked();
    await expect(
      generateDialog.getByTestId("generate-tool-update_task"),
    ).not.toBeChecked();
    await generateDialog.getByTestId("generate-preset-collab").click();
    await expect(
      generateDialog.getByTestId("generate-tool-update_task"),
    ).toBeChecked();
    await generateDialog.getByTestId("generate-submit").click();
    // WHY: 提交后揭示弹窗立即可见，getByRole("dialog") 会同时命中两个弹窗
    // （生成弹窗还有退出保持期）——按 testid 精确等待生成弹窗离场。
    await expect(page.getByTestId("generate-token-dialog")).toBeHidden();

    // 一次性密钥弹窗持有明文；关闭后列表与占位模板继续可用。
    const reveal = page.getByTestId("mcp-key-reveal");
    await expect(reveal).toBeVisible();
    await expect(reveal).toContainText("od_");
    await reveal.getByTestId("mcp-key-reveal-close").click();
    await expect(reveal).toBeHidden();

    // 列表徽章：名称 / 团队 / 权限 / 项目范围 / 状态；区块 B 只发 YOUR_TOKEN 占位模板。
    const row = page.locator("li").filter({ hasText: tokenName });
    await expect(row).toBeVisible();
    await expect(row).toContainText(teamName);
    await expect(row).toContainText("10 个方法");
    await expect(row).toContainText("全部项目");
    await expect(row).toContainText("正常");
    const configBlock = page.getByTestId("mcp-config-block");
    await expect(configBlock).toBeVisible();
    await expect(configBlock).toContainText("YOUR_TOKEN");
    await expect(configBlock).not.toContainText("od_");

    // 删除：ConfirmModal 二次确认后行从列表消失。
    await row.getByRole("button", { name: "删除", exact: true }).click();
    const confirmDialog = page.getByRole("dialog");
    await expect(confirmDialog).toContainText("删除 Token？");
    await confirmDialog.getByRole("button", { name: "删除", exact: true }).click();
    await expect(confirmDialog).toBeHidden();
    await expect(page.getByText(tokenName)).toHaveCount(0);
    // 占位模板与删除无关、仍在。
    await expect(configBlock).toContainText("YOUR_TOKEN");
  });
});
