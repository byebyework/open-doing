import { TopbarBreadcrumb } from "@/components/layout/TopbarBreadcrumb";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { parseAnalysisRange } from "@open-doing/core/features/analysis/buckets";
import { SpaceAnalysis } from "@/features/analysis/components/SpaceAnalysis";
import { getWorkspaceAnalysis } from "@open-doing/core/features/analysis/service";
import { requireUser } from "@/features/auth/session";
import {
  getWorkspaceAccessForUser,
  requireWorkspaceAccess,
} from "@/features/workspaces/access";
import { moduleHref } from "@open-doing/core/lib/routes";
import { todayInShanghai } from "@open-doing/core/lib/today";

export async function generateMetadata(
  props: PageProps<"/space/[workspaceSlug]/analysis">,
): Promise<Metadata> {
  const { workspaceSlug } = await props.params;
  const user = await requireUser();
  const t = await getTranslations("meta");
  const tNav = await getTranslations("nav");

  // 非成员不通过标题泄露工作空间名（页面本身也会 404）。
  const access = await getWorkspaceAccessForUser(workspaceSlug, user.id);
  if (!access) return { title: t("analysisTitle") };

  return {
    title: t("teamModuleTitle", {
      team: access.workspace.name,
      module: await tNav("analysis"),
    }),
  };
}

/**
 * 工作空间 Analysis。
 *
 * 权限：工作空间不存在或非成员一律 404（不泄露存在性）；guest 仅见白名单
 * 项目数据。取数：`?range=7|30|90` 决定完成趋势窗口；缺失 / 非法 / 数组参数
 * 回退 30。成员 / 项目健康度 / 僵尸任务的口径集中在 service，页面只做展示。
 */
export default async function WorkspaceAnalysisPage(
  props: PageProps<"/space/[workspaceSlug]/analysis">,
) {
  const { workspaceSlug } = await props.params;
  const { range: rangeParam } = await props.searchParams;

  const tNav = await getTranslations("nav");
  const tCommon = await getTranslations("common");
  const { user, workspace } = await requireWorkspaceAccess(workspaceSlug);

  const today = todayInShanghai();
  const range = parseAnalysisRange(rangeParam);

  const analysis = await getWorkspaceAnalysis({
    workspaceId: workspace.id,
    workspaceSlug: workspace.slug,
    viewerId: user.id,
    range,
    today,
  });

  return (
    <>
      <TopbarBreadcrumb
        ariaLabel={tCommon("breadcrumb")}
        items={[{ label: workspace.name }, { label: tNav("analysis") }]}
      />
      <SpaceAnalysis
        analysis={analysis}
        range={range}
        today={today}
        basePath={moduleHref(workspace.slug, "analysis")}
        spaceRef={workspace.slug}
      />
    </>
  );
}
