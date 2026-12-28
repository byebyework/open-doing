"use client";

import type { ComponentProps, FormEvent, ReactNode } from "react";

import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/shadcn/dialog";

export type DialogShellSize = "confirm" | "form" | "structured" | "structuredCompact";

export type DialogShellContentProps = Omit<
  ComponentProps<typeof DialogContent>,
  "className" | "children"
> &
  Record<`data-${string}`, string | undefined>;

export interface DialogShellProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  size?: DialogShellSize;
  title?: ReactNode;
  children: ReactNode;
  footer?: ReactNode;
  onSubmit?: (event: FormEvent<HTMLFormElement>) => void;
  contentProps?: DialogShellContentProps;
  showCloseButton?: boolean;
  headerActions?: ReactNode;
  animatedSize?: boolean;
  hideTitle?: boolean;
}

const SIZE_CLASS: Record<DialogShellSize, string> = {
  confirm: "sm:max-w-[440px]",
  form: "sm:max-w-[520px]",
  structured:
    "flex h-[min(90dvh,880px)] w-full flex-col gap-3 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:max-w-[900px]",
  structuredCompact: "flex w-full flex-col gap-3 sm:max-w-[680px]",
};

export function DialogShell({
  open,
  onOpenChange,
  size = "form",
  title,
  children,
  footer,
  onSubmit,
  contentProps,
  showCloseButton = true,
  headerActions,
  animatedSize = false,
  hideTitle = false,
}: DialogShellProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        {...contentProps}
        showCloseButton={showCloseButton}
        layout={animatedSize}
        className={SIZE_CLASS[size]}
      >
        {headerActions ? (
          <div className="absolute top-4 right-10 flex h-4 items-center gap-1">
            {headerActions}
          </div>
        ) : null}
        {title ? (
          hideTitle ? (
            <DialogTitle className="sr-only">{title}</DialogTitle>
          ) : (
            <DialogHeader>
              <DialogTitle>{title}</DialogTitle>
            </DialogHeader>
          )
        ) : null}
        {onSubmit ? (
          <form
            onSubmit={onSubmit}
            noValidate
            className="flex min-h-0 flex-1 flex-col gap-3"
          >
            {children}
            {footer ? (
              <DialogFooter className="mt-auto">{footer}</DialogFooter>
            ) : null}
          </form>
        ) : (
          <>
            {children}
            {footer ? <DialogFooter>{footer}</DialogFooter> : null}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
