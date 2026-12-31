import { cn } from "@/lib/utils";

/** 任务编号徽标（等宽小字）：列表 / 看板 / 甘特 / 详情标题旁的 `PREFIX-N`。 */
export function TaskIdentifier({
  identifier,
  className,
}: {
  identifier: string;
  className?: string;
}) {
  return (
    <span
      data-testid="task-identifier"
      className={cn(
        "shrink-0 font-mono text-[12px] leading-none text-[var(--ink-400)]",
        className,
      )}
    >
      {identifier}
    </span>
  );
}
