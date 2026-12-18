import { readFile } from "node:fs/promises";

import { expect, test, type Page } from "@playwright/test";

import {
  createPersonalProject,
  createPersonalTask,
  openPersonalProject,
  openPersonalTask,
  registerUser,
  uniqueLabel,
  uniqueUsername,
} from "../utils/flows";
import { TEST_IDS } from "../utils/testids";

/** 上传文件描述（FileChooser.setFiles 的内存文件）。 */
interface SpecFile {
  name: string;
  mimeType: string;
  buffer: Buffer;
}

/** 注册 → 建个人项目 → 建任务 → 打开任务详情并等待附件卡片（空态）。 */
async function openTaskAttachments(page: Page, taskTitle: string): Promise<void> {
  await openPersonalTask(page, taskTitle);
  await expect(page.getByTestId(TEST_IDS.attachments.card)).toBeVisible();
  await expect(page.getByTestId(TEST_IDS.attachments.empty)).toBeVisible();
}

/** 点「上传」按钮，在原生 filechooser 里塞内存文件（覆盖真实上传入口）。 */
async function uploadFile(page: Page, file: SpecFile): Promise<void> {
  const chooserPromise = page.waitForEvent("filechooser");
  await page.getByTestId(TEST_IDS.attachments.uploadButton).click();
  const chooser = await chooserPromise;
  await chooser.setFiles(file);
}

/** 按文件名过滤出附件行。 */
function attachmentRow(page: Page, fileName: string) {
  return page
    .getByTestId(TEST_IDS.attachments.row)
    .filter({ hasText: fileName });
}

test.describe("flow 23: 附件上传 / 下载 / 删除", () => {
  test("中文文件名附件：列表出现 → 下载字节与文件名一致 → 删除后行消失", async ({
    page,
  }) => {
    const username = uniqueUsername("e2e_attach");
    const projectName = uniqueLabel("E2E attach project");
    const taskTitle = uniqueLabel("E2E attach task");
    const fileName = "报告文档.pdf";
    const fileContent = Buffer.from("e2e attachment body 附件字节\n", "utf8");

    await registerUser(page, username);
    await createPersonalProject(page, projectName);
    await openPersonalProject(page, projectName);
    await createPersonalTask(page, { title: taskTitle });
    await openTaskAttachments(page, taskTitle);

    await uploadFile(page, {
      name: fileName,
      mimeType: "application/pdf",
      buffer: fileContent,
    });

    // 上传完成（进度行消失）后附件行出现；空态退出。
    await expect(page.getByTestId(TEST_IDS.attachments.uploadRow)).toHaveCount(0);
    const row = attachmentRow(page, fileName);
    await expect(row).toHaveCount(1);
    await expect(page.getByTestId(TEST_IDS.attachments.empty)).toHaveCount(0);

    const rowId = await row.getAttribute("data-attachment-id");
    expect(rowId).toMatch(/^[0-9a-f-]{36}$/);

    // 下载直链：响应头按 RFC 5987 双写文件名，字节与上传内容一致。
    const downloadUrl = `/api/attachments/${rowId}/download`;
    const response = await page.request.get(downloadUrl);
    expect(response.status()).toBe(200);
    const disposition = response.headers()["content-disposition"];
    expect(disposition).toContain(
      `filename="${fileName.replace(/[^\x20-\x7e]/g, "_")}"`,
    );
    expect(disposition).toContain(`filename*=UTF-8''${encodeURIComponent(fileName)}`);
    expect(response.headers()["content-type"]).toBe("application/pdf");
    expect(await response.body()).toEqual(fileContent);

    // 页面内「下载」链接：真实下载事件 + 落盘文件字节。
    const downloadPromise = page.waitForEvent("download");
    await row.getByTestId(TEST_IDS.attachments.download).click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toBe(fileName);
    const savedPath = await download.path();
    expect(await readFile(savedPath)).toEqual(fileContent);

    // 删除：确认弹窗 → 确认 → 行消失回到空态，直链随之 404。
    await row.getByTestId(TEST_IDS.attachments.delete).click();
    const dialog = page.getByRole("dialog");
    await expect(dialog).toBeVisible();
    await page.getByTestId(TEST_IDS.attachments.deleteConfirm).click();
    await expect(attachmentRow(page, fileName)).toHaveCount(0);
    await expect(page.getByTestId(TEST_IDS.attachments.empty)).toBeVisible();
    const goneResponse = await page.request.get(downloadUrl);
    expect(goneResponse.status()).toBe(404);
  });

  test("未入白名单的 .exe 上传显示错误且不产生附件行", async ({ page }) => {
    const username = uniqueUsername("e2e_exe");
    const projectName = uniqueLabel("E2E exe project");
    const taskTitle = uniqueLabel("E2E exe task");

    await registerUser(page, username);
    await createPersonalProject(page, projectName);
    await openPersonalProject(page, projectName);
    await createPersonalTask(page, { title: taskTitle });
    await openTaskAttachments(page, taskTitle);

    await uploadFile(page, {
      name: "evil.exe",
      mimeType: "application/octet-stream",
      buffer: Buffer.from("MZ fake executable"),
    });

    await expect(page.getByTestId(TEST_IDS.attachments.uploadError)).toHaveText(
      "不支持的文件类型",
    );
    // 失败行常驻（uploads 状态），但没有落库的附件行。
    await expect(page.getByTestId(TEST_IDS.attachments.uploadRow)).toHaveCount(1);
    await expect(page.getByTestId(TEST_IDS.attachments.row)).toHaveCount(0);
  });
});
