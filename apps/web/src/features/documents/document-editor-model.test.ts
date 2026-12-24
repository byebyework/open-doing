/**
 * @vitest-environment jsdom
 */
import { Editor } from "@tiptap/core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

/**
 * 编辑器模型探针：真实 Tiptap Editor（jsdom）直连 document-editor-model 的
 * 纯函数——markdown 往返保真、浮出工具栏状态与命令、slash 菜单判定、
 * 图片上传流。组件层交互（保存防抖 / 菜单）见 DocumentEditor.test.tsx。
 */

const { uploadDocumentImage } = vi.hoisted(() => ({
  uploadDocumentImage: vi.fn(),
}));

vi.mock("@/features/documents/upload-document-image", () => ({
  uploadDocumentImage,
}));

const {
  documentEditorExtensions,
  getMarkdown,
  looksLikeMarkdownTable,
  insertMarkdownText,
  selectionToolbarState,
  slashMenuState,
  executeSlashCommand,
  runEditorCommand,
  runTableCommand,
  convertMarkdownTableInput,
  uploadAndInsertImage,
  imageFileFromDataTransfer,
} = await import("./document-editor-model");

/** 固定样例（无损功能集：标题/段落/行内样式/列表/引用/代码块/分割线/图片）。 */
const SAMPLE = [
  "# 需求方案 v2",
  "",
  "正文段落，含 **加粗** 与 *斜体* 与 `行内代码`。",
  "",
  "## 背景",
  "",
  "- 项目一",
  "- 项目二",
  "",
  "1. 第一",
  "2. 第二",
  "",
  "> 引用一行",
  "",
  "```js",
  "const a = 1;",
  "```",
  "",
  "---",
  "",
  "![示意图](/api/documents/images/abc.png)",
].join("\n");

// WHY: jsdom 的 Range 没有 getClientRects，ProseMirror coordsAtPos 需要它；
// 浏览器/真实 jsdom 差异，补零矩形让坐标走通（断言只看存在性不看数值）。
if (typeof Range !== "undefined" && !Range.prototype.getClientRects) {
  const zeroRect = { left: 0, right: 0, top: 0, bottom: 0, width: 0, height: 0, x: 0, y: 0 };
  Range.prototype.getClientRects = function () {
    return [zeroRect as DOMRect] as unknown as DOMRectList;
  };
  Range.prototype.getBoundingClientRect = function () {
    return zeroRect as DOMRect;
  };
}

function createSampleEditor(content: string): Editor {
  return new Editor({ extensions: documentEditorExtensions(), content });
}

let editor: Editor | null = null;

beforeEach(() => {
  uploadDocumentImage.mockReset();
});

afterEach(() => {
  editor?.destroy();
  editor = null;
});

describe("document-editor-model", () => {
  describe("markdown 往返保真", () => {
    it("固定样例 load → getMarkdown 逐字相等", () => {
      editor = createSampleEditor(SAMPLE);
      expect(getMarkdown(editor!)).toBe(SAMPLE);
    });

    it("空内容往返为空串", () => {
      editor = createSampleEditor("");
      expect(getMarkdown(editor!)).toBe("");
    });

    it("Markdown 表格解析为表格节点并序列化回 Markdown", () => {
      editor = createSampleEditor([
        "| 名称 | 状态 |",
        "| --- | --- |",
        "| 需求文档 | 进行中 |",
      ].join("\n"));

      expect(editor!.isActive("table")).toBe(true);
      const markdown = getMarkdown(editor!);
      expect(markdown).toContain("| 名称");
      expect(markdown).toContain("| ---");
      expect(markdown).toContain("需求文档");
      expect(markdown).toContain("进行中");
    });

    it("剪贴板 Markdown 表格可识别并插入为表格节点", () => {
      const text = ["| 名称 | 状态 |", "| --- | --- |", "| 需求文档 | 进行中 |"].join("\n");
      expect(looksLikeMarkdownTable(text)).toBe(true);
      expect(looksLikeMarkdownTable("普通\n多行文本")).toBe(false);

      editor = createSampleEditor("");
      expect(insertMarkdownText(editor!, text)).toBe(true);
      expect(editor!.isActive("table")).toBe(true);
      expect(getMarkdown(editor!)).toContain("需求文档");
    });
  });

  describe("选中浮出工具栏", () => {
    it("折叠选区不出工具栏；非折叠给出位置与激活标记", () => {
      editor = createSampleEditor("选中文字");
      expect(selectionToolbarState(editor)).toBeNull();

      editor.commands.setTextSelection({ from: 1, to: 3 });
      const state = selectionToolbarState(editor);
      expect(state).not.toBeNull();
      expect(state?.bold).toBe(false);
      expect(state?.italic).toBe(false);
    });

    it("bold 命令切换激活态并写入 markdown", () => {
      editor = createSampleEditor("选中文字");
      editor.commands.setTextSelection({ from: 1, to: 3 });

      expect(runEditorCommand(editor, "bold")).toBe(true);
      expect(selectionToolbarState(editor)?.bold).toBe(true);
      expect(getMarkdown(editor!)).toBe("**选中**文字");
    });

    it("heading2 命令把选中段落转标题", () => {
      editor = createSampleEditor("普通段落");
      editor.commands.setTextSelection({ from: 1, to: 3 });

      runEditorCommand(editor, "heading2");
      expect(getMarkdown(editor!)).toBe("## 普通段落");
    });

    it("table 命令插入带表头的 3×3 表格", () => {
      editor = createSampleEditor("");
      expect(runEditorCommand(editor, "table")).toBe(true);

      expect(editor!.isActive("table")).toBe(true);
      expect(getMarkdown(editor!)).toContain("| ---");
      let rowCount = 0;
      editor!.state.doc.descendants((node) => {
        if (node.type.name === "tableRow") rowCount += 1;
      });
      expect(rowCount).toBe(3);
    });

    it("表格命令在当前表格内追加行", () => {
      editor = createSampleEditor("");
      runEditorCommand(editor, "table");

      expect(runTableCommand(editor!, "addRowAfter")).toBe(true);
      let rowCount = 0;
      editor!.state.doc.descendants((node) => {
        if (node.type.name === "tableRow") rowCount += 1;
      });
      expect(rowCount).toBe(4);
    });

    it("分隔行回车把相邻表头和分隔段转换为表格", () => {
      editor = createSampleEditor("");
      editor.commands.setContent({
        type: "doc",
        content: [
          {
            type: "paragraph",
            content: [{ type: "text", text: "| 名称 | 状态 |" }],
          },
          {
            type: "paragraph",
            content: [{ type: "text", text: "| --- | --- |" }],
          },
        ],
      });
      const separatorPos = editor.state.doc.resolve(editor.state.doc.content.size - 1);
      editor.commands.setTextSelection(separatorPos.pos);

      expect(convertMarkdownTableInput(editor!)).toBe(true);
      expect(editor!.isActive("table")).toBe(true);
      const markdown = getMarkdown(editor!);
      expect(markdown).toContain("名称");
      expect(markdown).toContain("状态");
      expect(markdown).toContain("| --- | --- |");
    });
  });

  describe("slash 菜单", () => {
    it("行尾 lone slash 触发，坐标来自光标", () => {
      editor = createSampleEditor("要点/");
      editor.commands.setTextSelection({ from: 4, to: 4 });
      const state = slashMenuState(editor);
      expect(state).not.toBeNull();
      expect(typeof state?.x).toBe("number");
      expect(typeof state?.y).toBe("number");
    });

    it("光标离开行尾 slash 即关闭", () => {
      editor = createSampleEditor("要点/其他");
      editor.commands.setTextSelection({ from: 5, to: 5 });
      expect(slashMenuState(editor)).toBeNull();
    });

    it("执行 slash 项先清掉行尾 slash 再转标题", () => {
      editor = createSampleEditor("要点/");
      editor.commands.setTextSelection({ from: 4, to: 4 });

      expect(executeSlashCommand(editor, "heading2")).toBe(true);
      expect(getMarkdown(editor!)).toBe("## 要点");
    });

    it("image 项返回 false 交给调用方开文件选择器", () => {
      editor = createSampleEditor("/");
      editor.commands.setTextSelection({ from: 2, to: 2 });
      expect(executeSlashCommand(editor, "image")).toBe(false);
    });
  });

  describe("图片上传流", () => {
    it("上传成功后插入相对 url 的 Image 节点：markdown 含 /api/documents/images/", async () => {
      editor = createSampleEditor("");
      uploadDocumentImage.mockResolvedValue({
        key: "k.png",
        url: "/api/documents/images/k.png",
      });

      const file = new File(["x"], "shot.png", { type: "image/png" });
      const onProgress = vi.fn();
      const onError = vi.fn();
      const onSettled = vi.fn();

      await uploadAndInsertImage(editor, file, { onProgress, onError, onSettled });

      expect(uploadDocumentImage).toHaveBeenCalledWith(file, onProgress);
      expect(onError).not.toHaveBeenCalled();
      expect(onSettled).toHaveBeenCalledTimes(1);
      expect(getMarkdown(editor!)).toContain(
        "![shot.png](/api/documents/images/k.png)",
      );
    });

    it("上传失败回调 onError，不插入节点", async () => {
      editor = createSampleEditor("");
      uploadDocumentImage.mockRejectedValue(new Error("too large"));

      const onError = vi.fn();
      await uploadAndInsertImage(editor, new File(["x"], "a.png", { type: "image/png" }), {
        onProgress: vi.fn(),
        onError,
        onSettled: vi.fn(),
      });

      expect(onError).toHaveBeenCalledTimes(1);
      expect(getMarkdown(editor!)).toBe("");
    });

    it("imageFileFromDataTransfer 取第一个图片文件，非图片返回 null", () => {
      const png = new File(["x"], "a.png", { type: "image/png" });
      const pdf = new File(["x"], "a.pdf", { type: "application/pdf" });

      expect(imageFileFromDataTransfer({ files: [pdf, png] } as unknown as DataTransfer)).toBe(png);
      expect(imageFileFromDataTransfer({ files: [pdf] } as unknown as DataTransfer)).toBeNull();
      expect(imageFileFromDataTransfer(null)).toBeNull();
    });
  });
});
