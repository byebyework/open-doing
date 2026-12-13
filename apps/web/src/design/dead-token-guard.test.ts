import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 死 token 守卫（组件层统一 Task 12，spec §6.7）。
 *
 * 范围 = 组件级 token（:root 定义、组件直接消费的那一层）：范围内 token 必须在
 * apps/web/src 有 var(--…) 引用，否则删除 token 或在本文件 whitelist 登记。
 * 不在范围：primitive 层（被 tokens.css 内部语义别名引用）、语义层（color-guard
 * 的 var 存在性检查已覆盖）、字号与间距档（按设计以数值等价方式被 Tailwind
 * 类消费，不走 var()）。
 */

const SRC = join(import.meta.dirname, "..");
const TOKENS = readFileSync(join(SRC, "app", "tokens.css"), "utf8");

/**
 * 范围从 tokens.css 的 "3. COMPONENT" 段自动解析——新增组件级 token 即自动纳管，
 * 不需要维护手工清单（Review Focus #6：守卫不许退化成账本）。
 */
function componentTokenNames(): string[] {
  const start = TOKENS.indexOf("3. COMPONENT");
  const end = TOKENS.indexOf("shadcn 迁移同步块");
  const section = TOKENS.slice(start, end);
  return [...section.matchAll(/^\s*(--[a-z0-9-]+):/gm)].map((m) => m[1]);
}

/** 保留无消费 token 的白名单（须带理由）。 */
const WHITELIST: { name: string; why: string }[] = [
  { name: "--card-padding", why: "规范文档引用其值（16px 默认档）；CARD_SHELL 为类常量无法 var 化，保留作文档锚点" },
];

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.(ts|tsx)$/.test(name)) yield p;
  }
}

const sources = [...walk(SRC)].map((f) => readFileSync(f, "utf8"));

describe("dead token guard", () => {
  it("component tokens all have a var() consumer (or are whitelisted)", () => {
    const scope = componentTokenNames();
    expect(scope.length).toBeGreaterThan(5);
    for (const name of scope) {
      if (WHITELIST.some((w) => w.name === name)) continue;
      const consumed = sources.some((src) => src.includes(`var(${name})`));
      expect(
        consumed,
        `${name} 无任何 var() 消费——删除该 token 或在 WHITELIST 登记理由`,
      ).toBe(true);
    }
  });
});
