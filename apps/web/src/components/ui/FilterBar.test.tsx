/**
 * @vitest-environment jsdom
 */
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { FilterBar, SortMenu, type FilterField, type FilterValues } from "./FilterBar";

const FIELDS: FilterField[] = [
  {
    id: "status",
    label: "Status",
    options: [
      { value: "open", label: "Open" },
      { value: "done", label: "Done" },
    ],
  },
  {
    id: "priority",
    label: "Priority",
    options: [{ value: "high", label: "High" }],
  },
];

const LABELS = {
  filter: "Filter",
  clearAll: "Clear",
  removeField: (label: string) => `Remove ${label}`,
  backToFieldsLabel: "Back to fields",
};

describe("FilterBar", () => {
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

  function render(
    values: FilterValues,
    onChange = vi.fn(),
    onSearchChange = vi.fn(),
  ) {
    act(() => {
      root.render(
        <FilterBar
          fields={FIELDS}
          values={values}
          onChange={onChange}
          labels={LABELS}
          testIdPrefix="probe"
          search={{
            value: "",
            onChange: onSearchChange,
            placeholder: "Search",
            testId: "probe-search",
          }}
        />,
      );
    });
    return { onChange, onSearchChange };
  }

  function click(testId: string) {
    const element = document.body.querySelector<HTMLElement>(`[data-testid="${testId}"]`);
    if (!element) throw new Error(`missing ${testId}`);
    act(() => {
      element.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
  }

  it("summarizes multi-value field chips and removes one field", () => {
    const onChange = vi.fn();
    render({ status: ["open", "done"], priority: ["high"] }, onChange);

    expect(document.body.textContent).toContain("+1");
    expect(document.body.querySelector('[data-testid="probe-chip-status"]')).not.toBeNull();
    const filterTrigger = document.body.querySelector<HTMLElement>('[data-testid="probe-filter"]');
    expect(filterTrigger?.className).toContain("border-transparent");
    expect(filterTrigger?.className).toContain("bg-[var(--color-surface-selected)]");
    click("probe-remove-status");
    expect(onChange).toHaveBeenCalledWith("status", []);
  });

  it("clears every active field", () => {
    const onChange = vi.fn();
    render({ status: ["open"], priority: ["high"] }, onChange);
    click("probe-clear");
    expect(onChange).toHaveBeenCalledWith("status", []);
    expect(onChange).toHaveBeenCalledWith("priority", []);
  });

  it("packs the filter cluster to the trailing edge when align is right", () => {
    act(() => {
      root.render(
        <FilterBar
          fields={FIELDS}
          values={{}}
          onChange={vi.fn()}
          labels={LABELS}
          testIdPrefix="probe-right"
          align="right"
          search={{
            value: "",
            onChange: vi.fn(),
            placeholder: "Search",
            testId: "probe-right-search",
          }}
        />,
      );
    });

    const trigger = document.body.querySelector<HTMLElement>('[data-testid="probe-right-filter"]')!;
    const toolbar = trigger.closest("[data-align]");
    expect(toolbar?.getAttribute("data-align")).toBe("right");
    expect(trigger.parentElement?.className).toContain("justify-end");
  });

  it("emits search edits", () => {
    const onSearchChange = vi.fn();
    render({}, vi.fn(), onSearchChange);
    const input = document.body.querySelector<HTMLInputElement>('[data-testid="probe-search"]')!;
    act(() => {
      const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
      setter.call(input, "alpha");
      input.dispatchEvent(new Event("input", { bubbles: true }));
    });
    expect(onSearchChange).toHaveBeenCalledWith("alpha");
  });

  it("renders sort options through the shared menu", () => {
    act(() => {
      root.render(
        <SortMenu
          value="newest"
          options={[{ value: "newest", label: "Newest first" }]}
          onChange={vi.fn()}
          label="Sort"
          testIdPrefix="probe"
        />,
      );
    });
    expect(document.body.textContent).toContain("Newest first");
    expect(document.body.querySelector('[data-testid="probe-sort"]')).not.toBeNull();
  });
});
