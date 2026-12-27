"use client";

import { FolderIcon, PencilIcon, PlusIcon, SearchIcon, SquareCheckIcon, Tag as TagIcon, Trash2Icon } from "lucide-react";
import { useTranslations } from "next-intl";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";

import type { TagType, TagWithUsage } from "@open-doing/types";

import { SOFT_PANEL_SHELL } from "@/components/ui/card";
import { ConfirmModal } from "@/components/ui/ConfirmModal";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { SegmentedControl } from "@/components/ui/SegmentedControl";
import { Button } from "@/components/ui/shadcn/button";
import { Input } from "@/components/ui/shadcn/input";
import { cn } from "@/lib/utils";

import { deleteTagAction, deleteTagsAction } from "../actions";
import { TagFormDialog } from "./TagFormDialog";
import { tagColorStyle } from "./tag-colors";
import type { TagSpace } from "./TagFormDialog";

type TabFilter = "all" | TagType;

/** 标签首列：色块 + 标签名，让标签对象本身成为表格视觉锚点。 */
function TagNameCell({ tag }: { tag: TagWithUsage }) {
  const colorStyle = tagColorStyle(tag.color);

  return (
    <span className="flex min-w-0 items-center gap-2.5">
      <span
        className="grid size-9 shrink-0 place-items-center rounded-[11px]"
        style={{ color: colorStyle.color, backgroundColor: colorStyle.backgroundColor }}
      >
        <TagIcon className="size-[17px]" aria-hidden />
      </span>
      <span className="truncate text-[14px] font-semibold text-[var(--ink-900)]">
        {tag.name}
      </span>
    </span>
  );
}

/** 类型列：图标 + 文本，不再使用与标签 pill 竞争的描边徽章。 */
function TagTypeCell({ tag, label }: { tag: TagWithUsage; label: string }) {
  return (
    <span className="inline-flex items-center gap-1.5 whitespace-nowrap text-[13px] text-[var(--ink-500)]">
      {tag.type === "project" ? (
        <FolderIcon className="size-3.5 text-[var(--ink-400)]" aria-hidden />
      ) : (
        <SquareCheckIcon className="size-3.5 text-[var(--ink-400)]" aria-hidden />
      )}
      {label}
    </span>
  );
}

/** TagsModuleView 入参：RSC 注入标签池 + 管理权限。 */
export interface TagsModuleViewProps {
  space: TagSpace;
  initialTags: TagWithUsage[];
  canManage: boolean;
}

/**
 * 标签模块视图（原型「标签管理」页）：
 * tabs（全部 / 项目标签 / 任务标签，计数恒为全池口径）+ 搜索（名称或描述）
 * + 表格（标签身份 / 类型文本 / 描述 / 关联数量 / 最近更新 / 操作）。
 * 管理动作仅 canManage 渲染；删除走动态确认（使用数明示）。
 */
export function TagsModuleView({ space, initialTags, canManage }: TagsModuleViewProps) {
  const t = useTranslations("labels");
  const tTags = useTranslations("tags");
  const tCommon = useTranslations("common");
  const router = useRouter();

  const [syncedTags, setSyncedTags] = useState(initialTags);
  const [tags, setTags] = useState(initialTags);
  if (initialTags !== syncedTags) {
    setSyncedTags(initialTags);
    setTags(initialTags);
  }

  const [tab, setTab] = useState<TabFilter>("all");
  const [filter, setFilter] = useState("");
  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<TagWithUsage | null>(null);
  const [pendingDelete, setPendingDelete] = useState<TagWithUsage | null>(null);
  const [deleting, setDeleting] = useState(false);

  const counts = useMemo(
    () => ({
      all: tags.length,
      project: tags.filter((tag) => tag.type === "project").length,
      task: tags.filter((tag) => tag.type === "task").length,
    }),
    [tags],
  );

  const visibleTags = useMemo(() => {
    const keyword = filter.trim().toLowerCase();
    const byTab = tab === "all" ? tags : tags.filter((tag) => tag.type === tab);
    if (!keyword) return byTab;
    return byTab.filter(
      (tag) =>
        tag.name.toLowerCase().includes(keyword) ||
        (tag.description ?? "").toLowerCase().includes(keyword),
    );
  }, [tags, tab, filter]);

  const TABS: { key: TabFilter; label: string; count: number }[] = [
    { key: "all", label: t("tabAll"), count: counts.all },
    { key: "project", label: t("tabProject"), count: counts.project },
    { key: "task", label: t("tabTask"), count: counts.task },
  ];

  async function onDelete(): Promise<void> {
    if (!pendingDelete || deleting) return;
    setDeleting(true);
    try {
      const result = await deleteTagAction({
        ...(space.kind === "team" ? { teamId: space.teamId } : {}),
        tagId: pendingDelete.id,
      });
      if (!result.ok) {
        toast.error(result.errors.form ?? tTags("tagNotFound"));
        return;
      }
      setTags((prev) => prev.filter((tag) => tag.id !== pendingDelete.id));
      setPendingDelete(null);
      toast.success(tTags("tagDeleted"));
      router.refresh();
    } finally {
      setDeleting(false);
    }
  }

  async function deleteBatch(ids: string[]): Promise<void> {
    if (!canManage) return;

    let result: Awaited<ReturnType<typeof deleteTagsAction>>;
    try {
      result = await deleteTagsAction({
        ids,
        ...(space.kind === "team" ? { teamId: space.teamId } : {}),
      });
    } catch {
      toast.error(tCommon("networkError"));
      throw new Error("Batch tag delete request failed");
    }

    if (!result.ok) {
      toast.error(result.errors.form ?? tTags("tagNotFound"));
      throw new Error("Batch tag delete rejected");
    }

    const deleted = new Set(ids);
    setTags((current) => current.filter((tag) => !deleted.has(tag.id)));
    toast.success(t("batchDeleted", { count: result.data.count }));
    router.refresh();
  }

  const columns: DataTableColumn<TagWithUsage>[] = [
    {
      id: "preview",
      header: t("colPreview"),
      meta: { width: 220 },
      cell: ({ row: { original: tag } }) => <TagNameCell tag={tag} />,
    },
    {
      accessorKey: "type",
      header: t("colType"),
      meta: { width: 132 },
      cell: ({ row: { original: tag } }) => (
        <TagTypeCell
          tag={tag}
          label={tag.type === "project" ? t("typeProject") : t("typeTask")}
        />
      ),
    },
    {
      accessorKey: "description",
      header: t("colDescription"),
      cell: ({ row: { original: tag } }) =>
        tag.description ? (
          <span className="block truncate text-[var(--muted-foreground)]">
            {tag.description}
          </span>
        ) : (
          <span className="text-[var(--ink-400)]">—</span>
        ),
    },
    {
      id: "usage",
      header: t("colRelated"),
      meta: { width: 150 },
      cell: ({ row: { original: tag } }) => (
        <span className="inline-flex items-baseline gap-1 whitespace-nowrap">
          <strong
            className={cn(
              "text-[14px] tabular-nums",
              tag.usageCount === 0
                ? "font-semibold text-[var(--ink-400)]"
                : "font-bold text-[var(--ink-900)]",
            )}
          >
            {tag.usageCount}
          </strong>
          <span className="text-[12px] text-[var(--ink-500)]">
            {tag.type === "project"
              ? t("relatedProjectUnit", { count: tag.usageCount })
              : t("relatedTaskUnit", { count: tag.usageCount })}
          </span>
        </span>
      ),
    },
    {
      accessorKey: "updatedAt",
      header: t("colUpdated"),
      meta: { width: 120 },
      cell: ({ row: { original: tag } }) => (
        <span className="whitespace-nowrap tabular-nums text-[var(--muted-foreground)]">
          {tag.updatedAt.slice(0, 10)}
        </span>
      ),
    },
    {
      id: "actions",
      header: t("colOps"),
      meta: { width: 96, align: "right" },
      cell: ({ row: { original: tag } }) =>
        canManage ? (
          <span className="flex items-center justify-end gap-0.5">
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={tTags("editTag")}
              className="text-[var(--ink-400)] hover:text-[var(--ink-900)]"
              onClick={() => {
                setEditing(tag);
                setFormOpen(true);
              }}
              data-testid={`tags-edit-${tag.id}`}
            >
              <PencilIcon className="size-3.5" aria-hidden />
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              aria-label={tTags("deleteTag")}
              className="text-[var(--ink-400)] hover:text-[var(--error)]"
              onClick={() => setPendingDelete(tag)}
              data-testid={`tags-delete-${tag.id}`}
            >
              <Trash2Icon className="size-3.5" aria-hidden />
            </Button>
          </span>
        ) : (
          <span className="text-[var(--ink-400)]">—</span>
        ),
    },
  ];

  return (
    <div data-testid="tags-module-page">
      <section className={cn(SOFT_PANEL_SHELL, "overflow-hidden")}>
        <div className="flex flex-wrap items-center gap-3 border-b border-[var(--border-subtle)] px-4 py-3">
          <SegmentedControl
            semantics="tab"
            ariaLabel={t("title")}
            value={tab}
            onValueChange={(value) => setTab(value as TabFilter)}
            options={TABS.map(({ key, label, count }) => ({
              value: key,
              testId: `tags-tab-${key}`,
              label: (
                <span className="flex items-center gap-1.5">
                  {label}
                  <span
                    className={cn(
                      "rounded-full px-1.5 text-[11px] font-semibold leading-[18px] tabular-nums",
                      tab === key
                        ? "bg-[var(--purple-08)] text-[var(--purple-600)]"
                        : "bg-[var(--surface-inset)] text-[var(--ink-500)]",
                    )}
                  >
                    {count}
                  </span>
                </span>
              ),
            }))}
          />
          <div className="relative ml-auto min-w-[220px]">
            <SearchIcon
              aria-hidden
              className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[var(--ink-400)]"
            />
            <Input
              value={filter}
              onChange={(e) => setFilter(e.target.value)}
              placeholder={t("searchPlaceholder")}
              className="pl-8"
              data-testid="tags-search-input"
            />
          </div>
          {canManage ? (
            <Button
              type="button"
              onClick={() => {
                setEditing(null);
                setFormOpen(true);
              }}
              data-testid="tags-new-button"
            >
              <PlusIcon className="size-4" aria-hidden />
              {t("newTag")}
            </Button>
          ) : null}
        </div>

        <DataTable
          columns={columns}
          data={visibleTags}
          getRowId={(tag) => tag.id}
          selectionResetKey={`${tab}:${filter}`}
          minWidth={820}
          stickyHeader={false}
          surface="bare"
          empty={{
            title: tags.length === 0 ? tTags("emptyPool") : tTags("noSearchResult"),
            mode: "row",
          }}
          batch={
            canManage
              ? {
                  actions: [
                    {
                      kind: "button",
                      key: "delete",
                      label: tCommon("delete"),
                      tone: "danger",
                      confirm: {
                        title: t("batchDeleteConfirmTitle"),
                        description: t("batchDeleteConfirmDescription"),
                        confirmLabel: t("batchDeleteConfirmLabel"),
                      },
                      onSelect: deleteBatch,
                    },
                  ],
                }
              : undefined
          }
          batchUiLabels={
            canManage
              ? {
                  selectedCount: (count) => tCommon("batchSelected", { count }),
                  cancel: tCommon("cancel"),
                }
              : undefined
          }
          pagerLabels={{
            prev: tCommon("prevPage"),
            next: tCommon("nextPage"),
            selectAll: tCommon("selectAll"),
            selectRow: (tag) => tCommon("selectRow", { name: tag.name }),
            pagination: tCommon("pagination"),
          }}
          testIdPrefix="tags"
          tableTestId="tags-table"
          getRowTestId={() => "tags-module-row"}
        />

      </section>

      <TagFormDialog
        open={formOpen}
        onOpenChange={setFormOpen}
        space={space}
        editing={editing}
        onSaved={(tag, mode) => {
          if (mode === "create") {
            setTags((prev) => [...prev, { ...tag, usageCount: 0 }]);
          } else {
            setTags((prev) =>
              prev.map((item) => (item.id === tag.id ? { ...item, ...tag, usageCount: item.usageCount } : item)),
            );
          }
          setEditing(null);
        }}
      />

      <ConfirmModal
        open={pendingDelete !== null}
        title={tTags("deleteTag")}
        content={
          pendingDelete && pendingDelete.usageCount > 0
            ? tTags("deleteTagConfirmUsed", { count: pendingDelete.usageCount })
            : tTags("deleteTagConfirmUnused")
        }
        danger
        loading={deleting}
        okButtonProps={{ "data-testid": "tags-delete-confirm" }}
        onConfirm={onDelete}
        onCancel={() => {
          if (!deleting) setPendingDelete(null);
        }}
      />

    </div>
  );
}
