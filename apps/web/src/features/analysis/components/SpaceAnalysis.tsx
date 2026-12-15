import { PageContainer } from "@/components/ui/PageContainer";
import { addDays, displayName } from "@open-doing/types";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import type { ReactNode } from "react";

import { CARD_SHELL } from "@/components/ui/card";
import { HintBadge } from "@/components/ui/HintBadge";
import { PageHeader } from "@/components/ui/PageHeader";
import { StatCard } from "@/components/ui/StatCard";
import {
  HEALTH_COLOR_RULES,
  HEALTH_LABEL_KEYS,
  resolveProjectHealthLevel,
} from "@/features/dashboard/team-overview/constants";
import { moduleHref, type SpaceRef } from "@open-doing/core/lib/routes";
import { computeThroughputPace } from "@open-doing/core/features/analysis/pace";
import { getWeekStart } from "@open-doing/core/lib/today";

import {
  futureDueBuckets,
  trendBuckets,
  type AnalysisRange,
  type TrendBucket,
} from "@open-doing/core/features/analysis/buckets";
import type { PersonalSpaceAnalysis, TeamSpaceAnalysis } from "@open-doing/core/features/analysis/service";
import { AnalysisRangeSelector } from "./AnalysisRangeSelector";
import { HBarList, WeekMiniBars } from "./charts";
import { TagStatsBars } from "./TagStatsBars";
import { TrendChart } from "./trend-chart";
import {
  ThroughputHeatmap,
  ThroughputLegend,
} from "./throughput-heatmap";
import { ThroughputTrackBars } from "./throughput-track-bars";

/** 分析页入参：`variant` 决定消费哪一份 DTO（另一份传 null）。 */
export interface SpaceAnalysisProps {
  variant: "personal" | "team";
  range: AnalysisRange;
  /** YYYY-MM-DD（Asia/Shanghai），服务端注入 */
  today: string;
  /** 模块根路径（`moduleHref(spaceRef, "analysis")`） */
  basePath: string;
  /** 空间引用（`personal` 或团队 slug），用于 Kanban 等站内跳转。 */
  spaceRef: SpaceRef;
  personal: PersonalSpaceAnalysis | null;
  team: TeamSpaceAnalysis | null;
}

/** 讨论 / 统计卡的统一外观（与 Dashboard 卡片一致）。 */
const CARD_CLASS = `${CARD_SHELL} min-w-0 p-4 min-[861px]:p-5`;

/** 原型 `.callout.info` 的配色（设计令牌 info 系列）。 */
const INFO_CALLOUT_STYLE = {
  background: "var(--info-bg)",
  color: "var(--info-600)",
} as const;

/** 页头：标题 + 口径说明 + 右侧范围切换。 */
async function AnalysisPageHeader({
  variant,
  range,
  basePath,
}: {
  variant: SpaceAnalysisProps["variant"];
  range: AnalysisRange;
  basePath: string;
}) {
  const t = await getTranslations("analysis");
  const tNav = await getTranslations("nav");

  return (
    <PageHeader
      title={tNav("analysis")}
      subtitle={variant === "personal" ? t("personalSubtitle") : t("teamSubtitle")}
      actions={<AnalysisRangeSelector basePath={basePath} range={range} />}
    />
  );
}

/** 原型 `.callout.info`（ℹ 图标 + 说明文案）。 */
function InfoCallout({
  children,
  className = "",
}: {
  children: ReactNode;
  className?: string;
}) {
  return (
    <div
      className={`flex gap-2.5 rounded-lg px-3.5 py-3 text-[13px] leading-[1.55] ${className}`}
      style={INFO_CALLOUT_STYLE}
    >
      <span aria-hidden="true" className="flex-none">
        ℹ
      </span>
      <span>{children}</span>
    </div>
  );
}

/** 卡头：左标题 + 右说明（可放图例）。 */
function CardHeader({
  title,
  caption,
  extra,
}: {
  title: string;
  caption?: ReactNode;
  extra?: ReactNode;
}) {
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <h2 className="flex-1 text-[15px] font-bold text-[var(--ink-900)]">{title}</h2>
      {extra}
      {caption ? (
        <span className="ml-auto text-[12px] text-[var(--ink-500)]">{caption}</span>
      ) : null}
    </div>
  );
}

/**
 * 从实际分桶推导聚合粒度：存在跨天桶即为按周，否则按日。
 *
 * 不按 `range === 90` 重新编码规则——7/30 天与未来 14 天都是逐日桶，
 * 90 天由 `trendBuckets` 切成自然周桶。
 */
function bucketGrain(buckets: TrendBucket[]): "day" | "week" {
  return buckets.some((bucket) => bucket.start !== bucket.end) ? "week" : "day";
}

function sum(values: number[]): number {
  return values.reduce((total, value) => total + value, 0);
}

/** 节奏洞察面板单卡：浅灰圆角卡，label 灰、值黑加粗、辅行紫（对齐原型）。 */
function PaceCard({
  label,
  value,
  sub,
}: {
  label: string;
  value: string;
  sub?: string;
}) {
  return (
    <div className="rounded-[14px] bg-[var(--surface-subtle)] px-4 py-3">
      <div className="text-[13px] text-[var(--ink-500)]">{label}</div>
      <div
        className="mt-1 text-[20px] font-bold text-[var(--ink-900)]"
        style={{ fontVariantNumeric: "tabular-nums" }}
      >
        {value}
      </div>
      <div className="mt-1 min-h-[18px] text-[13px] font-medium text-[var(--purple-600)]">
        {sub ?? ""}
      </div>
    </div>
  );
}

/** 积压变化：正数带 `+`，负数用原型同款减号 `−`（U+2212）。 */
function signedDiff(diff: number): string {
  if (diff === 0) return "0";
  return diff > 0 ? `+${diff}` : `−${Math.abs(diff)}`;
}

/** 图例色块（文字始终使用正文 / muted 令牌，不穿系列色）。 */
function LegendSwatch({ color }: { color: string }) {
  return (
    <span
      className="inline-block"
      style={{
        width: 10,
        height: 10,
        borderRadius: 3,
        background: color,
        marginRight: 5,
      }}
      aria-hidden="true"
    />
  );
}

/** 个人空间 Analysis 主体。 */
async function PersonalBody({
  analysis,
  range,
  today,
}: {
  analysis: PersonalSpaceAnalysis;
  range: AnalysisRange;
  today: string;
}) {
  const t = await getTranslations("analysis");
  const tDashboard = await getTranslations("dashboard");
  // 图表使用真实分桶（含 start/end），与 service 的趋势点一一对应。
  const buckets = trendBuckets(today, range);
  const dueBuckets = futureDueBuckets(today);
  const unit = bucketGrain(buckets);
  // 仅逐日桶的末桶代表「今天」；90 天周桶的末桶代表本周，不能标「今天」。
  const todayIndex = unit === "day" ? buckets.length - 1 : undefined;
  const { stats } = analysis;

  const completionValues = analysis.completionTrend.map((point) => point.count);
  const completionTotal = sum(completionValues);

  const createdValues = analysis.createdVsCompleted.map(
    (point) => point.created,
  );
  const completedValues = analysis.createdVsCompleted.map(
    (point) => point.completed,
  );
  const createdTotal = sum(createdValues);
  const completedTotal = sum(completedValues);

  const futureDueValues = analysis.futureDue.map((point) => point.count);
  const futureDueTotal = sum(futureDueValues);

  const projectMax = Math.max(
    0,
    ...analysis.projectComparison.map((row) => row.doneCount),
  );
  const projectRows = analysis.projectComparison.map((row) => {
    const name = row.projectName || t("noProject");
    return {
      key: row.projectId ?? `no-project-${row.spaceType}`,
      name,
      title: t("hbarTitle", {
        name,
        range,
        count: row.doneCount,
      }),
      tag: row.spaceType === "team" ? tDashboard("sourceTeam") : undefined,
      count: row.doneCount,
      max: projectMax,
    };
  });

  const monthStart = `${today.slice(5, 7)}-01`;
  const rateValue =
    stats.onTime.ratePercent === null ? "—" : `${stats.onTime.ratePercent}%`;
  const rateHint =
    stats.onTime.denominator === 0
      ? t("onTimeNone")
      : t("onTimeSome", {
          total: stats.onTime.denominator,
          onTime: stats.onTime.onTime,
        });

  return (
    <>
      <div className="mt-6 grid grid-cols-2 gap-3 min-[861px]:grid-cols-4 min-[861px]:gap-4">
        <StatCard
          label={t("statInProgress")}
          value={stats.inProgress}
          hint={t("statInProgressHint")}
        />
        <StatCard
          label={t("statDoneThisMonth")}
          value={stats.doneThisMonth}
          hint={t("sinceDate", { date: monthStart })}
          color="var(--success-500)"
        />
        <StatCard
          label={t("statOverdueNow")}
          value={stats.overdue}
          hint={
            stats.overdue > 0
              ? t("overdueHintAction")
              : tDashboard("overdueHintNone")
          }
          color="var(--status-overdue)"
        />
        <StatCard
          label={t("onTimeRate")}
          value={rateValue}
          hint={rateHint}
          color="var(--purple-600)"
        />
      </div>

      <section className={`${CARD_CLASS} mt-5`}>
        <CardHeader
          title={t("trendTitle")}
          caption={
            <HintBadge
              ariaLabel={t("captionDoneHintAria")}
              summary={t("captionDone", {
                range,
                grain: unit === "day" ? t("grainDay") : t("grainWeek"),
                count: completionTotal,
              })}
              title={t("captionDoneHintTitle")}
              items={[
                t("captionDoneHintItemDate"),
                t("captionDoneHintItemRange"),
                t("captionDoneHintItemWeek"),
              ]}
            />
          }
        />
        <div className="mt-3">
          <TrendChart
            buckets={buckets}
            series={[{ tone: "primary", values: completionValues }]}
            todayIndex={todayIndex}
            axisDensity="wide"
          />
        </div>
      </section>

      <div className="mt-4 grid grid-cols-1 gap-4 min-[861px]:grid-cols-2">
        <section className={CARD_CLASS}>
          <CardHeader
            title={t("flowTitle")}
            extra={
              <span className="inline-flex items-center gap-3.5 text-[13px] text-[var(--ink-500)]">
                <span className="inline-flex items-center">
                  <LegendSwatch color="var(--cyan-500)" />
                  {t("legendCreated")}
                </span>
                <span className="inline-flex items-center">
                  <LegendSwatch color="var(--purple-600)" />
                  {t("legendCompleted")}
                </span>
              </span>
            }
          />
          <div className="mt-1">
            <HintBadge
              ariaLabel={t("captionFlowHintAria")}
              summary={t("captionFlow", {
                range,
                grain: unit === "day" ? t("grainDay") : t("grainWeek"),
                created: createdTotal,
                completed: completedTotal,
                backlog: signedDiff(createdTotal - completedTotal),
              })}
              title={t("captionFlowHintTitle")}
              items={[t("captionFlowHintItem")]}
            />
          </div>
          <div className="mt-3">
            <TrendChart
              buckets={buckets}
              series={[
                { tone: "created", values: createdValues },
                { tone: "primary", values: completedValues },
              ]}
              todayIndex={todayIndex}
              axisDensity="narrow"
            />
          </div>
        </section>

        <section className={CARD_CLASS}>
          <CardHeader
            title={t("futureTitle")}
            caption={
              <HintBadge
                ariaLabel={t("captionFutureHintAria")}
                summary={t("captionFuture", { count: futureDueTotal })}
                title={t("captionFutureHintTitle")}
                items={[
                  t("captionFutureHintItem"),
                  t("captionFutureHintItemRange"),
                ]}
              />
            }
          />
          <div className="mt-3">
            <TrendChart
              buckets={dueBuckets}
              series={[{ tone: "primary", values: futureDueValues }]}
              valueTemplate={t("valueDue", { value: "{value}" })}
              emptyLabel={t("none")}
              todayIndex={0}
              axisDensity="narrow"
            />
          </div>
        </section>
      </div>

      <section className={`${CARD_CLASS} mt-4`}>
        <CardHeader
          title={t("tagStatsTitle")}
          caption={t("tagStatsCaptionPersonal", { range })}
        />
        <TagStatsBars
          rows={analysis.tagStats}
          emptyText={t("tagStatsEmpty")}
          doneLabel={t("tagStatsDone")}
          openLabel={t("tagStatsOpen")}
        />
      </section>

      <section className={`${CARD_CLASS} mt-4`}>
        <CardHeader
          title={t("projectCompareTitle")}
          caption={t("projectCompareCaption", { range })}
        />
        <div className="mt-3">
          {projectRows.length === 0 ? (
            <p className="py-3 text-[13px] text-[var(--ink-500)]">
              {t("projectCompareEmpty")}
            </p>
          ) : (
            <HBarList rows={projectRows} />
          )}
        </div>
      </section>

      <div className="mt-4 flex justify-end">
        <HintBadge
          ariaLabel={t("footerHintAria")}
          summary={t("personalFooterHintSummary")}
          title={t("personalFooterHintTitle")}
          items={[
            t("onTimeHintItem"),
            t("captionDoneHintItemDate"),
            t("captionDoneHintItemRange"),
            t("captionDoneHintItemWeek"),
          ]}
        />
      </div>
    </>
  );
}

/** 团队空间 Analysis 主体。 */
async function TeamBody({
  analysis,
  range,
  today,
  spaceRef,
}: {
  analysis: TeamSpaceAnalysis;
  range: AnalysisRange;
  today: string;
  spaceRef: SpaceRef;
}) {
  const t = await getTranslations("analysis");
  const tDashboard = await getTranslations("dashboard");
  const tTasks = await getTranslations("tasks");
  const { stats } = analysis;
  const weekStart = getWeekStart(today);
  const kanbanHref = moduleHref(spaceRef, "tasks");

  const drillByProject = new Map(
    analysis.projectTagDrillDowns.map((drill) => [drill.projectId, drill]),
  );

  const throughputTotal = sum(
    analysis.throughput.map((point) => point.count),
  );
  const pace = computeThroughputPace(analysis.throughput);

  const maxLoad = Math.max(
    1,
    ...analysis.members.map((member) => member.inProgress),
  );
  const memberRows = analysis.members.map((member) => ({
    key: member.userId,
    name: displayName(member),
    title: t("memberRowTitle", {
      name: displayName(member),
      count: member.inProgress,
    }),
    sub:
      member.overdue > 0
        ? tDashboard("loadOverdue", { count: member.overdue })
        : member.dueSoon > 0
          ? tDashboard("loadDueSoon", { count: member.dueSoon })
          : t("noOverdue"),
    count: member.inProgress,
    max: maxLoad,
  }));

  return (
    <>
      <div className="mt-6 grid grid-cols-2 gap-3 min-[861px]:grid-cols-4 min-[861px]:gap-4">
        <StatCard
          label={tDashboard("statProjects")}
          value={stats.projectCount}
          hint={t("enrolledSummary", { count: stats.projectCount })}
        />
        <StatCard
          label={tDashboard("statOverallProgress")}
          value={`${stats.avgProgressPercent}%`}
          hint={tDashboard("statOverallProgressHint")}
          color="var(--purple-600)"
        />
        <StatCard
          label={t("statOverdueNow")}
          value={stats.overdue}
          hint={
            stats.overdue > 0
              ? tDashboard("statOverdueTasksHint")
              : tDashboard("overdueHintNone")
          }
          color="var(--status-overdue)"
        />
        <StatCard
          label={t("statDoneThisWeek")}
          value={stats.doneThisWeek}
          hint={tDashboard("statDoneThisWeekHint", {
            date: weekStart,
          })}
          color="var(--success-500)"
        />
      </div>

      <section className={`${CARD_CLASS} mt-5`}>
        <CardHeader
          title={t("throughputTitle")}
          caption={
            <HintBadge
              ariaLabel={t("captionDoneHintAria")}
              summary={t("captionDone", {
                range,
                grain: t("grainDay"),
                count: throughputTotal,
              })}
              title={t("captionDoneHintTitle")}
              items={[
                t("captionDoneHintItemDate"),
                t("captionDoneHintItemRange"),
                t("captionThroughputHintItemHeatmap"),
              ]}
            />
          }
        />
        <div className="mt-3 grid grid-cols-1 gap-4 min-[861px]:grid-cols-[minmax(0,1fr)_260px]">
          <div className="flex min-w-0 flex-col">
            {/* key=range：档位切换重挂载，波浪动效随新窗口重放（同组件 reconcile 不触发 initial）。 */}
            {range === 7 ? (
              <ThroughputTrackBars
                key={range}
                points={analysis.throughput}
                today={today}
              />
            ) : (
              <ThroughputHeatmap
                key={range}
                points={analysis.throughput}
                today={today}
              />
            )}
            <div className="mt-3 flex items-center justify-between">
              <span className="text-[12px] text-[var(--ink-500)]">
                {t("heatRangeText", {
                  start: analysis.throughput[0]?.label ?? today,
                  end: today,
                })}
              </span>
              {range !== 7 ? <ThroughputLegend /> : null}
            </div>
          </div>
          <div className="flex flex-col justify-center gap-3 min-[861px]:border-l min-[861px]:border-[var(--border-default)] min-[861px]:pl-4">
            <PaceCard
              label={t("paceAvgLabel")}
              value={t("paceAvgValue", { value: pace.averagePerDay })}
              sub={t("paceTotalSub", { count: throughputTotal })}
            />
            <PaceCard
              label={t("pacePeakLabel")}
              value={
                pace.peakDay
                  ? t("pacePeakValue", { count: pace.peakDay.count })
                  : "—"
              }
              sub={pace.peakDay?.date}
            />
            <PaceCard
              label={t("paceStreakLabel")}
              value={t("paceStreakValue", { count: pace.longestStreakDays })}
              sub={t("paceStreakNote")}
            />
          </div>
        </div>
      </section>

      <div className="mt-4 grid grid-cols-1 gap-4 min-[861px]:grid-cols-2">
        <section className={CARD_CLASS}>
          <CardHeader
            title={t("memberLoadTitle")}
            caption={t("memberLoadCaption")}
          />
          <div className="mt-3">
            {memberRows.length === 0 ? (
              <p className="py-3 text-[13px] text-[var(--ink-500)]">
                {t("memberLoadEmpty")}
              </p>
            ) : (
              <HBarList rows={memberRows} />
            )}
          </div>
          <InfoCallout className="mt-3">
            {t("unassignedPrefix", { count: analysis.unassignedCount })}
            <Link
              href={kanbanHref}
              className="font-medium underline underline-offset-2"
            >
              {t("unassignedLink")}
            </Link>
            {t("unassignedSuffix")}
          </InfoCallout>
        </section>

        {/* 空间级聚合仅在多项目时有增量价值：单项目团队与下方健康度下钻完全重复。 */}
        {analysis.projectHealth.length > 1 ? (
          <section className={CARD_CLASS}>
            <CardHeader
              title={t("tagStatsTitle")}
              caption={t("tagStatsCaptionTeam", { range })}
            />
            <TagStatsBars
              rows={analysis.tagStats}
              emptyText={t("tagStatsEmpty")}
              doneLabel={t("tagStatsDone")}
              openLabel={t("tagStatsOpen")}
            />
          </section>
        ) : null}

        <section className={CARD_CLASS}>
          <CardHeader
            title={tDashboard("healthTitle")}
            caption={tDashboard("healthHint")}
          />
          <div className="mt-3">
            {analysis.projectHealth.length === 0 ? (
              <p className="py-3 text-[13px] text-[var(--ink-500)]">
                {t("noProjects")}
              </p>
            ) : (
              analysis.projectHealth.map((project, index) => {
                const level = resolveProjectHealthLevel(
                  project.hasOverdue,
                  project.hasDueSoon,
                );
                const rule = HEALTH_COLOR_RULES[level];

                return (
                  <div
                    key={project.projectId}
                    className={`py-[14px] ${
                      index > 0 ? "border-t border-[var(--border-default)]" : ""
                    }`}
                  >
                    <div className="flex min-w-0 items-center gap-3">
                      <div className="min-w-0 flex-1">
                        <div className="truncate text-[14px] font-semibold text-[var(--ink-900)]">
                          {project.projectName}
                        </div>
                        <div className="mt-0.5 text-[12px] text-[var(--ink-500)]">
                          {t("projectLine", {
                            count: project.taskCount,
                            done: project.doneTotal,
                          })}
                        </div>
                      </div>
                      <span
                        className="inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-semibold"
                        style={{
                          background: rule.background,
                          color: rule.color,
                        }}
                      >
                        <span
                          className="inline-block h-1.5 w-1.5 rounded-full"
                          style={{ background: "currentColor" }}
                          aria-hidden="true"
                        />
                        {tDashboard(HEALTH_LABEL_KEYS[level])}
                      </span>
                      <span
                        className="w-10 shrink-0 text-right text-[13px] font-bold"
                        style={{
                          color: rule.color,
                          fontVariantNumeric: "tabular-nums",
                        }}
                      >
                        {project.progressPercent}%
                      </span>
                    </div>

                    <div
                      className="mt-2.5 h-1.5 overflow-hidden rounded-full"
                      style={{ background: "var(--surface-inset)" }}
                    >
                      <span
                        className="block h-full rounded-full"
                        style={{
                          width: `${project.progressPercent}%`,
                          background: rule.color,
                        }}
                      />
                    </div>

                    <div className="mt-2 flex items-center gap-2.5">
                      <span className="text-[12px] text-[var(--ink-500)]">
                        {t("weeklyDoneLabel")}
                      </span>
                      <WeekMiniBars
                        values={project.weeklyDone}
                        title={t("weeklyDoneTitle", {
                          list: project.weeklyDone.join(" / "),
                        })}
                      />
                    </div>

                    {(() => {
                      const drill = drillByProject.get(project.projectId);
                      if (!drill) return null;
                      return (
                        <details
                          className="mt-2"
                          data-testid={`project-drill-${project.projectId}`}
                        >
                          <summary className="cursor-pointer text-[12px] font-medium text-[var(--purple-600)] hover:underline">
                            {t("drillSummary")}
                          </summary>
                          <div className="mt-2 rounded-lg bg-[var(--purple-08)] p-3">
                            <p className="text-[12px] text-[var(--muted-foreground)]">
                              {t("drillStatusLine", {
                                todo: drill.statusCounts.todo,
                                inProgress: drill.statusCounts.inProgress,
                                done: drill.statusCounts.done,
                              })}
                            </p>
                            <TagStatsBars
                              rows={drill.tagStats}
                              emptyText={t("tagStatsEmpty")}
                              doneLabel={t("tagStatsDone")}
                              openLabel={t("tagStatsOpen")}
                            />
                          </div>
                        </details>
                      );
                    })()}
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>

      <section className={`${CARD_CLASS} mt-4`}>
        <CardHeader
          title={t("zombieTitle")}
          caption={t("zombieCaption")}
        />

        {analysis.zombieTasks.length === 0 ? (
          <p className="mt-3 text-[13px] text-[var(--ink-500)]">
            {t("zombieEmpty")}
          </p>
        ) : (
          <div className="mt-2">
            {analysis.zombieTasks.map((task) => (
              <div
                key={task.id}
                className="flex min-w-0 items-start gap-2.5 border-t border-[var(--border-default)] py-[11px] first:border-t-0"
              >
                <span
                  className="grid h-7 w-7 flex-none place-items-center rounded-lg text-[14px]"
                  style={{ background: "var(--status-due-soon-bg)" }}
                  aria-hidden="true"
                >
                  🕸
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-semibold leading-[1.35] text-[var(--ink-900)]">
                    {task.title}
                  </div>
                  <div className="mt-1 text-[12px] text-[var(--ink-500)]">
                    {task.projectName} ·{" "}
                    {task.assigneeName ?? tTasks("unassigned")} ·{" "}
                    {t("lastUpdatedLine", {
                      date: addDays(today, -task.stalledDays),
                      days: task.stalledDays,
                    })}
                  </div>
                </div>
                <span
                  className="ml-auto inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-0.5 text-[12px] font-semibold"
                  style={{
                    background: "var(--status-due-soon-bg)",
                    color: "var(--warning-600)",
                  }}
                >
                  {t("stalledBadge", { days: task.stalledDays })}
                </span>
              </div>
            ))}
          </div>
        )}

        <div className="mt-3 border-t border-[var(--border-default)] pt-2.5">
          <Link
            href={kanbanHref}
            className="text-[13px] font-medium text-[var(--purple-600)] no-underline hover:underline"
          >
            {t("zombieFooter")}
          </Link>
        </div>
      </section>

      <div className="mt-4 flex justify-end">
        <HintBadge
          ariaLabel={t("footerHintAria")}
          summary={t("teamFooterHintSummary")}
          title={t("teamFooterHintTitle")}
          items={[
            t("captionDoneHintItemDate"),
            t("memberLoadHintItem"),
            t("zombieHintItem"),
            t("captionDoneHintItemRange"),
          ]}
        />
      </div>
    </>
  );
}

/**
 * 空间 Analysis 展示（个人 / 团队共用）。
 *
 * 纯服务端组件：只消费已序列化的 DTO，按 `variant` 分支渲染；
 * 唯一交互（时间范围切换）下沉到 `AnalysisRangeSelector`。
 */
export async function SpaceAnalysis({
  variant,
  range,
  today,
  basePath,
  spaceRef,
  personal,
  team,
}: SpaceAnalysisProps) {
  let body: ReactNode = null;

  if (variant === "personal" && personal) {
    body = <PersonalBody analysis={personal} range={range} today={today} />;
  } else if (variant === "team" && team) {
    body = (
      <TeamBody
        analysis={team}
        range={range}
        today={today}
        spaceRef={spaceRef}
      />
    );
  }

  return (
    <PageContainer>
      <AnalysisPageHeader variant={variant} range={range} basePath={basePath} />
      {body}
    </PageContainer>
  );
}
