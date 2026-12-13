import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 共享外壳契约守卫（最终审查修复轮）：
 * (a) className="..." 双引号字符串里不得出现 ${…} 模板插值——那是把常量写成
 *     字面量的静默断裂（审查 C1：TagsModuleView 的 className="${CARD_SHELL}"）；
 * (b) attrPillTriggerClass 必须带 focus-visible 焦点环（审查 M4：键盘焦点可见性）。
 */

const SRC = join(import.meta.dirname, "..");

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.(ts|tsx)$/.test(name)) yield p;
  }
}

describe("shared shell contract", () => {
  it("keeps template interpolations out of double-quoted className strings", () => {
    for (const file of walk(SRC)) {
      if (file.endsWith("shell-contract.test.ts")) continue;
      const src = readFileSync(file, "utf8");
      const hits = [...src.matchAll(/className="[^"]*\$\{[^"]*"/g)].map((m) => m[0]);
      expect(
        hits,
        `${file}: className 字符串内含 \${…}（应为 {…} 表达式或模板字面量）：${hits[0] ?? ""}`,
      ).toEqual([]);
    }
  });

  it("attrPillTriggerClass keeps the keyboard focus ring", () => {
    const shell = readFileSync(
      join(SRC, "features", "projects", "components", "AttrPill.tsx"),
      "utf8",
    );
    expect(shell).toContain("focus-visible:outline-2");
    expect(shell).toContain("focus-visible:outline-[var(--color-focus-ring)]");
  });
});
