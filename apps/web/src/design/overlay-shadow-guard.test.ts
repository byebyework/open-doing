import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 覆盖层阴影守卫（组件层统一 Task 1，spec §5.1/§5.5）。
 *
 * (a) 覆盖层文件（vendored 弹层家族 + 保留的自绘气泡面板）内禁止 Tailwind
 *     内置阴影档 shadow-md/lg/xl/2xl——柔和阴影必须走 tokens.css 的
 *     --shadow-popover / --shadow-modal；
 * (b) vendored 弹层家族的每个文件必须引用对应 token（弹层=popover，对话框=modal）。
 * chart.tsx 是 vendored 图表容器，不在范围。
 */

const SRC = join(import.meta.dirname, "..");

const VENDORED_POPOVER = ["popover.tsx", "dropdown-menu.tsx", "select.tsx", "tooltip.tsx"].map(
  (n) => join(SRC, "components", "ui", "shadcn", n),
);
const VENDORED_MODAL = ["dialog.tsx", "alert-dialog.tsx", "sheet.tsx"].map(
  (n) => join(SRC, "components", "ui", "shadcn", n),
);
const KEPT_PANELS = [
  join(SRC, "components", "ui", "HintBadge.tsx"),
  join(SRC, "features", "notifications", "components", "NotificationBell.tsx"),
  join(SRC, "components", "ui", "date-picker.tsx"),
  join(SRC, "features", "calendar", "components", "SpaceCalendar.tsx"),
].filter((f) => statSync(f, { throwIfNoEntry: false }) !== undefined);

const BUILTIN_HARD_SHADOW = /shadow-(md|lg|xl|2xl)\b/g;

describe("overlay shadow guard", () => {
  it("keeps Tailwind builtin hard shadows out of overlay files", () => {
    for (const file of [...VENDORED_POPOVER, ...VENDORED_MODAL, ...KEPT_PANELS]) {
      const src = readFileSync(file, "utf8");
      const hits = [...src.matchAll(BUILTIN_HARD_SHADOW)].map((m) => m[0]);
      expect(hits, `${file}: 覆盖层禁止内置硬阴影 ${hits.join(",")}，改用 var(--shadow-popover|--shadow-modal)`).toEqual([]);
    }
  });

  it("wires every vendored overlay content to its shadow token", () => {
    for (const file of VENDORED_POPOVER) {
      expect(readFileSync(file, "utf8"), `${file} 缺 var(--shadow-popover)`).toContain("var(--shadow-popover)");
    }
    for (const file of VENDORED_MODAL) {
      expect(readFileSync(file, "utf8"), `${file} 缺 var(--shadow-modal)`).toContain("var(--shadow-modal)");
    }
  });
});
