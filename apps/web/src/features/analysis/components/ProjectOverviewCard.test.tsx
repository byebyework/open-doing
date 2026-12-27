/**
 * @vitest-environment jsdom
 */
import { renderToStaticMarkup } from "react-dom/server";
import { NextIntlClientProvider } from "next-intl";
import { describe, expect, it, vi } from "vitest";

import zh from "@/i18n/messages/zh.json";

import type {
  ProjectOverviewRow,
  TagStatsRow,
} from "@open-doing/core/features/analysis/service";

const reduced = { value: true };

vi.mock("motion/react", async (importOriginal) => {
  const actual = await importOriginal<typeof import("motion/react")>();

  return {
    ...actual,
    useReducedMotion: () => reduced.value,
  };
});

const { ProjectOverviewCard, LEGEND_LIMIT } = await import("./ProjectOverviewCard");

const RING_CIRCUMFERENCE = 2 * Math.PI * 15.5;

function ringDash(percent: number): string {
  return `${((RING_CIRCUMFERENCE * percent) / 100).toFixed(2)} ${(
    (RING_CIRCUMFERENCE * (100 - percent)) /
    100
  ).toFixed(2)}`;
}

function tagStat(
  tagId: string,
  tagName: string,
  color: TagStatsRow["color"],
  doneCount: number,
): TagStatsRow {
  return { tagId, tagName, color, doneCount, openCount: 0 };
}

function makeRow(overrides: Partial<ProjectOverviewRow> = {}): ProjectOverviewRow {
  return {
    projectId: "p1",
    projectName: "周报自动化",
    spaceType: "team",
    progressPercent: 94,
    hasOverdue: false,
    hasDueSoon: false,
    doneInRange: 8,
    weeklyDone: [1, 2, 0, 3, 1, 3],
    doneTotal: 9,
    taskCount: 9,
    drillDown: {
      projectId: "p1",
      tagStats: [tagStat("t1", "设计", "purple", 8)],
      statusCounts: { todo: 0, inProgress: 1, done: 8 },
    },
    tagTotals: [{ tagId: "t1", tagName: "设计", color: "purple", totalCount: 9 }],
    ...overrides,
  };
}

function renderCard(row: ProjectOverviewRow, showSourceTeam = false): string {
  return renderToStaticMarkup(
    <NextIntlClientProvider locale="zh" messages={zh}>
      <ProjectOverviewCard row={row} showSourceTeam={showSourceTeam} />
    </NextIntlClientProvider>,
  );
}

/** React SSR 会在相邻文本表达式间插 `<!-- -->`，文本断言统一走 jsdom textContent。 */
function renderCardText(row: ProjectOverviewRow, showSourceTeam = false): string {
  const holder = document.createElement("div");
  holder.innerHTML = renderCard(row, showSourceTeam);
  return holder.textContent ?? "";
}

function tipsOf(html: string): string[] {
  return [...html.matchAll(/data-tip="([^"]+)"/g)].map((match) => match[1]);
}

function tipPattern(label: string): RegExp {
  return new RegExp(`data-tip="${label} — 完成 \\d+ 项 · \\d+%"`);
}

describe("ProjectOverviewCard（项目概览 Bento 卡）", () => {
  it("渲染 hero 环：描边 dasharray 与 progressPercent 对应，环心只有百分比", () => {
    const row = makeRow({ progressPercent: 52 });
    const html = renderCard(row);
    const text = renderCardText(row);

    expect(html).toContain("stroke-dasharray");
    expect(html).toContain(ringDash(52));
    expect(html).toContain('aria-label="周报自动化 项目进度 52%"');
    expect(text).toContain("52%");
    expect(text).not.toContain("项目进度");
  });

  it("使用嵌套淡框：12px 弱边框、白底，且没有常驻/悬浮阴影", () => {
    const html = renderCard(makeRow());

    expect(html).toContain("rounded-[var(--radius-12)]");
    expect(html).toContain("border-[var(--border-subtle)]");
    expect(html).toContain("bg-[var(--surface-white)]");
    expect(html).not.toContain("shadow-[var(--shadow-rest)]");
    expect(html).not.toContain("shadow-[var(--shadow-card-hover)]");

    const emptyHtml = renderCard(
      makeRow({ projectId: null, projectName: "" }),
    );
    expect(emptyHtml).toContain("border-dashed");
    expect(emptyHtml).toContain("bg-[var(--surface-subtle)]");
  });

  it("描边用品牌紫→青渐变（linearGradient 令牌色），健康语义只在徽标", () => {
    const row = makeRow({ progressPercent: 52 });
    const html = renderCard(row);

    expect(html).toContain("linearGradient");
    expect(html).toContain('style="stop-color:var(--purple-600)"');
    expect(html).toContain('style="stop-color:var(--cyan-500)"');
    expect(html).toMatch(/stroke="url\(#[^"]+\)"/);
    expect(html).not.toContain("var(--success-500)\" stroke");
  });

  it("0% 项目：不渲染进度弧（仅轨道），环心仍显示 0%", () => {
    const row = makeRow({ progressPercent: 0 });
    const html = renderCard(row);

    const svg = html.match(/<svg[^>]*role="img"[^>]*>[\s\S]*?<\/svg>/)?.[0] ?? "";
    expect(svg).toContain("0%");
    expect([...svg.matchAll(/<circle/g)]).toHaveLength(1);
    expect(svg).not.toContain(ringDash(0));
    expect(html).toContain('aria-label="周报自动化 项目进度 0%"');
    expect(renderCardText(row)).toContain("0%");
  });

  it("KPI 网格：本周期完成/全部任务/未开始·进行中/近6周 本周高亮", () => {
    const row = makeRow({
      doneInRange: 8,
      taskCount: 9,
      drillDown: {
        projectId: "p1",
        tagStats: [],
        statusCounts: { todo: 0, inProgress: 1, done: 8 },
      },
      weeklyDone: [1, 2, 0, 3, 1, 3],
    });
    const html = renderCard(row);
    const text = renderCardText(row);

    expect(text).toContain("本周期完成");
    expect(text).toContain("全部任务");
    expect(text).toContain("未开始 / 进行中");
    expect(text).toContain("近 6 周 · 本周 3");
    expect(text).toContain("0 · 1");
    expect(html).toMatch(/>8<\/div>/);
    expect(html).toMatch(/>9<\/div>/);
    expect(html).toContain("background:var(--border-strong)");
    expect(html).toContain("background:var(--purple-600)");
  });

  it("色带：分段按 doneCount 降序，≤4 段无灰段；每段带 data-tip 文案", () => {
    const row = makeRow({
      drillDown: {
        projectId: "p1",
        tagStats: [
          tagStat("t1", "设计", "purple", 4),
          tagStat("t2", "前端", "sky", 2),
          tagStat("t3", "后端", "tangerine", 3),
        ],
        statusCounts: { todo: 1, inProgress: 2, done: 9 },
      },
    });
    const html = renderCard(row);

    expect(html).toMatch(tipPattern("设计"));
    expect(html).toMatch(tipPattern("后端"));
    expect(html).toMatch(tipPattern("前端"));
    expect(renderCardText(row)).not.toContain("其他");

    const tips = tipsOf(html);
    const indexOf = (name: string) =>
      tips.findIndex((value) => value.startsWith(`${name} —`));
    expect(indexOf("设计")).toBeLessThan(indexOf("后端"));
    expect(indexOf("后端")).toBeLessThan(indexOf("前端"));
    expect(tips).toHaveLength(3);
  });

  it("截断：5 个标签时图例恰 4 个 chip + 「+1 个标签」chip；色带出现灰色其他段", () => {
    const row = makeRow({
      drillDown: {
        projectId: "p1",
        tagStats: [
          tagStat("t1", "设计", "purple", 8),
          tagStat("t2", "前端", "sky", 5),
          tagStat("t3", "后端", "tangerine", 4),
          tagStat("t4", "文档", "mint", 2),
          tagStat("t5", "研究", "coral", 2),
        ],
        statusCounts: { todo: 3, inProgress: 4, done: 21 },
      },
      tagTotals: [
        { tagId: "t1", tagName: "设计", color: "purple", totalCount: 21 },
        { tagId: "t2", tagName: "前端", color: "sky", totalCount: 14 },
        { tagId: "t3", tagName: "后端", color: "tangerine", totalCount: 11 },
        { tagId: "t4", tagName: "文档", color: "mint", totalCount: 7 },
        { tagId: "t5", tagName: "研究", color: "coral", totalCount: 4 },
      ],
    });
    const html = renderCard(row);

    expect(LEGEND_LIMIT).toBe(4);
    const chips = renderCardText(row).match(/完成 (—|\d+) \/ 总数 \d+/g) ?? [];
    expect(chips).toHaveLength(4);
    expect(renderCardText(row)).toContain("+1 个标签");
    expect(html).toMatch(tipPattern("其他 1 个标签"));
    expect(tipsOf(html)).toHaveLength(5);
    expect(tipsOf(html)[4]).toContain("其他 1 个标签");
  });

  it("零标签项目：显示占位文案，色带与图例数据不渲染", () => {
    const row = makeRow({
      drillDown: {
        projectId: "p1",
        tagStats: [],
        statusCounts: { todo: 1, inProgress: 2, done: 3 },
      },
      tagTotals: [],
    });
    const html = renderCard(row);

    expect(renderCardText(row)).toContain("该项目暂无标签任务");
    expect(renderCardText(row)).not.toContain("本周期标签分布");
    expect(html).not.toContain("data-tip");
  });

  it("图例 chip 文本含「完成 {done} / 总数 {total}」格式，零完成显示 —", () => {
    const row = makeRow({
      drillDown: {
        projectId: "p1",
        tagStats: [tagStat("t1", "设计", "purple", 8)],
        statusCounts: { todo: 1, inProgress: 2, done: 8 },
      },
      tagTotals: [
        { tagId: "t1", tagName: "设计", color: "purple", totalCount: 9 },
        { tagId: "t5", tagName: "研究", color: "coral", totalCount: 5 },
      ],
    });
    const text = renderCardText(row);

    expect(text).toContain("设计 完成 8 / 总数 9");
    expect(text).toContain("研究 完成 — / 总数 5");
  });

  it("无项目卡：虚线边框标记 + 名称显示 noProject 文案", () => {
    const row = makeRow({
      projectId: null,
      projectName: "",
      spaceType: "personal",
    });
    const html = renderCard(row);

    expect(html).toContain('data-testid="project-card-none"');
    expect(html).toContain("border-dashed");
    expect(renderCardText(row)).toContain("无项目");
  });
});
