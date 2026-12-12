import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 色值守卫（设计系统统一 Task 1，spec §2.4/§5.1.2）。
 *
 * 三条规则：(a) src 内任何 var(--…) 引用必须在 tokens.css 或 globals.css 有定义；
 * (b) tokens.css 必须定义设计系统新增 token（防手滑删档）；(c) .ts/.tsx 内
 * 裸 hex/rgba 字面量必须命中白名单——迁移完成后白名单只剩 logo/vendored/派生色
 * 三类幸存者。新增合法色值一律先进 tokens.css，再写 var() 引用。
 */

const SRC = join(import.meta.dirname, "..");
const TOKENS = readFileSync(join(SRC, "app", "tokens.css"), "utf8");
const GLOBALS = readFileSync(join(SRC, "app", "globals.css"), "utf8");

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.(ts|tsx)$/.test(name)) yield p;
  }
}

const files = [...walk(SRC)].filter(
  (f) => !f.includes("color-guard.test.ts") && !/\.test\.(ts|tsx)$/.test(f),
);
const testFiles = [...walk(SRC)].filter((f) => /\.test\.(ts|tsx)$/.test(f) && !f.includes("color-guard.test.ts"));

/** var() 白名单：已知的失效/特殊引用，随修复任务删除。 */
const VAR_WHITELIST: { file: RegExp; name: RegExp; why: string }[] = [];

/** 白名单：迁移期间的存量字面量；每条迁移任务完成后删除对应条目。 */
const WHITELIST: { file: RegExp; value: RegExp; why: string }[] = [
  { file: /BrandMark\.tsx$/, value: /./, why: "SVG logo 内部色值" },
  { file: /shadcn\/chart\.tsx$/, value: /#(ccc|fff)/, why: "vendored recharts 默认配置" },
  { file: /trend-chart\.test\.tsx$/, value: /#0e9ba3/, why: "断言图表派生色，非生产字面量" },
  // 永久白名单：装饰性微阴影
  { file: /TagFormDialog\.tsx$/, value: /rgba\(0, ?0, ?0, ?0\.(08|25)\)/, why: "色点内描边/对勾投影等装饰性微阴影，无语义色档" },
];

describe("color guard", () => {
  it("defines every referenced var() token", () => {
    for (const file of files) {
      const src = readFileSync(file, "utf8");
      for (const m of src.matchAll(/var\((--[a-z0-9-]+)(,[^)]*)?\)/g)) {
        const name = m[1];
        if (m[2] !== undefined) continue;
        if (name.startsWith("--radix-") || name.startsWith("--tw-") || name === "--spacing") continue;
        if (name.startsWith("--color-") && /ChartContainer|ChartTooltip|recharts/.test(src)) continue;
        if (VAR_WHITELIST.some((w) => w.file.test(file) && w.name.test(name))) continue;
        expect(
          TOKENS.includes(name) || GLOBALS.includes(name),
          `${file}: var(${name}) 未定义`,
        ).toBe(true);
      }
    }
  });

  it("defines the new design-system tokens", () => {
    for (const name of [
      "--warning-600", "--warning-700", "--accent-lavender-text", "--accent-mint-text",
      "--accent-tangerine-text", "--border-subtle", "--info-600", "--purple-900",
      "--purple-55", "--cyan-35", "--overlay-bg", "--priority-medium", "--priority-low",
      "--surface-glass",
      "--calendar-event-blue", "--calendar-event-pink",
      "--content-max-width-admin", "--content-max-width-medium",
      "--content-max-width-form", "--content-max-width-narrow",
    ]) {
      expect(TOKENS, `${name} 缺失`).toContain(name);
    }
  });

  it("has no unwhitelisted color literals", () => {
    for (const file of [...files, ...testFiles]) {
      const src = readFileSync(file, "utf8")
        .replace(/\/\*[\s\S]*?\*\//g, "")
        .replace(/\/\/.*/g, "");
      const hits = [...src.matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g)].map((m) => m[0]);
      for (const hit of hits) {
        expect(
          WHITELIST.some((w) => w.file.test(file) && w.value.test(hit)),
          `${file}: 裸色值 ${hit} 不在白名单`,
        ).toBe(true);
      }
    }
  });

  it("keeps whitelist entries alive (no stale self-description)", () => {
    const sources = [...files, ...testFiles].map((f) => readFileSync(f, "utf8"));
    for (const w of WHITELIST) {
      const alive = sources.some((src) => [...src.matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g)].some((m) => w.value.test(m[0])));
      expect(alive, `白名单条目已无匹配（死条目，须删除或改写 why）：${w.why}`).toBe(true);
    }
    for (const w of VAR_WHITELIST) {
      const alive = sources.some((src) => [...src.matchAll(new RegExp(`var\\((${w.name.source.replace(/^\\^|\\$$/g, "")})(,[^)]*)?\\)`, ""))].some(() => true));
      expect(alive, `var() 白名单条目已无匹配（死条目，须删除）：${w.why}`).toBe(true);
    }
  });
});
