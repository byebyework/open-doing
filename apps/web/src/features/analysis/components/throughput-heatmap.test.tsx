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

const { ThroughputHeatmap, heatLevel } = await import(
  "./throughput-heatmap"
);

function withIntl(ui: React.ReactElement): React.ReactElement {
  return (
    <NextIntlClientProvider locale="zh" messages={zh}>
      {ui}
    </NextIntlClientProvider>
  );
}

describe("heatLevel（分段映射：1 项浅紫，≥2 项在 2~6 级展开）", () => {
  it("0 → 1；1 → 2（单笔完成不再落最深档）；峰值 → 6", () => {
    expect(heatLevel(0, 5)).toBe(1);
    expect(heatLevel(1, 5)).toBe(2);
    expect(heatLevel(2, 5)).toBe(3);
    expect(heatLevel(3, 5)).toBe(4);
    expect(heatLevel(4, 5)).toBe(5);
    expect(heatLevel(5, 5)).toBe(6);
    // 窗口最大值恰为 1 时，所有非零日都落浅紫第 2 级。
    expect(heatLevel(1, 1)).toBe(2);
  });

  it("max ≤ 0 时任意 count 落第 1 级", () => {
    expect(heatLevel(0, 0)).toBe(1);
    expect(heatLevel(3, 0)).toBe(1);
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

  it("原型对齐：行星期标签（一/三/五/日）、左下日期范围、右下少→多图例", () => {
    const html = renderToStaticMarkup(
      withIntl(<ThroughputHeatmap points={points} today="2026-10-30" />),
    );

    for (const label of [">一<", ">三<", ">五<", ">日<"]) {
      expect(html).toContain(label);
    }
    expect(html).toContain("2026-10-28 至 2026-10-30");
    expect(html).toContain(">少<");
    expect(html).toContain(">多<");
    // 图例色块悬停：按实际映射反推的计数区间（数据格 title 带日期前缀，不会混淆）。
    expect(html).toContain('title="完成 1 项"');
    expect(html).toContain('title="完成 2 项"');
  });

  it("图例 tooltip 按映射反推区间：max=1 时仅第 2 级有 tooltip；max=6 时中档展开、末档为区间", () => {
    // max=1：每个非零日都是第 2 级，中/深档色块无对应计数，不显示 tooltip。
    const single: AnalysisTrendPoint[] = [
      { label: "2026-10-28", count: 0 },
      { label: "2026-10-29", count: 1 },
      { label: "2026-10-30", count: 0 },
    ];
    const singleHtml = renderToStaticMarkup(
      withIntl(<ThroughputHeatmap points={single} today="2026-10-30" />),
    );
    // 5 个色块全部有 tooltip：第 2 级显示计数，未出现的档位说明「未出现」。
    const legendTitles =
      singleHtml.match(/title="(完成|当前窗口)[^"]*"/g) ?? [];
    expect(legendTitles).toEqual([
      'title="完成 1 项"',
      'title="当前窗口未出现该档位"',
      'title="当前窗口未出现该档位"',
      'title="当前窗口未出现该档位"',
      'title="当前窗口未出现该档位"',
    ]);

    // max=6：1→2 级…4→5 级各占一档，5 和 6 同落第 6 级 → 末档显示区间。
    const spread: AnalysisTrendPoint[] = [
      { label: "2026-10-28", count: 0 },
      { label: "2026-10-29", count: 1 },
      { label: "2026-10-30", count: 2 },
      { label: "2026-10-31", count: 3 },
      { label: "2026-11-01", count: 4 },
      { label: "2026-11-02", count: 6 },
    ];
    const spreadHtml = renderToStaticMarkup(
      withIntl(<ThroughputHeatmap points={spread} today="2026-11-02" />),
    );

    expect(spreadHtml).toContain('title="完成 2 项"');
    expect(spreadHtml).toContain('title="完成 3 项"');
    expect(spreadHtml).toContain('title="完成 4 项"');
    expect(spreadHtml).toContain('title="完成 5–6 项"');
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

  it("数据格背景走热力阶 token：count/max 相对映射，0 格落在 --heat-1", () => {
    const html = renderToStaticMarkup(
      withIntl(<ThroughputHeatmap points={points} today="2026-10-30" />),
    );

    // max = 2：count 1 → 第 2 级（浅紫）；count 2 → 峰值第 6 级。
    expect(html).toContain('background:var(--heat-2)');
    expect(html).toContain('background:var(--heat-6)');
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

    expect(html).toContain("group-hover:block left-0");
    expect(html).toContain("group-hover:block right-0");
    expect(html).toContain("group-hover:block left-1/2");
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
