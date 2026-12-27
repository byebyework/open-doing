import { TopbarBreadcrumb } from "@/components/layout/TopbarBreadcrumb";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";

import { parseAnalysisRange } from "@open-doing/core/features/analysis/buckets";
import { SpaceAnalysis } from "@/features/analysis/components/SpaceAnalysis";
import { getPersonalSpaceAnalysis } from "@open-doing/core/features/analysis/service";
import { requireUser } from "@/features/auth/session";
import { moduleHref } from "@open-doing/core/lib/routes";
import { todayInShanghai } from "@open-doing/core/lib/today";

export async function generateMetadata(): Promise<Metadata> {
  const t = await getTranslations("meta");

  return { title: t("analysisTitle") };
}

/**
 * 个人空间 Analysis（M5）。
 *
 * RSC 取数：`?range=7|30|90` 决定趋势窗口；缺失 / 非法 / 数组参数由
 * `parseAnalysisRange` 统一回退 30。统计卡恒为当前快照，不随范围变化。
 * 范围切换交互下沉到 client 组件，写回 URL。
 */
export default async function PersonalAnalysisPage(
  props: PageProps<"/space/personal/analysis">,
) {
  const user = await requireUser();
  const tNav = await getTranslations("nav");
  const tCommon = await getTranslations("common");
  const today = todayInShanghai();
  const { range: rangeParam } = await props.searchParams;
  const range = parseAnalysisRange(rangeParam);

  const analysis = await getPersonalSpaceAnalysis(user.id, range, today);

  return (
    <>
      <TopbarBreadcrumb
        ariaLabel={tCommon("breadcrumb")}
        items={[{ label: tNav("personalSpace") }, { label: tNav("analysis") }]}
      />
      <SpaceAnalysis
      analysis={analysis}
      range={range}
      today={today}
      basePath={moduleHref("personal", "analysis")}
      spaceRef="personal"
      />
    </>
  );
}
