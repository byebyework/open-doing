"use client";

import { FileText, Lock, Plus, X } from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { CARD_SHELL } from "@/components/ui/card";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { Button } from "@/components/ui/shadcn/button";
import {
  createDocumentAction,
  linkDocumentAction,
  unlinkDocumentAction,
  type DocumentSpaceInput,
  type DocumentTargetInput,
} from "@/features/documents/actions";
import { documentHref } from "@open-doing/core/lib/routes";
import type { Document } from "@open-doing/core/features/documents/service";

import { LinkDocumentDialog } from "./LinkDocumentDialog";
import { displayDocTitle } from "./docs-index-view";
import { formatTaskTimestamp } from "@/lib/date-display";

/** DocumentsCard 入参（项目 / 任务详情页共用；canLink 由页面按空间权限传入）。 */
export interface DocumentsCardProps {
  /** 已挂靠到目标对象的文档（服务层按可见性过滤）。 */
  documents: Document[];
  target: { kind: "task"; taskId: string } | { kind: "project"; projectId: string };
  space: { kind: "team"; teamId: string; teamSlug: string } | { kind: "personal" };
  canLink: boolean;
  viewerId: string;
  /** 视觉外壳：默认 card 供项目详情；bare 供任务详情开放画布。 */
  variant?: "card" | "bare";
}

/**
 * 详情页文档卡片：已挂文档行（点开直达 + × 解除，无二次确认）+
 * 「挂靠文档」选取弹窗 + 「新建并挂靠」（团队空间以团队位置创建，
 * 个人空间保持私有创建——两处都无需升级挂靠）。
 */
export function DocumentsCard({
  documents,
  target,
  space,
  canLink,
  variant = "card",
}: DocumentsCardProps) {
  const t = useTranslations("documents");
  const tCommon = useTranslations("common");
  const router = useRouter();

  const [creating, setCreating] = useState(false);
  const [removingId, setRemovingId] = useState<string | null>(null);

  const actionTarget: DocumentTargetInput =
    target.kind === "task" ? { taskId: target.taskId } : { projectId: target.projectId };
  const actionSpace: DocumentSpaceInput =
    space.kind === "team" ? { kind: "team", teamId: space.teamId } : { kind: "personal" };

  const untitled = t("noTitle");

  async function handleUnlink(documentId: string) {
    if (removingId) return;
    setRemovingId(documentId);
    try {
      const result = await unlinkDocumentAction({
        documentId,
        target: actionTarget,
      });
      if (!result.ok) {
        toast.error(result.errors.form ?? t("unlinkFailed"));
        return;
      }
      toast.success(t("unlinkedToast"));
      router.refresh();
    } catch {
      toast.error(tCommon("networkError"));
    } finally {
      setRemovingId(null);
    }
  }

  async function handleCreateAndLink() {
    if (creating) return;
    setCreating(true);
    try {
      const created = await createDocumentAction({
        space: actionSpace,
        ...(space.kind === "team" ? { locationType: "team" as const } : {}),
      });
      if (!created.ok) {
        toast.error(created.errors.form ?? t("createFailed"));
        return;
      }
      const linked = await linkCreatedDocument(created.data.id);
      if (!linked) return;
      toast.success(t("linkedToast"));
      router.refresh();
    } catch {
      toast.error(tCommon("networkError"));
    } finally {
      setCreating(false);
    }
  }

  async function linkCreatedDocument(documentId: string): Promise<boolean> {
    try {
      const result = await linkDocumentAction({ documentId, target: actionTarget });
      if (!result.ok) {
        toast.error(result.errors.form ?? t("linkFailed"));
        return false;
      }
      return true;
    } catch {
      toast.error(tCommon("networkError"));
      return false;
    }
  }

  const headerActions = canLink ? (
    <>
      <LinkDocumentDialog
        target={actionTarget}
        space={actionSpace}
        linkedIds={documents.map((doc) => doc.id)}
        trigger={
          <Button
            variant="ghost"
            size="sm"
            data-testid="documents-link-open"
          >
            {t("linkDocuments")}
          </Button>
        }
      />
      <Button
        variant="ghost"
        size="sm"
        data-testid="documents-create-link"
        disabled={creating}
        onClick={() => void handleCreateAndLink()}
      >
        <Plus aria-hidden className="size-3.5" />
        {t("createAndLink")}
      </Button>
    </>
  ) : null;

  return (
    <section
      className={variant === "card" ? CARD_SHELL : "min-w-0"}
      aria-label={t("cardTitle")}
    >
      {variant === "card" ? (
        <div className="flex items-center justify-between gap-2 px-4 py-3">
          <h2 className="text-[13px] font-semibold text-[var(--ink-900)]">
            {t("cardTitle")}
          </h2>
          {headerActions ? (
            <div className="flex shrink-0 items-center gap-1">{headerActions}</div>
          ) : null}
        </div>
      ) : (
        <SectionHeading title={t("cardTitle")} actions={headerActions} />
      )}
      {documents.length > 0 ? (
        <ul
          className={
            variant === "card"
              ? "border-t border-[var(--border-default)]"
              : "flex flex-col gap-0.5"
          }
        >
          {documents.map((doc) => (
            <li
              key={doc.id}
              className={
                variant === "card"
                  ? "group flex items-center gap-2 px-4 py-2.5 text-[13px]"
                  : "group flex items-center gap-2 rounded-[var(--radius-8)] px-1 py-2 text-[13px] transition-colors hover:bg-[var(--surface-subtle)]"
              }
            >
              {doc.locationType === "private" ? (
                <Lock
                  aria-hidden
                  data-testid={`documents-row-lock-${doc.id}`}
                  className="size-3.5 shrink-0 text-[var(--ink-400)]"
                />
              ) : (
                <FileText
                  aria-hidden
                  className="size-3.5 shrink-0 text-[var(--ink-400)]"
                />
              )}
              <Link
                href={documentHref(doc.id)}
                data-testid={`documents-row-${doc.id}`}
                className="min-w-0 flex-1 truncate font-medium text-[var(--ink-900)] no-underline hover:underline"
              >
                {displayDocTitle(doc, untitled)}
              </Link>
              <span className="shrink-0 text-[12px] text-[var(--ink-400)]">
                {t("updatedCaption", { time: formatTaskTimestamp(doc.updatedAt) })}
              </span>
              {canLink ? (
                <button
                  type="button"
                  data-testid={`documents-unlink-${doc.id}`}
                  aria-label={t("unlinkAria")}
                  title={t("unlinkAria")}
                  disabled={removingId === doc.id}
                  className="grid size-6 shrink-0 place-items-center rounded-md text-[var(--ink-400)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-900)]"
                  onClick={() => void handleUnlink(doc.id)}
                >
                  <X aria-hidden className="size-3.5" />
                </button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </section>
  );
}
