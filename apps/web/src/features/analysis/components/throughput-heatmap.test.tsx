import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";

import zh from "@/i18n/messages/zh.json";

import type { AnalysisTrendPoint } from "@open-doing/core/features/analysis/service";

const reduced = { value: false };

vi.mock("motion/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("motion/react")>();

  return {
    ...actual,
    useReducedMotion: () => reduced.value,
  };
});

const { ThroughputHeatmap, ThroughputLegend, heatLevel } = await import(
  "./throughput-heatmap"
);

function withIntl(ui: React.ReactElement): React.ReactElement {
  return (
    <NextIntlClientProvider locale="zh" messages={zh}>
      {ui}
    </NextIntlClientProvider>
  );
}

describe("heatLevel（固定阈值：1 / 2–3 / 4–6 / 7–9 / ≥10）", () => {
  it("0 → 1；阈值边界 1 / 2 / 4 / 7 / 10 逐级进档", () => {
    expect(heatLevel(0)).toBe(1);
    expect(heatLevel(1)).toBe(2);
    expect(heatLevel(2)).toBe(3);
    expect(heatLevel(3)).toBe(3);
    expect(heatLevel(4)).toBe(4);
    expect(heatLevel(6)).toBe(4);
    expect(heatLevel(7)).toBe(5);
    expect(heatLevel(9)).toBe(5);
    expect(heatLevel(10)).toBe(6);
    expect(heatLevel(15)).toBe(6);
  });
});

/** 日历日 + N 天（UTC 毫秒算术，测试内本地工具）。 */
function dayAt(start: string, offset: number): string {
  const [year, month, day] = start.split("-").map(Number);
  const date = new Date(Date.UTC(year!, month! - 1, day! + offset));
  return date.toISOString().slice(0, 10);
}

describe("ThroughputHeatmap（吞吐热力图）", () => {
  /** 2026-10-28 起周三，3 天；today = 10-30。首列 2 leading + 3 数据 + 2 trailing。 */
  const points: AnalysisTrendPoint[] = [
    { label: "2026-10-28", count: 1 },
    { label: "2026-10-29", count: 0 },
    { label: "2026-10-30", count: 2 },
  ];

  it("数据格 title：普通格「{date} · 完成 {n} 项」、0 格同为「完成 0 项」、今天格带前缀", () => {
    const html = renderToStaticMarkup(
      withIntl(<ThroughputHeatmap points={points} today="2026-10-30" />),
    );

    expect(html).toContain('title="2026-10-28 · 完成 1 项"');
    expect(html).toContain('title="2026-10-29 · 完成 0 项"');
    expect(html).toContain('title="今天 2026-10-30 · 完成 2 项"');
  });

  it("原型对齐：行星期标签（一/三/五/日）；日期范围与图例已上移到卡片层", () => {
    const html = renderToStaticMarkup(
      withIntl(<ThroughputHeatmap points={points} today="2026-10-30" />),
    );

    for (const label of [">一<", ">三<", ">五<", ">日<"]) {
      expect(html).toContain(label);
    }
    expect(html).not.toContain("2026-10-28 至");
    expect(html).not.toContain(">少<");
  });

  it("格子网格占满剩余宽度（flex-1 缺失时 minmax(0,1fr) 轨道塌成 0，热力图整体不可见）", () => {
    const html = renderToStaticMarkup(
      withIntl(<ThroughputHeatmap points={points} today="2026-10-30" />),
    );

    expect(html).toContain("grid min-w-0 flex-1");
  });

  it("ThroughputLegend：5 档固定条件的悬停文案", () => {
    const html = renderToStaticMarkup(withIntl(<ThroughputLegend />));

    expect(html).toContain(">少<");
    expect(html).toContain(">多<");
    expect(html).toContain('title="完成 1 项"');
    expect(html).toContain('title="完成 2–3 项"');
    expect(html).toContain('title="完成 4–6 项"');
    expect(html).toContain('title="完成 7–9 项"');
    expect(html).toContain('title="完成 10 项以上"');
  });


  it("格子形状：基准 30px、8px 圆角、随行高弹性生长；0 计数格仍落在 --heat-1", () => {
    const html = renderToStaticMarkup(
      withIntl(<ThroughputHeatmap points={points} today="2026-10-30" />),
    );

    expect(html).toContain("flex:1 1 30px");
    expect(html).toContain("min-height:30px");
    expect(html).toContain("rounded-[8px]");
    // 根容器随左列弹性拉伸（面板更高时图表吃掉剩余高度，消除下方留白）。
    expect(html).toContain("flex:1 1 auto");
  });

  it("数据格可聚焦且带 aria-label（触屏与读屏可达）；气泡响应 focus", () => {
    const html = renderToStaticMarkup(
      withIntl(<ThroughputHeatmap points={points} today="2026-10-30" />),
    );

    expect(html).toContain('aria-label="2026-10-28 · 完成 1 项"');
    expect(html).toContain("tabindex=\"0\"");
    expect(html).toContain("group-focus:block");
  });

  it("格子形状断言锁定数据格特征（背景与尺寸同块），而非占位格", () => {
    const html = renderToStaticMarkup(
      withIntl(<ThroughputHeatmap points={points} today="2026-10-30" />),
    );

    expect(html).toMatch(
      /width:100%;height:100%;min-height:30px;background:var\(--heat-3\)/,
    );
    // 行标签列恒为 7 槽（奇数行显字、偶数行占位）。
    expect(html.match(/justify-end/g)).toHaveLength(7);
  });

  it("数据格背景走热力阶 token：count/max 相对映射，0 格落在 --heat-1", () => {
    const html = renderToStaticMarkup(
      withIntl(<ThroughputHeatmap points={points} today="2026-10-30" />),
    );

    // count 1 → 第 2 级（浅紫）；count 2 → 第 3 级（固定阈值）。
    expect(html).toContain('background:var(--heat-2)');
    expect(html).toContain('background:var(--heat-3)');
    expect(html).toContain('background:var(--heat-1)');
  });

  it("空白占位格：aria-hidden、无 title、无 background", () => {
    const html = renderToStaticMarkup(
      withIntl(<ThroughputHeatmap points={points} today="2026-10-30" />),
    );

    // 2 leading + 2 trailing = 4 个占位格。
    expect(html.match(/aria-hidden="true"/g)).toHaveLength(4);
    expect(html).not.toContain('title=""');
  });

  it("悬停气泡边缘钳制：首列左对齐、末列右对齐、中列居中", () => {
    // 起点周二跨 17 天 → 3 列：首列、中列、末列。
    const threeWeeks: AnalysisTrendPoint[] = Array.from(
      { length: 17 },
      (_, index) => ({
        label: dayAt("2026-10-27", index),
        count: index % 3,
      }),
    );
    const html = renderToStaticMarkup(
      withIntl(<ThroughputHeatmap points={threeWeeks} today="2026-11-12" />),
    );

    expect(html).toContain("group-focus:block left-0");
    expect(html).toContain("group-focus:block right-0");
    expect(html).toContain("group-focus:block left-1/2");
  });

  it("reduced motion：格子照常渲染", () => {
    reduced.value = true;
    try {
      const html = renderToStaticMarkup(
        withIntl(<ThroughputHeatmap points={points} today="2026-10-30" />),
      );

      expect(html).toContain('title="今天 2026-10-30 · 完成 2 项"');
    } finally {
      reduced.value = false;
    }
  });
});
