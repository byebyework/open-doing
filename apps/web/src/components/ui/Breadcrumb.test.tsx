import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Breadcrumb } from "./Breadcrumb";

function render(items: Parameters<typeof Breadcrumb>[0]["items"]): string {
  return renderToStaticMarkup(
    <Breadcrumb ariaLabel="面包屑" items={items} />,
  );
}

describe("Breadcrumb", () => {
  it("中间段带 href 渲染为链接,末段为加粗当前页", () => {
    const html = render([
      { label: "Xteam" },
      { label: "项目", href: "/space/team-2/projects" },
      { label: "网站改版" },
    ]);
    expect(html).toContain('href="/space/team-2/projects"');
    expect(html).toContain("<strong");
    expect(html).toContain("网站改版");
  });

  it("无 href 的非末段保持纯文本 span", () => {
    const html = render([
      { label: "管理控制台" },
      { label: "用户列表", href: "/admin/users" },
      { label: "林夏" },
    ]);
    expect(html).toContain("管理控制台");
  });

  it("分隔符带 aria-hidden,nav 携带 aria-label", () => {
    const html = render([
      { label: "个人空间" },
      { label: "项目", href: "/space/personal/projects" },
      { label: "网站改版" },
    ]);
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain('aria-label="面包屑"');
    expect((html.match(/aria-hidden="true"/g) ?? []).length).toBe(2);
  });

  it("单项面包屑不渲染分隔符", () => {
    const html = render([{ label: "网站改版" }]);
    expect(html).not.toContain('aria-hidden="true"');
    expect(html).toContain("<strong");
  });

  it("末段 strong 带 truncate、aria-current,链接段带 no-underline", () => {
    const html = render([
      { label: "项目", href: "/space/personal/projects" },
      { label: "一个非常非常长的项目名称用于验证截断类存在" },
    ]);
    expect(html).toContain("truncate");
    expect(html).toContain("no-underline");
    expect(html).toContain('aria-current="page"');
    expect(html).toContain("min-h-8");
    expect(html).toContain("focus-visible:ring-[3px]");
  });

  it("合并追加到 nav 的 className", () => {
    const html = renderToStaticMarkup(
      <Breadcrumb ariaLabel="面包屑" items={[{ label: "任务" }]} className="mb-4" />,
    );
    expect(html).toContain("mb-4");
  });
});
