"use client";

import dayjs from "dayjs";
import relativeTime from "dayjs/plugin/relativeTime";
import {
  ArrowDown,
  ArrowUp,
  Box,
  Check,
  FileText,
  Filter,
  Lock,
  Plus,
  Search,
  Settings,
  Users,
  X,
} from "lucide-react";
import { useTranslations } from "next-intl";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";

import { SOFT_PANEL_SHELL } from "@/components/ui/card";
import { Panel } from "@/components/ui/Panel";
import { DataTable, type DataTableColumn } from "@/components/ui/DataTable";
import { PageHeader } from "@/components/ui/PageHeader";
import { DialogShell } from "@/components/ui/DialogShell";
import { Button } from "@/components/ui/shadcn/button";
import { Input } from "@/components/ui/shadcn/input";
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from "@/components/ui/shadcn/popover";
import { createDocumentAction, toggleDocumentPinAction } from "@/features/documents/actions";
import { documentHref } from "@open-doing/core/lib/routes";
import type { Document } from "@open-doing/core/features/documents/service";

import {
  DOCS_COLUMNS,
  DOCS_GROUP_MODES,
  DOCS_ORDER_KEYS,
  DOCS_TABS,
  displayDocTitle,
  getDocumentExcerpt,
  groupDocuments,
  matchDocsLoc,
  parseDocsSettings,
  parseDocsTab,
  serializeDocsSettings,
  sortDocuments,
  type DocsColumnKey,
  type DocsGroupMode,
  type DocsOrderKey,
  type DocsTab,
  type DocsViewSettings,
} from "./docs-index-view";

dayjs.extend(relativeTime);

/** DocsIndex 入参（索引页跨空间聚合；space 供后续编辑器 / 弹窗透传）。 */
export interface DocsIndexProps {
  /** 空间内可见根文档（服务端按 tab=recent 全量取回，组件内过滤）。 */
  documents: Document[];
  /** 当前用户置顶的文档（服务端可见性已过滤）。 */
  pinnedDocuments: Document[];
  viewerId: string;
  space: { kind: "team"; teamSlug: string } | { kind: "personal" };
  /** 项目池（location 列 / 筛选项的 id -> 名称）。 */
  projects: { id: string; name: string }[];
  /** 基准日（Asia/Shanghai YYYY-MM-DD），「今天 / 更早」分组用。 */
  today: string;
}

const TAB_LABEL_KEYS: Record<DocsTab, "tabRecent" | "tabMine" | "tabShared"> = {
  recent: "tabRecent",
  mine: "tabMine",
  shared: "tabShared",
};

const GROUP_LABEL_KEYS: Record<DocsGroupMode, "groupByTime" | "groupByLocation" | "groupNone"> = {
  time: "groupByTime",
  location: "groupByLocation",
  none: "groupNone",
};

/** 排序项与表头列共用文案（最近编辑 / 创建时间 / 名称）。 */
const ORDER_LABEL_KEYS: Record<DocsOrderKey, "colLastEdited" | "colCreated" | "colName"> = {
  lastEdited: "colLastEdited",
  created: "colCreated",
  name: "colName",
};

const COLUMN_LABEL_KEYS: Record<DocsColumnKey, "colLocation" | "colLastEdited" | "colCreated"> = {
  location: "colLocation",
  lastEdited: "colLastEdited",
  created: "colCreated",
};

const DOCS_TAB =
  "rounded-lg px-3 py-1.5 text-[13px] transition-colors aria-[pressed=true]:bg-[var(--surface-subtle)] aria-[pressed=true]:font-semibold aria-[pressed=true]:text-[var(--ink-900)] text-[var(--ink-500)] hover:text-[var(--ink-900)]";

const DOCS_CHIP =
  "rounded-full px-2.5 py-1 text-[12px] transition-colors aria-[pressed=true]:bg-[var(--purple-08)] aria-[pressed=true]:font-medium aria-[pressed=true]:text-[var(--purple-600)] text-[var(--ink-500)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-900)]";

const DOCS_ICON_BUTTON =
  "grid size-8 shrink-0 place-items-center rounded-lg border border-[var(--border-default)] transition-colors data-[active=true]:text-[var(--purple-600)] text-[var(--ink-500)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-900)]";

const DOCS_FILTER_OPTION =
  "flex min-h-[34px] w-full items-center gap-2 rounded-[var(--radius-8)] px-2.5 py-1.5 text-left text-[13px] text-[var(--ink-900)] transition-colors hover:bg-accent focus-visible:bg-accent focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40 aria-[pressed=true]:bg-[var(--primary-bg)] aria-[pressed=true]:font-medium aria-[pressed=true]:text-[var(--primary)]";

/** location -> 行首图标（模块级静态映射，避免渲染期取组件）。 */
const LOCATION_ICONS = {
  private: Lock,
  team: Users,
  project: Box,
} as const;

function DocLocationIcon({ doc, className }: { doc: Document; className?: string }) {
  const Icon = LOCATION_ICONS[doc.locationType];
  return <Icon aria-hidden className={className} />;
}

/** 上海时区日历日（YYYY-MM-DD）；创建时间列与「今天 / 更早」分组同口径。 */
function shanghaiDay(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
  }).format(new Date(iso));
}

export function DocsIndex({
  documents,
  pinnedDocuments,
  viewerId,
  projects,
  today,
}: DocsIndexProps) {
  const t = useTranslations("documents");
  const tCommon = useTranslations("common");
  const router = useRouter();
  const searchParams = useSearchParams();
  const spaceRef = searchParams.get("space");
  const docHref = (docId: string) => documentHref(docId, spaceRef);

  const [tab, setTab] = useState<DocsTab>(() => parseDocsTab(searchParams.get("tab")));
  const [q, setQ] = useState(() => searchParams.get("q") ?? "");
  const [settings, setSettings] = useState<DocsViewSettings>(() =>
    parseDocsSettings((name) => searchParams.get(name)),
  );
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [filterOpen, setFilterOpen] = useState(false);
  const [pickOpen, setPickOpen] = useState(false);
  const [picked, setPicked] = useState<string[]>([]);
  // 弹窗内搜索独立于页面搜索（q 同步 URL），关弹窗不残留过滤。
  const [pickQ, setPickQ] = useState("");
  const [creating, setCreating] = useState(false);
  const [pinning, setPinning] = useState(false);

  const untitled = t("noTitle");
  const projectNames = new Map(projects.map((project) => [project.id, project.name]));
  const projectIdsInDocs = [
    ...new Set(
      documents
        .filter((doc) => doc.locationType === "project" && doc.locationProjectId)
        .map((doc) => doc.locationProjectId!),
    ),
  ];

  function syncUrl(patch: Record<string, string | null>) {
    const url = new URL(window.location.href);
    for (const [key, value] of Object.entries(patch)) {
      if (value === null || value === "") {
        url.searchParams.delete(key);
      } else {
        url.searchParams.set(key, value);
      }
    }
    window.history.replaceState(null, "", url);
  }

  function switchTab(next: DocsTab) {
    setTab(next);
    syncUrl({ tab: next === "recent" ? null : next });
  }

  function patchSettings(patch: Partial<DocsViewSettings>) {
    const next = { ...settings, ...patch };
    setSettings(next);
    syncUrl(serializeDocsSettings(next));
  }

  function toggleColumn(key: DocsColumnKey) {
    patchSettings({
      cols: settings.cols.includes(key)
        ? DOCS_COLUMNS.filter((column) => settings.cols.includes(column) && column !== key)
        : DOCS_COLUMNS.filter(
            (column) => settings.cols.includes(column) || column === key,
          ),
    });
  }

  function toggleLocFilter(value: string) {
    patchSettings({
      loc: settings.loc.includes(value)
        ? settings.loc.filter((entry) => entry !== value)
        : [...settings.loc, value],
    });
  }

  async function handleCreate() {
    if (creating) return;
    setCreating(true);
    try {
      const result = await createDocumentAction({ space: { kind: "personal" } });
      if (!result.ok) {
        toast.error(result.errors.form ?? t("createFailed"));
        return;
      }
      router.push(docHref(result.data.id));
    } catch {
      toast.error(tCommon("networkError"));
    } finally {
      setCreating(false);
    }
  }

  async function handleUnpin(documentId: string) {
    try {
      const result = await toggleDocumentPinAction(documentId);
      if (!result.ok) {
        toast.error(result.errors.form ?? t("pinFailed"));
        return;
      }
      toast.success(t("unpinnedToast"));
      router.refresh();
    } catch {
      toast.error(tCommon("networkError"));
    }
  }

  function openPickDialog() {
    setPicked(pinnedDocuments.map((doc) => doc.id));
    setPickQ("");
    setPickOpen(true);
  }

  async function handlePinConfirm() {
    if (!pickOpen || pinning) return;
    setPinning(true);
    try {
      const pinnedIds = new Set(pinnedDocuments.map((doc) => doc.id));
      const wanted = new Set(picked);
      let added = 0;
      let removed = 0;
      for (const doc of documents) {
        if (doc.parentId !== null) continue;
        const wasPinned = pinnedIds.has(doc.id);
        if (wasPinned === wanted.has(doc.id)) continue;
        const result = await toggleDocumentPinAction(doc.id);
        if (!result.ok) {
          toast.error(result.errors.form ?? t("pinFailed"));
          return;
        }
        if (wasPinned) removed += 1;
        else added += 1;
      }
      setPickOpen(false);
      // 只做了取消时提示取消文案；混合与纯新增都算「已置顶」。
      toast.success(added === 0 && removed > 0 ? t("unpinnedToast") : t("pinnedToast"));
      router.refresh();
    } catch {
      toast.error(tCommon("networkError"));
    } finally {
      setPinning(false);
    }
  }

  const qLower = q.trim().toLowerCase();
  const inTab = documents
    .filter((doc) => doc.parentId === null)
    .filter((doc) =>
      tab === "recent"
        ? true
        : tab === "mine"
          ? doc.createdById === viewerId
          : doc.createdById !== viewerId,
    )
    .filter((doc) => matchDocsLoc(doc, settings.loc))
    .filter(
      (doc) =>
        qLower === "" ||
        displayDocTitle(doc, untitled).toLowerCase().includes(qLower),
    );
  const ordered = sortDocuments(inTab, settings, untitled);
  const groups = groupDocuments(
    ordered,
    settings.group,
    projectNames,
    {
      private: t("locationPrivate"),
      team: t("locationTeam"),
      project: (name: string) => t("groupLocationProject", { name }),
      today: t("groupToday"),
      earlier: t("groupEarlier"),
    },
    today,
  );

  const locationLabel = (doc: Document): string =>
    doc.locationType === "project"
      ? doc.locationProjectId
        ? (projectNames.get(doc.locationProjectId) ?? doc.locationProjectId)
        : ""
      : doc.locationType === "team"
        ? t("locationTeam")
        : t("locationPrivate");

  const columns: DataTableColumn<Document>[] = [
    {
      id: "name",
      header: () => <span data-testid="docs-col-header-name">{t("colName")}</span>,
      cell: ({ row }) => {
        const doc = row.original;
        return (
          <Link
            href={docHref(doc.id)}
            className="group flex min-w-0 items-center gap-2 no-underline"
          >
            <DocLocationIcon
              doc={doc}
              className="size-[15px] shrink-0 text-[var(--ink-400)]"
            />
            <span className="truncate font-medium text-[var(--ink-900)] transition-colors group-hover:text-[var(--primary)]">
              {displayDocTitle(doc, untitled)}
            </span>
          </Link>
        );
      },
    },
    ...(settings.cols.includes("location")
      ? [
          {
            id: "location",
            header: () => (
              <span data-testid="docs-col-header-location">{t("colLocation")}</span>
            ),
            meta: { width: 170 },
            cell: ({ row }: { row: { original: Document } }) => (
              <div className="flex min-w-0 items-center gap-1.5 text-[var(--ink-700)]">
                <DocLocationIcon
                  doc={row.original}
                  className="size-3.5 shrink-0 text-[var(--ink-400)]"
                />
                <span className="truncate">{locationLabel(row.original)}</span>
              </div>
            ),
          } satisfies DataTableColumn<Document>,
        ]
      : []),
    ...(settings.cols.includes("lastEdited")
      ? [
          {
            id: "lastEdited",
            header: () => (
              <span data-testid="docs-col-header-lastEdited">{t("colLastEdited")}</span>
            ),
            meta: { width: 150 },
            cell: ({ row }: { row: { original: Document } }) => (
              <span className="whitespace-nowrap text-[var(--ink-500)]">
                {t("editedCaption", { time: dayjs(row.original.updatedAt).fromNow() })}
              </span>
            ),
          } satisfies DataTableColumn<Document>,
        ]
      : []),
    ...(settings.cols.includes("created")
      ? [
          {
            id: "created",
            header: () => (
              <span data-testid="docs-col-header-created">{t("colCreated")}</span>
            ),
            meta: { width: 130 },
            cell: ({ row }: { row: { original: Document } }) => (
              <span className="whitespace-nowrap text-[var(--ink-500)]">
                {t("createdCaption", { time: shanghaiDay(row.original.createdAt) })}
              </span>
            ),
          } satisfies DataTableColumn<Document>,
        ]
      : []),
  ];

  const pickQLower = pickQ.trim().toLowerCase();
  const pickableDocuments = documents
    .filter((doc) => doc.parentId === null)
    .filter(
      (doc) =>
        pickQLower === "" ||
        displayDocTitle(doc, untitled).toLowerCase().includes(pickQLower),
    );

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        title={t("indexTitle")}
        actions={
          <Button data-testid="docs-new-button" disabled={creating} onClick={() => void handleCreate()}>
            <Plus aria-hidden className="size-4" />
            {t("newDocument")}
          </Button>
        }
      />

      <section aria-label={t("pinnedTitle")}>
        {pinnedDocuments.length === 0 ? (
          <div
            data-testid="docs-pin-empty"
            className="flex flex-col items-center justify-center rounded-xl border border-dashed border-[var(--border-default)] px-6 py-9 text-center"
          >
            <FileText aria-hidden className="mb-2.5 size-5 text-[var(--ink-400)]" />
            <div className="mb-1 text-[14px] font-bold text-[var(--ink-900)]">
              {t("pinnedTitle")}
            </div>
            <div className="mb-3.5 text-[12.5px] text-[var(--ink-500)]">
              {t("pinnedEmptyHint")}
            </div>
            <Button
              variant="ghost"
              size="sm"
              data-testid="docs-pin-choose"
              onClick={openPickDialog}
            >
              {t("chooseDocuments")}
            </Button>
          </div>
        ) : (
          <>
            <div className="mb-2 flex items-center justify-between">
              <h2 className="text-[13px] font-semibold text-[var(--ink-900)]">
                {t("pinnedTitle")}
              </h2>
              <Button
                variant="ghost"
                size="sm"
                data-testid="docs-pin-choose"
                onClick={openPickDialog}
              >
                {t("chooseDocuments")}
              </Button>
            </div>
            <div className="grid grid-cols-[repeat(auto-fill,minmax(240px,1fr))] gap-3">
              {pinnedDocuments.map((doc) => {
                const title = displayDocTitle(doc, untitled);
                const excerpt = getDocumentExcerpt(doc.content, { title: doc.title });
                return (
                  <div
                    key={doc.id}
                    data-testid={`docs-pin-card-${doc.id}`}
                    className={`${SOFT_PANEL_SHELL} group relative flex h-full min-h-[148px] flex-col gap-2 p-4 transition-[border-color] duration-200 ease-out hover:border-[var(--border-strong)] focus-within:border-[var(--purple-300)]`}
                  >
                    <div className="flex min-w-0 items-center gap-1.5 pr-8 text-[12px] leading-[18px] text-[var(--ink-500)]">
                      <DocLocationIcon
                        doc={doc}
                        className="size-3.5 shrink-0 text-[var(--ink-400)]"
                      />
                      <span className="truncate">{locationLabel(doc)}</span>
                    </div>
                    <Link
                      href={docHref(doc.id)}
                      className="line-clamp-2 text-[15px] font-semibold leading-[1.45] text-[var(--ink-900)] no-underline transition-colors after:absolute after:inset-0 after:rounded-[var(--radius-card)] after:content-[''] hover:text-[var(--purple-600)] hover:underline focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40"
                    >
                      {title}
                    </Link>
                    {excerpt ? (
                      <p
                        data-testid={`docs-pin-excerpt-${doc.id}`}
                        className="m-0 line-clamp-2 text-[13px] leading-[1.65] text-[var(--ink-500)]"
                      >
                        {excerpt}
                      </p>
                    ) : null}
                    <div className="mt-auto pt-0.5 text-[12px] leading-[18px] text-[var(--ink-400)]">
                      {t("updatedCaption", { time: dayjs(doc.updatedAt).fromNow() })}
                    </div>
                    <button
                      type="button"
                      data-testid={`docs-pin-remove-${doc.id}`}
                      aria-label={t("unpinAria")}
                      title={t("unpinAria")}
                      className="absolute right-2 top-2 z-10 grid size-8 place-items-center rounded-lg text-[var(--ink-400)] opacity-0 transition-[background-color,color,opacity] duration-150 hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-900)] focus-visible:opacity-100 focus-visible:outline-none focus-visible:ring-[3px] focus-visible:ring-ring/40 group-hover:opacity-100 group-focus-within:opacity-100"
                      onClick={(event) => {
                        event.stopPropagation();
                        void handleUnpin(doc.id);
                      }}
                    >
                      <X aria-hidden className="size-4" />
                    </button>
                  </div>
                );
              })}
            </div>
          </>
        )}
      </section>

      <Panel className="overflow-hidden p-0">
        <div className="flex flex-wrap items-center gap-2 border-b border-[var(--border-subtle)] px-3 py-3">
        <div className="flex flex-wrap items-center gap-1">
          {DOCS_TABS.map((key) => (
            <button
              key={key}
              type="button"
              data-testid={`docs-tab-${key}`}
              aria-pressed={tab === key}
              className={DOCS_TAB}
              onClick={() => switchTab(key)}
            >
              {t(TAB_LABEL_KEYS[key])}
            </button>
          ))}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2">
          <div className="relative">
            <Search
              aria-hidden
              className="pointer-events-none absolute left-2.5 top-1/2 size-3.5 -translate-y-1/2 text-[var(--ink-400)]"
            />
            <Input
              data-testid="docs-search"
              value={q}
              placeholder={t("searchPlaceholder")}
              onChange={(event) => {
                setQ(event.target.value);
                syncUrl({ q: event.target.value || null });
              }}
              className="h-8 w-48 pl-8"
            />
          </div>
          <Popover
            open={filterOpen}
            onOpenChange={(open) => {
              setFilterOpen(open);
              if (open) setSettingsOpen(false);
            }}
          >
            <PopoverTrigger asChild>
              <button
                type="button"
                data-testid="docs-filter-trigger"
                data-active={settings.loc.length > 0 ? "true" : "false"}
                aria-label={t("filterAria")}
                title={t("filterAria")}
                className={DOCS_ICON_BUTTON}
              >
                <Filter aria-hidden className="size-[15px]" />
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-56 p-3">
              <div className="px-2.5 pt-1 pb-1 text-[12px] font-medium text-[color:var(--color-text-muted)]">
                {t("filterAria")}
              </div>
              <div className="flex flex-col">
                <button
                  type="button"
                  data-testid="docs-filter-option-private"
                  aria-pressed={settings.loc.includes("private")}
                  className={DOCS_FILTER_OPTION}
                  onClick={() => toggleLocFilter("private")}
                >
                  <Lock aria-hidden className="size-3.5 shrink-0 text-[var(--ink-400)]" />
                  <span className="flex-1 text-left">{t("locationPrivate")}</span>
                  {settings.loc.includes("private") ? (
                    <Check aria-hidden className="size-3.5 text-[var(--primary)]" />
                  ) : null}
                </button>
                <button
                  type="button"
                  data-testid="docs-filter-option-team"
                  aria-pressed={settings.loc.includes("team")}
                  className={DOCS_FILTER_OPTION}
                  onClick={() => toggleLocFilter("team")}
                >
                  <Users aria-hidden className="size-3.5 shrink-0 text-[var(--ink-400)]" />
                  <span className="flex-1 text-left">{t("locationTeam")}</span>
                  {settings.loc.includes("team") ? (
                    <Check aria-hidden className="size-3.5 text-[var(--primary)]" />
                  ) : null}
                </button>
                {projectIdsInDocs.map((projectId) => {
                  const value = `project:${projectId}`;
                  const on = settings.loc.includes(value);
                  return (
                    <button
                      key={projectId}
                      type="button"
                      data-testid={`docs-filter-option-project-${projectId}`}
                      aria-pressed={on}
                      className={DOCS_FILTER_OPTION}
                      onClick={() => toggleLocFilter(value)}
                    >
                      <Box aria-hidden className="size-3.5 shrink-0 text-[var(--ink-400)]" />
                      <span className="flex-1 text-left">
                        {t("groupLocationProject", {
                          name: projectNames.get(projectId) ?? projectId,
                        })}
                      </span>
                      {on ? (
                        <Check aria-hidden className="size-3.5 text-[var(--primary)]" />
                      ) : null}
                    </button>
                  );
                })}
              </div>
              {settings.loc.length > 0 ? (
                <Button
                  variant="ghost"
                  size="sm"
                  data-testid="docs-filter-clear"
                  className="mt-2 w-full"
                  onClick={() => patchSettings({ loc: [] })}
                >
                  {t("clearFilters")}
                </Button>
              ) : null}
            </PopoverContent>
          </Popover>
          <Popover
            open={settingsOpen}
            onOpenChange={(open) => {
              setSettingsOpen(open);
              if (open) setFilterOpen(false);
            }}
          >
            <PopoverTrigger asChild>
              <button
                type="button"
                data-testid="docs-settings-trigger"
                aria-label={t("settingsAria")}
                title={t("settingsAria")}
                className={DOCS_ICON_BUTTON}
              >
                <Settings aria-hidden className="size-[15px]" />
              </button>
            </PopoverTrigger>
            <PopoverContent align="end" className="w-72 p-4">
              <div className="flex flex-col gap-3">
                <div>
                  <div className="mb-1.5 text-[12.5px] font-semibold text-[var(--ink-900)]">
                    {t("settingsGroup")}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {DOCS_GROUP_MODES.map((mode) => (
                      <button
                        key={mode}
                        type="button"
                        data-testid={`docs-group-${mode}`}
                        aria-pressed={settings.group === mode}
                        className={DOCS_CHIP}
                        onClick={() => patchSettings({ group: mode })}
                      >
                        {t(GROUP_LABEL_KEYS[mode])}
                      </button>
                    ))}
                  </div>
                </div>
                <div>
                  <div className="mb-1.5 text-[12.5px] font-semibold text-[var(--ink-900)]">
                    {t("settingsOrder")}
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      data-testid="docs-dir-toggle"
                      aria-label={t("orderDirectionAria")}
                      title={t("orderDirectionAria")}
                      className="grid size-7 place-items-center rounded-lg text-[var(--ink-500)] transition-colors hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-900)]"
                      onClick={() =>
                        patchSettings({ dir: settings.dir === "desc" ? "asc" : "desc" })
                      }
                    >
                      {settings.dir === "asc" ? (
                        <ArrowUp aria-hidden className="size-3.5" />
                      ) : (
                        <ArrowDown aria-hidden className="size-3.5" />
                      )}
                    </button>
                    {DOCS_ORDER_KEYS.map((key) => (
                      <button
                        key={key}
                        type="button"
                        data-testid={`docs-order-${key}`}
                        aria-pressed={settings.order === key}
                        className={DOCS_CHIP}
                        onClick={() => patchSettings({ order: key })}
                      >
                        {t(ORDER_LABEL_KEYS[key])}
                      </button>
                    ))}
                  </div>
                </div>
                <div className="border-t border-[var(--border-default)] pt-3">
                  <div className="mb-1.5 text-[12.5px] font-semibold text-[var(--ink-900)]">
                    {t("settingsColumns")}
                  </div>
                  <div className="flex flex-wrap gap-1.5">
                    {DOCS_COLUMNS.map((key) => (
                      <button
                        key={key}
                        type="button"
                        data-testid={`docs-col-${key}`}
                        aria-pressed={settings.cols.includes(key)}
                        className={DOCS_CHIP}
                        onClick={() => toggleColumn(key)}
                      >
                        {t(COLUMN_LABEL_KEYS[key])}
                      </button>
                    ))}
                  </div>
                </div>
              </div>
            </PopoverContent>
          </Popover>
        </div>
        </div>

        <DataTable
        columns={columns}
        data={ordered}
        getRowId={(doc) => doc.id}
        getRowTestId={(doc) => `docs-row-${doc.id}`}
        groups={groups.map((group) => ({
          key: group.key,
          label: group.label ? (
            <>
              {group.label}{" "}
              <span className="font-normal text-[var(--ink-400)]">
                {group.documents.length}
              </span>
            </>
          ) : null,
          rows: group.documents,
          testId: "docs-group-row",
        }))}
        onRowClick={(doc) => router.push(docHref(doc.id))}
        empty={{
          title: t("emptyState"),
          mode: "row",
          rowTestId: "docs-empty",
        }}
        pagerLabels={{
          prev: tCommon("prevPage"),
          next: tCommon("nextPage"),
          selectAll: tCommon("selectAll"),
          pagination: tCommon("pagination"),
        }}
        testIdPrefix="docs"
        tableTestId="docs-table"
        caption={t("indexTitle")}
        minWidth={760}
        stickyHeader={false}
        surface="bare"
        />
      </Panel>

      <DialogShell
        open={pickOpen}
        onOpenChange={setPickOpen}
        size="form"
        title={t("chooseDocuments")}
        footer={
          <>
            <Button
              variant="outline"
              disabled={pinning}
              onClick={() => setPickOpen(false)}
            >
              {tCommon("cancel")}
            </Button>
            <Button
              data-testid="docs-pick-confirm"
              disabled={pinning}
              onClick={() => void handlePinConfirm()}
            >
              {t("pickConfirm")}
            </Button>
          </>
        }
      >
        <Input
          data-testid="docs-pick-search"
          value={pickQ}
          placeholder={t("searchPlaceholder")}
          onChange={(event) => setPickQ(event.target.value)}
        />
        <div className="flex max-h-72 flex-col overflow-y-auto">
          {pickableDocuments.map((doc) => {
            const on = picked.includes(doc.id);
            return (
              <button
                key={doc.id}
                type="button"
                role="checkbox"
                aria-checked={on}
                data-testid={`docs-pick-option-${doc.id}`}
                className="flex items-center gap-2.5 rounded-lg px-2 py-2 text-left text-[13px] text-[var(--ink-900)] transition-colors hover:bg-[var(--surface-subtle)]"
                onClick={() =>
                  setPicked((current) =>
                    current.includes(doc.id)
                      ? current.filter((id) => id !== doc.id)
                      : [...current, doc.id],
                  )
                }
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
                <FileText aria-hidden className="size-3.5 shrink-0 text-[var(--ink-400)]" />
                <span className="truncate">{displayDocTitle(doc, untitled)}</span>
              </button>
            );
          })}
        </div>
      </DialogShell>
    </div>
  );
}
