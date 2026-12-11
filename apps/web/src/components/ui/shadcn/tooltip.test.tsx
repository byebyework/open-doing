/**
 * @vitest-environment jsdom
 */
import { act, useState } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { OD_MS } from "@/components/ui/overlay-motion";

import {
  Tooltip,
  TooltipContent,
  TooltipProvider,
  TooltipTrigger,
} from "./tooltip";

/**
 * 沿用 popover.test.tsx 的最小探针：jsdom + React act、受控翻 open、
 * vi.useFakeTimers 驱动保持窗口；Radix Popper 无条件 new ResizeObserver
 * （jsdom 未实现），给空壳。
 */
class ResizeObserverStub {
  observe(): void {}
  unobserve(): void {}
  disconnect(): void {}
}

function createHarness(initialOpen: boolean) {
  const container = document.createElement("div");
  document.body.appendChild(container);
  const root = createRoot(container);
  const onOpenChange = vi.fn();
  let applyOpen: (open: boolean) => void = () => {};

  function Probe(): React.ReactNode {
    const [open, setOpen] = useState(initialOpen);
    applyOpen = setOpen;
    return (
      <TooltipProvider>
        <Tooltip open={open} onOpenChange={onOpenChange}>
          <TooltipTrigger>trigger</TooltipTrigger>
          <TooltipContent>
            <div>开始: 2026-12-01</div>
            <div>截止: 2026-12-10</div>
          </TooltipContent>
        </Tooltip>
      </TooltipProvider>
    );
  }

  act(() => {
    root.render(<Probe />);
  });

  return {
    onOpenChange,
    setOpen(open: boolean): void {
      act(() => {
        applyOpen(open);
      });
    },
    advance(ms: number): void {
      act(() => {
        vi.advanceTimersByTime(ms);
      });
    },
    get content(): Element | null {
      return document.body.querySelector('[data-slot="tooltip-content"]');
    },
    unmount(): void {
      act(() => {
        root.unmount();
      });
      container.remove();
    },
  };
}

describe("Tooltip 退出保持桥", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal("ResizeObserver", ResizeObserverStub);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("受控 open=true 立即渲染 content，分段一行一条", () => {
    const harness = createHarness(true);
    expect(harness.content).not.toBeNull();
    expect(harness.content!.textContent).toContain("开始: 2026-12-01");
    expect(harness.content!.textContent).toContain("截止: 2026-12-10");
    expect(harness.content!.querySelectorAll("div")).toHaveLength(2);
    harness.unmount();
  });

  it("open 翻 false 后内容在保持窗口内仍在 document，窗口过后移除", () => {
    const harness = createHarness(true);

    harness.setOpen(false);
    expect(harness.onOpenChange).not.toHaveBeenCalled();
    expect(harness.content).not.toBeNull();

    harness.advance(OD_MS.popOut + 50);
    expect(harness.content).toBeNull();
    harness.unmount();
  });

  it("保持窗口内 pointer-events 关闭，打开态交还 Radix", () => {
    const harness = createHarness(true);
    expect((harness.content as HTMLElement).style.pointerEvents).not.toBe(
      "none",
    );

    harness.setOpen(false);
    expect((harness.content as HTMLElement).style.pointerEvents).toBe("none");
    harness.unmount();
  });
});
