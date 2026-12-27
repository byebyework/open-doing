"use client";

import { useRef, useState, type ChangeEvent, type DragEvent } from "react";
import {
  DownloadIcon,
  FileTextIcon,
  PaperclipIcon,
  RotateCcwIcon,
  Trash2Icon,
  XIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { Progress } from "@/components/ui/shadcn/progress";
import { SectionHeading } from "@/components/ui/SectionHeading";
import { Button } from "@/components/ui/shadcn/button";
import type { TaskAttachmentItem } from "@open-doing/types";
import {
  isAllowedTaskAttachmentFileName,
  MAX_TASK_ATTACHMENT_FILE_SIZE,
} from "@open-doing/core/features/task-attachments/policy";

import { uploadTaskAttachment } from "../upload-task-attachment";
import {
  TASK_ATTACHMENT_ACCEPT,
  formatAttachmentSize,
} from "./TaskAttachmentField";

export interface TaskAttachmentListProps {
  attachments: TaskAttachmentItem[];
  taskId?: string;
  canUpload?: boolean;
  onUploaded?: () => void;
  onDeleteAttachment?: (attachmentId: string) => Promise<unknown> | unknown;
}

interface DirectUploadDraft {
  clientId: string;
  file: File;
  progress: number;
  status: "uploading" | "error";
  error?: string;
}

function createClientId(): string {
  return `attachment-draft-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}

export function TaskAttachmentList({
  attachments,
  taskId,
  canUpload,
  onUploaded,
  onDeleteAttachment,
}: TaskAttachmentListProps) {
  const t = useTranslations("taskAttachments");
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [pendingDelete, setPendingDelete] = useState<TaskAttachmentItem | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [drafts, setDrafts] = useState<DirectUploadDraft[]>([]);
  const [dragActive, setDragActive] = useState(false);

  const uploadEnabled = canUpload ?? Boolean(taskId);

  if (attachments.length === 0 && !uploadEnabled) return null;

  function openPicker() {
    inputRef.current?.click();
  }

  function patchDraft(clientId: string, patch: Partial<DirectUploadDraft>) {
    setDrafts((current) =>
      current.map((draft) =>
        draft.clientId === clientId ? { ...draft, ...patch } : draft,
      ),
    );
  }

  function validationError(file: File): string | null {
    if (file.size > MAX_TASK_ATTACHMENT_FILE_SIZE) return t("fileTooLarge");
    if (!isAllowedTaskAttachmentFileName(file.name)) return t("typeNotAllowed");
    return null;
  }

  async function processDrafts(targets: DirectUploadDraft[]) {
    if (!taskId || targets.length === 0) return;

    let uploadedCount = 0;

    await Promise.all(
      targets.map(async (draft) => {
        const validationMessage = validationError(draft.file);
        if (validationMessage) {
          patchDraft(draft.clientId, {
            status: "error",
            progress: 0,
            error: validationMessage,
          });
          return;
        }

        patchDraft(draft.clientId, {
          status: "uploading",
          progress: 0,
          error: undefined,
        });

        try {
          await uploadTaskAttachment({
            taskId,
            file: draft.file,
            onProgress: (progress) =>
              patchDraft(draft.clientId, { progress }),
          });
          setDrafts((current) =>
            current.filter((item) => item.clientId !== draft.clientId),
          );
          uploadedCount += 1;
        } catch (error) {
          patchDraft(draft.clientId, {
            status: "error",
            progress: 0,
            error:
              error instanceof Error && error.message
                ? error.message
                : t("networkError"),
          });
        }
      }),
    );

    if (uploadedCount > 0) onUploaded?.();
  }

  function queueFiles(fileList: FileList | File[] | null) {
    if (!taskId || !fileList || fileList.length === 0) return;

    const files = Array.from(fileList);
    const nextDrafts = files.map<DirectUploadDraft>((file) => {
      const error = validationError(file);
      return {
        clientId: createClientId(),
        file,
        progress: 0,
        status: error ? "error" : "uploading",
        error: error ?? undefined,
      };
    });

    setDrafts((current) => [...current, ...nextDrafts]);
    void processDrafts(nextDrafts.filter((draft) => !draft.error));
  }

  function handleInputChange(event: ChangeEvent<HTMLInputElement>) {
    queueFiles(event.target.files);
    event.target.value = "";
  }

  function handleDrop(event: DragEvent<HTMLButtonElement>) {
    event.preventDefault();
    setDragActive(false);
    if (!uploadEnabled) return;
    queueFiles(event.dataTransfer.files);
  }

  function removeDraft(clientId: string) {
    setDrafts((current) => current.filter((draft) => draft.clientId !== clientId));
  }

  async function handleConfirmDelete() {
    if (!pendingDelete || deleting) return;
    setDeleting(true);
    try {
      const result = await onDeleteAttachment?.(pendingDelete.id);
      if (
        result &&
        typeof result === "object" &&
        "ok" in result &&
        result.ok === false
      ) {
        // 父级已统一 toast；这里抛错进入 catch，确保确认弹窗不关闭。
        throw new Error(
          "errors" in result &&
            result.errors &&
            typeof result.errors === "object" &&
            "form" in result.errors
            ? String((result.errors as { form?: unknown }).form ?? "delete failed")
            : "delete failed",
        );
      }
      setPendingDelete(null);
    } catch {
      // 父级负责 toast/错误回滚；保持确认弹窗打开，便于重试或取消。
    } finally {
      setDeleting(false);
    }
  }

  return (
    <section
      aria-labelledby="task-attachments-heading"
      data-testid="detail-attachments"
      className="min-w-0"
    >
      <input
        ref={inputRef}
        type="file"
        multiple
        accept={TASK_ATTACHMENT_ACCEPT}
        className="hidden"
        aria-label={t("inputLabel")}
        onChange={handleInputChange}
      />

      <SectionHeading
        id="task-attachments-heading"
        title={attachments.length > 0 ? t("count", { count: attachments.length }) : t("title")}
        actions={
          uploadEnabled && attachments.length > 0 ? (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              className="size-8 text-[var(--color-text-muted)]"
              aria-label={t("upload")}
              data-testid="detail-attachment-upload"
              onClick={openPicker}
            >
              <PaperclipIcon className="size-4" aria-hidden="true" />
            </Button>
          ) : undefined
        }
      />

      {uploadEnabled && attachments.length === 0 ? (
        <button
          type="button"
          data-testid="detail-attachment-upload"
          onClick={openPicker}
          onDragEnter={(event) => {
            event.preventDefault();
            setDragActive(true);
          }}
          onDragOver={(event) => event.preventDefault()}
          onDragLeave={() => setDragActive(false)}
          onDrop={handleDrop}
          aria-label={t("upload")}
          className={`flex min-h-[72px] w-full flex-col items-center justify-center gap-2 rounded-[var(--radius-8)] border border-dashed px-4 py-4 text-center transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)] focus-visible:ring-offset-2 ${
            dragActive
              ? "border-[var(--color-primary)] bg-[var(--color-surface-selected)]"
              : "border-[var(--color-border)] bg-[var(--color-surface-subtle)] hover:bg-[var(--color-surface-hover)]"
          }`}
        >
          <PaperclipIcon className="size-4 shrink-0 text-[var(--color-text-muted)]" aria-hidden="true" />
          <span className="min-w-0 text-[13px] leading-5 text-[var(--color-text-muted)]">
            {t("dropzone")}
          </span>
        </button>
      ) : null}

      {drafts.length > 0 ? (
        <ul className="mt-1 space-y-1" aria-label={t("regionLabel")}>
          {drafts.map((draft) => (
            <li
              key={draft.clientId}
              className="flex min-h-10 items-center gap-2 rounded-[var(--radius-8)] px-2 py-1.5"
            >
              <FileTextIcon className="size-4 shrink-0 text-[var(--color-text-muted)]" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <p className="m-0 truncate text-[14px] font-medium text-[var(--color-text)]">
                  {draft.file.name}
                </p>
                {draft.status === "uploading" ? (
                  <div className="mt-1 flex items-center gap-2">
                    <Progress value={draft.progress} className="h-1 min-w-0 flex-1" />
                    <span className="shrink-0 text-[12px] text-[var(--color-text-faint)]">
                      {t("uploading", { percent: draft.progress })}
                    </span>
                  </div>
                ) : (
                  <p
                    role="alert"
                    className="m-0 truncate text-[12px] text-[var(--error)]"
                    title={draft.error}
                  >
                    {draft.error}
                  </p>
                )}
              </div>
              {draft.status === "error" ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-8 shrink-0 text-[var(--color-text-muted)]"
                  aria-label={`${t("retry")} ${draft.file.name}`}
                  data-testid={`detail-attachment-retry-${draft.clientId}`}
                  onClick={() => void processDrafts([draft])}
                >
                  <RotateCcwIcon className="size-4" aria-hidden="true" />
                </Button>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-8 shrink-0 text-[var(--color-text-muted)]"
                aria-label={`${t("remove")} ${draft.file.name}`}
                data-testid={`detail-attachment-remove-${draft.clientId}`}
                onClick={() => removeDraft(draft.clientId)}
              >
                <XIcon className="size-4" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}

      {attachments.length > 0 ? (
        <ul className="space-y-1">
          {attachments.map((attachment) => (
            <li
              key={attachment.id}
              className="group flex min-h-10 items-center gap-2 rounded-[var(--radius-8)] px-2 py-1.5 transition-colors hover:bg-[var(--color-surface-subtle)]"
            >
              <FileTextIcon className="size-4 shrink-0 text-[var(--color-text-muted)]" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <a
                  href={`/api/task-attachments/${attachment.id}/download`}
                  download={attachment.fileName}
                  title={attachment.fileName}
                  className="block truncate text-[14px] font-medium text-[var(--color-text)] hover:text-[var(--color-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]"
                >
                  {attachment.fileName}
                </a>
                <p className="m-0 truncate text-[12px] text-[var(--color-text-faint)]">
                  {formatAttachmentSize(attachment.sizeBytes)}
                  {attachment.uploaderName ? ` · ${t("uploadedBy", { name: attachment.uploaderName })}` : ""}
                </p>
              </div>
              <a
                href={`/api/task-attachments/${attachment.id}/download`}
                download={attachment.fileName}
                aria-label={`${t("download")} ${attachment.fileName}`}
                className="inline-flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-pill)] text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]"
              >
                <DownloadIcon className="size-4" aria-hidden="true" />
              </a>
              {attachment.canDelete ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-8 shrink-0 text-[var(--color-text-muted)] hover:text-[var(--error)]"
                  aria-label={`${t("delete")} ${attachment.fileName}`}
                  data-testid={`task-attachment-list-delete-${attachment.id}`}
                  onClick={() => setPendingDelete(attachment)}
                >
                  <Trash2Icon className="size-4" aria-hidden="true" />
                </Button>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}

      <ConfirmModal
        open={pendingDelete !== null}
        title={t("deleteConfirmTitle")}
        content={pendingDelete ? t("deleteConfirmMessage", { name: pendingDelete.fileName }) : ""}
        confirmText={t("delete")}
        danger
        loading={deleting}
        okButtonProps={{ "data-testid": "task-attachment-confirm-delete" }}
        onConfirm={handleConfirmDelete}
        onCancel={() => {
          if (!deleting) setPendingDelete(null);
        }}
      />
    </section>
  );
}
