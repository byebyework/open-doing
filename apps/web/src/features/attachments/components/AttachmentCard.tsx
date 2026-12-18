"use client";

import { useRef, useState, type ChangeEvent } from "react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { toast } from "sonner";

import type { Attachment } from "@open-doing/core/features/attachments/service";

import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { Button } from "@/components/ui/shadcn/button";
import { Progress } from "@/components/ui/shadcn/progress";

import { deleteAttachmentAction } from "../actions";
import { uploadAttachment } from "./upload-attachment";

/** AttachmentCard 入参（全部可序列化，RSC 按权限矩阵算好传入）。 */
export interface AttachmentCardProps {
  /** 服务端按可见性取到的附件列表（含 uploaderName）。 */
  attachments: Attachment[];
  /** 上传目标：任务或项目（Task 6 项目详情复用同一组件）。 */
  target: { kind: "task"; taskId: string } | { kind: "project"; projectId: string };
  /** 服务端算好的上传权限（团队 = 有成员关系；个人 = 本人）。 */
  canUpload: boolean;
  /** viewer 是否 owner / admin；逐行「上传者本人」在客户端按 viewerId 补判。 */
  canDelete: boolean;
  /** 当前登录用户 ID（逐行删除入口判定用）。 */
  viewerId: string;
}

/** 单个上传中 / 失败文件行（局部状态，不参与 props 同步）。 */
interface UploadRow {
  key: string;
  name: string;
  percent: number;
  error: string | null;
}

/** 字节 -> 展示尺寸（附件行内 12px 辅助文案）。 */
function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/**
 * 附件卡片（任务 / 项目详情共用）：列表 + 多选上传（进度）+ 下载直链 + 删除。
 *
 * 上传 / 删除全部在事件回调里驱动（无 useEffect）；上传完成与删除成功都靠
 * `router.refresh()` 拉回服务端最新列表，本组件不为列表建本地状态。
 */
export function AttachmentCard({
  attachments,
  target,
  canUpload,
  canDelete,
  viewerId,
}: AttachmentCardProps) {
  const router = useRouter();
  const t = useTranslations("attachments");
  const tCommon = useTranslations("common");
  const tErrors = useTranslations("errors");

  const fileInputRef = useRef<HTMLInputElement>(null);
  const uploadKeyRef = useRef(0);
  const [uploads, setUploads] = useState<UploadRow[]>([]);
  const [deleteTarget, setDeleteTarget] = useState<Attachment | null>(null);
  const [deleting, setDeleting] = useState(false);

  function patchUpload(key: string, patch: Partial<UploadRow>): void {
    setUploads((prev) =>
      prev.map((row) => (row.key === key ? { ...row, ...patch } : row)),
    );
  }

  function handleFilesSelected(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.target.files ?? []);
    event.target.value = "";
    if (files.length === 0) return;

    for (const file of files) {
      const key = `upload-${uploadKeyRef.current++}`;
      setUploads((prev) => [
        ...prev,
        { key, name: file.name, percent: 0, error: null },
      ]);
      uploadAttachment({
        file,
        taskId: target.kind === "task" ? target.taskId : undefined,
        projectId: target.kind === "project" ? target.projectId : undefined,
        onProgress: (percent) => patchUpload(key, { percent }),
      })
        .then(() => {
          setUploads((prev) => prev.filter((row) => row.key !== key));
          router.refresh();
        })
        .catch((uploadError: unknown) => {
          const message =
            uploadError instanceof Error && uploadError.message
              ? uploadError.message
              : tCommon("networkError");
          patchUpload(key, { error: message });
        });
    }
  }

  async function handleDeleteConfirm(): Promise<void> {
    if (!deleteTarget || deleting) return;
    setDeleting(true);
    try {
      const result = await deleteAttachmentAction(deleteTarget.id);
      if (result.ok) {
        setDeleteTarget(null);
        router.refresh();
        return;
      }
      const message =
        result.errors.form ?? Object.values(result.errors)[0] ?? tErrors("operationFailed");
      toast.error(message);
    } finally {
      // WHY: Server Action 抛错（非 ActionResult 失败）也必须解锁 ConfirmModal，否则卡死 loading。
      setDeleting(false);
    }
  }

  return (
    <section data-testid="attachment-card" aria-label={t("title")}>
      <div className="mb-3 mt-8 flex items-center justify-between gap-2">
        <h2 className="flex items-center gap-2 text-[13px] font-bold uppercase tracking-[0.04em] text-[var(--ink-500)]">
          {t("title")}
        </h2>
        {canUpload ? (
          <>
            <input
              ref={fileInputRef}
              type="file"
              multiple
              className="hidden"
              data-testid="attachment-file-input"
              aria-hidden="true"
              tabIndex={-1}
              onChange={handleFilesSelected}
            />
            <Button
              variant="outline"
              size="sm"
              data-testid="attachment-upload-button"
              onClick={() => fileInputRef.current?.click()}
            >
              {t("upload")}
            </Button>
          </>
        ) : null}
      </div>

      {attachments.length === 0 && uploads.length === 0 ? (
        <p
          data-testid="attachment-empty"
          className="py-2 text-[13px] text-[var(--ink-400)]"
        >
          {t("empty")}
        </p>
      ) : null}

      <ul className="min-w-0">
        {attachments.map((attachment) => {
          const deletable = canDelete || attachment.uploaderId === viewerId;
          return (
            <li
              key={attachment.id}
              data-testid="attachment-row"
              data-attachment-id={attachment.id}
              className="group flex min-w-0 items-center gap-3 py-1.5"
            >
              <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--ink-900)]">
                {attachment.fileName}
              </span>
              <span className="shrink-0 text-[12px] text-[var(--ink-500)]">
                {formatSize(attachment.sizeBytes)}
              </span>
              <span className="w-24 shrink-0 truncate text-right text-[12px] text-[var(--ink-500)]">
                {attachment.uploaderName}
              </span>
              <a
                href={`/api/attachments/${attachment.id}/download`}
                data-testid="attachment-download"
                className="shrink-0 text-[12px] text-[var(--purple-600)] hover:underline"
              >
                {t("download")}
              </a>
              {deletable ? (
                <Button
                  variant="ghost"
                  size="sm"
                  className="h-7 px-1.5 text-[12px] text-destructive hover:text-destructive"
                  data-testid="attachment-delete"
                  onClick={() => setDeleteTarget(attachment)}
                >
                  {t("delete")}
                </Button>
              ) : null}
            </li>
          );
        })}
        {uploads.map((row) => (
          <li
            key={row.key}
            data-testid="upload-row"
            className="flex min-w-0 items-center gap-3 py-1.5"
          >
            <span className="min-w-0 flex-1 truncate text-[13px] text-[var(--ink-500)]">
              {row.name}
            </span>
            {row.error ? (
              <span
                data-testid="upload-error"
                className="shrink-0 text-[12px] text-destructive"
              >
                {row.error}
              </span>
            ) : (
              <>
                <Progress
                  value={row.percent}
                  className="h-[6px] w-32"
                  aria-label={t("uploading", { percent: row.percent })}
                />
                <span className="w-24 shrink-0 text-right text-[12px] text-[var(--ink-500)]">
                  {t("uploading", { percent: row.percent })}
                </span>
              </>
            )}
          </li>
        ))}
      </ul>

      <ConfirmModal
        open={deleteTarget !== null}
        title={t("confirmDelete")}
        content={t("confirmDeleteMessage", { name: deleteTarget?.fileName ?? "" })}
        confirmText={t("delete")}
        danger
        loading={deleting}
        okButtonProps={{ "data-testid": "attachment-delete-confirm" }}
        onConfirm={() => {
          void handleDeleteConfirm();
        }}
        onCancel={() => setDeleteTarget(null)}
      />
    </section>
  );
}
