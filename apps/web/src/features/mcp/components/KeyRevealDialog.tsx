"use client";

import { useTranslations } from "next-intl";
import { toast } from "sonner";

import { Button } from "@/components/ui/shadcn/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/shadcn/dialog";

interface KeyRevealDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  apiKey: string;
}

/**
 * 一次性密钥揭示弹窗：生成成功后弹出，完整明文 + 复制 + 关闭。
 *
 * WHY: 明文只存组件内存（刷新/导航即失），关闭即弃——与吊销/列表掩码
 * 共同保证库里与列表里永远只有前缀。复制后不自动关，允许重复制。
 */
export function KeyRevealDialog({
  open,
  onOpenChange,
  apiKey,
}: KeyRevealDialogProps) {
  const t = useTranslations("mcpPage");
  const tCommon = useTranslations("common");

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => (next ? onOpenChange(true) : onOpenChange(false))}
    >
      <DialogContent className="max-w-lg" data-testid="mcp-key-reveal">
        <DialogHeader>
          <DialogTitle>{t("revealTitle")}</DialogTitle>
        </DialogHeader>

        <code className="block break-all rounded-[var(--radius-8)] border border-[var(--border-default)] bg-[var(--surface-subtle)] p-3 font-mono text-[13px] text-[var(--ink-900)]">
          {apiKey}
        </code>

        <DialogFooter>
          <Button
            variant="outline"
            type="button"
            onClick={() => onOpenChange(false)}
            data-testid="mcp-key-reveal-close"
          >
            {tCommon("close")}
          </Button>
          <Button
            type="button"
            data-testid="mcp-key-reveal-copy"
            onClick={async () => {
              try {
                await navigator.clipboard.writeText(apiKey);
                toast.success(t("copied"));
              } catch {
                toast.error(tCommon("copyFailed"));
              }
            }}
          >
            {t("copyKey")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
