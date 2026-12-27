import type { ReactNode } from "react";

import { cn } from "@/lib/utils";

import { CARD_SHELL, SOFT_PANEL_SHELL } from "./card";

/** 图标底色语义（管理概览的四张统计卡按原型使用不同色组）。 */
export type StatCardIconTone = "purple" | "lavender" | "mint" | "info";

/** 图标底色 → tokens.css 色组；静态完整类名便于 Tailwind 扫描。 */
const ICON_TONE_CLASS: Record<StatCardIconTone, string> = {
  purple: "bg-[var(--primary-bg)] text-[var(--purple-600)]",
  lavender: "bg-[var(--accent-lavender-bg)] text-[var(--accent-lavender)]",
  mint: "bg-[var(--accent-mint-bg)] text-[var(--accent-mint)]",
  info: "bg-[var(--info-bg)] text-[var(--info)]",
};

/** 顶部统计卡入参。 */
export interface StatCardProps {
  /** 指标名（如「进行中」）。 */
  label: string;
  /** 指标值（数字或已格式化的字符串，如「72%」）。 */
  value: string | number;
  /** 指标下方的补充说明。 */
  hint: string;
  /** 数值颜色；缺省为正文色。 */
  color?: string;
  /** 标签左侧的 26px 图标槽（可选；管理概览使用）。 */
  icon?: ReactNode;
  /** 图标底色语义；仅在传入 `icon` 时生效，缺省为品牌紫。 */
  iconTone?: StatCardIconTone;
  /**
   * card = 传统白色统计卡（Analysis / Admin 继续使用）；
   * soft = Dashboard 淡框指标：白底、1px 弱边框、无阴影；
   * quiet = 无框指标，仅用于低密度画布或文本化属性。
   */
  variant?: "card" | "soft" | "quiet";
}

/**
 * Dashboard 顶部统计卡（只读展示）。
 *
 * 个人空间与团队空间的 Dashboard 共用同一视觉：白底卡片 + 小号标签 +
 * 大号数值 + 灰色说明。数值颜色由调用方按语义传入（临期黄 / 逾期红 /
 * 完成绿 / 品牌紫）。管理概览额外使用 `icon` / `iconTone` 在标签左侧
 * 渲染色块图标，其余页面不传则保持原样。
 */
export function StatCard({
  label,
  value,
  hint,
  color,
  icon,
  iconTone = "purple",
  variant = "card",
}: StatCardProps) {
  return (
    <div
      data-testid="stat-card"
      className={cn(
        "min-w-0",
        variant === "card" &&
          cn(CARD_SHELL, "p-4 min-[861px]:p-5"),
        variant === "soft" && cn(SOFT_PANEL_SHELL, "p-4 min-[861px]:p-5"),
      )}
    >
      <div className="flex items-center gap-2">
        {icon ? (
          <span
            className={`grid size-[26px] shrink-0 place-items-center rounded-[var(--radius-6)] ${ICON_TONE_CLASS[iconTone]}`}
          >
            {icon}
          </span>
        ) : null}
        <span
          className={cn(
            "min-w-0 truncate text-[13px] font-medium",
            variant === "quiet"
              ? "text-[var(--color-text-secondary)]"
              : "text-[var(--ink-500)]",
          )}
        >
          {label}
        </span>
      </div>
      <div
        className={cn(
          "text-[30px] font-bold leading-none tracking-[-0.01em] text-[var(--ink-900)]",
          variant === "quiet" ? "mt-2" : "mt-1",
        )}
        style={color ? { color } : undefined}
      >
        {value}
      </div>
      <div
        className={cn(
          "text-[12px] leading-[1.45] text-[var(--ink-400)]",
          variant === "quiet" ? "mt-2" : "mt-2",
        )}
      >
        {hint}
      </div>
    </div>
  );
}
