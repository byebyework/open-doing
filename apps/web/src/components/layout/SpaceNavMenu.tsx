"use client";

import Link from "next/link";
import { useLinkStatus } from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { useTranslations } from "next-intl";
import type { ComponentType, ReactNode } from "react";

import {
  documentsHref,
  invitesHref,
  isSpacePathname,
  moduleHref,
  momentsHref,
  resolveAmbientSpaceRef,
  type SpaceModule,
} from "@open-doing/core/lib/routes";
import { parseTaskOrigin } from "@/lib/task-origin";

import type { SpaceNavData } from "./SpaceNavData";

/**
 * 导航项基础样式：与原型 `.nav-item` 对齐（8px 12px、8px 圆角、13.5px）。
 * 侧栏收起态（`SidebarShell` 的 `data-collapsed`）下隐藏文字、图标居中。
 */
const NAV_ITEM_BASE =
  "relative flex items-center gap-[10px] rounded-lg px-3 py-2 text-[13px] font-medium no-underline transition-colors group-data-[collapsed]/sidebar:justify-center group-data-[collapsed]/sidebar:px-0";

/** 未选中态：次要文字色，hover 用浅灰表面。 */
const NAV_ITEM_IDLE =
  "text-[var(--ink-700)] hover:bg-[var(--surface-subtle)] hover:text-[var(--ink-900)]";

/** 当前路由态：品牌紫文字 + 8% 紫底（原型 `.nav-item.active`）。 */
const NAV_ITEM_ACTIVE =
  "bg-[var(--purple-08)] font-semibold text-[var(--purple-600)]";

/** 分组标题：与原型 `.nav-group-label` 一致（收起态整体隐藏）。 */
const NAV_GROUP_LABEL =
  "px-3 pb-1 pt-3 text-[11px] font-semibold uppercase tracking-[0.06em] text-[var(--ink-400)] group-data-[collapsed]/sidebar:hidden";

/** 导航项文字：收起态隐藏（图标即全部信息，全称走 title）。 */
const NAV_LABEL_CLASS = "min-w-0 group-data-[collapsed]/sidebar:hidden";

/**
 * 导航项内容包装：消费 `useLinkStatus` 的 pending 态（RSC 取数期间），
 * 整行降透明度——内容区已有 loading 骨架（各模块目录的 loading.tsx），
 * 此信号补充「是这一项被点了」的定位反馈。
 * 固定结构性元素（不改尺寸、不加 spinner），只在 pending 时降透明度，
 * 避免布局位移；prefetch 命中时 pending 被跳过，不会闪。
 */
function NavLinkBody({ children }: { children: ReactNode }) {
  const { pending } = useLinkStatus();

  return (
    <span
      aria-busy={pending || undefined}
      className={`flex min-w-0 flex-1 items-center gap-[10px] transition-opacity duration-150 group-data-[collapsed]/sidebar:flex-none ${
        pending ? "opacity-50" : "opacity-100"
      }`}
    >
      {children}
    </span>
  );
}

/** 图标样式：17px、跟随文字色、原型 0.85 透明度。 */
const ICON_CLASS = "h-[17px] w-[17px] shrink-0 opacity-[0.85]";

/** Dashboard 图标（原型折线图）。 */
function DashboardIcon() {
  return (
    <svg
      className={ICON_CLASS}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 3v18h18" />
      <path d="M7 14l4-4 3 3 5-6" />
    </svg>
  );
}

/** 任务图标（勾选方块列表，模块改名后沿用同粗细线稿）。 */
function TasksIcon() {
  return (
    <svg
      className={ICON_CLASS}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3.5" y="4.5" width="7" height="7" rx="1.5" />
      <rect x="3.5" y="14.5" width="7" height="7" rx="1.5" />
      <path d="M14 6.5h6.5M14 16.5h6.5" />
    </svg>
  );
}

/** Calendar 图标（原型日历）。 */
function CalendarIcon() {
  return (
    <svg
      className={ICON_CLASS}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <rect x="3" y="4" width="18" height="17" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
    </svg>
  );
}

/** Moments 图标（表盘 + 指针，对齐原型分节 A 侧栏「时刻」）。 */
function MomentsIcon() {
  return (
    <svg
      className={ICON_CLASS}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 3" />
    </svg>
  );
}

/** Analysis 图标（原型饼图）。 */
function AnalysisIcon() {
  return (
    <svg
      className={ICON_CLASS}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M21.21 15.89A10 10 0 1 1 8 2.83" />
      <path d="M22 12A10 10 0 0 0 12 2v10z" />
    </svg>
  );
}

/** 设置图标（原型齿轮）。 */
function SettingsIcon() {
  return (
    <svg
      className={ICON_CLASS}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 0 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.6 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 0 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.6a1.65 1.65 0 0 0 1-1.51V3a2 2 0 0 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9c.15.35.23.72.23 1.09" />
    </svg>
  );
}

/** 待处理邀请图标（原型用户 + 加号）。 */
function InvitesIcon() {
  return (
    <svg
      className={ICON_CLASS}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M19 8v6M22 11h-6" />
    </svg>
  );
}

/** Documents 图标（对齐原型文档页图标：折角纸 + 文字行）。 */
function DocumentsIcon() {
  return (
    <svg
      className={ICON_CLASS}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M6 3h9l5 5v13a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1V4a1 1 0 0 1 1-1z" />
      <path d="M14 3v6h6" />
      <path d="M9 13h6" />
      <path d="M9 17h4" />
    </svg>
  );
}

function McpIntegrationIcon() {
  return (
    <svg
      className={ICON_CLASS}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M9 7V3" />
      <path d="M15 7V3" />
      <path d="M7 7h10v4a5 5 0 0 1-5 5v5" />
      <path d="M9 11h6" />
    </svg>
  );
}

/** 管理控制台图标（盾牌，权限语义）。 */
function AdminConsoleIcon() {
  return (
    <svg
      className={ICON_CLASS}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
    </svg>
  );
}

/** 关于系统图标（圆圈 i，信息语义）。 */
function AboutSystemIcon() {
  return (
    <svg
      className={ICON_CLASS}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <circle cx="12" cy="12" r="9" />
      <path d="M12 16v-4" />
      <path d="M12 8h.01" />
    </svg>
  );
}

/** 导航项：模块 + i18n 标签 key + 图标（顺序与原型侧栏一致）。 */
interface SpaceNavModule {
  module: SpaceModule;
  labelKey:
    | "dashboard"
    | "projects"
    | "tasks"
    | "calendar"
    | "moments"
    | "analysis"
    | "tags"
    | "teamManagement";
  Icon: ComponentType;
  /** 顶级模块（不占 SpaceModule）的固定路由；空间模块仍走 moduleHref。 */
  href?: string;
}

/** 项目模块图标（对齐原型 folder icon，v1.2 新增模块）。 */
function ProjectsIcon() {
  return (
    <svg
      className={ICON_CLASS}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    </svg>
  );
}

/**
 * 个人空间六模块：个人设置已上移为系统级 `/settings`，不再出现在空间导航。
 * 「文档」「时刻」均为顶级模块，入口固定在「账号」分组（不随空间切换）。
 */
/** 标签模块图标（对齐原型 tag icon）。 */
function TagsIcon() {
  return (
    <svg
      className={ICON_CLASS}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.9"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M3 10V5a2 2 0 0 1 2-2h5l11 11-7 7L3 10z" />
      <circle cx="8" cy="8" r="1.4" />
    </svg>
  );
}

const PERSONAL_MODULES: SpaceNavModule[] = [
  { module: "dashboard", labelKey: "dashboard", Icon: DashboardIcon },
  { module: "projects", labelKey: "projects", Icon: ProjectsIcon },
  { module: "tasks", labelKey: "tasks", Icon: TasksIcon },
  { module: "calendar", labelKey: "calendar", Icon: CalendarIcon },
  { module: "analysis", labelKey: "analysis", Icon: AnalysisIcon },
  { module: "tags", labelKey: "tags", Icon: TagsIcon },
];

/**
 * 团队空间六模块：显式枚举而非展开 `PERSONAL_MODULES`；
 * 末项「团队管理」沿用团队 settings 路由（路径不变）。
 */
const TEAM_MODULES: SpaceNavModule[] = [
  { module: "dashboard", labelKey: "dashboard", Icon: DashboardIcon },
  { module: "projects", labelKey: "projects", Icon: ProjectsIcon },
  { module: "tasks", labelKey: "tasks", Icon: TasksIcon },
  { module: "calendar", labelKey: "calendar", Icon: CalendarIcon },
  { module: "analysis", labelKey: "analysis", Icon: AnalysisIcon },
  { module: "tags", labelKey: "tags", Icon: TagsIcon },
  { module: "settings", labelKey: "teamManagement", Icon: SettingsIcon },
];

/** SpaceNavMenu 入参。 */
export interface SpaceNavMenuProps {
  /** 布局层一次性取好的导航数据。 */
  data: SpaceNavData;
}

/**
 * 当前空间解析结果。
 *
 * `/space/{spaceRef}/{module}` 取第二段为空间、第三段为模块；
 * 非空间路由（如 `/invites`、`/teams/new`）回退 `{ spaceRef: "personal",
 * module: null }`——系统页的上下文由链接携带的 `?space=` 参数在组件内
 * 单独解析（见 SpaceNavMenu），本函数保持纯路径语义。
 */
export function resolveSpaceLocation(pathname: string): {
  spaceRef: string;
  module: string | null;
} {
  const segments = pathname.split("/").filter(Boolean);
  if (segments[0] !== "space" || !segments[1]) {
    return { spaceRef: "personal", module: null };
  }
  return { spaceRef: segments[1], module: segments[2] ?? null };
}

/**
 * 团队任务详情物理上嵌套在项目路由下：
 * `/space/{space}/projects/{project}/tasks/{task}`。
 *
 * 从任务模块（看板 / 列表）进入时 URL 携带 `from=tasks`，侧栏应高亮
 * 「任务」；从项目任务 tab、项目概览、日历、通知等入口进入时仍按物理
 * 路由高亮「项目」。个人任务详情本身位于 `/space/personal/tasks/{id}`，
 * 不需要这个覆盖。
 */
export function resolveActiveSpaceModule(
  pathname: string,
  search: URLSearchParams,
): string | null {
  const { module: pathModule } = resolveSpaceLocation(pathname);
  const segments = pathname.split("/").filter(Boolean);
  const isNestedProjectTaskDetail =
    segments[0] === "space" &&
    segments[2] === "projects" &&
    segments[4] === "tasks" &&
    Boolean(segments[5]);

  if (
    pathModule === "projects" &&
    isNestedProjectTaskDetail &&
    parseTaskOrigin(Object.fromEntries(search.entries())).fromTasks
  ) {
    return "tasks";
  }

  return pathModule;
}

/**
 * 当前空间显示名：团队取团队名；个人空间与未知 slug 返回 null，
 * 由调用方用 `nav.personalSpace` 翻译兜底（本函数保持纯函数、不依赖 hook）。
 */
export function resolveSpaceLabel(
  spaceRef: string,
  teams: SpaceNavData["teams"],
): string | null {
  if (spaceRef === "personal") return null;
  return teams.find((team) => team.slug === spaceRef)?.name ?? null;
}

/**
 * 统一空间导航菜单（v1.1 M2 新 IA）。
 *
 * 结构对照原型 `space-dashboard-*.html` 侧栏：
 * - 当前空间名作为分组标题；个人空间 6 项（Dashboard / 项目 / 任务 /
 *   Calendar / Analysis / 标签），团队空间额外第 6 项「团队管理」
 *   （团队的 settings 路由）；
 * - 「时刻」为顶级模块，入口固定在「账号」分组，不随空间切换；
 * - 「账号」分组待处理邀请入口，pending 数 > 0 时显示红色角标；
 * - 未登录（`data.loggedIn === false`）整体不渲染。
 */
export function SpaceNavMenu({ data }: SpaceNavMenuProps) {
  // hook 必须在任何提前 return 之前无条件调用。
  const pathname = usePathname();
  const searchParams = useSearchParams();
  const t = useTranslations("nav");

  if (!data.loggedIn) return null;

  const { spaceRef: pathnameSpace } = resolveSpaceLocation(pathname);
  const activeModule = resolveActiveSpaceModule(pathname, searchParams);
  // 系统页（/documents、/invites、/about 等）的空间上下文由链接携带的
  // ?space= 参数解析，经白名单校验（不信任 URL 输入）；空间路由以 pathname 为准。
  // cookie 方案在多标签页下会互相覆盖（cookie 是浏览器全局的），URL 携带
  // 上下文天然按导航隔离。
  const urlSpace = resolveAmbientSpaceRef(
    searchParams.get("space"),
    data.teams.map((team) => team.slug),
  );
  const spaceRef = isSpacePathname(pathname)
    ? pathnameSpace
    : (urlSpace ?? "personal");
  // 个人空间 6 项、团队空间 6 项；未知 slug 按团队渲染（团队管理路由仍可 404）。
  // 「文档」「时刻」已上移为「账号」分组顶级入口（见下方 Link）。
  const modules = spaceRef === "personal" ? PERSONAL_MODULES : TEAM_MODULES;
  const spaceLabel = resolveSpaceLabel(spaceRef, data.teams) ?? t("personalSpace");
  const systemLinkSpace = encodeURIComponent(spaceRef);
  const invitesActive =
    pathname === invitesHref() || pathname.startsWith(`${invitesHref()}/`);
  // 管理控制台独立于业务 Space 体系，active 判定直接按 /admin 前缀。
  const adminActive = pathname === "/admin" || pathname.startsWith("/admin/");
  const aboutActive = pathname === "/about" || pathname.startsWith("/about/");
  const mcpIntegrationActive =
    pathname === "/mcp-integration" || pathname.startsWith("/mcp-integration/");
  const documentsActive =
    pathname === documentsHref() || pathname.startsWith(`${documentsHref()}/`);
  const momentsActive =
    pathname === momentsHref() || pathname.startsWith(`${momentsHref()}/`);

  return (
    <>
      <div className="flex flex-col">
        <div className={NAV_GROUP_LABEL}>{spaceLabel}</div>
        {modules.map(({ module, labelKey, Icon, href }) => {
          // 顶级模块（documents）走固定路由，active 按路径前缀判定；
          // 空间模块仍按当前 space 段的 module 段判定。
          const itemHref =
            href !== undefined ? href : moduleHref(spaceRef, module as SpaceModule);
          const active = href
            ? pathname === href || pathname.startsWith(`${href}/`)
            : activeModule === (module as SpaceModule);

          return (
            <Link
              key={module}
              href={itemHref}
              aria-current={active ? "page" : undefined}
              title={t(labelKey)}
              className={`${NAV_ITEM_BASE} ${
                active ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE
              }`}
            >
              <NavLinkBody>
                <Icon />
                <span className={NAV_LABEL_CLASS}>{t(labelKey)}</span>
              </NavLinkBody>
            </Link>
          );
        })}
      </div>

      <div className="flex flex-col">
        <div className={NAV_GROUP_LABEL}>{t("accountGroup")}</div>
        <Link
          href={documentsHref(spaceRef)}
          aria-current={documentsActive ? "page" : undefined}
          title={t("documents")}
          className={`${NAV_ITEM_BASE} ${
            documentsActive ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE
          }`}
        >
          <NavLinkBody>
            <DocumentsIcon />
            <span className={NAV_LABEL_CLASS}>{t("documents")}</span>
          </NavLinkBody>
        </Link>
        <Link
          href={momentsHref()}
          aria-current={momentsActive ? "page" : undefined}
          title={t("moments")}
          className={`${NAV_ITEM_BASE} ${
            momentsActive ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE
          }`}
        >
          <NavLinkBody>
            <MomentsIcon />
            <span className={NAV_LABEL_CLASS}>{t("moments")}</span>
          </NavLinkBody>
        </Link>
        <Link
          href={`${invitesHref()}?space=${systemLinkSpace}`}
          aria-current={invitesActive ? "page" : undefined}
          title={t("pendingInvites")}
          className={`${NAV_ITEM_BASE} ${
            invitesActive ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE
          }`}
        >
          <NavLinkBody>
            <InvitesIcon />
            <span className={`flex-1 ${NAV_LABEL_CLASS}`}>
              {t("pendingInvites")}
            </span>
            {data.pendingInviteCount > 0 ? (
              // 收起态：数字徽标缩为图标右上角的 7px 红点（数量走 title）。
              <span
                title={data.pendingInviteCount.toString()}
                className="grid h-[18px] min-w-[18px] shrink-0 place-items-center rounded-full bg-[var(--status-overdue)] px-1 text-[11px] font-bold text-white group-data-[collapsed]/sidebar:absolute group-data-[collapsed]/sidebar:left-1/2 group-data-[collapsed]/sidebar:top-1 group-data-[collapsed]/sidebar:ml-[3px] group-data-[collapsed]/sidebar:h-[7px] group-data-[collapsed]/sidebar:min-w-0 group-data-[collapsed]/sidebar:p-0 group-data-[collapsed]/sidebar:text-[0px]"
              >
                {data.pendingInviteCount}
              </span>
            ) : null}
          </NavLinkBody>
        </Link>
        <Link
          href={`/mcp-integration?space=${systemLinkSpace}`}
          aria-current={mcpIntegrationActive ? "page" : undefined}
          title={t("mcpIntegration")}
          className={`${NAV_ITEM_BASE} ${
            mcpIntegrationActive ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE
          }`}
        >
          <NavLinkBody>
            <McpIntegrationIcon />
            <span className={NAV_LABEL_CLASS}>{t("mcpIntegration")}</span>
          </NavLinkBody>
        </Link>
        {/* 管理控制台入口：仅系统管理员可见（服务端数据判定，普通用户拿不到 DOM）。 */}
        {data.isAdmin ? (
          <Link
            href="/admin"
            aria-current={adminActive ? "page" : undefined}
            title={t("adminConsole")}
            className={`${NAV_ITEM_BASE} ${
              adminActive ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE
            }`}
          >
            <NavLinkBody>
              <AdminConsoleIcon />
              <span className={NAV_LABEL_CLASS}>{t("adminConsole")}</span>
            </NavLinkBody>
          </Link>
        ) : null}
        {/* 关于系统入口：所有登录用户可见。 */}
        <Link
          href={`/about?space=${systemLinkSpace}`}
          aria-current={aboutActive ? "page" : undefined}
          title={t("aboutSystem")}
          className={`${NAV_ITEM_BASE} ${
            aboutActive ? NAV_ITEM_ACTIVE : NAV_ITEM_IDLE
          }`}
        >
          <NavLinkBody>
            <AboutSystemIcon />
            <span className={NAV_LABEL_CLASS}>{t("aboutSystem")}</span>
          </NavLinkBody>
        </Link>
      </div>
    </>
  );
}
