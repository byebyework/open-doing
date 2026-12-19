"use client";

import { Check, FileText, Loader2Icon, Lock, Search } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import {
  cloneElement,
  useState,
  type MouseEventHandler,
  type ReactElement,
} from "react";
import { toast } from "sonner";

import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { Button } from "@/components/ui/shadcn/button";
import {
  Dialog,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/shadcn/dialog";
import { Input } from "@/components/ui/shadcn/input";
import {
  linkDocumentAction,
  listLinkableDocumentsAction,
  type DocumentSpaceInput,
  type DocumentTargetInput,
} from "@/features/documents/actions";
import type { Document } from "@open-doing/core/features/documents/service";

import { displayDocTitle } from "./docs-index-view";

/** LinkDocumentDialog 入参（trigger 由调用方传入；开窗时取数）。 */
export interface LinkDocumentDialogProps {
  target: DocumentTargetInput;
  space: DocumentSpaceInput;
  /** 已挂靠文档 id（服务端已排除，前端再兜底过滤一次）。 */
  linkedIds: string[];
  /** 开窗入口（任意元素；组件接管 onClick 开窗取数）。 */
  trigger: ReactElement<{ onClick?: MouseEventHandler }>;
}

/**
 * 挂靠选取弹窗：打开时取空间内可挂靠根文档（服务层排除已挂），搜索
 * 过滤 + 多选；团队空间选中含私有文档时先弹升级确认，确认后带
 * `allowShareUpgrade` 挂靠（未确认不挂靠不迁移）。
 */
export function LinkDocumentDialog({
  target,
  space,
  linkedIds,
  trigger,
}: LinkDocumentDialogProps) {
  const t = useTranslations("documents");
  const tCommon = useTranslations("common");
  const router = useRouter();

  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(false);
  const [linkable, setLinkable] = useState<Document[]>([]);
  const [q, setQ] = useState("");
  const [picked, setPicked] = useState<string[]>([]);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);

  const untitled = t("noTitle");

  function handleOpenChange(next: boolean) {
    if (next) {
      setQ("");
      setPicked([]);
      setLinkable([]);
      setUpgradeOpen(false);
      setOpen(true);
      void load();
    } else {
      setOpen(false);
      setUpgradeOpen(false);
    }
  }

  async function load() {
    setLoading(true);
    try {
      const result = await listLinkableDocumentsAction({
        space,
        excludeTarget: target,
      });
      if (!result.ok) {
        toast.error(result.errors.form ?? t("linkFailed"));
        return;
      }
      setLinkable(result.data);
    } catch {
      toast.error(tCommon("networkError"));
    } finally {
      setLoading(false);
    }
  }

  function togglePick(documentId: string) {
    setPicked((current) =>
      current.includes(documentId)
        ? current.filter((id) => id !== documentId)
        : [...current, documentId],
    );
  }

  /** 私有文档只在挂团队对象时升级；个人空间挂靠不改变可见性。 */
  function needsUpgrade(): boolean {
    if (space.kind !== "team") return false;
    const pickedIds = new Set(picked);
    return linkable.some(
      (doc) => pickedIds.has(doc.id) && doc.locationType === "private",
    );
  }

  function confirmPick() {
    if (picked.length === 0 || submitting) return;
    if (needsUpgrade()) {
      setUpgradeOpen(true);
      return;
    }
    void link(false);
  }

  async function link(allowShareUpgrade: boolean) {
    setSubmitting(true);
    try {
      for (const documentId of picked) {
        const result = await linkDocumentAction({
          documentId,
          target,
          ...(allowShareUpgrade ? { allowShareUpgrade: true } : {}),
        });
        if (!result.ok) {
          toast.error(result.errors.form ?? t("linkFailed"));
          return;
        }
      }
      setOpen(false);
      setUpgradeOpen(false);
      toast.success(t("linkedToast"));
      router.refresh();
    } catch {
      toast.error(tCommon("networkError"));
    } finally {
      setSubmitting(false);
    }
  }

  const qLower = q.trim().toLowerCase();
  const linked = new Set(linkedIds);
  const options = linkable
    .filter((doc) => !linked.has(doc.id))
    .filter(
      (doc) =>
        qLower === "" || displayDocTitle(doc, untitled).toLowerCase().includes(qLower),
    );

  return (
    <>
      {cloneElement(trigger, { onClick: () => handleOpenChange(true) })}
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="max-w-md">
          <DialogHeader>
            <DialogTitle>{t("linkDocuments")}</DialogTitle>
          </DialogHeader>
          <div className="relative">
            <Search
              aria-hidden
              className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[var(--ink-400)]"
            />
            <Input
              data-testid="link-doc-search"
              value={q}
              placeholder={t("searchPlaceholder")}
              className="pl-8"
              onChange={(event) => setQ(event.target.value)}
            />
          </div>
          <div className="flex max-h-72 flex-col overflow-y-auto">
            {loading ? (
              <div className="flex items-center justify-center py-6 text-[var(--ink-400)]">
                <Loader2Icon aria-hidden className="size-4 animate-spin" />
              </div>
            ) : options.length === 0 ? (
              <div className="px-2 py-6 text-center text-[13px] text-[var(--ink-500)]">
                {t("emptyState")}
              </div>
            ) : (
              options.map((doc) => {
                const on = picked.includes(doc.id);
                return (
                  <button
                    key={doc.id}
                    type="button"
                    role="checkbox"
                    aria-checked={on}
                    data-testid={`link-doc-option-${doc.id}`}
                    className="flex items-center gap-2.5 rounded-lg px-2 py-2 text-left text-[13px] text-[var(--ink-900)] transition-colors hover:bg-[var(--surface-subtle)]"
                    onClick={() => togglePick(doc.id)}
                  >
                    <span
                      aria-hidden
                      className={`grid size-4 shrink-0 place-items-center rounded-[var(--radius-xs)] border ${
                        on
                          ? "border-[var(--primary)] bg-[var(--primary)] text-white"
                          : "border-[var(--border-default)]"
                      }`}
                    >
                      {on ? <Check className="size-3" /> : null}
                    </span>
                    {doc.locationType === "private" ? (
                      <Lock
                        aria-hidden
                        className="size-3.5 shrink-0 text-[var(--ink-400)]"
                      />
                    ) : (
                      <FileText
                        aria-hidden
                        className="size-3.5 shrink-0 text-[var(--ink-400)]"
                      />
                    )}
                    <span className="truncate">
                      {displayDocTitle(doc, untitled)}
                    </span>
                  </button>
                );
              })
            )}
          </div>
          <DialogFooter>
            <Button
              variant="ghost"
              disabled={submitting}
              onClick={() => handleOpenChange(false)}
            >
              {tCommon("cancel")}
            </Button>
            <Button
              data-testid="link-doc-confirm"
              disabled={picked.length === 0 || submitting}
              onClick={confirmPick}
            >
              {submitting ? (
                <Loader2Icon aria-hidden className="animate-spin" />
              ) : null}
              {t("linkConfirm")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <ConfirmModal
        open={upgradeOpen}
        title={t("upgradeTitle")}
        content={t("privateLinkUpgradeRequired")}
        confirmText={t("upgradeConfirm")}
        loading={submitting}
        okButtonProps={{ "data-testid": "link-upgrade-confirm" }}
        onConfirm={() => void link(true)}
        onCancel={() => setUpgradeOpen(false)}
      />
    </>
  );
}
