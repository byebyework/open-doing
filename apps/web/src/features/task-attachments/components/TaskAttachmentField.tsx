"use client";

import { useId, useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import {
  AlertTriangleIcon,
  DownloadIcon,
  FileTextIcon,
  Loader2Icon,
  PaperclipIcon,
  RotateCcwIcon,
  Trash2Icon,
  Undo2Icon,
  XIcon,
} from "lucide-react";
import { useTranslations } from "next-intl";

import { Button } from "@/components/ui/shadcn/button";
import { cn } from "@/lib/utils";
import type { TaskAttachmentItem } from "@open-doing/types";

export type DraftAttachmentStatus = "ready" | "uploading" | "error" | "uploaded";

export interface DraftAttachment {
  clientId: string;
  file: File;
  status: DraftAttachmentStatus;
  progress: number;
  error?: string;
  /** 客户端白名单/大小校验失败；同步阶段不应发起上传。 */
  validationError?: boolean;
  serverAttachment?: TaskAttachmentItem;
}

export interface ExistingAttachmentState extends TaskAttachmentItem {
  pendingDelete: boolean;
}

export interface TaskAttachmentFieldProps {
  existing: ExistingAttachmentState[];
  drafts: DraftAttachment[];
  disabled?: boolean;
  onSelectFiles: (files: File[]) => void;
  onRemoveDraft: (clientId: string) => void;
  onRetryDraft: (clientId: string) => void;
  onMarkExistingForDelete: (attachmentId: string) => void;
  onUndoExistingDelete: (attachmentId: string) => void;
}

export const TASK_ATTACHMENT_ACCEPT =
  ".pdf,.doc,.docx,.xls,.xlsx,.ppt,.pptx,.png,.jpg,.jpeg,.gif,.webp,.txt,.md,.zip";

export function formatAttachmentSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB"];
  let value = bytes / 1024;
  let unitIndex = 0;
  while (value >= 1024 && unitIndex < units.length - 1) {
    value /= 1024;
    unitIndex += 1;
  }
  return `${value.toFixed(value >= 10 || unitIndex > 0 ? 1 : 1)} ${units[unitIndex]}`;
}

export function TaskAttachmentField({
  existing,
  drafts,
  disabled = false,
  onSelectFiles,
  onRemoveDraft,
  onRetryDraft,
  onMarkExistingForDelete,
  onUndoExistingDelete,
}: TaskAttachmentFieldProps) {
  const t = useTranslations("taskAttachments");
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [dragActive, setDragActive] = useState(false);

  function openPicker() {
    if (!disabled) inputRef.current?.click();
  }

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === "Enter" || event.key === " ") {
      event.preventDefault();
      openPicker();
    }
  }

  function handleDrop(event: DragEvent<HTMLDivElement>) {
    event.preventDefault();
    setDragActive(false);
    if (disabled) return;
    const files = Array.from(event.dataTransfer.files);
    if (files.length > 0) onSelectFiles(files);
  }

  return (
    <div className="space-y-2" data-testid="task-attachment-field">
      <input
        ref={inputRef}
        id={inputId}
        type="file"
        multiple
        accept={TASK_ATTACHMENT_ACCEPT}
        className="hidden"
        aria-label={t("inputLabel")}
        disabled={disabled}
        onChange={(event) => {
          const files = Array.from(event.target.files ?? []);
          if (files.length > 0) onSelectFiles(files);
          event.target.value = "";
        }}
      />

      <div
        role="button"
        tabIndex={disabled ? -1 : 0}
        aria-label={t("add")}
        data-testid="task-attachment-dropzone"
        onClick={openPicker}
        onKeyDown={handleKeyDown}
        onDragEnter={(event) => {
          event.preventDefault();
          if (!disabled) setDragActive(true);
        }}
        onDragOver={(event) => event.preventDefault()}
        onDragLeave={() => setDragActive(false)}
        onDrop={handleDrop}
        className={cn(
          "flex min-h-[44px] cursor-pointer items-center gap-2 rounded-[var(--radius-8)] border border-dashed px-3 py-2 text-[13px] text-[var(--color-text-muted)] transition-colors",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)] focus-visible:ring-offset-2",
          dragActive
            ? "border-[var(--color-primary)] bg-[var(--color-surface-selected)] text-[var(--color-text)]"
            : "border-[var(--color-border)] bg-[var(--color-surface-subtle)] hover:bg-[var(--color-surface-hover)]",
          disabled && "cursor-not-allowed opacity-60",
        )}
      >
        <PaperclipIcon className="size-4 shrink-0" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate">{t("dropzone")}</span>
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={disabled}
          data-testid="task-attachment-pick"
          onClick={(event) => {
            event.stopPropagation();
            openPicker();
          }}
        >
          {t("upload")}
        </Button>
      </div>

      {existing.length > 0 || drafts.length > 0 ? (
        <ul className="space-y-1" aria-label={t("regionLabel")}>
          {existing.map((attachment) => (
            <li
              key={attachment.id}
              data-testid={`task-attachment-existing-${attachment.id}`}
              className={cn(
                "flex min-h-9 items-center gap-2 rounded-[var(--radius-8)] px-2 py-1.5 text-[13px]",
                attachment.pendingDelete && "bg-[var(--color-surface-subtle)] opacity-70",
              )}
            >
              <FileTextIcon className="size-4 shrink-0 text-[var(--color-text-muted)]" aria-hidden="true" />
              <div className="min-w-0 flex-1">
                <a
                  href={`/api/task-attachments/${attachment.id}/download`}
                  download={attachment.fileName}
                  title={attachment.fileName}
                  className={cn(
                    "block truncate font-medium text-[var(--color-text)] hover:text-[var(--color-primary-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]",
                    attachment.pendingDelete && "line-through",
                  )}
                >
                  {attachment.fileName}
                </a>
                <span className="block truncate text-[12px] text-[var(--color-text-faint)]">
                  {formatAttachmentSize(attachment.sizeBytes)}
                  {attachment.uploaderName ? ` · ${t("uploadedBy", { name: attachment.uploaderName })}` : ""}
                  {attachment.pendingDelete ? ` · ${t("pendingDelete")}` : ""}
                </span>
              </div>
              {attachment.canDelete && !attachment.pendingDelete ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-8 shrink-0"
                  aria-label={`${t("delete")} ${attachment.fileName}`}
                  data-testid={`task-attachment-delete-${attachment.id}`}
                  disabled={disabled}
                  onClick={() => onMarkExistingForDelete(attachment.id)}
                >
                  <Trash2Icon className="size-4" aria-hidden="true" />
                </Button>
              ) : null}
              {attachment.pendingDelete ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="h-8 shrink-0"
                  aria-label={`${t("undo")} ${attachment.fileName}`}
                  data-testid={`task-attachment-undo-${attachment.id}`}
                  disabled={disabled}
                  onClick={() => onUndoExistingDelete(attachment.id)}
                >
                  <Undo2Icon className="size-3.5" aria-hidden="true" />
                  {t("undo")}
                </Button>
              ) : null}
              <a
                href={`/api/task-attachments/${attachment.id}/download`}
                download={attachment.fileName}
                aria-label={`${t("download")} ${attachment.fileName}`}
                className="inline-flex size-8 shrink-0 items-center justify-center rounded-[var(--radius-pill)] text-[var(--color-text-muted)] transition-colors hover:bg-[var(--color-surface-hover)] hover:text-[var(--color-text)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-primary)]"
              >
                <DownloadIcon className="size-4" aria-hidden="true" />
              </a>
            </li>
          ))}

          {drafts.map((draft) => (
            <li
              key={draft.clientId}
              data-testid={`task-attachment-draft-${draft.clientId}`}
              className="flex min-h-9 items-center gap-2 rounded-[var(--radius-8)] px-2 py-1.5 text-[13px]"
            >
              {draft.status === "uploading" ? (
                <Loader2Icon className="size-4 shrink-0 animate-spin text-[var(--color-primary-hover)]" aria-hidden="true" />
              ) : draft.status === "error" ? (
                <AlertTriangleIcon className="size-4 shrink-0 text-[var(--error)]" aria-hidden="true" />
              ) : (
                <FileTextIcon className="size-4 shrink-0 text-[var(--color-text-muted)]" aria-hidden="true" />
              )}
              <div className="min-w-0 flex-1">
                <p title={draft.file.name} className="truncate font-medium text-[var(--color-text)]">
                  {draft.file.name}
                </p>
                {draft.status === "uploading" ? (
                  <div className="mt-1 flex items-center gap-2">
                    <div
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={draft.progress}
                      aria-label={t("uploading", { percent: draft.progress })}
                      className="h-1.5 min-w-24 flex-1 overflow-hidden rounded-full bg-[var(--color-surface-inset)]"
                    >
                      <div
                        className="h-full rounded-full bg-[var(--color-primary)] transition-[width] duration-150"
                        style={{ width: `${draft.progress}%` }}
                      />
                    </div>
                    <span className="shrink-0 text-[12px] tabular-nums text-[var(--color-text-muted)]">
                      {draft.progress}%
                    </span>
                  </div>
                ) : draft.status === "error" ? (
                  <p role="alert" className="truncate text-[12px] text-[var(--error)]">
                    {draft.error || t("uploadFailed")}
                  </p>
                ) : (
                  <p className="truncate text-[12px] text-[var(--color-text-faint)]">
                    {formatAttachmentSize(draft.file.size)} · {t("statusReady")}
                  </p>
                )}
              </div>
              {draft.status === "error" ? (
                <Button
                  type="button"
                  variant="ghost"
                  size="icon"
                  className="size-8 shrink-0"
                  aria-label={`${t("retry")} ${draft.file.name}`}
                  data-testid={`task-attachment-retry-${draft.clientId}`}
                  disabled={disabled}
                  onClick={() => onRetryDraft(draft.clientId)}
                >
                  <RotateCcwIcon className="size-4" aria-hidden="true" />
                </Button>
              ) : null}
              <Button
                type="button"
                variant="ghost"
                size="icon"
                className="size-8 shrink-0"
                aria-label={`${t("remove")} ${draft.file.name}`}
                data-testid={`task-attachment-remove-${draft.clientId}`}
                disabled={disabled || draft.status === "uploading"}
                onClick={() => onRemoveDraft(draft.clientId)}
              >
                <XIcon className="size-4" aria-hidden="true" />
              </Button>
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}
