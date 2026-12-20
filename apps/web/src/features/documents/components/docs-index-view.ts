import type { Document } from "@open-doing/core/features/documents/service";

/**
 * DocsIndex 的展示状态纯函数：URL 参数 <-> 设置对象、tab / 位置筛选 /
 * 排序 / 分组计算。不依赖 React 与 DOM，组件只做渲染与事件接线。
 */

export type DocsTab = "recent" | "mine" | "shared";
export type DocsGroupMode = "time" | "location" | "none";
export type DocsOrderKey = "lastEdited" | "created" | "name";
export type DocsSortDir = "asc" | "desc";
export type DocsColumnKey = "location" | "lastEdited" | "created";

/** 位置筛选项：`private` / `team` / `project:<projectId>`。 */
export type DocsLocFilter = string;

export const DOCS_TABS: DocsTab[] = ["recent", "mine", "shared"];
export const DOCS_GROUP_MODES: DocsGroupMode[] = ["time", "location", "none"];
export const DOCS_ORDER_KEYS: DocsOrderKey[] = ["lastEdited", "created", "name"];
export const DOCS_COLUMNS: DocsColumnKey[] = ["location", "lastEdited", "created"];
export const DEFAULT_DOCS_COLUMNS: DocsColumnKey[] = ["location", "lastEdited"];

export interface DocsViewSettings {
  group: DocsGroupMode;
  order: DocsOrderKey;
  dir: DocsSortDir;
  cols: DocsColumnKey[];
  loc: DocsLocFilter[];
}

export const DEFAULT_DOCS_SETTINGS: DocsViewSettings = {
  group: "time",
  order: "lastEdited",
  dir: "desc",
  cols: [...DEFAULT_DOCS_COLUMNS],
  loc: [],
};

export function parseDocsTab(raw: string | null): DocsTab {
  return DOCS_TABS.includes(raw as DocsTab) ? (raw as DocsTab) : "recent";
}

/** URL 参数 -> 展示设置；缺省 / 非法值一律回默认（cols 顺序按 canonical 重排）。 */
export function parseDocsSettings(
  get: (name: string) => string | null,
): DocsViewSettings {
  const group = DOCS_GROUP_MODES.includes(get("group") as DocsGroupMode)
    ? (get("group") as DocsGroupMode)
    : DEFAULT_DOCS_SETTINGS.group;
  const order = DOCS_ORDER_KEYS.includes(get("order") as DocsOrderKey)
    ? (get("order") as DocsOrderKey)
    : DEFAULT_DOCS_SETTINGS.order;
  const dir = get("dir") === "asc" ? "asc" : "desc";
  const requested = (get("cols") ?? "").split(",").filter(Boolean);
  const cols = DOCS_COLUMNS.filter((key) =>
    requested.includes(key),
  ) as DocsColumnKey[];
  const loc = (get("loc") ?? "")
    .split(",")
    .filter(
      (key) =>
        key === "private" ||
        key === "team" ||
        (key.startsWith("project:") && key.length > "project:".length),
    );

  return {
    group,
    order,
    dir,
    cols: cols.length > 0 ? cols : [...DEFAULT_DOCS_COLUMNS],
    loc,
  };
}

/** 展示设置 -> URL 参数补丁；默认值删参（URL 保持在最短形态）。 */
export function serializeDocsSettings(
  settings: DocsViewSettings,
): Record<string, string | null> {
  const sameSet =
    settings.cols.length === DEFAULT_DOCS_COLUMNS.length &&
    DEFAULT_DOCS_COLUMNS.every((key) => settings.cols.includes(key));

  return {
    group: settings.group === DEFAULT_DOCS_SETTINGS.group ? null : settings.group,
    order: settings.order === DEFAULT_DOCS_SETTINGS.order ? null : settings.order,
    dir: settings.dir === DEFAULT_DOCS_SETTINGS.dir ? null : settings.dir,
    cols: sameSet ? null : settings.cols.join(","),
    loc: settings.loc.length > 0 ? settings.loc.join(",") : null,
  };
}

export function matchDocsLoc(
  doc: Document,
  loc: readonly DocsLocFilter[],
): boolean {
  if (loc.length === 0) return true;
  return loc.some((key) => {
    if (key === "private") return doc.locationType === "private";
    if (key === "team") return doc.locationType === "team";
    if (key.startsWith("project:")) {
      return (
        doc.locationType === "project" &&
        doc.locationProjectId === key.slice("project:".length)
      );
    }
    return false;
  });
}

/** 展示标题：空标题文档回退到「无标题文档」文案。 */
export function displayDocTitle(
  doc: Document,
  untitledLabel: string,
): string {
  return doc.title.trim() !== "" ? doc.title : untitledLabel;
}

export function sortDocuments(
  documents: Document[],
  settings: Pick<DocsViewSettings, "order" | "dir">,
  untitledLabel: string,
): Document[] {
  const factor = settings.dir === "asc" ? 1 : -1;
  return [...documents].sort((a, b) => {
    if (settings.order === "name") {
      return (
        factor *
        displayDocTitle(a, untitledLabel).localeCompare(
          displayDocTitle(b, untitledLabel),
          "zh",
        )
      );
    }
    const key = settings.order === "created" ? "createdAt" : "updatedAt";
    return factor * (Date.parse(a[key]) - Date.parse(b[key]));
  });
}

export interface DocsGroup {
  key: string;
  label: string | null;
  documents: Document[];
}

export interface DocsGroupLabels {
  private: string;
  team: string;
  project: (name: string) => string;
  today: string;
  earlier: string;
}

/** updatedAt 的上海时区日历日（YYYY-MM-DD），用于「今天 / 更早」分组。 */
function shanghaiDayOf(iso: string): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Shanghai",
  }).format(new Date(iso));
}

export function groupDocuments(
  documents: Document[],
  mode: DocsGroupMode,
  projectNames: ReadonlyMap<string, string>,
  labels: DocsGroupLabels,
  today: string,
): DocsGroup[] {
  if (mode === "none") {
    return [{ key: "all", label: null, documents }];
  }

  if (mode === "location") {
    const projectIds = [
      ...new Set(
        documents
          .filter(
            (doc) => doc.locationType === "project" && doc.locationProjectId,
          )
          .map((doc) => doc.locationProjectId!),
      ),
    ];
    return [
      {
        key: "private",
        label: labels.private,
        documents: documents.filter((doc) => doc.locationType === "private"),
      },
      {
        key: "team",
        label: labels.team,
        documents: documents.filter((doc) => doc.locationType === "team"),
      },
      ...projectIds.map((projectId) => ({
        key: `project:${projectId}`,
        label: labels.project(projectNames.get(projectId) ?? projectId),
        documents: documents.filter(
          (doc) => doc.locationProjectId === projectId,
        ),
      })),
    ].filter((group) => group.documents.length > 0);
  }

  return [
    {
      key: "today",
      label: labels.today,
      documents: documents.filter((doc) => shanghaiDayOf(doc.updatedAt) === today),
    },
    {
      key: "earlier",
      label: labels.earlier,
      documents: documents.filter((doc) => shanghaiDayOf(doc.updatedAt) !== today),
    },
  ].filter((group) => group.documents.length > 0);
}
