import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { SectionHeading } from "./SectionHeading";

describe("SectionHeading", () => {
  it("renders the heading, test id, id, and actions", () => {
    const html = renderToStaticMarkup(
      <SectionHeading id="comments" testId="comments-heading" title="Comments" actions={<button>Add</button>} />,
    );

    expect(html).toContain("<h2");
    expect(html).toContain("Comments");
    expect(html).toContain('id="comments"');
    expect(html).toContain('data-testid="comments-heading"');
    expect(html).toContain("Add");
    expect(html).toContain("text-[16px]");
  });

  it("uses the larger dashboard partition hierarchy when requested", () => {
    const html = renderToStaticMarkup(
      <SectionHeading size="dashboard" title="Dashboard section" actions={<span>Hint</span>} />,
    );

    expect(html).toContain("text-[22px]");
    expect(html).toContain("Dashboard section");
    expect(html).toContain("Hint");
  });

  it("merges caller class names", () => {
    const html = renderToStaticMarkup(<SectionHeading title="Subtasks" className="mt-8" />);

    expect(html).toContain("mt-8");
  });
});
