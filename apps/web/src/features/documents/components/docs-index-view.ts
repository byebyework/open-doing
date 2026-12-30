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

/** 位置筛选项：`private` / `workspace` / `project:<projectId>`。 */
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
        key === "workspace" ||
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
    if (key === "workspace") return doc.locationType === "workspace";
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
  workspace: string;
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
        key: "workspace",
        label: labels.workspace,
        documents: documents.filter((doc) => doc.locationType === "workspace"),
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

export interface DocumentExcerptOptions {
  /** 文档真实标题；若正文首行是同一标题，摘要中去重。 */
  title?: string | null;
  /** 最大字符数（按 Unicode 码点计数），默认 120。 */
  maxLength?: number;
}

const DEFAULT_EXCERPT_LENGTH = 120;

function normalizeExcerptLine(line: string): string {
  return line
    .replace(/\\(.)/g, (match, char: string) =>
      "\\`*_{}[]()#+-.!|>~".includes(char) ? char : match,
    )
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^\s{0,3}#{1,6}\s+/, "")
    .replace(/^\s*>\s?/, "")
    .replace(/^\s*(?:[-*+]|\d+[.)])\s+/, "")
    .replace(/^\s*\[[ xX]\]\s+/, "")
    .replace(/(\*\*|__)(.*?)\1/g, "$2")
    .replace(/~~([^~]+)~~/g, "$1")
    .replace(/`([^`]+)`/g, "$1")
    .replace(/\*([^*\n]+)\*/g, "$1")
    .replace(/_([^_\n]+)_/g, "$1")
    .replace(/\|/g, " ")
    .replace(/<[^>]+>/g, "")
    .replace(/\s+/g, " ")
    .trim();
}

function sameExcerptText(left: string, right: string): boolean {
  const normalize = (value: string) => value.replace(/\s+/g, " ").trim().toLocaleLowerCase();
  return normalize(left) !== "" && normalize(left) === normalize(right);
}

/**
 * 从 Markdown 正文提取适合置顶卡片展示的纯文本摘要：保留链接文字与表格内容，
 * 移除排版标记；空内容 / 仅图片返回 null，由调用方决定不渲染摘要区域。
 */
export function getDocumentExcerpt(
  markdown: string,
  options: DocumentExcerptOptions = {},
): string | null {
  const maxLength = Math.max(1, Math.floor(options.maxLength ?? DEFAULT_EXCERPT_LENGTH));
  const lines = markdown.replace(/\r\n?/g, "\n").split("\n");
  const parts: string[] = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (line === "") continue;
    if (line.startsWith("```") || line.startsWith("~~~")) continue;
    if (/^([-*_])\1{2,}$/.test(line)) continue;
    if (/^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?$/.test(line)) continue;

    const plain = normalizeExcerptLine(line);
    if (plain === "") continue;
    if (parts.length === 0 && options.title && sameExcerptText(plain, options.title)) continue;

    parts.push(plain);
  }

  const text = parts.join(" ");
  if (text === "") return null;

  const chars = Array.from(text);
  if (chars.length <= maxLength) return text;
  return `${chars.slice(0, maxLength).join("").trimEnd()}…`;
}
