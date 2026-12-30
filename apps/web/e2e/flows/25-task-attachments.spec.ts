import { readFile } from "node:fs/promises";

import { expect, test } from "@playwright/test";

import zhMessages from "../../src/i18n/messages/zh.json";
import {
  createWorkspaceProject,
  defaultWorkspaceSlug,
  expectReactControlReady,
  expectTasksViewTabsReady,
  openWorkspaceProject,
  registerUser,
  uniqueLabel,
  uniqueUsername,
  workspaceProjectSlug,
} from "../utils/flows";
import { TEST_IDS } from "../utils/testids";

const FIRST_FILE = {
  name: "\u9644\u4ef6\u6d4b\u8bd5.txt",
  mimeType: "text/plain",
  buffer: Buffer.from(
    "Open Doing task attachment\n\u4e2d\u82f1\u6587\u4e0b\u8f7d\u5185\u5bb9",
  ),
} as const;

const SECOND_FILE = {
  name: "\u8865\u5145\u8bf4\u660e.md",
  mimeType: "text/markdown",
  buffer: Buffer.from("# Attachment update\n\nsecond file"),
} as const;

const BLOCKED_FILE = {
  name: "blocked.exe",
  mimeType: "application/x-msdownload",
  buffer: Buffer.from("not allowed"),
} as const;

test.describe("flow 25: task attachments lifecycle", () => {
  test("creates, downloads, edits, rejects invalid files, and deletes attachments", async ({ page }) => {
    test.setTimeout(180_000);

    const username = uniqueUsername("e2e_attach");
    const slug = defaultWorkspaceSlug(username);
    const projectName = uniqueLabel("E2E attachment project");
    const taskTitle = uniqueLabel("E2E attachment task");

    await registerUser(page, username);
    await createWorkspaceProject(page, slug, projectName);
    await openWorkspaceProject(page, slug, projectName);
    await expectReactControlReady(page, TEST_IDS.tasks.newTaskButton);

    await page.getByTestId(TEST_IDS.tasks.newTaskButton).click();
    const createDialog = page.getByRole("dialog", { name: zhMessages.tasks.newTaskTitle });
    await expect(createDialog).toBeVisible();
    await page.waitForTimeout(500);
    await createDialog.getByTestId(TEST_IDS.tasks.titleInput).fill(taskTitle);

    await createDialog.locator('input[type="file"]').setInputFiles(FIRST_FILE);
    await expect(createDialog.getByText(FIRST_FILE.name).first()).toBeVisible();

    await createDialog.getByTestId(TEST_IDS.tasks.createSubmitButton).click();
    await expect(createDialog).toBeHidden({ timeout: 60_000 });

    const projectSlug = workspaceProjectSlug(projectName);
    await page.goto(`/space/${slug}/tasks?view=list&project=${projectSlug}`);
    await expectTasksViewTabsReady(page);
    await page
      .getByRole("link", { name: taskTitle, exact: true })
      .click();
    await expect(
      page.getByRole("heading", { name: taskTitle, level: 1 }),
    ).toBeVisible();

    const region = page.getByTestId("detail-attachments");
    await expect(region).toBeVisible();
    await expect(region).toContainText(FIRST_FILE.name);

    const downloadPromise = page.waitForEvent("download");
    await region
      .locator("a")
      .filter({ hasText: FIRST_FILE.name })
      .first()
      .click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe(FIRST_FILE.name);
    const downloadPath = await download.path();
    expect(downloadPath).toBeTruthy();
    await expect(readFile(downloadPath!, "utf8")).resolves.toContain(
      "\u4e2d\u82f1\u6587\u4e0b\u8f7d\u5185\u5bb9",
    );

    // Mobile width keeps the attachment row and destructive action reachable.
    await page.setViewportSize({ width: 390, height: 844 });
    await page.reload();
    await expectReactControlReady(page, TEST_IDS.tasks.editOpenButton);
    await expect(region).toBeVisible();
    await expect(
      region.getByRole("button", { name: `${zhMessages.taskAttachments.delete} ${FIRST_FILE.name}` }),
    ).toBeVisible();

    await page.getByTestId(TEST_IDS.tasks.editOpenButton).click();
    const editDialog = page.getByRole("dialog", { name: zhMessages.tasks.editTask });
    await expect(editDialog).toBeVisible();
    await editDialog.locator('input[type="file"]').setInputFiles(SECOND_FILE);
    await expect(editDialog.getByText(SECOND_FILE.name).first()).toBeVisible();

    await editDialog
      .getByRole("button", { name: `${zhMessages.taskAttachments.delete} ${FIRST_FILE.name}` })
      .click();
    await expect(
      editDialog
        .locator("li")
        .filter({ hasText: FIRST_FILE.name })
        .getByText(zhMessages.taskAttachments.pendingDelete),
    ).toBeVisible();

    await editDialog.getByTestId("task-edit-save").click();
    await expect(editDialog).toBeHidden({ timeout: 60_000 });
    await expect(region).toContainText(SECOND_FILE.name);
    await expect(region).not.toContainText(FIRST_FILE.name);

    // Invalid extensions fail client-side; cancel without saving the draft.
    await expectReactControlReady(page, TEST_IDS.tasks.editOpenButton);
    await page.getByTestId(TEST_IDS.tasks.editOpenButton).click();
    await expect(editDialog).toBeVisible();
    await editDialog.locator('input[type="file"]').setInputFiles(BLOCKED_FILE);
    await expect(
      editDialog.getByText(zhMessages.taskAttachments.typeNotAllowed),
    ).toBeVisible();
    await editDialog.getByRole("button", { name: zhMessages.common.cancel }).click();
    await expect(editDialog).toBeHidden();
    await expect(region).not.toContainText(BLOCKED_FILE.name);

    await region
      .getByRole("button", { name: `${zhMessages.taskAttachments.delete} ${SECOND_FILE.name}` })
      .click();
    const confirmButton = page.getByTestId("task-attachment-confirm-delete");
    await expect(confirmButton).toBeVisible();
    await confirmButton.click();
    await expect(
      region.getByRole("link", { name: SECOND_FILE.name }),
    ).toHaveCount(0);

    // Existing tasks without attachments still expose a direct detail-canvas uploader.
    await expect(page.getByTestId("detail-attachment-upload")).toBeVisible();
    const directUploadResponse = page.waitForResponse(
      (response) =>
        response.url().includes("/api/task-attachments") &&
        response.request().method() === "POST" &&
        response.ok(),
    );
    await region.locator('input[type="file"]').setInputFiles(FIRST_FILE);
    await directUploadResponse;
    await expect(region).toContainText(FIRST_FILE.name);
  });
});
