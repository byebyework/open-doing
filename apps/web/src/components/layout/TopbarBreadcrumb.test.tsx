/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { TopbarBreadcrumb } from "./TopbarBreadcrumb";

describe("TopbarBreadcrumb", () => {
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
    document.body.querySelector("[data-app-topbar-context]")?.remove();
  });

  it("存在 Topbar 上下文插槽时传送面包屑，原位置不重复渲染", () => {
    const slot = document.createElement("div");
    slot.setAttribute("data-app-topbar-context", "");
    document.body.appendChild(slot);

    act(() => {
      root.render(
        <TopbarBreadcrumb
          ariaLabel="面包屑"
          items={[{ label: "空间" }, { label: "项目", href: "/projects" }, { label: "官网改版" }]}
        />,
      );
    });

    const nav = slot.querySelector("nav[aria-label='面包屑']");
    expect(nav).not.toBeNull();
    expect(nav?.textContent).toContain("官网改版");
    expect(container.querySelector("nav[aria-label='面包屑']")).toBeNull();
  });

  it("没有 Topbar 上下文插槽时保留在原文档流", () => {
    act(() => {
      root.render(
        <TopbarBreadcrumb
          ariaLabel="面包屑"
          items={[{ label: "空间" }, { label: "项目" }]}
        />,
      );
    });

    expect(container.querySelector("nav[aria-label='面包屑']")).not.toBeNull();
  });
});
