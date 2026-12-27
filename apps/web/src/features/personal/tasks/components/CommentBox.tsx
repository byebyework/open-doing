"use client";

import { Loader2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRef, useState } from "react";

import { UserAvatar } from "@/components/ui/UserAvatar";
import { Button } from "@/components/ui/shadcn/button";
import { Textarea } from "@/components/ui/shadcn/textarea";
import { formatTaskTimestamp } from "@/lib/date-display";
import { CharCounter } from "@/components/ui/CharCounter";
import { COMMENT_MAX_LENGTH } from "@open-doing/core/lib/task-fields";

/** 评论列表项（作者名由服务端组装）。 */
export interface CommentBoxItem {
  id: string;
  authorId: string;
  authorName: string;
  content: string;
  createdAt: string;
}

/** 评论列表 + 输入框入参。 */
export interface CommentBoxProps {
  /** 评论列表（保持调用方给定顺序）。 */
  comments: CommentBoxItem[];
  /** 当前登录用户 ID：仅本人评论显示删除入口。 */
  currentUserId: string;
  /** 发表评论。 */
  onAdd: (content: string) => Promise<void>;
  /** 删除评论；缺省时隐藏删除入口。 */
  onDelete?: (commentId: string) => Promise<void>;
}

/**
 * 评论时间显示为全站统一的 `YYYY-MM-DD HH:mm`（Asia/Shanghai）。
 *
 * formatTaskTimestamp 固定时区格式化，避免服务端 / 客户端本地时区不同
 * 造成水合文本不一致。
 */
function formatCommentTime(value: string): string {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "";

  return formatTaskTimestamp(value);
}

/**
 * 评论列表与发表框（纯展示 + 本地交互态）。
 *
 * 不内置错误提示：异步回调由调用方负责提示失败原因，本组件只维护
 * 提交 / 删除过程中的禁用态，避免重复提交。
 */
export function CommentBox({
  comments,
  currentUserId,
  onAdd,
  onDelete,
}: CommentBoxProps) {
  const t = useTranslations("tasks");
  const tCommon = useTranslations("common");
  const [draft, setDraft] = useState("");
  const [focused, setFocused] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const [submitting, setSubmitting] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const expanded = focused || draft.trim().length > 0 || submitting;

  async function handleSubmit() {
    const content = draft.trim();
    if (!content || submitting) return;

    setSubmitting(true);
    try {
      await onAdd(content);
      setDraft("");
      setFocused(false);
      textareaRef.current?.blur();
    } catch {
      // 错误提示由调用方负责。
    } finally {
      setSubmitting(false);
    }
  }

  async function handleDelete(commentId: string) {
    if (!onDelete || deletingId) return;

    setDeletingId(commentId);
    try {
      await onDelete(commentId);
    } catch {
      // 错误提示由调用方负责。
    } finally {
      setDeletingId(null);
    }
  }

  return (
    <div>
      {comments.length === 0 ? (
        <p className="py-2 text-[13px] text-[var(--ink-400)]">{t("noComments")}</p>
      ) : (
        <div className="flex flex-col gap-5">
          {comments.map((comment) => (
            <div key={comment.id} className="group flex gap-3">
              <UserAvatar
                userId={comment.authorId}
                name={comment.authorName}
                size={30}
              />

              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="text-[13px] font-semibold text-[var(--ink-900)]">
                    {comment.authorName}
                  </span>
                  <span className="text-[12px] text-[var(--ink-400)]">
                    {formatCommentTime(comment.createdAt)}
                  </span>

                  {onDelete && comment.authorId === currentUserId ? (
                    <Button
                      variant="ghost"
                      size="sm"
                      className="ml-auto text-destructive opacity-0 hover:text-destructive focus-visible:opacity-100 group-hover:opacity-100 [@media(pointer:coarse)]:opacity-100"
                      disabled={deletingId === comment.id}
                      onClick={() => {
                        void handleDelete(comment.id);
                      }}
                    >
                      {deletingId === comment.id ? (
                        <Loader2Icon className="animate-spin" aria-hidden="true" />
                      ) : null}
                      {tCommon("delete")}
                    </Button>
                  ) : null}
                </div>

                <p className="mt-1 whitespace-pre-wrap break-words text-[13px] leading-relaxed text-[var(--ink-700)]">
                  {comment.content}
                </p>
              </div>
            </div>
          ))}
        </div>
      )}

      <div
        className={
          expanded
            ? "mt-5 rounded-[var(--radius-8)] bg-[var(--surface-subtle)] p-2 transition-colors focus-within:bg-[var(--surface-white)] focus-within:ring-[3px] focus-within:ring-[var(--color-focus-ring)]"
            : "mt-5 rounded-[var(--radius-8)] transition-colors focus-within:bg-[var(--surface-subtle)]"
        }
      >
        <Textarea
          ref={textareaRef}
          value={draft}
          variant="subtle"
          rows={expanded ? 3 : 1}
          maxLength={COMMENT_MAX_LENGTH}
          aria-label={t("commentAria")}
          placeholder={t("commentPlaceholder")}
          disabled={submitting}
          onFocus={() => setFocused(true)}
          onBlur={() => {
            if (!draft.trim()) setFocused(false);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              setDraft("");
              setFocused(false);
              textareaRef.current?.blur();
            }
          }}
          onChange={(event) => setDraft(event.target.value)}
          className={
            expanded
              ? "min-h-0"
              : "min-h-0 border-transparent bg-transparent shadow-none hover:bg-transparent focus-visible:border-transparent focus-visible:ring-0"
          }
        />
        {expanded ? (
          <>
            <CharCounter value={draft} max={COMMENT_MAX_LENGTH} />
            <div className="mt-2.5 flex justify-end gap-2">
              <Button
                variant="quiet"
                disabled={submitting || draft.length === 0}
                onClick={() => {
                  setDraft("");
                  setFocused(false);
                  textareaRef.current?.blur();
                }}
              >
                {tCommon("cancel")}
              </Button>
              <Button
                disabled={submitting || !draft.trim()}
                onClick={() => {
                  void handleSubmit();
                }}
              >
                {submitting ? <Loader2Icon className="animate-spin" aria-hidden="true" /> : null}
                {t("postComment")}
              </Button>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
