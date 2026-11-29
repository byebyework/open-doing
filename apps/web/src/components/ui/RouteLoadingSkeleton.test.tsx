import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import RouteLoadingSkeleton from "./RouteLoadingSkeleton";

describe("RouteLoadingSkeleton", () => {
  it("渲染骨架根节点且剥标签后无任何可见文本", () => {
    const html = renderToStaticMarkup(<RouteLoadingSkeleton />);
    expect(html).toContain('data-testid="route-loading-skeleton"');
    expect(html.replace(/<[^>]+>/g, "").trim()).toBe("");
  });

  it("颜色只用 token，无 hex 字面量", () => {
    const html = renderToStaticMarkup(<RouteLoadingSkeleton />);
    expect(html).not.toMatch(/#[0-9a-fA-F]{3,8}/);
  });
});
