/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { refresh, updateAvatarAction, toastSuccess, toastError } = vi.hoisted(() => ({
  refresh: vi.fn(),
  updateAvatarAction: vi.fn(),
  toastSuccess: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("next/navigation", () => ({
  useRouter: () => ({ push: vi.fn(), replace: vi.fn(), refresh }),
}));

vi.mock("sonner", () => ({
  toast: { success: toastSuccess, error: toastError },
}));

vi.mock("../actions", () => ({
  updateAvatarAction,
}));

import type { ReactNode } from "react";
import type { AppLocale } from "@open-doing/core/i18n/config";
import { MAX_AVATAR_BYTES } from "@open-doing/core/features/users/avatar";
import { UserAvatar } from "@/components/ui/UserAvatar";
import zhMessages from "@/i18n/messages/zh.json";

const { AvatarSetting } = await import("./AvatarSetting");

type AvatarSettingProps = Parameters<typeof AvatarSetting>[0];

let container: HTMLDivElement | null = null;
let root: Root | null = null;
const fetchMock = vi.fn();

function renderAvatarSetting(
  props: Partial<AvatarSettingProps> = {},
  sibling?: ReactNode,
): void {
  act(() => {
    root!.render(
      <NextIntlClientProvider locale={"zh" as AppLocale} messages={zhMessages}>
        <AvatarSetting userId="user-1" name="林夏" image={null} {...props} />
        {sibling}
      </NextIntlClientProvider>,
    );
  });
}

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
  vi.stubGlobal("fetch", fetchMock);
});

afterEach(() => {
  act(() => {
    root?.unmount();
  });
  container?.remove();
  container = null;
  root = null;
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.restoreAllMocks();
});

function q<T extends Element = HTMLElement>(testId: string): T | null {
  return document.body.querySelector<T>(`[data-testid="${testId}"]`);
}

async function clickAsync(element: Element): Promise<void> {
  await act(async () => {
    (element as HTMLElement).click();
  });
  await act(async () => {
    await Promise.resolve();
  });
}

async function pickFiles(input: HTMLInputElement, files: File[]): Promise<void> {
  Object.defineProperty(input, "files", { value: files, configurable: true });
  await act(async () => {
    input.dispatchEvent(new Event("change", { bubbles: true }));
  });
  await act(async () => {
    await Promise.resolve();
  });
}

describe("AvatarSetting", () => {
  it("无自定义头像：显示更换按钮、预览露出首字，不显示恢复默认", () => {
    renderAvatarSetting();

    expect(q("settings-avatar-change")).not.toBeNull();
    expect(q("settings-avatar-reset")).toBeNull();
    expect(q("settings-avatar-preview-img")).toBeNull();
    expect(q("settings-avatar-preview")?.textContent).toContain("林");
  });

  it("有自定义头像：预览显示显式图片地址并出现恢复默认按钮", () => {
    renderAvatarSetting({ image: "/avatars/presets/cat.svg" });

    expect(q<HTMLImageElement>("settings-avatar-preview-img")?.getAttribute("src")).toBe(
      "/avatars/presets/cat.svg",
    );
    expect(q("settings-avatar-reset")).not.toBeNull();
  });

  it("打开弹窗展示 12 个预置头像；选预置成功 → toast + refresh", async () => {
    updateAvatarAction.mockResolvedValue({
      ok: true,
      data: { image: "/avatars/presets/cat.svg" },
    });
    renderAvatarSetting();

    await clickAsync(q("settings-avatar-change")!);
    for (const id of [
      "cat",
      "bear",
      "panda",
      "bunny",
      "frog",
      "chick",
      "penguin",
      "cloud",
      "cactus",
      "mushroom",
      "flower",
      "planet",
    ]) {
      expect(q(`settings-avatar-preset-${id}`)).not.toBeNull();
    }

    await clickAsync(q("settings-avatar-preset-cat")!);

    expect(updateAvatarAction).toHaveBeenCalledWith({ presetId: "cat" });
    expect(toastSuccess).toHaveBeenCalledWith(zhMessages.users.avatar.saved);
    expect(refresh).toHaveBeenCalled();
    expect(q<HTMLImageElement>("settings-avatar-preview-img")?.getAttribute("src")).toBe(
      "/avatars/presets/cat.svg",
    );
  });

  it("action 失败：弹窗内显示错误且保持打开", async () => {
    updateAvatarAction.mockResolvedValue({
      ok: false,
      errors: { form: "失败原因" },
    });
    renderAvatarSetting();

    await clickAsync(q("settings-avatar-change")!);
    await clickAsync(q("settings-avatar-preset-cat")!);

    expect(q("settings-avatar-error")?.textContent).toContain("失败原因");
    expect(q("settings-avatar-preset-cat")).not.toBeNull();
    expect(toastSuccess).not.toHaveBeenCalled();
  });

  it("点击恢复默认头像调用 action(null) 并回到字母头像", async () => {
    updateAvatarAction.mockResolvedValue({ ok: true, data: { image: null } });
    renderAvatarSetting({ image: "/avatars/presets/cat.svg" });

    await clickAsync(q("settings-avatar-reset")!);

    expect(updateAvatarAction).toHaveBeenCalledWith({ presetId: null });
    expect(toastSuccess).toHaveBeenCalledWith(zhMessages.users.avatar.saved);
    expect(q("settings-avatar-preview-img")).toBeNull();
  });

  it("上传超过 2MB 或 .svg：显示对应错误且不发请求", async () => {
    renderAvatarSetting();
    await clickAsync(q("settings-avatar-change")!);
    const input = q<HTMLInputElement>("settings-avatar-file-input")!;

    await pickFiles(input, [
      new File([new Uint8Array(MAX_AVATAR_BYTES + 1)], "big.png", {
        type: "image/png",
      }),
    ]);
    expect(q("settings-avatar-error")?.textContent).toContain(
      zhMessages.users.avatar.tooLarge,
    );

    await pickFiles(input, [
      new File(["<svg/>"], "evil.svg", { type: "image/svg+xml" }),
    ]);
    expect(q("settings-avatar-error")?.textContent).toContain(
      zhMessages.users.avatar.typeNotAllowed,
    );
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it("更新成功后已挂载的其他 UserAvatar 重新请求解析地址", async () => {
    updateAvatarAction.mockResolvedValue({
      ok: true,
      data: { image: "/avatars/presets/cat.svg" },
    });
    renderAvatarSetting(
      {},
      <UserAvatar userId="user-2" name="其他" size={30} />,
    );
    const siblingSrc = () =>
      document.body
        .querySelector('img[src^="/api/avatars/u/user-2"]')
        ?.getAttribute("src");
    const before = siblingSrc();

    await clickAsync(q("settings-avatar-change")!);
    await clickAsync(q("settings-avatar-preset-cat")!);

    const after = siblingSrc();
    expect(after).not.toBe(before);
    expect(after).toMatch(/^\/api\/avatars\/u\/user-2\?v=\d+$/);
  });

  it("上传合法图片：POST /api/avatars 并更新预览、refresh", async () => {
    fetchMock.mockResolvedValue({
      ok: true,
      json: async () => ({
        ok: true,
        data: { image: "/api/avatars/i/x.png" },
      }),
    });
    renderAvatarSetting();
    await clickAsync(q("settings-avatar-change")!);

    await pickFiles(q<HTMLInputElement>("settings-avatar-file-input")!, [
      new File(["png-bytes"], "avatar.png", { type: "image/png" }),
    ]);

    expect(fetchMock).toHaveBeenCalledWith(
      "/api/avatars",
      expect.objectContaining({ method: "POST", body: expect.any(FormData) }),
    );
    expect(toastSuccess).toHaveBeenCalledWith(zhMessages.users.avatar.saved);
    expect(refresh).toHaveBeenCalled();
    expect(q<HTMLImageElement>("settings-avatar-preview-img")?.getAttribute("src")).toBe(
      "/api/avatars/i/x.png",
    );
  });

  it("退出保持窗口内重复点击预置头像不重复提交", async () => {
    updateAvatarAction.mockResolvedValue({
      ok: true,
      data: { image: "/avatars/presets/cat.svg" },
    });
    renderAvatarSetting();
    await clickAsync(q("settings-avatar-change")!);

    await clickAsync(q("settings-avatar-preset-cat")!);
    expect(updateAvatarAction).toHaveBeenCalledTimes(1);

    const bear = q("settings-avatar-preset-bear");
    expect(bear, "preset grid kept mounted during exit hold").not.toBeNull();
    await clickAsync(bear!);
    expect(updateAvatarAction).toHaveBeenCalledTimes(1);
  });
});
