/**
 * 登录 / 注册共享控件档位。
 *
 * 移动端保留 44px 触控高度，≥768px 收紧到 40px；颜色全部消费
 * tokens.css 语义变量，注册表单复用同一套标签、辅助文案和提交按钮。
 */
export const authInputClass = [
  "h-11 min-[768px]:h-10",
  "rounded-[var(--radius-btn)]",
  "border-[var(--border-default)] bg-[var(--surface-white)]/75",
  "px-3 text-[16px] min-[768px]:text-[13px]",
  "shadow-none transition-[border-color,box-shadow,background-color] duration-150",
  "placeholder:text-[12px] placeholder:text-[var(--ink-400)]",
  "hover:border-[var(--border-strong)] hover:bg-[var(--surface-white)]",
  "focus-visible:border-[var(--purple-300)]",
  "focus-visible:ring-[3px] focus-visible:ring-[var(--purple-08)]",
].join(" ");

export const authLabelClass =
  "text-[12px] font-semibold leading-[1.45] text-[var(--ink-700)]";

export const authFieldClass = "flex min-w-0 flex-col";

export const authSubmitClass = [
  "relative h-11 min-[768px]:h-10 w-full",
  "rounded-[var(--radius-btn)] px-9",
  "text-[12px] font-semibold tracking-[0.08em]",
  "shadow-none hover:shadow-none active:scale-[0.99]",
].join(" ");

export const authMetaClass =
  "mt-1.5 text-[11px] leading-[1.55] text-[var(--ink-500)]";
