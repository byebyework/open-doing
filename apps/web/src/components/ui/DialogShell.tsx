"use client";

import type { ComponentProps, FormEvent, ReactNode } from "react";

import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/shadcn/dialog";

export type DialogShellSize = "confirm" | "form" | "structured";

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
}

const SIZE_CLASS: Record<DialogShellSize, string> = {
  confirm: "sm:max-w-[440px]",
  form: "sm:max-w-[520px]",
  structured:
    "flex h-[min(90dvh,880px)] w-full flex-col gap-3 overflow-y-auto [scrollbar-width:none] [&::-webkit-scrollbar]:hidden sm:max-w-[900px]",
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
}: DialogShellProps) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        {...contentProps}
        showCloseButton={showCloseButton}
        className={SIZE_CLASS[size]}
      >
        {title ? (
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
          </DialogHeader>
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
