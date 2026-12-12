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
const VAR_WHITELIST: { file: RegExp; name: RegExp; why: string }[] = [
  { file: /invites\/page\.tsx$/, name: /^--radius$/, why: "已知失效引用（tokens.css 刻意未定义 --radius），Task 5 改用 buttonVariants 修复" },
  { file: /./, name: /^--line-(200|300)$/, why: "从未定义的存量失效引用（边框回退 currentColor），Task 3 迁移到 --border-default/--border-strong" },
  { file: /./, name: /^--brand$/, why: "失效引用（聚焦描边回退 initial），Task 3 迁移到 --ring" },
  { file: /./, name: /^--radius-(md|lg)$/, why: "失效引用（tokens.css 刻意省略 shadcn 派生档，圆角回退直角），Task 3 迁移到 --radius-8/--radius-12" },
];

/** 白名单：迁移期间的存量字面量；每条迁移任务完成后删除对应条目。 */
const WHITELIST: { file: RegExp; value: RegExp; why: string }[] = [
  { file: /BrandMark\.tsx$/, value: /./, why: "SVG logo 内部色值" },
  { file: /shadcn\/chart\.tsx$/, value: /#(ccc|fff)/, why: "vendored recharts 默认配置" },
  { file: /trend-chart\.test\.tsx$/, value: /#0e9ba3/, why: "断言图表派生色，非生产字面量" },
  // Task 2 移除：等值替换的既有 token 色
  { file: /./, value: /#(f4f5f7|e8eaed|3c4043|00b894|7d2ae8|9b87f5|48c997|3ea6ff|ff9633|ff7059|c7cdd3|00c4cc|f7f8fa)/, why: "Task 2 迁移" },
  { file: /./, value: /rgba\((72, ?201, ?151, ?0\.12|155, ?135, ?245, ?0\.14|0, ?184, ?148, ?0\.1)\)/, why: "Task 2 迁移" },
  // Task 3 移除：新语义档色
  { file: /./, value: /#(a66b00|8a5b00|8a5800|b35400|6d4fd4|1f9d78|eceef0|0b6fb8|f0a01e|c3c8cf|1b0a3a)/, why: "Task 3 迁移" },
  { file: /./, value: /rgba\((14, ?19, ?24, ?0\.45|255, ?255, ?255, ?0\.85|15, ?23, ?42, ?0\.08)\)/, why: "Task 3 迁移（overlay 遮罩 / Topbar 玻璃底 / 卡片 hover 阴影）" },
  // Task 4 移除：日历色盘 / auth 光斑
  { file: /./, value: /#(0088ff|e91e63)/, why: "Task 4 迁移" },
  { file: /\(auth\)\/layout\.tsx$/, value: /rgba\((0, ?196, ?204, ?0\.35|125, ?42, ?232, ?0\.55)\)/, why: "Task 4 迁移" },
  // Task 5 移除：invites 图标底并入 --purple-14
  { file: /invites\/page\.tsx$/, value: /rgba\(125, ?42, ?232, ?0\.12\)/, why: "Task 5 迁移（并入 --purple-14）" },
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
});
