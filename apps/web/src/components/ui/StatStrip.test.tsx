import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { StatStrip, StatStripCell } from "./StatStrip";

describe("StatStrip", () => {
  it("renders one soft panel with a 4-column responsive grid", () => {
    const html = renderToStaticMarkup(
      <StatStrip className="mt-8">
        <StatStripCell label="In progress" value={6} hint="Personal 5 · Team 1" />
        <StatStripCell label="Overdue" value={0} hint="None" />
        <StatStripCell label="Due soon" value={2} hint="Today / tomorrow" />
        <StatStripCell label="Done" value={3} hint="This week" />
      </StatStrip>,
    );

    expect(html).toContain('data-testid="stat-strip"');
    expect(html).toContain("border-[var(--border-default)]");
    expect(html).toContain("overflow-hidden");
    expect(html).toContain("grid-cols-2");
    expect(html).toContain("min-[861px]:grid-cols-4");
    expect(html).toContain("[&amp;&gt;*:nth-child(2)]:border-l");
    expect(html).toContain("[&amp;&gt;*:nth-child(3)]:border-t");
    // 2-column wrap: cell 3 is row 2 col 1, so its left border must only apply at 4-column desktop.
    expect(html).not.toContain(" [&amp;&gt;*:nth-child(3)]:border-l");
    expect(html).toContain("min-[861px]:[&amp;&gt;*:nth-child(3)]:border-l");
    expect(html).not.toContain("shadow-[var(--shadow-rest)]");
    expect(html.match(/data-testid="stat-card"/g)).toHaveLength(4);
    expect(html).toContain("truncate");
    expect(html).toContain("min-w-0");
  });

  it("supports 5 columns with the 481px 3-column step", () => {
    const html = renderToStaticMarkup(
      <StatStrip columns={5} ariaLabel="Stats">
        <button data-filter="a">a</button>
        <button data-filter="b">b</button>
        <button data-filter="c">c</button>
        <button data-filter="d">d</button>
        <button data-filter="e">e</button>
      </StatStrip>,
    );

    expect(html).toContain('role="group"');
    expect(html).toContain('aria-label="Stats"');
    expect(html).toContain("min-[481px]:grid-cols-3");
    expect(html).toContain("min-[861px]:grid-cols-5");
  });

  it("renders cell icon with semantic tone and keeps value color", () => {
    const html = renderToStaticMarkup(
      <StatStripCell
        label="Progress"
        value="90%"
        hint="Weighted"
        color="var(--purple-600)"
        tone="purple"
        icon={<svg />}
      />,
    );

    expect(html).toContain('data-testid="stat-card"');
    expect(html).toContain("text-[var(--purple-600)]");
    expect(html).toContain('aria-hidden="true"');
    expect(html).toContain("[&amp;_svg]:size-4");
    expect(html).toContain("color:var(--purple-600)");
    expect(html).toContain(">90%<");
  });
});
