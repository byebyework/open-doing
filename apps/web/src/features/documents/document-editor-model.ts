import type { Editor } from "@tiptap/core";
import Image from "@tiptap/extension-image";
import StarterKit from "@tiptap/starter-kit";
import { Markdown } from "tiptap-markdown";

import { uploadDocumentImage } from "./upload-document-image";

/**
 * 文档编辑器的扩展集（spec 已定：StarterKit 常规节点 + Image，markdown
 * 唯一事实源）。往返以无损为准：trailingNode 关掉（隐形尾段会破坏逐字
 * 往返），html 序列化关掉。
 */
export function documentEditorExtensions() {
  return [
    StarterKit.configure({
      trailingNode: false,
    }),
    Image.configure({ allowBase64: false }),
    Markdown.configure({ html: false, bulletListMarker: "-" }),
  ];
}

/** 取编辑器当前 markdown（tiptap-markdown 未做 Storage 增强类型，这里收口）。 */
export function getMarkdown(editor: Editor): string {
  const storage = editor.storage as Editor["storage"] & {
    markdown: { getMarkdown(): string };
  };
  return storage.markdown.getMarkdown();
}

export type EditorCommandKey =
  | "bold"
  | "italic"
  | "heading1"
  | "heading2"
  | "bulletList"
  | "orderedList"
  | "blockquote"
  | "codeBlock"
  | "image"
  | "horizontalRule";

/** `/` 菜单项（顺序即键盘 ↑↓ 的顺序）。 */
export const SLASH_COMMAND_KEYS: EditorCommandKey[] = [
  "heading1",
  "heading2",
  "bulletList",
  "orderedList",
  "blockquote",
  "codeBlock",
  "image",
  "horizontalRule",
];

/** 选区浮出工具栏按钮（B/I/H2/列表/引用/代码块/图片）。 */
export const TOOLBAR_COMMAND_KEYS: EditorCommandKey[] = [
  "bold",
  "italic",
  "heading2",
  "bulletList",
  "blockquote",
  "codeBlock",
  "image",
];

export interface SelectionToolbarState {
  x: number;
  y: number;
  bold: boolean;
  italic: boolean;
}

/** 选区浮出工具栏状态：折叠选区返回 null，否则给视口坐标与激活标记。 */
export function selectionToolbarState(editor: Editor): SelectionToolbarState | null {
  const { from, to, empty } = editor.state.selection;
  if (empty) return null;
  const start = editor.view.coordsAtPos(from);
  const end = editor.view.coordsAtPos(to);
  return {
    x: Math.max(12, (start.left + end.right) / 2 - 110),
    y: Math.max(8, Math.min(start.top, end.top) - 44),
    bold: editor.isActive("bold"),
    italic: editor.isActive("italic"),
  };
}

export interface SlashMenuState {
  x: number;
  y: number;
}

/**
 * `/` 菜单触发判定：光标前文本以 `/` 结尾即浮出（照原型：每次键入 `/` 都
 * 触发，不要求前置空白——中文没有分词空格）。
 */
export function slashMenuState(editor: Editor): SlashMenuState | null {
  const { $from } = editor.state.selection;
  const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, " ");
  if (!textBefore.endsWith("/")) return null;
  const coords = editor.view.coordsAtPos(editor.state.selection.from);
  return { x: Math.max(12, coords.left), y: coords.bottom + 6 };
}

/** 执行工具栏 / 菜单命令；image 返回 false 交给调用方打开文件选择器。 */
export function runEditorCommand(editor: Editor, key: EditorCommandKey): boolean {
  switch (key) {
    case "bold":
      return editor.chain().focus().toggleBold().run();
    case "italic":
      return editor.chain().focus().toggleItalic().run();
    case "heading1":
      return editor.chain().focus().toggleHeading({ level: 1 }).run();
    case "heading2":
      return editor.chain().focus().toggleHeading({ level: 2 }).run();
    case "bulletList":
      return editor.chain().focus().toggleBulletList().run();
    case "orderedList":
      return editor.chain().focus().toggleOrderedList().run();
    case "blockquote":
      return editor.chain().focus().toggleBlockquote().run();
    case "codeBlock":
      return editor.chain().focus().toggleCodeBlock().run();
    case "horizontalRule":
      return editor.chain().focus().setHorizontalRule().run();
    case "image":
      return false;
  }
}

/** 执行 `/` 菜单项：先清掉触发用的行尾 `/`，再执行块级命令。 */
export function executeSlashCommand(editor: Editor, key: EditorCommandKey): boolean {
  const { $from } = editor.state.selection;
  const textBefore = $from.parent.textBetween(0, $from.parentOffset, undefined, " ");
  if (textBefore.endsWith("/")) {
    const slashPos = $from.pos - 1;
    editor.commands.command(({ tr }) => {
      tr.delete(slashPos, slashPos + 1);
      return true;
    });
  }
  return runEditorCommand(editor, key);
}

/** 粘贴 / 拖拽事件里的第一个图片文件；没有图片返回 null。 */
export function imageFileFromDataTransfer(dataTransfer: DataTransfer | null): File | null {
  if (!dataTransfer) return null;
  for (const file of Array.from(dataTransfer.files)) {
    if (file.type.startsWith("image/")) return file;
  }
  return null;
}

export interface ImageUploadHooks {
  onProgress: (percent: number) => void;
  onError: (error: unknown) => void;
  onSettled: () => void;
}

/** 上传并把返回的相对 url 插成 Image 节点；失败回调 onError，不插入。 */
export async function uploadAndInsertImage(
  editor: Editor,
  file: File,
  hooks: ImageUploadHooks,
): Promise<void> {
  try {
    const uploaded = await uploadDocumentImage(file, hooks.onProgress);
    if (editor.isDestroyed) return;
    editor
      .chain()
      .focus()
      .setImage({ src: uploaded.url, alt: file.name })
      .run();
  } catch (error) {
    hooks.onError(error);
  } finally {
    hooks.onSettled();
  }
}
