"use client";

import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";

import { SegmentedControl } from "@/components/ui/SegmentedControl";

import type { AnalysisRange } from "@open-doing/core/features/analysis/buckets";

/** 分析页时间范围切换器入参。 */
export interface AnalysisRangeSelectorProps {
  /** 模块根路径（`moduleHref(spaceRef, "analysis")`）。 */
  basePath: string;
  /** 当前范围，用于高亮 active 按钮。 */
  range: AnalysisRange;
}

/**
 * 分析页时间范围切换器。
 *
 * 与原型 `.seg` 同构的普通按钮组（不引 antd Segmented，避免加重客户端包）；
 * 点击写回 URL（`?range=7|30|90`），由 RSC 重新取数。
 */
export function AnalysisRangeSelector({
  basePath,
  range,
}: AnalysisRangeSelectorProps) {
  const router = useRouter();
  const t = useTranslations("analysis");

  // 文案与顺序对照原型 `.seg`。
  const rangeOptions: { value: AnalysisRange; label: string }[] = [
    { value: 7, label: t("rangeDays", { range: 7 }) },
    { value: 30, label: t("rangeDays", { range: 30 }) },
    { value: 90, label: t("rangeDays", { range: 90 }) },
  ];

  return (
    <SegmentedControl
      ariaLabel={t("rangeGroupAria")}
      options={rangeOptions.map((option) => ({
        value: String(option.value),
        label: option.label,
        testId: `analysis-range-${option.value}`,
      }))}
      value={String(range)}
      onValueChange={(next) => router.push(`${basePath}?range=${next}`)}
    />
  );
}
