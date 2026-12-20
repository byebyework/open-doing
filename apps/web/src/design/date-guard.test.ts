import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 日期组件守卫（设计系统统一 Task 1）：业务代码禁止直接使用裸 `<Calendar>`
 * 与原生 `<input type="date">`，统一走 components/ui/date-picker.tsx 的
 * LocalizedCalendar / DatePicker / DatePill。
 */

const SRC = join(import.meta.dirname, "..");

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.(ts|tsx)$/.test(name)) yield p;
  }
}

const EXCLUDED = [
  /components\/ui\/date-picker\.tsx$/,
  /components\/ui\/shadcn\/calendar\.tsx$/,
];

const files = [...walk(SRC)].filter(
  (file) =>
    file.endsWith(".tsx") &&
    !/\.test\.tsx$/.test(file) &&
    !EXCLUDED.some((pattern) => pattern.test(file)),
);

describe("date guard", () => {
  it("forbids bare Calendar and native type=\"date\" in business components", () => {
    for (const file of files) {
      const src = readFileSync(file, "utf8");
      expect(src, `${file}: 禁止裸 <Calendar>`).not.toMatch(/<Calendar\b/);
      expect(src, `${file}: 禁止原生 type="date"`).not.toMatch(
        /type=["']date["']/,
      );
    }
  });
});
