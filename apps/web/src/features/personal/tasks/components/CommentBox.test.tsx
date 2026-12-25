/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { NextIntlClientProvider } from "next-intl";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import zh from "@/i18n/messages/zh.json";

import { CommentBox, type CommentBoxProps } from "./CommentBox";

(globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const comments: CommentBoxProps["comments"] = [
  {
    id: "comment-1",
    taskId: "task-1",
    authorId: "user-1",
    authorName: "林夏",
    content: "第一条评论",
    createdAt: "2026-10-01T08:00:00.000Z",
  },
  {
    id: "comment-2",
    taskId: "task-1",
    authorId: "user-2",
    authorName: "周牧",
    content: "第二条评论",
    createdAt: "2026-10-01T09:00:00.000Z",
  },
];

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

function renderBox(props: Partial<CommentBoxProps> = {}) {
  act(() => {
    root.render(
      <NextIntlClientProvider locale="zh" messages={zh}>
        <CommentBox
          comments={comments}
          currentUserId="user-1"
          onAdd={props.onAdd ?? (async () => {})}
          onDelete={props.onDelete}
        />
      </NextIntlClientProvider>,
    );
  });
}

function setTextarea(value: string) {
  const textarea = document.body.querySelector("textarea")!;
  act(() => {
    const setter = Object.getOwnPropertyDescriptor(window.HTMLTextAreaElement.prototype, "value")!.set!;
    setter.call(textarea, value);
    textarea.dispatchEvent(new Event("input", { bubbles: true }));
  });
  return textarea;
}

async function clickButton(name: string) {
  const button = Array.from(document.body.querySelectorAll("button")).find((candidate) =>
    candidate.textContent?.includes(name),
  )!;
  await act(async () => {
    button.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, button: 0 }));
    await Promise.resolve();
  });
}

describe("CommentBox interaction contracts", () => {
  it("renders comments and only the current author sees delete", () => {
    renderBox({ onDelete: async () => {} });

    expect(document.body.textContent).toContain("林夏");
    expect(document.body.textContent).toContain("第一条评论");
    expect(document.body.textContent).toContain("第二条评论");
    expect(Array.from(document.body.querySelectorAll("button")).filter((b) => b.textContent?.includes("删除"))).toHaveLength(1);
  });

  it("submits a trimmed comment and clears the editor", async () => {
    const onAdd = vi.fn(async () => {});
    renderBox({ onAdd });

    const textarea = setTextarea("  新评论内容  ");
    await clickButton("发表评论");

    expect(onAdd).toHaveBeenCalledWith("新评论内容");
    expect(textarea.value).toBe("");
  });

  it("cancel clears the draft", async () => {
    renderBox();

    const textarea = setTextarea("待取消");
    await clickButton("取消");

    expect(textarea.value).toBe("");
  });

  it("deletes a comment", async () => {
    const onDelete = vi.fn(async () => {});
    renderBox({ onDelete });

    await clickButton("删除");

    expect(onDelete).toHaveBeenCalledWith("comment-1");
  });
});
