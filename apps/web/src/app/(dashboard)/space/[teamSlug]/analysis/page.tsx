import { TopbarBreadcrumb } from "@/components/layout/TopbarBreadcrumb";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";

import { parseAnalysisRange } from "@open-doing/core/features/analysis/buckets";
import { SpaceAnalysis } from "@/features/analysis/components/SpaceAnalysis";
import { getTeamSpaceAnalysis } from "@open-doing/core/features/analysis/service";
import { requireUser } from "@/features/auth/session";
import { getMembership } from "@open-doing/core/features/teams/permissions";
import { getTeamBySlug } from "@open-doing/core/features/teams/service";
import { moduleHref } from "@open-doing/core/lib/routes";
import { todayInShanghai } from "@open-doing/core/lib/today";

export async function generateMetadata(
  props: PageProps<"/space/[teamSlug]/analysis">,
): Promise<Metadata> {
  const { teamSlug } = await props.params;
  const user = await requireUser();
  const t = await getTranslations("meta");
  const tNav = await getTranslations("nav");

  // 非成员不通过标题泄露团队名（页面本身也会 404）。
  const team = await getTeamBySlug(teamSlug);
  const membership = team ? await getMembership(team.id, user.id) : null;
  if (!team || !membership) return { title: t("analysisTitle") };

  return { title: t("teamModuleTitle", { team: team.name, module: await tNav("analysis") }) };
}

/**
 * 团队空间 Analysis（M5）。
 *
 * 权限：团队不存在或非成员一律 404（不泄露存在性）。
 * 取数：`?range=7|30|90` 决定完成趋势窗口；缺失 / 非法 / 数组参数回退 30。
 * 成员 / 项目健康度 / 僵尸任务的口径集中在 service，页面只做展示。
 */
export default async function TeamAnalysisPage(
  props: PageProps<"/space/[teamSlug]/analysis">,
) {
  const { teamSlug } = await props.params;
  const { range: rangeParam } = await props.searchParams;

  const user = await requireUser();
  const tNav = await getTranslations("nav");
  const tCommon = await getTranslations("common");

  // 团队不存在或非成员一律 404，不泄露存在性。
  const team = await getTeamBySlug(teamSlug);
  const membership = team ? await getMembership(team.id, user.id) : null;
  if (!team || !membership) notFound();

  const today = todayInShanghai();
  const range = parseAnalysisRange(rangeParam);

  const analysis = await getTeamSpaceAnalysis({
    teamId: team.id,
    teamSlug: team.slug,
    range,
    today,
  });

  return (
    <>
      <TopbarBreadcrumb
        ariaLabel={tCommon("breadcrumb")}
        items={[{ label: team.name }, { label: tNav("analysis") }]}
      />
      <SpaceAnalysis
      analysis={analysis}
      range={range}
      today={today}
      basePath={moduleHref(team.slug, "analysis")}
      spaceRef={team.slug}
      />
    </>
  );
}
