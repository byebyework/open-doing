import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { StatCard } from "./StatCard";

describe("StatCard", () => {
  it("defaults to the bordered card surface for existing dashboards", () => {
    const html = renderToStaticMarkup(
      <StatCard label="In progress" value={6} hint="Personal 5 · Team 1" />,
    );

    expect(html).toContain("data-testid=\"stat-card\"");
    expect(html).toContain("rounded-xl");
    expect(html).toContain("border-[var(--border-default)]");
    expect(html).toContain("bg-white");
    expect(html).toContain("shadow-[var(--shadow-rest)]");
    expect(html).toContain("In progress");
    expect(html).toContain(">6<");
    expect(html).toContain("Personal 5 · Team 1");
  });

  it("renders the soft dashboard variant with a light frame and no shadow", () => {
    const html = renderToStaticMarkup(
      <StatCard variant="soft" label="Overdue" value={3} hint="Needs review" />,
    );

    expect(html).toContain("data-testid=\"stat-card\"");
    expect(html).toContain("rounded-xl");
    expect(html).toContain("border-[var(--border-default)]");
    expect(html).toContain("bg-[var(--surface-white)]");
    expect(html).not.toContain("shadow-[var(--shadow-rest)]");
  });

  it("renders the quiet variant without card chrome", () => {
    const html = renderToStaticMarkup(
      <StatCard
        variant="quiet"
        label="Overdue"
        value={9}
        hint="Oldest is 57 days"
        color="var(--status-overdue)"
      />,
    );

    expect(html).not.toContain("rounded-xl");
    expect(html).not.toContain("border-[var(--border-default)]");
    expect(html).not.toContain("bg-white");
    expect(html).not.toContain("shadow-[var(--shadow-rest)]");
    expect(html).toContain("Overdue");
    expect(html).toContain(">9<");
    expect(html).toContain("Oldest is 57 days");
    expect(html).toContain("color:var(--status-overdue)");
  });
});
