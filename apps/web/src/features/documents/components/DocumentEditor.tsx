"use client";

import type { Editor } from "@tiptap/core";
import { EditorContent, useEditor } from "@tiptap/react";
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Bold,
  Box,
  Code,
  FileText,
  Heading1,
  Heading2,
  Image as ImageIcon,
  Italic,
  List,
  ListOrdered,
  Lock,
  Minus,
  MoreHorizontal,
  Pencil,
  Pin,
  Plus,
  Quote,
  Table as TableIcon,
  Trash2,
  Users,
} from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useRef, useState, type ComponentType } from "react";
import { AnimatePresence, motion } from "motion/react";
import { toast } from "sonner";

import { TopbarContextSlot } from "@/components/layout/TopbarContextSlot";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { Button } from "@/components/ui/shadcn/button";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/shadcn/dropdown-menu";
import {
  createDocumentAction,
  deleteDocumentAction,
  toggleDocumentPinAction,
  updateDocumentAction,
} from "@/features/documents/actions";
import {
  documentEditorExtensions,
  getMarkdown,
  executeSlashCommand,
  imageFileFromDataTransfer,
  insertMarkdownText,
  looksLikeMarkdownTable,
  runEditorCommand,
  runTableCommand,
  convertMarkdownTableInput,
  selectionToolbarState,
  slashMenuState,
  SLASH_COMMAND_KEYS,
  TOOLBAR_COMMAND_KEYS,
  uploadAndInsertImage,
  type EditorCommandKey,
  type TableCommandKey,
  type SelectionToolbarState,
  type SlashMenuState,
} from "@/features/documents/document-editor-model";
import { displayDocTitle } from "@/features/documents/components/docs-index-view";
import { ShareDialog } from "@/features/documents/components/ShareDialog";
import { documentHref, documentsHref } from "@open-doing/core/lib/routes";
import type { Document } from "@open-doing/core/features/documents/service";

import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";

dayjs.extend(relativeTime);

/** DocumentEditor 入参（brief 固定契约 + RSC 预取数据）。 */
export interface DocumentEditorProps {
  doc: Document;
  space: { kind: "team"; teamSlug: string } | { kind: "personal" };
  /** 服务端按 canEditDocument 判定好的编辑权（可见即可编辑协作语义）。 */
  canEdit: boolean;
  /** 父链（根 → 直接父，RSC 沿 parent_id 预取）。 */
  parentChain: Document[];
  /** 直接子文档（RSC listChildDocuments 预取）。 */
  childDocuments: Document[];
  /** Share 弹窗可迁移的项目池（RSC 按可见性取好）。 */
  projectOptions: { id: string; name: string }[];
  /** 当前用户是否已置顶（⋯ 菜单标签与 toast 用）。 */
  pinned: boolean;
}

const CMD_ICONS: Record<EditorCommandKey, ComponentType<{ className?: string }>> = {
  bold: Bold,
  italic: Italic,
  heading1: Heading1,
  heading2: Heading2,
  bulletList: List,
  orderedList: ListOrdered,
  blockquote: Quote,
  codeBlock: Code,
  image: ImageIcon,
  table: TableIcon,
  horizontalRule: Minus,
};

const CMD_LABEL_KEYS = {
  bold: "bold",
  italic: "italic",
  heading1: "slashHeading1",
  heading2: "slashHeading2",
  bulletList: "slashBulletList",
  orderedList: "slashOrderedList",
  blockquote: "slashQuote",
  codeBlock: "slashCodeBlock",
  image: "slashImage",
  table: "slashTable",
  horizontalRule: "slashHorizontalRule",
} as const;

const TOOLBAR_CLASS =
  "grid size-[26px] place-items-center rounded-md text-[var(--surface-inset)] transition-colors hover:bg-[var(--surface-inset)]/15 aria-pressed=true:bg-[var(--purple-30)]";

const EDITOR_AREA_CLASS = [
  "docs-editor-area min-h-[420px] w-full text-[15px] leading-[1.8] text-[var(--ink-900)] outline-none",
  "[&_h1]:mt-6 [&_h1]:mb-3 [&_h1]:text-[28px] [&_h1]:font-bold [&_h1]:leading-[1.3] [&_h1]:tracking-[-0.01em]",
  "[&_h2]:mt-6 [&_h2]:mb-2 [&_h2]:text-[20px] [&_h2]:font-bold [&_h2]:leading-snug",
  "[&_h3]:mt-5 [&_h3]:mb-2 [&_h3]:text-[16px] [&_h3]:font-bold [&_h3]:leading-snug",
  "[&_p]:my-2.5",
  "[&_ul]:my-3 [&_ul]:list-disc [&_ul]:pl-6 [&_ol]:my-3 [&_ol]:list-decimal [&_ol]:pl-6 [&_li]:my-1.5",
  "[&_blockquote]:my-4 [&_blockquote]:rounded-r-[var(--radius-8)] [&_blockquote]:border-l-[3px] [&_blockquote]:border-[var(--primary)] [&_blockquote]:bg-[var(--purple-08)] [&_blockquote]:px-4 [&_blockquote]:py-3 [&_blockquote]:text-[var(--ink-700)]",
  "[&_pre]:my-4 [&_pre]:overflow-x-auto [&_pre]:rounded-[var(--radius-12)] [&_pre]:bg-[var(--ink-900)] [&_pre]:px-4 [&_pre]:py-3.5 [&_pre]:font-mono [&_pre]:text-[13px] [&_pre]:leading-[1.7] [&_pre]:text-[var(--surface-inset)]",
  "[&_code]:rounded-[var(--radius-4)] [&_code]:bg-[var(--surface-subtle)] [&_code]:px-1.5 [&_code]:py-0.5 [&_code]:font-mono [&_code]:text-[0.92em]",
  "[&_pre_code]:bg-transparent [&_pre_code]:p-0",
  "[&_img]:my-4 [&_img]:max-w-full [&_img]:rounded-[var(--radius-12)] [&_img]:border [&_img]:border-[var(--border-default)]",
  "[&_hr]:my-6 [&_hr]:border-[var(--border-default)]",
  "[&_.tableWrapper]:my-5 [&_.tableWrapper]:overflow-x-auto [&_.tableWrapper]:rounded-[var(--radius-8)] [&_.tableWrapper]:border [&_.tableWrapper]:border-[var(--border-default)]",
  "[&_table]:w-full [&_table]:border-collapse [&_table]:text-[13px]",
  "[&_th]:border [&_th]:border-[var(--border-subtle)] [&_th]:bg-[var(--surface-subtle)] [&_th]:px-3 [&_th]:py-2.5 [&_th]:text-left [&_th]:font-semibold [&_th]:text-[var(--ink-900)]",
  "[&_td]:border [&_td]:border-[var(--border-subtle)] [&_td]:px-3 [&_td]:py-2.5 [&_td]:align-top [&_td]:text-[var(--ink-700)]",
  "[&_.selectedCell]:bg-[var(--purple-08)]",
].join(" ");

/** 上海时区 HH:mm（保存态「已保存 {time}」与全库时间口径一致）。 */
function shanghaiClock(iso: string): string {
  return new Intl.DateTimeFormat("zh-CN", {
    timeZone: "Asia/Shanghai",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
  }).format(new Date(iso));
}

export function DocumentEditor({
  doc,
  canEdit,
  parentChain,
  childDocuments,
  projectOptions,
  pinned,
}: DocumentEditorProps) {
  const t = useTranslations("documents");
  const tCommon = useTranslations("common");
  const router = useRouter();
  const searchParams = useSearchParams();
  const spaceRef = searchParams.get("space");
  const indexHref = documentsHref(spaceRef);
  const docHref = (docId: string) => documentHref(docId, spaceRef);

  const [title, setTitle] = useState(() => doc.title);
  const [saveState, setSaveState] = useState<"saved" | "editing" | "saving">("saved");
  const [savedAt, setSavedAt] = useState(() => shanghaiClock(doc.updatedAt));
  const [uploadPercent, setUploadPercent] = useState<number | null>(null);
  const [slash, setSlash] = useState<SlashMenuState | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const [toolbar, setToolbar] = useState<SelectionToolbarState | null>(null);
  const [tableActive, setTableActive] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [deleteOpen, setDeleteOpen] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [creatingChild, setCreatingChild] = useState(false);

  const editorRef = useRef<Editor | null>(null);
  const saveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const titleRef = useRef(doc.title);
  const titleInputRef = useRef<HTMLInputElement | null>(null);
  const slashOpenRef = useRef(false);
  const slashIndexRef = useRef(0);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const untitled = t("noTitle");
  const rootDoc = parentChain[0] ?? doc;
  const isRoot = doc.parentId === null;
  const displayTitle = title.trim() === "" ? untitled : title;

  const imageHooks = {
    onProgress: (percent: number) => setUploadPercent(percent),
    onError: () => toast.error(t("uploadImageFailed")),
    onSettled: () => setUploadPercent(null),
  };

  function syncSlash(editor: Editor) {
    const next = slashMenuState(editor);
    slashOpenRef.current = next !== null;
    slashIndexRef.current = 0;
    setSlash(next);
    setSlashIndex(0);
  }

  function scheduleSave() {
    if (!canEdit) return;
    setSaveState("editing");
    if (saveTimerRef.current) clearTimeout(saveTimerRef.current);
    saveTimerRef.current = setTimeout(() => {
      void performSave();
    }, 2000);
  }

  async function performSave() {
    const editor = editorRef.current;
    setSaveState("saving");
    // 组件卸载后迟到的防抖计时器：编辑器已销毁时回落到 props 里的内容。
    const content = editor && !editor.isDestroyed ? getMarkdown(editor) : doc.content;
    const trimmed = titleRef.current.trim();
    try {
      // 显式空标题会被服务层 documents.titleRequired 拒绝；清空标题时不提交
      // title 字段（保留原标题），空串标题只存在于新建默认态。
      const result = await updateDocumentAction(doc.id, {
        ...(trimmed !== "" ? { title: trimmed } : {}),
        content,
      });
      if (!result.ok) {
        toast.error(result.errors.form ?? t("saveFailed"));
        setSaveState("editing");
        return;
      }
      setSaveState("saved");
      setSavedAt(shanghaiClock(new Date().toISOString()));
    } catch {
      toast.error(tCommon("networkError"));
      setSaveState("editing");
    }
  }

  function pickImageFile() {
    fileInputRef.current?.click();
  }

  async function createChild() {
    if (creatingChild) return;
    setCreatingChild(true);
    try {
      const result = await createDocumentAction({
        space: doc.teamId ? { kind: "team", teamId: doc.teamId } : { kind: "personal" },
        parentId: doc.id,
      });
      if (!result.ok) {
        toast.error(result.errors.form ?? tCommon("networkError"));
        return;
      }
      router.push(docHref(result.data.id));
    } catch {
      toast.error(tCommon("networkError"));
    } finally {
      setCreatingChild(false);
    }
  }

  async function togglePin() {
    try {
      const result = await toggleDocumentPinAction(doc.id);
      if (!result.ok) {
        toast.error(result.errors.form ?? t("pinFailed"));
        return;
      }
      toast.success(result.data.pinned ? t("pinnedToast") : t("unpinnedToast"));
      router.refresh();
    } catch {
      toast.error(tCommon("networkError"));
    }
  }

  async function confirmDelete() {
    if (deleting) return;
    setDeleting(true);
    try {
      const result = await deleteDocumentAction(doc.id);
      if (!result.ok) {
        toast.error(result.errors.form ?? t("deleteFailed"));
        return;
      }
      setDeleteOpen(false);
      router.push(indexHref);
    } catch {
      toast.error(tCommon("networkError"));
    } finally {
      setDeleting(false);
    }
  }

  function runSlashCommand(key: EditorCommandKey) {
    const current = editorRef.current;
    if (!current) return;
    slashOpenRef.current = false;
    setSlash(null);
    if (key === "image") {
      pickImageFile();
      return;
    }
    executeSlashCommand(current, key);
  }

  function runToolbarCommand(key: EditorCommandKey) {
    const current = editorRef.current;
    if (!current) return;
    setToolbar(null);
    if (key === "image") {
      pickImageFile();
      return;
    }
    runEditorCommand(current, key);
  }

  const editor = useEditor({
    extensions: documentEditorExtensions(),
    content: doc.content,
    editable: canEdit,
    immediatelyRender: false,
    onCreate: ({ editor: created }) => {
      editorRef.current = created;
      setTableActive(created.isActive("table"));
    },
    onUpdate: ({ editor: changed }) => {
      scheduleSave();
      syncSlash(changed);
      setTableActive(changed.isActive("table"));
    },
    onSelectionUpdate: ({ editor: changed }) => {
      syncSlash(changed);
      setToolbar(canEdit ? selectionToolbarState(changed) : null);
      setTableActive(canEdit && changed.isActive("table"));
    },
    editorProps: {
      attributes: { class: EDITOR_AREA_CLASS },
      handleKeyDown: (_view, event) => {
        const currentEditor = editorRef.current;
        if (
          event.key === "Enter" &&
          canEdit &&
          !event.shiftKey &&
          !event.isComposing &&
          currentEditor &&
          convertMarkdownTableInput(currentEditor)
        ) {
          event.preventDefault();
          return true;
        }
        if (!slashOpenRef.current) return false;
        if (event.key === "ArrowDown") {
          event.preventDefault();
          slashIndexRef.current = Math.min(slashIndexRef.current + 1, SLASH_COMMAND_KEYS.length - 1);
          setSlashIndex(slashIndexRef.current);
          return true;
        }
        if (event.key === "ArrowUp") {
          event.preventDefault();
          slashIndexRef.current = Math.max(slashIndexRef.current - 1, 0);
          setSlashIndex(slashIndexRef.current);
          return true;
        }
        if (event.key === "Enter") {
          event.preventDefault();
          runSlashCommand(SLASH_COMMAND_KEYS[slashIndexRef.current]);
          return true;
        }
        if (event.key === "Escape") {
          event.preventDefault();
          slashOpenRef.current = false;
          setSlash(null);
          return true;
        }
        return false;
      },
      handlePaste: (_view, event) => {
        const clipboardData = event.clipboardData;
        const file = imageFileFromDataTransfer(clipboardData);
        if (file && canEdit && editorRef.current) {
          void uploadAndInsertImage(editorRef.current, file, imageHooks);
          return true;
        }

        const text = clipboardData?.getData("text/plain");
        if (text && canEdit && editorRef.current && looksLikeMarkdownTable(text)) {
          event.preventDefault();
          return insertMarkdownText(editorRef.current, text);
        }
        return false;
      },
      handleDrop: (_view, event) => {
        const file = imageFileFromDataTransfer(event.dataTransfer);
        if (!file || !canEdit || !editorRef.current) return false;
        void uploadAndInsertImage(editorRef.current, file, imageHooks);
        return true;
      },
    },
  });

  const locationLabel =
    rootDoc.locationType === "private"
      ? t("crumbPrivate")
      : rootDoc.locationType === "team"
        ? t("locationTeam")
        : (projectOptions.find((project) => project.id === rootDoc.locationProjectId)?.name ??
          rootDoc.locationProjectId ??
          "");

  const headerContent = (
    <>
        <nav aria-label="Breadcrumb" className="flex min-w-0 flex-1 items-center gap-2 text-[13px] text-[var(--ink-400)]">
          <Link
            href={indexHref}
            data-testid="doc-crumb"
            className="-mx-1 inline-flex min-h-8 shrink-0 items-center gap-1.5 rounded-[var(--radius-8)] px-1 py-1 text-[var(--ink-400)] no-underline transition-colors hover:text-[var(--purple-600)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40"
          >
            <FileText aria-hidden className="size-3.5" />
            {t("indexTitle")}
          </Link>
          <span aria-hidden className="shrink-0">/</span>
          <span data-testid="doc-crumb" className="flex min-w-0 items-center gap-1.5">
            {rootDoc.locationType === "private" ? (
              <Lock aria-hidden className="size-3.5 shrink-0" />
            ) : rootDoc.locationType === "team" ? (
              <Users aria-hidden className="size-3.5 shrink-0" />
            ) : (
              <Box aria-hidden className="size-3.5 shrink-0" />
            )}
            <span className="truncate">{locationLabel}</span>
          </span>
          {parentChain.map((ancestor) => (
            <span key={ancestor.id} className="flex min-w-0 items-center gap-1.5">
              <span aria-hidden className="shrink-0">/</span>
              <Link
                href={docHref(ancestor.id)}
                className="-mx-1 inline-flex min-h-8 min-w-0 items-center truncate rounded-[var(--radius-8)] px-1 py-1 text-[var(--ink-400)] no-underline transition-colors hover:text-[var(--purple-600)] focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40"
              >
                {displayDocTitle(ancestor, untitled)}
              </Link>
            </span>
          ))}
          <span aria-hidden className="shrink-0 text-[var(--ink-400)]">/</span>
          <span
            data-testid="doc-crumb-current"
            className="min-w-0 truncate font-semibold text-[var(--ink-900)]"
          >
            {displayTitle}
          </span>
        </nav>

        <span
          data-testid="doc-save-chip"
          className="flex shrink-0 items-center gap-1.5 text-[12px] text-[var(--ink-400)]"
        >
          <span
            aria-hidden
            className={`size-[7px] rounded-full ${
              saveState === "saved"
                ? "bg-[var(--success-500)]"
                : saveState === "saving"
                  ? "bg-[var(--warning-500)]"
                  : "bg-[var(--ink-400)]"
            }`}
          />
          <span className="hidden min-[520px]:inline">
            {saveState === "saved"
              ? t("saveSaved", { time: savedAt })
              : saveState === "saving"
                ? t("saveSaving")
                : t("saveEditing")}
          </span>
        </span>

        <div className="flex shrink-0 items-center gap-1.5">
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button
                type="button"
                data-testid="doc-more"
                aria-label={t("moreAria")}
                title={t("moreAria")}
                className="grid size-8 place-items-center rounded-lg text-[var(--ink-500)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-900)] focus-visible:outline-2 focus-visible:outline-offset-1 focus-visible:outline-[var(--primary)]"
              >
                <MoreHorizontal aria-hidden className="size-4" />
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-44">
              {canEdit ? (
                <DropdownMenuItem
                  data-testid="doc-menu-rename"
                  onSelect={() => {
                    setTimeout(() => titleInputRef.current?.focus(), 0);
                  }}
                >
                  <Pencil aria-hidden className="size-3.5 text-[var(--ink-500)]" />
                  {t("rename")}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem
                data-testid="doc-menu-move"
                onSelect={() => {
                  setShareOpen(true);
                }}
              >
                <ArrowRight aria-hidden className="size-3.5 text-[var(--ink-500)]" />
                {t("moveTo")}
              </DropdownMenuItem>
              {isRoot ? (
                <DropdownMenuItem data-testid="doc-menu-pin" onSelect={() => void togglePin()}>
                  <Pin aria-hidden className="size-3.5 text-[var(--ink-500)]" />
                  {pinned ? t("unpin") : t("pin")}
                </DropdownMenuItem>
              ) : null}
              <DropdownMenuItem
                data-testid="doc-menu-delete"
                className="text-[var(--error-500)] focus:text-[var(--error-500)]"
                onSelect={() => setDeleteOpen(true)}
              >
                <Trash2 aria-hidden className="size-3.5" />
                {t("deleteAction")}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          {isRoot ? (
            <ShareDialog
              doc={doc}
              projectOptions={projectOptions}
              open={shareOpen}
              onOpenChange={setShareOpen}
              trigger={
                <Button
                  variant="outline"
                  size="sm"
                  data-testid="doc-share-trigger"
                  className="gap-1.5"
                >
                  {rootDoc.locationType === "private" ? (
                    <Lock aria-hidden className="size-3.5" />
                  ) : (
                    <Users aria-hidden className="size-3.5" />
                  )}
                  {t("share")}
                </Button>
              }
            />
          ) : null}
        </div>
    </>
  );

  return (
    <div className="-mx-4 -my-6 flex min-h-[calc(100dvh-78px)] flex-col bg-[var(--surface-subtle)] min-[861px]:-mx-6">
      <TopbarContextSlot
        fallback={
          <header className="sticky top-0 z-30 flex h-14 shrink-0 items-center gap-2 border-b border-[var(--border-subtle)] bg-[var(--surface-white)]/95 px-4 backdrop-blur min-[861px]:px-6">
            {headerContent}
          </header>
        }
      >
        <div className="flex min-w-0 flex-1 items-center gap-2">{headerContent}</div>
      </TopbarContextSlot>

      <div className="flex-1 px-4 py-6 min-[861px]:px-10 min-[861px]:py-10">
        <article
          data-testid="doc-paper"
          className="mx-auto w-full max-w-[820px] rounded-[var(--radius-card)] border border-[var(--border-subtle)] bg-[var(--surface-white)] px-5 py-7 shadow-[var(--shadow-rest)] min-[861px]:px-14 min-[861px]:py-12"
        >
          <div className="mb-7">
            <input
              ref={titleInputRef}
              data-testid="doc-title-input"
              value={title}
              placeholder={untitled}
              disabled={!canEdit}
              onChange={(event) => {
                setTitle(event.target.value);
                titleRef.current = event.target.value;
                scheduleSave();
              }}
              className="w-full border-b border-transparent pb-2 text-[28px] font-bold leading-[1.25] tracking-[-0.01em] text-[var(--ink-900)] outline-none transition-colors placeholder:font-bold placeholder:text-[var(--ink-400)] hover:border-[var(--border-default)] focus:border-[var(--border-default)] disabled:opacity-70 min-[861px]:text-[30px]"
            />
            <div
              data-testid="doc-byline"
              className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-1.5 text-[12px] text-[var(--ink-400)]"
            >
              <span
                aria-hidden
                className="grid size-[20px] shrink-0 place-items-center rounded-full bg-[var(--primary)] text-[10px] font-bold text-white"
              >
                {doc.createdByName.slice(0, 1)}
              </span>
              <span>{t("byline", { name: doc.createdByName })}</span>
              {doc.locationType === "private" ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-[var(--surface-subtle)] px-2 py-0.5 text-[11px] text-[var(--ink-500)]">
                  <Lock aria-hidden className="size-3" />
                  {t("locationPrivate")}
                </span>
              ) : null}
            </div>
          </div>

          <EditorContent editor={editor} />

          <AnimatePresence>
            {slash ? (
              <motion.div
                key="doc-slash-menu"
                initial={{ opacity: 0, y: 6 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 6 }}
                transition={{ duration: 0.12 }}
                data-testid="doc-slash-menu"
                className="fixed z-[46] w-[208px] rounded-[10px] border border-[var(--border-default)] bg-[var(--surface-white)] p-1.5"
                style={{ left: slash.x, top: slash.y, boxShadow: "var(--shadow-popover)" }}
              >
                {SLASH_COMMAND_KEYS.map((key, index) => {
                  const Icon = CMD_ICONS[key];
                  return (
                    <button
                      key={key}
                      type="button"
                      data-testid={`doc-slash-${key}`}
                      className={`flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] text-[var(--ink-900)] transition-colors hover:bg-[var(--purple-08)] focus-visible:bg-[var(--purple-08)] focus-visible:outline-none ${
                        index === slashIndex ? "bg-[var(--purple-08)]" : ""
                      }`}
                      onMouseEnter={() => {
                        slashIndexRef.current = index;
                        setSlashIndex(index);
                      }}
                      onClick={() => runSlashCommand(key)}
                    >
                      <Icon aria-hidden className="size-3.5 shrink-0 text-[var(--ink-500)]" />
                      {t(CMD_LABEL_KEYS[key])}
                    </button>
                  );
                })}
              </motion.div>
            ) : null}
          </AnimatePresence>

          <AnimatePresence>
            {toolbar ? (
              <motion.div
                key="doc-selection-toolbar"
                initial={{ opacity: 0, y: 4 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 4 }}
                transition={{ duration: 0.12 }}
                data-testid="doc-selection-toolbar"
                className="fixed z-[45] flex items-center gap-0.5 rounded-[9px] bg-[var(--ink-900)] p-1"
                style={{ left: toolbar.x, top: toolbar.y, boxShadow: "var(--shadow-popover)" }}
              >
                {TOOLBAR_COMMAND_KEYS.map((key, index) => {
                  const Icon = CMD_ICONS[key];
                  return (
                    <span key={key} className="flex items-center">
                      {index === 2 || index === 6 ? (
                        <span aria-hidden className="mx-1 h-3.5 w-px bg-[var(--surface-inset)]/20" />
                      ) : null}
                      <button
                        type="button"
                        data-testid={`doc-toolbar-${key}`}
                        aria-label={t(CMD_LABEL_KEYS[key])}
                        aria-pressed={
                          key === "bold" ? toolbar.bold : key === "italic" ? toolbar.italic : undefined
                        }
                        className={TOOLBAR_CLASS}
                        onClick={() => runToolbarCommand(key)}
                      >
                        <Icon aria-hidden className="size-3.5" />
                      </button>
                    </span>
                  );
                })}
              </motion.div>
            ) : null}
          </AnimatePresence>

          <AnimatePresence>
            {uploadPercent !== null ? (
              <motion.div
                key="doc-upload-chip"
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.15 }}
                data-testid="doc-upload-chip"
                className="mt-3 inline-flex items-center gap-2 rounded-lg border border-dashed border-[var(--border-strong)] bg-[var(--surface-white)] px-3 py-2 text-[12px] text-[var(--ink-500)]"
              >
                <ImageIcon aria-hidden className="size-3.5" />
                {t("uploadProgress", { percent: uploadPercent })}
              </motion.div>
            ) : null}
          </AnimatePresence>

          <div className="mt-10 border-t border-[var(--border-default)] pt-5">
            <div className="mb-3 flex items-center justify-between gap-3">
              {childDocuments.length > 0 ? (
                <h2 className="text-[13px] font-bold text-[var(--ink-900)]">{t("childrenTitle")}</h2>
              ) : (
                <span />
              )}
              {canEdit ? (
                <Button
                  variant="outline"
                  size="sm"
                  data-testid="doc-add-child"
                  disabled={creatingChild}
                  className="gap-1.5"
                  onClick={() => void createChild()}
                >
                  <Plus aria-hidden className="size-3.5" />
                  {t("addChildPage")}
                </Button>
              ) : null}
            </div>
            {childDocuments.length > 0 ? (
              <div className="divide-y divide-[var(--border-subtle)] overflow-hidden rounded-[var(--radius-8)] border border-[var(--border-subtle)]">
                {childDocuments.map((child) => (
                  <Link
                    key={child.id}
                    href={docHref(child.id)}
                    data-testid={`doc-child-row-${child.id}`}
                    className="flex items-center gap-2.5 bg-[var(--surface-white)] px-3 py-2.5 text-[13px] no-underline transition-colors hover:bg-[var(--surface-subtle)]"
                  >
                    <FileText aria-hidden className="size-3.5 shrink-0 text-[var(--ink-400)]" />
                    <span className="min-w-0 flex-1 truncate font-semibold text-[var(--ink-900)]">
                      {displayDocTitle(child, untitled)}
                    </span>
                    <span className="shrink-0 text-[11.5px] text-[var(--ink-400)]">
                      {t("updatedCaption", { time: dayjs(child.updatedAt).fromNow() })}
                    </span>
                  </Link>
                ))}
              </div>
            ) : null}
          </div>
        </article>
      </div>

      <AnimatePresence>
        {tableActive && canEdit && editor ? (
          <motion.div
            key="doc-table-toolbar-dock"
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 8 }}
            transition={{ duration: 0.14 }}
            className="pointer-events-none sticky bottom-0 z-[44] flex shrink-0 justify-center px-4 pb-6"
          >
            <div
              data-testid="doc-table-toolbar"
              className="pointer-events-auto flex items-center gap-0.5 rounded-[10px] bg-[var(--ink-900)] p-1 shadow-[var(--shadow-popover)]"
            >
            <TableIcon aria-hidden className="mx-1.5 size-3.5 text-[var(--surface-inset)]/70" />
            {(
              [
                ["addRowBefore", ArrowUp, "tableAddRowBefore"],
                ["addRowAfter", ArrowDown, "tableAddRowAfter"],
                ["addColumnBefore", ArrowLeft, "tableAddColumnBefore"],
                ["addColumnAfter", ArrowRight, "tableAddColumnAfter"],
              ] as const satisfies ReadonlyArray<
                [TableCommandKey, ComponentType<{ className?: string }>, string]
              >
            ).map(([command, Icon, labelKey]) => (
              <button
                key={command}
                type="button"
                data-testid={`doc-table-${command}`}
                aria-label={t(labelKey)}
                title={t(labelKey)}
                className={TOOLBAR_CLASS}
                onClick={() => runTableCommand(editor, command)}
              >
                <Icon aria-hidden className="size-3.5" />
              </button>
            ))}
            <span aria-hidden className="mx-1 h-4 w-px bg-[var(--surface-inset)]/20" />
            <DropdownMenu>
              <DropdownMenuTrigger asChild>
                <button
                  type="button"
                  data-testid="doc-table-more"
                  aria-label={t("tableMore")}
                  title={t("tableMore")}
                  className={TOOLBAR_CLASS}
                >
                  <MoreHorizontal aria-hidden className="size-4" />
                </button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end" className="w-48">
                <DropdownMenuItem
                  data-testid="doc-table-toggle-header"
                  onSelect={() => runTableCommand(editor, "toggleHeader")}
                >
                  <Heading2 aria-hidden className="size-3.5 text-[var(--ink-500)]" />
                  {t("tableToggleHeader")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  data-testid="doc-table-delete-row"
                  onSelect={() => runTableCommand(editor, "deleteRow")}
                >
                  <Minus aria-hidden className="size-3.5 text-[var(--ink-500)]" />
                  {t("tableDeleteRow")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  data-testid="doc-table-delete-column"
                  onSelect={() => runTableCommand(editor, "deleteColumn")}
                >
                  <Minus aria-hidden className="size-3.5 text-[var(--ink-500)]" />
                  {t("tableDeleteColumn")}
                </DropdownMenuItem>
                <DropdownMenuItem
                  data-testid="doc-table-delete"
                  className="text-[var(--error-500)] focus:text-[var(--error-500)]"
                  onSelect={() => runTableCommand(editor, "deleteTable")}
                >
                  <Trash2 aria-hidden className="size-3.5" />
                  {t("tableDelete")}
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>
            </div>
          </motion.div>
        ) : null}
      </AnimatePresence>
      <input
        ref={fileInputRef}
        type="file"
        accept="image/png,image/jpeg,image/gif,image/webp"
        className="hidden"
        data-testid="doc-image-input"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file && editorRef.current && canEdit) {
            void uploadAndInsertImage(editorRef.current, file, imageHooks);
          }
        }}
      />

      <ConfirmModal
        open={deleteOpen}
        title={t("deleteTitle", { title: displayTitle })}
        content={t("deleteConfirm")}
        danger
        loading={deleting}
        okButtonProps={{ "data-testid": "doc-delete-confirm" }}
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleteOpen(false)}
      />
    </div>
  );
}
