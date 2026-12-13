import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 表单控件 token 接线钉（组件层统一 Task 6，spec §6.1）：
 * 默认高度走 --input-height（36px），select 的 sm 档保留为具名 compact 档（32px）。
 */

const SHADCN = join(import.meta.dirname, "..", "components", "ui", "shadcn");
const input = readFileSync(join(SHADCN, "input.tsx"), "utf8");
const select = readFileSync(join(SHADCN, "select.tsx"), "utf8");
const checkbox = readFileSync(join(SHADCN, "checkbox.tsx"), "utf8");
const tokens = readFileSync(join(import.meta.dirname, "..", "app", "tokens.css"), "utf8");

describe("form control token wiring", () => {
  it("input consumes --input-height (no hardcoded h-9)", () => {
    expect(input).toContain("h-[var(--input-height)]");
    expect(input).not.toMatch(/\bh-9\b/);
  });

  it("select default consumes --input-height; sm stays the 32px compact tier", () => {
    expect(select).toContain("data-[size=default]:h-[var(--input-height)]");
    expect(select).toContain("data-[size=sm]:h-8");
  });

  it("checkbox corner uses the radius-xs token", () => {
    expect(checkbox).toContain("rounded-[var(--radius-xs)]");
    expect(checkbox).not.toContain("rounded-[4px]");
  });

  it("tokens.css pins --input-height to 36px and drops the dead input tokens", () => {
    expect(tokens).toContain("--input-height: 36px");
    expect(tokens).not.toContain("--input-padding");
    expect(tokens).not.toContain("--input-radius");
    expect(tokens).not.toContain("--input-border");
  });
});
