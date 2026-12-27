import { renderToString } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { PageContainer } from "./PageContainer";

describe("PageContainer", () => {
  it("defaults to the content-max-width tier with min-w-0", () => {
    const html = renderToString(<PageContainer>x</PageContainer>);
    expect(html).toContain("max-w-[var(--content-max-width)]");
    expect(html).toContain("min-w-0");
  });

  it("maps width tiers", () => {
    expect(renderToString(<PageContainer width="admin">x</PageContainer>)).toContain(
      "max-w-[var(--content-max-width-admin)]",
    );
    expect(renderToString(<PageContainer width="medium">x</PageContainer>)).toContain(
      "max-w-[var(--content-max-width-medium)]",
    );
    expect(renderToString(<PageContainer width="form">x</PageContainer>)).toContain(
      "max-w-[var(--content-max-width-form)]",
    );
    expect(renderToString(<PageContainer width="narrow">x</PageContainer>)).toContain(
      "max-w-[var(--content-max-width-narrow)]",
    );
    expect(renderToString(<PageContainer width="xs">x</PageContainer>)).toContain(
      "max-w-[var(--content-max-width-xs)]",
    );
    expect(renderToString(<PageContainer width="taskDetail">x</PageContainer>)).toContain(
      "max-w-[var(--content-max-width-task-detail)]",
    );
  });

  it("keeps caller classes", () => {
    expect(renderToString(<PageContainer className="py-8">x</PageContainer>)).toContain(
      "py-8",
    );
  });
});
