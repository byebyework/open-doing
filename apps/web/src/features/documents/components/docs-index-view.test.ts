import { describe, expect, it } from "vitest";

import { getDocumentExcerpt } from "./docs-index-view";

describe("getDocumentExcerpt", () => {
  it("移除常见 Markdown 标记但保留链接文字", () => {
    const markdown = [
      "# 文档标题",
      "",
      "这是 **重点**、*斜体*、[产品文档](https://example.com) 和 `code`。",
      "",
      "- 第一项",
      "- 第二项",
    ].join("\n");

    expect(getDocumentExcerpt(markdown, { title: "文档标题" })).toBe(
      "这是 重点、斜体、产品文档 和 code。 第一项 第二项",
    );
  });

  it("清理编辑器序列化产生的反斜杠转义", () => {
    expect(
      getDocumentExcerpt("参见 \\[链接文字\\](https://example.com) 说明"),
    ).toBe("参见 链接文字 说明");
  });

  it("把 Markdown 表格压成纯文本并丢弃分隔行", () => {
    const markdown = [
      "| 模块 | 状态 |",
      "| --- | --- |",
      "| 文档列表 | 已完成 |",
      "| 置顶卡片 | 进行中 |",
    ].join("\n");

    expect(getDocumentExcerpt(markdown)).toBe(
      "模块 状态 文档列表 已完成 置顶卡片 进行中",
    );
  });

  it("移除图片语法和代码围栏标记", () => {
    const markdown = [
      "![架构图](https://example.com/a.png)",
      "",
      "```ts",
      "const enabled = true;",
      "```",
    ].join("\n");

    expect(getDocumentExcerpt(markdown)).toBe("const enabled = true;");
  });

  it("正文开头是标题时去重", () => {
    expect(
      getDocumentExcerpt("# 周会记录\n\n讨论发布范围。", { title: "周会记录" }),
    ).toBe("讨论发布范围。");
  });

  it("按字符数截断并补充省略号", () => {
    expect(getDocumentExcerpt("一二三四五六七八九十", { maxLength: 8 })).toBe(
      "一二三四五六七八…",
    );
  });

  it("没有可读文本时返回 null", () => {
    expect(getDocumentExcerpt("![only image](https://example.com/a.png)")).toBeNull();
    expect(getDocumentExcerpt("   \n\n  ")).toBeNull();
  });
});
