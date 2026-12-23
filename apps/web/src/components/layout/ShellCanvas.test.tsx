/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = { collapsed: false };
vi.mock("./SidebarShell", () => ({
  useSidebarCollapsed: () => state.collapsed,
}));

import { ShellCanvas } from "./ShellCanvas";

describe("ShellCanvas", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;

  beforeEach(() => {
    state.collapsed = false;
    container = document.createElement("div");
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    act(() => root.unmount());
    container.remove();
  });

  function render() {
    act(() => {
      root.render(
        <ShellCanvas topbar={<header data-testid="topbar">T</header>}>
          <div data-testid="body">B</div>
        </ShellCanvas>,
      );
    });
  }

  it("expanded desktop canvas has no left margin but keeps ml-2 on mobile", () => {
    render();
    const canvas = container.firstElementChild as HTMLElement;
    expect(canvas.className).toContain("ml-2");
    expect(canvas.className).toContain("min-[861px]:ml-0");
    expect(canvas.className).toContain("my-2");
    expect(canvas.className).toContain("mr-2");
    expect(canvas.className).toContain("rounded-xl");
    expect(canvas.className).toContain("overflow-clip");
  });

  it("collapsed canvas adds ml-2 on desktop too", () => {
    state.collapsed = true;
    render();
    const canvas = container.firstElementChild as HTMLElement;
    expect(canvas.className).toContain("ml-2");
    expect(canvas.className).not.toContain("min-[861px]:ml-0");
  });

  it("renders topbar and body inside the card without an internal scroll region", () => {
    render();
    const canvas = container.firstElementChild as HTMLElement;
    expect(canvas.querySelector('[data-testid="topbar"]')).not.toBeNull();
    const main = canvas.querySelector("main")!;
    expect(main.className).toContain("flex-1");
    expect(main.className).not.toContain("overflow-y-auto");
    expect(main.querySelector('[data-testid="body"]')).not.toBeNull();
  });
});
