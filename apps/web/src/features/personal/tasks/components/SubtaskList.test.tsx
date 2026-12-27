/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import zh from "@/i18n/messages/zh.json";
import type { Subtask } from "@open-doing/types";

import { SubtaskList } from "./SubtaskList";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const subtask: Subtask = {
  id: "subtask-1",
  taskId: "task-1",
  title: "输出评审意见",
  completed: false,
  createdAt: "2026-10-01T00:00:00.000Z",
};

let container: HTMLDivElement;
let root: Root;

beforeEach(() => {
  container = document.createElement("div");
  document.body.appendChild(container);
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

function renderList(props: Partial<Parameters<typeof SubtaskList>[0]> = {}) {
  act(() => {
    root.render(
      <NextIntlClientProvider locale="zh" messages={zh}>
        <SubtaskList subtasks={props.subtasks ?? [subtask]} {...props} />
      </NextIntlClientProvider>,
    );
  });
}

function setValue(element: HTMLInputElement | HTMLTextAreaElement, value: string) {
  act(() => {
    const prototype = element instanceof HTMLTextAreaElement
      ? window.HTMLTextAreaElement.prototype
      : window.HTMLInputElement.prototype;
    const setter = Object.getOwnPropertyDescriptor(prototype, "value")!.set!;
    setter.call(element, value);
    element.dispatchEvent(new Event("input", { bubbles: true }));
  });
}

function click(element: Element) {
  return act(async () => {
    element.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
    await Promise.resolve();
  });
}

describe("SubtaskList interaction contracts", () => {
  it("read-only mode disables checkboxes and hides adding", () => {
    renderList({ onToggle: undefined, onAdd: undefined, onRemove: undefined });

    const checkbox = document.body.querySelector<HTMLButtonElement>('[role="checkbox"]');
    expect(checkbox?.disabled || checkbox?.getAttribute("aria-disabled")).toBeTruthy();
    expect(document.body.querySelector('[data-testid="subtask-input"]')).toBeNull();
  });

  it("adds from button and clears the draft", async () => {
    const onAdd = vi.fn(async () => {});
    renderList({ subtasks: [], onAdd });

    const input = document.body.querySelector<HTMLInputElement>('[data-testid="subtask-input"]')!;
    setValue(input, "新子任务");
    const button = document.body.querySelector<HTMLButtonElement>('[data-testid="subtask-add-button"]')!;
    await click(button);

    expect(onAdd).toHaveBeenCalledWith("新子任务");
    expect(input.value).toBe("");
  });

  it("reveals the add action only after draft text exists", () => {
    renderList({ subtasks: [], onAdd: async () => {} });

    const input = document.body.querySelector<HTMLInputElement>('[data-testid="subtask-input"]')!;
    expect(document.body.querySelector('[data-testid="subtask-add-button"]')).toBeNull();

    setValue(input, "新子任务");

    expect(document.body.querySelector('[data-testid="subtask-add-button"]')).not.toBeNull();
  });

  it("adds from Enter key", async () => {
    const onAdd = vi.fn(async () => {});
    renderList({ subtasks: [], onAdd });

    const input = document.body.querySelector<HTMLInputElement>('[data-testid="subtask-input"]')!;
    setValue(input, "键盘子任务");
    await act(async () => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true }));
      await Promise.resolve();
    });

    expect(onAdd).toHaveBeenCalledWith("键盘子任务");
  });

  it("Escape clears the subtask draft", () => {
    renderList({ subtasks: [], onAdd: async () => {} });
    const input = document.body.querySelector<HTMLInputElement>('[data-testid="subtask-input"]')!;
    setValue(input, "临时子任务");

    act(() => {
      input.dispatchEvent(new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true }));
    });

    expect(input.value).toBe("");
    expect(document.body.querySelector('[data-testid="subtask-add-button"]')).toBeNull();
  });

  it("removes a subtask", async () => {
    const onRemove = vi.fn(async () => {});
    renderList({ onRemove });

    const deleteButton = Array.from(document.body.querySelectorAll("button")).find((button) =>
      button.textContent?.includes("删除"),
    )!;
    await click(deleteButton);

    expect(onRemove).toHaveBeenCalledWith(subtask.id);
  });
});
