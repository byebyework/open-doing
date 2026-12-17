import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Tailwind 候选类守卫。
 *
 * Tailwind 4 只从源码「字面量」提取候选类：模板字符串拼出的变体类（如
 * `` `${gate}:sticky` ``）会照常出现在 DOM className 上（组件测试断言
 * className 也测不出来），却永远没有对应的 CSS 规则——列表视图表头
 * `sticky` 有 `position` 无 `top` 而吸顶失效（任务：修复任务模块看板与
 * 列表视图的吸顶表头/列头异常）即此因。禁止 `${expr}:class` 形态的动态
 * 变体拼接；需要条件变体时把整串类名字面量写进源码（三元两支各一整串）。
 */

const SRC = join(import.meta.dirname, "..");

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.(ts|tsx)$/.test(name) && !/\.test\.(ts|tsx)$/.test(name)) {
      yield p;
    }
  }
}

// `${expr}` 后紧跟 `:`/`@`/字母即动态变体拼接；`://` 等以符号开头的不是类名。
// 匹配前剥离注释（同 cjk-guard 先例）：注释里引用该反模式作说明不应误报。
const DYNAMIC_VARIANT = /\$\{[^}]+\}:(?=[a-zA-Z@\[])/;

function stripComments(source: string): string {
  return source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/[^\n]*/g, "");
}

describe("tailwind candidate guard", () => {
  it("源码禁止模板字符串动态拼接 Tailwind 变体类", () => {
    const offenders: string[] = [];
    for (const file of walk(SRC)) {
      const lines = stripComments(readFileSync(file, "utf8")).split("\n");
      lines.forEach((line, index) => {
        if (DYNAMIC_VARIANT.test(line)) {
          offenders.push(`${join(file, "..", "..")}:${index + 1} ${line.trim()}`);
        }
      });
    }
    expect(offenders).toEqual([]);
  });
});
