import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { Panel } from "./Panel";

describe("Panel", () => {
  it("renders a section with the soft frame shell and merged classes", () => {
    const html = renderToStaticMarkup(
      <Panel className="mt-8 p-4" data-testid="today-panel">
        <h2>Today</h2>
      </Panel>,
    );

    expect(html).toContain("<section");
    expect(html).toContain("data-testid=\"today-panel\"");
    expect(html).toContain("rounded-xl");
    expect(html).toContain("border-[var(--border-default)]");
    expect(html).toContain("bg-[var(--surface-white)]");
    expect(html).toContain("mt-8 p-4");
    expect(html).toContain("Today");
  });
});
