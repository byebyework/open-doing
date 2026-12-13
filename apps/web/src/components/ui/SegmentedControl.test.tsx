/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { SegmentedControl, type SegmentedOption } from "./SegmentedControl";

const OPTIONS: SegmentedOption[] = [
  { value: "board", label: "看板", testId: "seg-board" },
  { value: "list", label: "列表", testId: "seg-list" },
  { value: "gantt", label: "甘特", testId: "seg-gantt" },
];

describe("SegmentedControl", () => {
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

  function render(overrides: Partial<Parameters<typeof SegmentedControl>[0]> = {}) {
    const onValueChange = vi.fn();
    act(() => {
      root.render(
        <SegmentedControl
          options={OPTIONS}
          value="board"
          onValueChange={onValueChange}
          {...overrides}
        />,
      );
    });
    return onValueChange;
  }

  function click(testId: string) {
    const button = document.body.querySelector<HTMLButtonElement>(`[data-testid="${testId}"]`);
    if (!button) throw new Error(`missing ${testId}`);
    act(() => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  it("renders the pill track with the active white indicator", () => {
    render();
    const track = document.body.querySelector("[role='group']");
    expect(track?.className).toContain("rounded-[var(--radius-pill)]");
    const active = document.body.querySelector("[data-testid='seg-board']");
    expect(active?.className).toContain("font-semibold");
    expect(active?.getAttribute("aria-pressed")).toBe("true");
  });

  it("emits onValueChange on segment click", () => {
    const onValueChange = render();
    click("seg-list");
    expect(onValueChange).toHaveBeenCalledWith("list");
  });

  it("tab semantics: roving tabindex and arrow-key navigation with focus follow", () => {
    const onValueChange = render({ semantics: "tab", value: "board" });
    const board = document.body.querySelector<HTMLButtonElement>("[data-testid='seg-board']")!;
    expect(board.getAttribute("role")).toBe("tab");
    expect(board.getAttribute("tabindex")).toBe("0");
    const list = document.body.querySelector<HTMLButtonElement>("[data-testid='seg-list']")!;
    expect(list.getAttribute("tabindex")).toBe("-1");

    act(() => {
      board.dispatchEvent(
        new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true }),
      );
    });
    expect(onValueChange).toHaveBeenCalledWith("list");
  });

  it("default layoutIds differ across instances; explicit layoutId is honored", () => {
    let first = "";
    let second = "";
    act(() => {
      root.render(
        <div>
          <SegmentedControl options={OPTIONS} value="board" onValueChange={() => {}} />
          <SegmentedControl options={OPTIONS} value="board" onValueChange={() => {}} />
          <SegmentedControl
            options={OPTIONS}
            value="board"
            onValueChange={() => {}}
            layoutId="explicit-pill"
          />
        </div>,
      );
    });
    const tracks = document.body.querySelectorAll("[data-layout-id]");
    first = tracks[0].getAttribute("data-layout-id")!;
    second = tracks[1].getAttribute("data-layout-id")!;
    expect(first).not.toBe(second);
    expect(tracks[2].getAttribute("data-layout-id")).toBe("explicit-pill");
  });

  it("sm size renders the compact segment classes", () => {
    render({ size: "sm" });
    const active = document.body.querySelector<HTMLButtonElement>("[data-testid='seg-board']")!;
    expect(active.className).toContain("h-6");
    expect(active.className).toContain("text-[12px]");
  });

});
