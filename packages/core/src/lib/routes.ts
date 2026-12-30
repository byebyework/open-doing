// 全站内部 href 的唯一出口。所有页面/组件需要内部跳转地址时都从这里取,
// 避免模板字符串散落各处导致路由改动时漏改。
// 纯函数,无依赖;不校验入参(slug/taskId 由调用方保证已编码安全)。

export type SpaceRef = string; // "personal" 或团队 slug
export type SpaceModule =
  | "dashboard"
  | "projects"
  | "tasks"
  | "calendar"
  | "analysis"
  | "tags"
  | "settings";

export function spaceDashboardHref(spaceRef: SpaceRef): string {
  return `/space/${spaceRef}/dashboard`;
}

export function moduleHref(spaceRef: SpaceRef, module: SpaceModule): string {
  return `/space/${spaceRef}/${module}`;
}

export function personalTaskHref(taskId: string): string {
  return `/space/personal/tasks/${taskId}`;
}

export function personalProjectHref(projectSlug: string): string {
  return `/space/personal/projects/${projectSlug}`;
}

export function teamTaskHref(
  teamSlug: string,
  projectSlug: string,
  taskId: string,
): string {
  return `/space/${teamSlug}/projects/${projectSlug}/tasks/${taskId}`;
}

/** 统一任务详情路由（工作空间内全部任务，含零散任务）。 */
export function workspaceTaskHref(workspaceSlug: string, taskId: string): string {
  return `/space/${workspaceSlug}/tasks/${taskId}`;
}

export function teamProjectHref(teamSlug: string, projectSlug: string): string {
  return `/space/${teamSlug}/projects/${projectSlug}`;
}

export function teamProjectNewHref(teamSlug: string): string {
  return `/space/${teamSlug}/projects/new`;
}

export function teamSettingsHref(teamSlug: string): string {
  return `/space/${teamSlug}/settings`;
}

/** 个人设置入口（系统级路由，不隶属于任何空间）。 */
export function personalSettingsHref(): string {
  return "/settings";
}

export function invitesHref(): string {
  return "/invites";
}

export function createTeamHref(): string {
  return "/teams/new";
}

export function joinTeamHref(): string {
  return "/teams/join";
}

/** 时刻模块为顶级模块（不占 SpaceModule）。 */
export function momentsHref(): string {
  return "/moments";
}

/** 文档模块为顶级模块（不占 SpaceModule）：索引页与编辑页路由。 */
export function documentsHref(spaceRef?: string | null): string {
  return withAmbientSpace("/documents", spaceRef);
}

export function documentHref(
  docId: string,
  spaceRef?: string | null,
): string {
  return withAmbientSpace(`/documents/${docId}`, spaceRef);
}

/** 顶级系统页用 ?space= 保留侧栏的空间上下文；无参数时维持原 URL。 */
function withAmbientSpace(pathname: string, spaceRef?: string | null): string {
  return spaceRef
    ? `${pathname}?space=${encodeURIComponent(spaceRef)}`
    : pathname;
}

/**
 * 校验系统页上下文空间（侧栏链接携带的 `?space=` 参数）：只接受 `personal`
 * 或当前用户所属团队 slug，其余（伪造 / 已解散团队）一律拒绝为 null——
 * 不信任任意 URL 输入，防止侧栏渲染未知团队。
 */
export function resolveAmbientSpaceRef(
  raw: string | null | undefined,
  teamSlugs: readonly string[],
): string | null {
  if (!raw) return null;
  if (raw === "personal") return "personal";
  return teamSlugs.includes(raw) ? raw : null;
}

/** 是否空间路由（`/space/*`）：client 侧 od_space cookie 只在空间路由上刷新。 */
export function isSpacePathname(pathname: string): boolean {
  return pathname.split("/").filter(Boolean)[0] === "space";
}
