"use client";

import { Loader2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import {
  useCallback,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type ReactNode,
} from "react";

import { Textarea } from "@/components/ui/shadcn/textarea";
import { cn } from "@/lib/utils";

export interface InlineEditableProps {
  value: string;
  onSave: (value: string) => Promise<void>;
  canEdit: boolean;
  /** 查看态按钮的可访问名称。 */
  editLabel: string;
  /** 空值且可编辑时展示的占位文案。 */
  placeholder: string;
  /** 只读空值文案；缺省复用 placeholder。 */
  readOnlyEmptyText?: string;
  multiline?: boolean;
  /** Title chrome hugs the text instead of spanning the whole content column. */
  variant?: "default" | "title";
  allowEmpty?: boolean;
  maxLength?: number;
  testId?: string;
  className?: string;
  containerClassName?: string;
  children?: ReactNode;
}

/**
 * 任务详情画布内的轻量行内编辑器。
 *
 * 查看态和编辑态共享同一套排版类，避免标题/描述在点击后跳成表单输入框。
 * 提交语义：Enter（单行）/ Cmd·Ctrl+Enter（多行）或失焦提交；Escape 取消。
 * 不做 debounce 自动保存；保存失败时保留编辑态并把错误交还给调用方/toast。
 */
export function InlineEditable({
  value,
  onSave,
  canEdit,
  editLabel,
  placeholder,
  readOnlyEmptyText,
  multiline = false,
  variant = "default",
  allowEmpty = false,
  maxLength,
  testId,
  className,
  containerClassName,
  children,
}: InlineEditableProps) {
  const t = useTranslations("tasks");
  const tCommon = useTranslations("common");
  const hintId = useId();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const skipBlurSave = useRef(false);
  const savingRef = useRef(false);
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resizeInput = useCallback(() => {
    const input = inputRef.current;
    if (!input) return;

    // 标题和短描述按内容增高，避免 rows=1 的固定高度或内部滚动条破坏画布感。
    input.style.height = "auto";
    input.style.height = `${input.scrollHeight}px`;
  }, []);

  useLayoutEffect(() => {
    if (!editing) return;

    const input = inputRef.current;
    input?.focus();
    const end = input?.value.length ?? 0;
    input?.setSelectionRange(end, end);
    resizeInput();
  }, [editing, resizeInput]);

  useLayoutEffect(() => {
    if (editing) resizeInput();
  }, [draft, editing, resizeInput]);

  function startEditing() {
    if (!canEdit || savingRef.current) return;
    setDraft(value);
    setError(null);
    setEditing(true);
  }

  function cancelEditing() {
    if (savingRef.current) return;
    skipBlurSave.current = true;
    setDraft(value);
    setError(null);
    setEditing(false);
  }

  async function commit() {
    if (savingRef.current) return;
    const next = draft.trim();

    if (next === value.trim()) {
      setEditing(false);
      setError(null);
      return;
    }
    if (!allowEmpty && !next) {
      setError(t("titleRequired"));
      inputRef.current?.focus();
      return;
    }
    if (maxLength && next.length > maxLength) {
      setError(t("titleTooLong", { max: maxLength }));
      inputRef.current?.focus();
      return;
    }

    savingRef.current = true;
    setPending(true);
    setError(null);
    try {
      await onSave(next);
      setEditing(false);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : tCommon("networkError"));
      requestAnimationFrame(() => inputRef.current?.focus());
    } finally {
      savingRef.current = false;
      setPending(false);
    }
  }

  function handleKeyDown(event: KeyboardEvent<HTMLTextAreaElement>) {
    // 中文 / 日文输入法组词期间，Enter 用于选词，不能触发保存。
    if (event.nativeEvent.isComposing || event.keyCode === 229) return;

    if (event.key === "Escape") {
      event.preventDefault();
      cancelEditing();
      return;
    }

    // 标题始终是单行语义：Shift+Enter 也提交，避免 textarea 插入换行。
    // 多行描述保留换行，仅响应 Cmd/Ctrl+Enter。
    const shouldSave =
      event.key === "Enter" &&
      (!multiline || event.metaKey || event.ctrlKey);
    if (shouldSave) {
      event.preventDefault();
      void commit();
    }
  }

  if (editing) {
    return (
      <div
        className={cn("relative min-w-0", containerClassName)}
        data-testid={`${testId}-editor`}
        aria-busy={pending || undefined}
      >
        <div className="flex items-start gap-2">
          <Textarea
            ref={inputRef}
            value={draft}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => {
              if (skipBlurSave.current) {
                skipBlurSave.current = false;
                return;
              }
              void commit();
            }}
            onKeyDown={handleKeyDown}
            variant="bare"
            rows={multiline ? 3 : 1}
            maxLength={maxLength}
            disabled={pending}
            aria-label={editLabel}
            aria-describedby={error ? `${hintId}-error ${hintId}` : hintId}
            aria-invalid={error ? true : undefined}
            data-testid={testId ? `${testId}-input` : undefined}
            className={cn(
              "m-0 min-h-0 w-full flex-1 resize-none overflow-hidden rounded-[var(--radius-sm)] border-0 bg-transparent p-0 shadow-none outline-none",
              variant === "title" &&
                "-mx-2 max-w-[calc(100%+1rem)] px-2 [@supports(field-sizing:content)]:w-auto [@supports(field-sizing:content)]:flex-none [@supports(field-sizing:content)]:[field-sizing:content]",
              "focus-visible:ring-2 focus-visible:ring-[var(--color-focus-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-bg)]",
              "disabled:cursor-default disabled:opacity-70",
              className,
            )}
          />
          {pending ? (
            <Loader2Icon
              aria-hidden="true"
              className={cn(
                "size-4 shrink-0 animate-spin text-[var(--color-text-muted)]",
                multiline ? "mt-[5px]" : "mt-[9px]",
              )}
            />
          ) : null}
        </div>
        <p id={hintId} className="sr-only">
          {multiline ? t("inlineDescriptionHint") : t("inlineTitleHint")}
        </p>
        {error ? (
          <p
            id={`${hintId}-error`}
            role="alert"
            className="m-0 mt-1 font-normal text-[12px] leading-5 text-[var(--error)]"
          >
            {error}
          </p>
        ) : null}
      </div>
    );
  }

  const isEmpty = !value.trim();
  const content = children ?? (
    <span className={cn(isEmpty && "text-[var(--color-text-faint)]")}>
      {isEmpty ? (canEdit ? placeholder : readOnlyEmptyText ?? placeholder) : value}
    </span>
  );

  if (!canEdit) {
    return (
      <div className={cn("min-w-0", className, containerClassName)} data-testid={testId}>
        {content}
      </div>
    );
  }

  return (
    <button
      type="button"
      onClick={startEditing}
      aria-label={editLabel}
      data-testid={testId}
      className={cn(
        "m-0 block w-full min-w-0 cursor-text rounded-[var(--radius-sm)] border-0 bg-transparent p-0 text-left transition-[background-color,box-shadow]",
        variant === "title" && "w-fit max-w-full -mx-2 px-2",
        "hover:bg-[var(--color-surface-hover)] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[var(--color-focus-ring)] focus-visible:ring-offset-2 focus-visible:ring-offset-[var(--color-bg)]",
        className,
        containerClassName,
      )}
    >
      {content}
    </button>
  );
}
