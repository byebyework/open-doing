import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { buttonVariants } from "./button-variants";
import { Input } from "./input";
import { Select, SelectTrigger, SelectValue } from "./select";
import { Textarea } from "./textarea";

describe("frameless lightweight control variants", () => {
  it("adds a quiet button variant without default surface styling", () => {
    const className = buttonVariants({ variant: "quiet" });

    expect(className).toContain("bg-transparent");
    expect(className).toContain("shadow-none");
    expect(className).toContain("hover:bg-[var(--color-surface-hover)]");
    expect(className).toContain("focus-visible:ring-[3px]");
  });

  it("adds a bare input variant that keeps the focus ring", () => {
    const html = renderToStaticMarkup(<Input variant="bare" aria-label="bare" />);

    expect(html).toContain("bg-transparent");
    expect(html).toContain("border-transparent");
    expect(html).toContain("shadow-none");
    expect(html).toContain("focus-visible:ring-[3px]");
  });

  it("adds a subtle textarea variant that keeps the focus ring", () => {
    const html = renderToStaticMarkup(<Textarea variant="subtle" aria-label="subtle" />);

    expect(html).toContain("bg-[var(--surface-subtle)]");
    expect(html).toContain("border-transparent");
    expect(html).toContain("focus-visible:ring-[3px]");
  });

  it("adds a bare textarea variant that keeps the focus ring", () => {
    const html = renderToStaticMarkup(<Textarea variant="bare" aria-label="bare textarea" />);

    expect(html).toContain("bg-transparent");
    expect(html).toContain("border-transparent");
    expect(html).toContain("focus-visible:ring-[3px]");
  });

  it("adds a ghost select trigger that stays text-like and focusable", () => {
    const html = renderToStaticMarkup(
      <Select>
        <SelectTrigger variant="ghost" aria-label="ghost">
          <SelectValue placeholder="Choose" />
        </SelectTrigger>
      </Select>,
    );

    expect(html).toContain("border-transparent");
    expect(html).toContain("bg-transparent");
    expect(html).toContain("shadow-none");
    expect(html).toContain("focus-visible:ring-[3px]");
  });
});
