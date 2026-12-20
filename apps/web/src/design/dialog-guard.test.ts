import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 弹窗守卫（设计系统统一 Task 2）：业务代码禁止直接使用
 * DialogContent / AlertDialogContent，统一走 DialogShell 三档外壳
 * （confirm 440 / form 520 / structured 900）或 ConfirmModal；
 * DialogFooter 禁止由调用方加 mt-* 外边距（间距由外壳统一控制）。
 */

const SRC = join(import.meta.dirname, "..");

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (name.endsWith(".tsx")) yield p;
  }
}

const EXCLUDED = [
  /components\/ui\/DialogShell\.tsx$/,
  /components\/ui\/ConfirmModal\.tsx$/,
  /components\/ui\/shadcn\/dialog\.tsx$/,
  /components\/ui\/shadcn\/alert-dialog\.tsx$/,
];

const files = [...walk(SRC)].filter(
  (file) =>
    !/\.test\.tsx$/.test(file) &&
    !EXCLUDED.some((pattern) => pattern.test(file)),
);

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

describe("dialog guard", () => {
  it("forbids direct DialogContent / AlertDialogContent usage", () => {
    const offenders: string[] = [];
    for (const file of files) {
      const src = stripComments(readFileSync(file, "utf8"));
      if (/\b(?:Alert)?DialogContent\b/.test(src)) {
        offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("forbids caller mt-* classes on DialogFooter", () => {
    const offenders: string[] = [];
    for (const file of files) {
      const src = stripComments(readFileSync(file, "utf8"));
      if (/<DialogFooter[^>]*className=["'][^"']*\bmt-/.test(src)) {
        offenders.push(file);
      }
    }
    expect(offenders).toEqual([]);
  });
});
