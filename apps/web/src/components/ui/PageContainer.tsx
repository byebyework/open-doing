import type { ComponentProps, ReactNode } from "react";

import { cn } from "@/lib/utils";

/**
 * 页面容器（设计系统统一 Task 7）：统一最大宽度档与水平居中，替代各页手写的
 * `mx-auto w-full min-w-0 max-w-[NNNNpx]`。宽度档位来自 tokens.css 的
 * --content-max-width*（default 1320 / admin 1080 / medium 820 / form 680 /
 * narrow 600）；页面自有的纵向间距、data-testid 等经 className 透传。
 * landing（1120px）不在 dashboard 范围内，不使用本组件。
 */
const WIDTH_CLASS = {
  default: "",
  admin: "max-w-[var(--content-max-width-admin)]",
  medium: "max-w-[var(--content-max-width-medium)]",
  form: "max-w-[var(--content-max-width-form)]",
  narrow: "max-w-[var(--content-max-width-narrow)]",
  xs: "max-w-[var(--content-max-width-xs)]",
  taskDetail: "max-w-[var(--content-max-width-task-detail)]",
} as const;

function PageContainer({
  width = "default",
  className,
  children,
  ...rest
}: {
  width?: keyof typeof WIDTH_CLASS;
  className?: string;
  children?: ReactNode;
} & Omit<ComponentProps<"div">, "className" | "children">) {
  return (
    <div
      className={cn("mx-auto w-full min-w-0 max-w-[var(--content-max-width)]", WIDTH_CLASS[width], className)}
      {...rest}
    >
      {children}
    </div>
  );
}

export { PageContainer };
