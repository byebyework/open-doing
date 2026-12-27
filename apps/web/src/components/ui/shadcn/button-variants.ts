/**
 * buttonVariants 的无客户端边界定义：RSC 里给 <Link className={…}> 用，
 * client 组件则经 button.tsx 的 re-export 消费（保持既有 import 路径不变）。
 * 适配：颜色经 globals.css 的 @theme 桥接消费 tokens.css 语义槽位；
 * 全站按钮统一胶囊形（rounded-[var(--radius-pill)]，2026-11-21 设计系统统一）;
 * 渐变主按钮(品牌 CTA)是全站唯一的 CTA 渐变来源；
 * 按压反馈:active:scale-[0.98](150ms,无过冲,Corporate 动效人格)。
 */
import { cva, type VariantProps } from "class-variance-authority";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-[var(--radius-pill)] text-sm font-medium transition-[color,background-color,border-color,box-shadow,opacity,transform] duration-150 active:scale-[0.98] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40 disabled:pointer-events-none disabled:opacity-50 [&_svg]:pointer-events-none [&_svg:not([class*='size-'])]:size-4 shrink-0 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground shadow-xs hover:bg-primary-hover",
        gradient:
          "text-white shadow-xs border-none bg-[image:var(--brand-gradient)] hover:opacity-90",
        destructive:
          "bg-destructive text-white shadow-xs hover:bg-destructive/90",
        outline:
          "border border-border bg-card shadow-xs hover:bg-accent hover:text-accent-foreground",
        quiet:
          "border-transparent bg-transparent text-[var(--color-text-secondary)] shadow-none hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)]",
        secondary:
          "bg-secondary text-secondary-foreground shadow-xs hover:bg-secondary/80",
        ghost: "hover:bg-accent hover:text-accent-foreground",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-4 py-2 has-[>svg]:px-3",
        sm: "h-8 gap-1.5 px-3 has-[>svg]:px-2.5",
        lg: "h-10 px-6 has-[>svg]:px-4",
        icon: "size-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export { buttonVariants };
export type ButtonVariantProps = VariantProps<typeof buttonVariants>;
