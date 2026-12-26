/**
 * Vendored from shadcn/ui (new-york, Tailwind v4) @ 2026-11-02.
 * 适配:与 input 同一套 aria-invalid 令牌。
 */
import * as React from "react";

import { cn } from "@/lib/utils";

type TextareaProps = React.ComponentProps<"textarea"> & {
  variant?: "default" | "subtle" | "bare";
};

function Textarea({ className, variant = "default", ...props }: TextareaProps) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(
        "border-input placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-ring/40 aria-invalid:border-[var(--error)] aria-invalid:ring-[var(--error)]/25 flex field-sizing-content min-h-16 w-full rounded-[var(--radius-8)] border bg-card px-3 py-2 text-base shadow-xs transition-[color,box-shadow] outline-none focus-visible:ring-[3px] aria-invalid:ring-[3px] disabled:cursor-not-allowed disabled:opacity-50 md:text-sm",
        variant === "subtle" &&
          "border-transparent bg-[var(--surface-subtle)] shadow-none hover:bg-[var(--color-surface-hover)] focus-visible:border-[var(--color-border)] focus-visible:bg-[var(--surface-white)]",
        variant === "bare" &&
          "border-transparent bg-transparent px-0 shadow-none hover:bg-transparent focus-visible:border-transparent",
        className,
      )}
      {...props}
    />
  );
}

export { Textarea };
