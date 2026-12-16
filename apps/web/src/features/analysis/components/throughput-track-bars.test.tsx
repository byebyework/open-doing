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

const { ThroughputTrackBars } = await import("./throughput-track-bars");

function withIntl(ui: React.ReactElement): React.ReactElement {
  return (
    <NextIntlClientProvider locale="zh" messages={zh}>
      {ui}
    </NextIntlClientProvider>
  );
}

describe("ThroughputTrackBars（近 7 天轨道柱）", () => {
  const counts = [0, 2, 1, 1, 0, 5, 3];
  const points: AnalysisTrendPoint[] = counts.map((count, index) => ({
    label: `2026-12-${String(index + 8).padStart(2, "0")}`,
    count,
  }));

  it("7 根轨道 + MM-DD 标签；悬停文案带「项」且 0 也显示", () => {
    const html = renderToStaticMarkup(
      withIntl(<ThroughputTrackBars points={points} today="2026-12-14" />),
    );

    for (const day of ["12-08", "12-10", "12-14"]) {
      expect(html).toContain(`>${day}<`);
    }
    expect(html).toContain('title="2026-12-08 · 完成 0 项"');
    expect(html).toContain('title="今天 2026-12-14 · 完成 3 项"');
  });

  it("轨道高 240px；填充高度按 count/max 百分比、紫渐变走热力 token", () => {
    const html = renderToStaticMarkup(
      withIntl(<ThroughputTrackBars points={points} today="2026-12-14" />),
    );

    // 轨道基准 202px（与热力图 7 行基准总高对齐）、随卡片行高弹性生长。
    expect(html).toContain("flex:1 1 202px");
    expect(html).toContain("min-height:202px");
    // 整列 opacity 波浪点亮（Motion 逐列 stagger）。
    expect(html).toContain("opacity:0");
    // 2/5 → 40%；5/5 → 100%。
    expect(html).toContain("height:40%");
    expect(html).toContain("height:100%");
    expect(html).toContain("linear-gradient(to top, var(--heat-5), var(--heat-6))");
    expect(html).toContain('background:var(--heat-1)');
  });

  it("悬停气泡边缘钳制：首列左对齐、末列右对齐；列数跟随 points 长度", () => {
    const three: AnalysisTrendPoint[] = counts.slice(0, 3).map((count, index) => ({
      label: `2026-12-${String(index + 8).padStart(2, "0")}`,
      count,
    }));
    const html = renderToStaticMarkup(
      withIntl(<ThroughputTrackBars points={three} today="2026-12-14" />),
    );

    expect(html).toContain("repeat(3, minmax(0, 1fr))");
    expect(html).toContain("group-focus:block left-0");
    expect(html).toContain("group-focus:block right-0");
    expect(html).toContain("group-focus:block left-1/2");
  });

  it("全 0 窗口：填充 height:0%、悬停照常，不出现 NaN", () => {
    const zeros: AnalysisTrendPoint[] = points.map((point) => ({
      ...point,
      count: 0,
    }));
    const html = renderToStaticMarkup(
      withIntl(<ThroughputTrackBars points={zeros} today="2026-12-14" />),
    );

    expect(html).toContain('title="今天 2026-12-14 · 完成 0 项"');
    expect(html).toContain("height:0%");
    expect(html).not.toContain("NaN");
  });

  it("空 points：不渲染", () => {
    const html = renderToStaticMarkup(
      withIntl(<ThroughputTrackBars points={[]} today="2026-12-14" />),
    );

    expect(html).toBe("");
  });

  it("reduced motion：填充照常渲染", () => {
    reduced.value = true;
    try {
      const html = renderToStaticMarkup(
        withIntl(<ThroughputTrackBars points={points} today="2026-12-14" />),
      );

      expect(html).toContain("height:100%");
    } finally {
      reduced.value = false;
    }
  });
});
