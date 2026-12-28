/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, describe, expect, it, vi } from "vitest";

import type { AppLocale } from "@open-doing/core/i18n/config";
import zh from "@/i18n/messages/zh.json";

import { DialogShell, type DialogShellProps } from "./DialogShell";

function renderShell(props: Omit<DialogShellProps, "open" | "onOpenChange">) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);

  act(() => {
    root.render(
      <NextIntlClientProvider locale={"zh" as AppLocale} messages={zh}>
        <DialogShell open onOpenChange={vi.fn()} {...props} />
      </NextIntlClientProvider>,
    );
  });

  return {
    get content(): Element | null {
      return document.body.querySelector('[data-slot="dialog-content"]');
    },
    unmount(): void {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

describe("DialogShell", () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it("size=confirm 输出 440 宽度类、form 输出 520、structured 输出 900", () => {
    const confirm = renderShell({ size: "confirm", children: "body" });
    expect(confirm.content?.className).toContain("sm:max-w-[440px]");
    confirm.unmount();

    const form = renderShell({ size: "form", children: "body" });
    expect(form.content?.className).toContain("sm:max-w-[520px]");
    form.unmount();

    const structured = renderShell({
      size: "structured",
      children: "body",
    });
    expect(structured.content?.className).toContain("sm:max-w-[900px]");
    structured.unmount();
  });

  it("size=structuredCompact 输出 680 宽度且不固定高度，并渲染 headerActions", () => {
    const harness = renderShell({
      size: "structuredCompact",
      children: "body",
      headerActions: <button data-testid="shell-header-action">expand</button>,
    });

    expect(harness.content?.className).toContain("sm:max-w-[680px]");
    expect(harness.content?.className).not.toContain("h-[min(90dvh,880px)]");
    const action = harness.content?.querySelector('[data-testid="shell-header-action"]');
    expect(action).not.toBeNull();
    expect(action?.parentElement?.className).toContain("top-4");
    expect(action?.parentElement?.className).toContain("h-4");
    expect(action?.parentElement?.className).toContain("items-center");
    harness.unmount();
  });

  it("提供 onSubmit 时 children 与 footer 在同一个 form 内", () => {
    const onSubmit = vi.fn();
    const harness = renderShell({
      title: "t",
      children: <input data-testid="shell-child" />,
      footer: <button data-testid="shell-footer">ok</button>,
      onSubmit,
    });

    const form = harness.content?.querySelector("form");
    expect(form).not.toBeNull();
    expect(form?.querySelector('[data-testid="shell-child"]')).not.toBeNull();
    expect(form?.querySelector('[data-testid="shell-footer"]')).not.toBeNull();
    expect(form?.getAttribute("novalidate")).not.toBeNull();
    expect(form?.className).toContain("flex min-h-0 flex-1 flex-col gap-3");

    const footer = form?.querySelector('[data-slot="dialog-footer"]');
    expect(footer).not.toBeNull();
    expect(footer?.className).toContain("mt-auto");

    act(() => {
      form?.dispatchEvent(new Event("submit", { bubbles: true, cancelable: true }));
    });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    harness.unmount();
  });

  it("footer 位于 DialogFooter 且没有调用方 mt-* 类", () => {
    const harness = renderShell({
      title: "t",
      children: <input data-testid="shell-child" />,
      footer: <button data-testid="shell-footer">ok</button>,
    });

    const footer = harness.content?.querySelector('[data-slot="dialog-footer"]');
    expect(footer).not.toBeNull();
    expect(footer?.parentElement).toBe(harness.content);
    expect(footer?.querySelector('[data-testid="shell-footer"]')).not.toBeNull();
    expect(footer?.className).not.toMatch(/\bmt-/);
    harness.unmount();
  });

  it("contentProps 的 data-testid 透传到 DialogContent", () => {
    const harness = renderShell({
      children: "body",
      contentProps: { "data-testid": "shell-dialog" },
    });

    expect(
      harness.content?.getAttribute("data-testid"),
    ).toBe("shell-dialog");
    harness.unmount();
  });
});
