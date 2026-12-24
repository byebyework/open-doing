import type { Editor } from "@tiptap/core";
import Image from "@tiptap/extension-image";
import { TableKit } from "@tiptap/extension-table/kit";
import { DOMParser as ProseMirrorDOMParser } from "@tiptap/pm/model";
import { TextSelection } from "@tiptap/pm/state";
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
    TableKit.configure({
      table: {
        resizable: false,
        renderWrapper: true,
        allowTableNodeSelection: true,
      },
      tableCell: {},
      tableHeader: {},
      tableRow: {},
    }),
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

/** 粗略识别剪贴板中的 Markdown 表格，避免把普通多行文本误拦截。 */
export function looksLikeMarkdownTable(text: string): boolean {
  const lines = text.split(/\r?\n/);
  return lines.some((line, index) => {
    if (index === 0 || !line.includes("|")) return false;
    const previous = lines[index - 1];
    return previous.includes("|") && MARKDOWN_TABLE_SEPARATOR_LINE.test(line);
  });
}

const MARKDOWN_TABLE_SEPARATOR_LINE =
  /^\s*\|?\s*:?-{1,}:?\s*(\|\s*:?-{1,}:?\s*)*\|?\s*$/;

/** 把完整 Markdown 片段解析为 ProseMirror 内容并插入当前选区。 */
export function insertMarkdownText(editor: Editor, markdown: string): boolean {
  const storage = editor.storage as Editor["storage"] & {
    markdown?: { parser: { parse(content: string): string } };
  };
  const html = storage.markdown?.parser.parse(markdown);
  if (!html) return false;

  const dom = new DOMParser().parseFromString(html, "text/html").body;
  const parsed = ProseMirrorDOMParser.fromSchema(editor.schema).parse(dom);
  const content = parsed.firstChild?.toJSON();
  if (!content) return false;
  return editor.chain().focus().insertContent(content).run();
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
  | "table"
  | "horizontalRule";

export type TableCommandKey =
  | "insertTable"
  | "addRowBefore"
  | "addRowAfter"
  | "addColumnBefore"
  | "addColumnAfter"
  | "deleteRow"
  | "deleteColumn"
  | "toggleHeader"
  | "deleteTable";

/** `/` 菜单项（顺序即键盘 ↑↓ 的顺序）。 */
export const SLASH_COMMAND_KEYS: EditorCommandKey[] = [
  "heading1",
  "heading2",
  "bulletList",
  "orderedList",
  "blockquote",
  "codeBlock",
  "table",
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
    case "table":
      return editor
        .chain()
        .focus()
        .insertTable({ rows: 3, cols: 3, withHeaderRow: true })
        .run();
  }
}

/** 表格上下文工具条命令；调用方只在 selection 位于表格内时展示。 */
export function runTableCommand(editor: Editor, key: TableCommandKey): boolean {
  const chain = editor.chain().focus();
  switch (key) {
    case "insertTable":
      return chain.insertTable({ rows: 3, cols: 3, withHeaderRow: true }).run();
    case "addRowBefore":
      return chain.addRowBefore().run();
    case "addRowAfter":
      return chain.addRowAfter().run();
    case "addColumnBefore":
      return chain.addColumnBefore().run();
    case "addColumnAfter":
      return chain.addColumnAfter().run();
    case "deleteRow":
      return chain.deleteRow().run();
    case "deleteColumn":
      return chain.deleteColumn().run();
    case "toggleHeader":
      return chain.toggleHeaderRow().run();
    case "deleteTable":
      return chain.deleteTable().run();
  }
}

const MARKDOWN_TABLE_SEPARATOR_CELL = /^:?-{1,}:?$/;

/** 拆分一行 Markdown 表格单元格，兼容单元格内转义的 `\|`。 */
function splitMarkdownTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  const cells: string[] = [];
  let current = "";

  for (let i = 0; i < trimmed.length; i += 1) {
    const char = trimmed[i];
    if (char === "\\" && trimmed[i + 1] === "|") {
      current += "|";
      i += 1;
    } else if (char === "|") {
      cells.push(current.trim());
      current = "";
    } else {
      current += char;
    }
  }
  cells.push(current.trim());
  return cells;
}

/**
 * 在分隔行按回车时，把相邻的「表头段落 + Markdown 分隔段落」转成可编辑表格，
 * 并补一行空正文。只处理顶层连续两段，避免误伤代码块和已有表格。
 */
export function convertMarkdownTableInput(editor: Editor): boolean {
  if (editor.isActive("table")) return false;

  const { state } = editor;
  const { $from } = state.selection;
  if ($from.depth === 0) return false;

  const separatorNode = $from.parent;
  if (separatorNode.type.name !== "paragraph") return false;

  const separatorCells = splitMarkdownTableRow(separatorNode.textContent);
  if (
    separatorCells.length < 2 ||
    !separatorCells.every((cell) => MARKDOWN_TABLE_SEPARATOR_CELL.test(cell))
  ) {
    return false;
  }

  const index = $from.index(0);
  if (index <= 0) return false;

  const headerNode = state.doc.child(index - 1);
  if (headerNode.type.name !== "paragraph") return false;

  const headerCells = splitMarkdownTableRow(headerNode.textContent);
  if (headerCells.length !== separatorCells.length) return false;

  const tableType = state.schema.nodes.table;
  const rowType = state.schema.nodes.tableRow;
  const headerCellType = state.schema.nodes.tableHeader;
  const cellType = state.schema.nodes.tableCell;
  if (!tableType || !rowType || !headerCellType || !cellType) return false;

  const createCell = (text: string, isHeader: boolean) => {
    const paragraph = state.schema.nodes.paragraph.create(
      null,
      text ? state.schema.text(text) : null,
    );
    return (isHeader ? headerCellType : cellType).create(null, paragraph);
  };

  const headerRow = rowType.create(
    null,
    headerCells.map((text) => createCell(text, true)),
  );
  const bodyRow = rowType.create(
    null,
    separatorCells.map(() => createCell("", false)),
  );
  const table = tableType.create(null, [headerRow, bodyRow]);

  const headerPos = $from.posAtIndex(index - 1, 0);
  const separatorPos = $from.posAtIndex(index, 0);
  const separatorEnd = separatorPos + separatorNode.nodeSize;
  const tr = state.tr.replaceWith(headerPos, separatorEnd, table);

  const insertedTable = tr.doc.nodeAt(headerPos);
  const insertedHeaderRow = insertedTable?.firstChild;
  if (insertedTable && insertedHeaderRow) {
    const firstBodyCellPos = headerPos + 1 + insertedHeaderRow.nodeSize + 1 + 1;
    tr.setSelection(TextSelection.near(tr.doc.resolve(firstBodyCellPos)));
  }

  editor.view.dispatch(tr.scrollIntoView());
  editor.view.focus();
  return true;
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
