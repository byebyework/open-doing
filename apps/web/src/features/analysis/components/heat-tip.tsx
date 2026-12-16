import type { ReactNode } from "react";

/** 悬停气泡水平对齐：首列贴左、末列贴右、中列居中（避免溢出卡片边缘）。 */
export type HeatTipAlign = "start" | "center" | "end";

/**
 * 吞吐图悬停气泡：深色样式化 tooltip（CSS group-hover），与原生 title 同文案。
 * 由吞吐热力图与 7 天轨道柱共用。
 */
export function HeatTip({
  text,
  align,
}: {
  text: string;
  align: HeatTipAlign;
}): ReactNode {
  const alignClass =
    align === "start"
      ? "left-0"
      : align === "end"
        ? "right-0"
        : "left-1/2 -translate-x-1/2";

  return (
    <div
      className={`pointer-events-none absolute bottom-full z-10 mb-1 hidden whitespace-nowrap rounded-md px-2 py-1 text-[12px] text-[var(--surface-white)] group-hover:block group-focus:block ${alignClass}`}
      style={{ background: "var(--ink-900)" }}
    >
      {text}
    </div>
  );
}

/** 按列位置推导气泡对齐：首列贴左、末列贴右，其余居中。 */
export function heatTipAlign(
  isFirst: boolean,
  isLast: boolean,
): HeatTipAlign {
  if (isFirst) {
    return "start";
  }

  return isLast ? "end" : "center";
}
