"use client";

import { Box, Check, Copy, Lock, Users } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useState, type ReactElement } from "react";
import { toast } from "sonner";

import { Button } from "@/components/ui/shadcn/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/shadcn/popover";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/shadcn/select";
import {
  migrateLocationAction,
} from "@/features/documents/actions";
import { documentHref } from "@open-doing/core/lib/routes";
import type { Document, DocLocation } from "@open-doing/core/features/documents/service";

/** ShareDialog 入参（PopOver 形态：trigger 由调用方传入）。 */
export interface ShareDialogProps {
  doc: Document;
  /** 可迁移的目标项目（RSC 已按可见性取好）。 */
  projectOptions: { id: string; name: string }[];
  /** 受控开关（⋯ 菜单「移动到…」与 Share 按钮共用同一弹窗）。 */
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Popover 锚点元素。 */
  trigger: ReactElement;
}

const SHARE_OPTION =
  "flex w-full items-center gap-2.5 rounded-[9px] border px-3 py-2 text-left text-[13px] font-medium transition-colors aria-checked:border-[var(--primary)] aria-checked:bg-[var(--purple-08)] aria-checked:text-[var(--primary)] aria-checked:font-semibold border-[var(--border-default)] text-[var(--ink-900)] hover:border-[var(--border-strong)]";

/**
 * Share 弹窗（照原型 SharePopover）：location 三选迁移 + Copy link。
 * 仅根文档（子文档的共享即父文档的共享，入口在 DocumentEditor 隐藏）。
 * 团队选项只在文档已有团队上下文时出现——私有文档迁往团队无签名可推的
 * 目标团队，服务层按不存在拒绝，这里就不提供该入口。
 */
export function ShareDialog({ doc, projectOptions, open, onOpenChange, trigger }: ShareDialogProps) {
  const t = useTranslations("documents");
  const tCommon = useTranslations("common");
  const router = useRouter();

  const [location, setLocation] = useState<DocLocation>(doc.locationType);
  const [projectId, setProjectId] = useState(
    () => doc.locationProjectId ?? projectOptions[0]?.id ?? "",
  );
  const [migrating, setMigrating] = useState(false);

  const changed =
    location !== doc.locationType ||
    (location === "project" && projectId !== "" && projectId !== doc.locationProjectId);

  const shareUrl =
    typeof window === "undefined" ? documentHref(doc.id) : `${window.location.origin}${documentHref(doc.id)}`;

  async function migrate() {
    if (!changed || migrating) return;
    setMigrating(true);
    try {
      const result = await migrateLocationAction({
        documentId: doc.id,
        locationType: location,
        ...(location === "project" ? { locationProjectId: projectId } : {}),
      });
      if (!result.ok) {
        toast.error(result.errors.form ?? t("migrateFailed"));
        return;
      }
      toast.success(t("migratedToast"));
      onOpenChange(false);
      router.refresh();
    } catch {
      toast.error(tCommon("networkError"));
    } finally {
      setMigrating(false);
    }
  }

  async function copyLink() {
    try {
      await navigator.clipboard.writeText(shareUrl);
      toast.success(t("copySuccess"));
    } catch {
      toast.error(t("copyFailed"));
    }
  }

  return (
    <Popover open={open} onOpenChange={onOpenChange}>
      <PopoverTrigger asChild>{trigger}</PopoverTrigger>
      <PopoverContent
        align="end"
        data-testid="doc-share-panel"
        className="w-[300px] rounded-xl p-3.5"
      >
        <div className="mb-2 text-[11px] font-semibold text-[var(--ink-400)]">
          {t("shareLocationLabel")}
        </div>
        <div className="flex flex-col gap-1.5">
          <button
            type="button"
            data-testid="share-option-private"
            role="radio"
            aria-checked={location === "private"}
            className={SHARE_OPTION}
            onClick={() => setLocation("private")}
          >
            <Lock aria-hidden className="size-3.5 shrink-0" />
            <span className="flex-1">{t("locationPrivate")}</span>
            <span className="text-[11px] font-normal text-[var(--ink-400)]">
              {t("shareMutPrivate")}
            </span>
            {location === "private" ? (
              <Check aria-hidden className="size-3.5 shrink-0" />
            ) : null}
          </button>
          {doc.teamId !== null ? (
            <button
              type="button"
              data-testid="share-option-team"
              role="radio"
              aria-checked={location === "team"}
              className={SHARE_OPTION}
              onClick={() => setLocation("team")}
            >
              <Users aria-hidden className="size-3.5 shrink-0" />
              <span className="flex-1">{t("locationTeam")}</span>
              <span className="text-[11px] font-normal text-[var(--ink-400)]">
                {t("shareMutTeam")}
              </span>
              {location === "team" ? (
                <Check aria-hidden className="size-3.5 shrink-0" />
              ) : null}
            </button>
          ) : null}
          <button
            type="button"
            data-testid="share-option-project"
            role="radio"
            aria-checked={location === "project"}
            className={SHARE_OPTION}
            onClick={() => setLocation("project")}
          >
            <Box aria-hidden className="size-3.5 shrink-0" />
            <span className="flex-1">{t("shareMutProject")}</span>
            {location === "project" ? (
              <Check aria-hidden className="size-3.5 shrink-0" />
            ) : null}
          </button>
          {location === "project" && projectOptions.length > 0 ? (
            <Select
              value={projectId}
              onValueChange={setProjectId}
            >
              <SelectTrigger
                data-testid="share-project-select"
                className="mt-1 w-full"
                aria-label={t("shareLocationLabel")}
              >
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {projectOptions.map((project) => (
                  <SelectItem key={project.id} value={project.id}>
                    {project.name}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          ) : null}
        </div>
        <div className="mt-3 flex items-center gap-2 border-t border-[var(--border-default)] pt-3">
          <span className="min-w-0 flex-1 truncate font-mono text-[11.5px] text-[var(--ink-400)]">
            {shareUrl}
          </span>
          <Button
            variant="ghost"
            size="sm"
            data-testid="share-copy"
            onClick={() => void copyLink()}
          >
            <Copy aria-hidden className="size-3.5" />
            {t("copyLink")}
          </Button>
        </div>
        <Button
          className="mt-3 w-full"
          data-testid="share-migrate"
          disabled={!changed || migrating}
          onClick={() => void migrate()}
        >
          {t("migrate")}
        </Button>
      </PopoverContent>
    </Popover>
  );
}
