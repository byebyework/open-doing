import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 渐变 CTA 守卫（设计系统统一后续裁定：纯色紫为主）。
 *
 * gradient variant 只允许出现在品牌入口（auth 登录/注册、landing、404）；
 * 应用内主操作一律走 default 纯色紫。新增品牌入口文件须在此白名单登记。
 */
const SRC = join(import.meta.dirname, "..");

const BRAND_ENTRY: { file: RegExp; why: string }[] = [
  { file: /app\/not-found\.tsx$/, why: "404 返回首页（品牌入口）" },
  { file: /features\/landing\//, why: "landing 营销面（品牌入口）" },
  { file: /features\/auth\//, why: "登录/注册（品牌入口）" },
];

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (/\.(ts|tsx)$/.test(name)) yield p;
  }
}

describe("brand gradient guard", () => {
  it("confines gradient CTA variant to brand-entry surfaces", () => {
    for (const file of walk(SRC)) {
      const src = readFileSync(file, "utf8");
      if (!/variant[:=]\s*.gradient./.test(src)) continue;
      const allowed = BRAND_ENTRY.some((b) => b.file.test(file));
      expect(
        allowed,
        `${file}: 应用内不得用 gradient variant（改走 default 纯色紫）；若确属品牌入口，请在 BRAND_ENTRY 登记`,
      ).toBe(true);
    }
  });
});
