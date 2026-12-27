import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PropertyList, PropertyRow } from "./PropertyList";

describe("PropertyList", () => {
  it("renders a description list", () => {
    const html = renderToStaticMarkup(
      <PropertyList>
        <PropertyRow label="Status">Open</PropertyRow>
      </PropertyList>,
    );

    expect(html).toContain("<dl");
    expect(html).toContain("<dt");
    expect(html).toContain("<dd");
    expect(html).toContain("Status");
    expect(html).toContain("Open");
    expect(html).toContain("grid-cols-[var(--task-detail-label-width)_minmax(0,1fr)]");
    expect(html).toContain("min-h-[var(--task-detail-property-row-height)]");
  });

  it("adds hover feedback only to interactive rows", () => {
    const staticRow = renderToStaticMarkup(
      <PropertyList>
        <PropertyRow label="Creator">Lin Xia</PropertyRow>
      </PropertyList>,
    );
    const interactiveRow = renderToStaticMarkup(
      <PropertyList>
        <PropertyRow label="Priority" interactive>
          High
        </PropertyRow>
      </PropertyList>,
    );

    expect(staticRow).not.toContain("hover:bg-[var(--color-surface-hover)]");
    expect(interactiveRow).toContain("hover:bg-[var(--color-surface-hover)]");
    expect(interactiveRow).toContain("focus-within:bg-[var(--color-surface-hover)]");
  });
});
