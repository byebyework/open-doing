import { readdirSync, readFileSync } from "node:fs";
import { join, relative as repoRelative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * 防硬编码中文守卫（i18n 计划 Task 21）。
 *
 * 遍历 `apps/web/src`、`apps/web/e2e`、`packages/core/src` 与 `apps/mcp/src`
 * 的 .ts/.tsx
 * （排除 *.test.* 与 i18n/messages/**），剥掉注释后仍含 CJK 即失败并列出
 * file:line。文案必须走 next-intl 消息包；白名单内是**非 UI 文案**或
 * **刻意中文**的存量，按类别给出理由（brief 要求逐个给出）。
 */

/** src 白名单：文件前缀 → 理由（非 UI 文案或刻意中文）。 */
const SRC_WHITELIST: ReadonlyArray<{ prefix: string; reason: string }> = [
  // ── DomainError / *Error 系 zh 兜底 ──
  // 错误类构造时携带 { key, params } i18n 通道，客户端按 key 渲染；
  // 构造参数里的中文只是服务端兜底 message（@open-doing/core/lib/domain-failure），
  // 从不直接展示给用户。校验辅助里的 "任务"/"子任务" 是消息构造的区分标签。
  ...[
    "apps/web/src/features/auth/constants.ts",
    "apps/web/src/features/auth/service.ts",
  ].map((prefix) => ({ prefix, reason: "AuthError zh 兜底（constants 为 message 常量，均携带 i18n key）" })),
  { prefix: "packages/core/src/features/users/service.ts", reason: "UserError zh 兜底（构造参数均携带 users.profile i18n key）" },
  { prefix: "packages/core/src/features/personal/tasks/service.ts", reason: "DomainError zh 兜底 + 校验标签" },
  { prefix: "packages/core/src/features/personal/projects/service.ts", reason: "DomainError zh 兜底" },
  { prefix: "apps/web/src/features/moments/service.ts", reason: "DomainError zh 兜底（构造参数均携带 moments i18n key）" },
  { prefix: "apps/web/src/features/moments/actions.ts", reason: "console.error 服务端日志前缀（无 i18n 通道分支回退 service 层 zh 兜底 message）" },
  { prefix: "apps/web/src/features/tags/actions.ts", reason: "console.error 服务端日志前缀（无 i18n 通道分支回退 service 层 zh 兜底 message）" },
  { prefix: "packages/core/src/features/projects/service.ts", reason: "DomainError zh 兜底" },
  { prefix: "packages/core/src/features/projects/dependencies.ts", reason: "DomainError zh 兜底" },
  { prefix: "packages/core/src/features/tags/service.ts", reason: "DomainError zh 兜底（构造参数均携带 tags i18n key）" },
  { prefix: "packages/core/src/features/documents/storage.ts", reason: "S3 环境变量缺失的启动期 throw + S3 对象内部错误（开发者面向，无 UI）" },
  { prefix: "packages/core/src/features/documents/service.ts", reason: "DocumentError zh 兜底（构造参数均携带 documents i18n key）" },
  { prefix: "packages/core/src/features/tasks/service.ts", reason: "DomainError zh 兜底 + 校验标签" },
  { prefix: "packages/core/src/features/task-attachments/service.ts", reason: "TaskAttachmentError zh 兜底（构造参数均携带 taskAttachments i18n key）" },
  { prefix: "packages/core/src/features/tasks/permissions.ts", reason: "TaskPermissionError zh 兜底（action 层按 errors.forbidden 渲染）" },
  { prefix: "packages/core/src/features/workspaces/service.ts", reason: "WorkspaceError zh 兜底" },
  { prefix: "packages/core/src/features/workspaces/members.ts", reason: "WorkspaceError zh 兜底（游客项目校验）" },
  { prefix: "apps/web/src/features/admin/service.ts", reason: "AdminError zh 兜底（构造参数均携带 admin i18n key）" },
  { prefix: "packages/core/src/features/workspaces/permissions.ts", reason: "WorkspacePermissionError zh 兜底（action 层按 errors.forbidden 渲染）" },
  { prefix: "apps/web/src/features/workspaces/joins/service.ts", reason: "JoinError zh 兜底" },
  { prefix: "apps/web/src/features/workspaces/invites/service.ts", reason: "InviteError zh 兜底" },
  { prefix: "apps/web/src/features/workspaces/members/service.ts", reason: "Member/PolicyError zh 兜底" },
  { prefix: "packages/core/src/lib/task-fields.ts", reason: "DomainError zh 兜底 + 校验标签" },
  { prefix: "packages/core/src/features/mcp/api-keys.ts", reason: "DomainError zh 兜底（携带 mcp apiKeyNotFound i18n key）+ 生产缺 BETTER_AUTH_SECRET 的启动期 throw（与 auth/server.ts 同口径）" },
  { prefix: "apps/mcp/src/tools.ts", reason: "DomainError zh 兜底（构造参数均携带 projects.projectNotFound / tasks.taskNotFound / errors.invalidDateRange i18n key，MCP 客户端按 key 渲染）" },
  { prefix: "apps/mcp/src/guard.ts", reason: "DomainError zh 兜底（构造参数携带 errors.mcpToolDenied / tasks.taskNotFound / projects.projectNotFound i18n key，MCP 客户端按 key 渲染）" },
  { prefix: "apps/mcp/src/tools-documents.ts", reason: "DomainError zh 兜底（构造参数携带 documents.notFound / documents.mcpContentTooLarge i18n key，MCP 客户端按 key 渲染）" },

  // ── Server Action / 客户端 console.error 日志前缀 ──
  // 面向开发者的服务端日志，无 UI。
  ...[
    "apps/web/src/features/admin/actions.ts",
    "apps/web/src/features/auth/actions.ts",
    "apps/web/src/features/auth/hooks.ts",
    "apps/web/src/features/documents/actions.ts",
    "apps/web/src/features/kanban/actions.ts",
    "apps/web/src/features/notifications/actions.ts",
    "apps/web/src/features/notifications/components/NotificationBell.tsx",
    "apps/web/src/features/personal/projects/actions.ts",
    "apps/web/src/features/personal/tasks/actions.ts",
    "apps/web/src/features/projects/actions.ts",
    "apps/web/src/features/tasks/actions.ts",
    "apps/web/src/features/workspaces/actions.ts",
    "apps/web/src/features/workspaces/invites/actions.ts",
    "apps/web/src/features/workspaces/joins/actions.ts",
    "apps/web/src/features/workspaces/members/actions.ts",
    "apps/web/src/features/users/actions.ts",
    "apps/web/src/features/users/avatar-storage.ts",
  ].map((prefix) => ({ prefix, reason: "console.error 服务端日志前缀" })),

  // updateLanguageAction 的非法语言值兜底：UI 的 Select 只提供 zh/en，
  // 该分支仅直连调用（篡改入参）可达，无正常英文用户路径。
  { prefix: "apps/web/src/features/users/actions.ts", reason: "console.error 前缀 + 不可达的非法语言兜底" },

  // ── 启动期 / 环境错误（开发者面向，进程级 throw，无 UI） ──
  { prefix: "apps/web/src/features/auth/server.ts", reason: "BETTER_AUTH_SECRET 缺失的启动期 throw" },
  { prefix: "packages/core/src/server/db/client.ts", reason: "DATABASE_URL 缺失启动期 throw" },
  { prefix: "packages/core/src/server/db/testing.ts", reason: "TEST_DATABASE_URL 缺失启动期 throw" },
  { prefix: "packages/core/src/lib/slug.ts", reason: "slug 冲突超限的进程级 throw" },

  // ── 刻意中文数据 ──
  // 种子示例数据是内容本身；zh 日历短星期是 dayjs locale 数据；
  // 语言名用各自母语展示（用户看不懂当前语言时也要找得到入口）。
  { prefix: "apps/web/src/server/db/seed.ts", reason: "种子示例数据内容" },
  { prefix: "apps/web/src/features/calendar/components/SpaceCalendar.tsx", reason: "ZH_CALENDAR_LOCALE 短星期数据" },
  { prefix: "apps/web/src/features/users/components/LanguageSetting.tsx", reason: "语言名母语展示「简体中文」" },
  { prefix: "apps/web/src/features/landing/components/LanguageSwitch.tsx", reason: "语言按钮的母语短标识「中」（同 LanguageSetting 惯例，语言名本身不翻译）" },

  // ── Route Handler（无 UI：日志与 cron 兜底文案） ──
  { prefix: "apps/web/src/app/api/", reason: "API 日志与 cron 兜底文案，无 UI" },
];

/** e2e 白名单：文案本身是被测行为（默认 zh locale 下运行的可见文本断言）。 */
const E2E_WHITELIST: ReadonlyArray<{ prefix: string; reason: string }> = [
  { prefix: "apps/web/e2e/utils/", reason: "辅助函数中的 zh toast 断言（项目已创建）" },
  { prefix: "apps/web/e2e/flows/01-personal-task-subtask.spec.ts", reason: "任务/子任务 zh 文案断言" },
  { prefix: "apps/web/e2e/flows/02-team-invite.spec.ts", reason: "邀请流 zh 文案断言" },
  { prefix: "apps/web/e2e/flows/03-kanban-drag.spec.ts", reason: "看板列头/拖拽 zh 断言" },
  { prefix: "apps/web/e2e/flows/04-cron-reminder.spec.ts", reason: "通知正文 zh 断言" },
  { prefix: "apps/web/e2e/flows/05-dissolve-team.spec.ts", reason: "解散团队 zh 文案断言" },
  { prefix: "apps/web/e2e/flows/06-space-kanban.spec.ts", reason: "空间看板 zh 文案断言" },
  { prefix: "apps/web/e2e/flows/12-sticky-list-header.spec.ts", reason: "吸顶表头回归 zh 用例名/注释" },
  { prefix: "apps/web/e2e/flows/07-space-calendar.spec.ts", reason: "空间日历 zh 文案断言" },
  { prefix: "apps/web/e2e/flows/08-space-analysis.spec.ts", reason: "分析页统计标签 zh 断言" },
  { prefix: "apps/web/e2e/flows/09-personal-settings.spec.ts", reason: "设置页 zh 文案断言" },
  { prefix: "apps/web/e2e/flows/10-team-join-by-code.spec.ts", reason: "凭码加入 zh 文案断言" },
  { prefix: "apps/web/e2e/flows/11-space-switching.spec.ts", reason: "空间切换 zh 文案断言" },
  { prefix: "apps/web/e2e/flows/12-en-locale-smoke.spec.ts", reason: "中文 describe/test 标题 + 「简体中文」语言名母语选项" },
  { prefix: "apps/web/e2e/flows/13-projects-module.spec.ts", reason: "项目模块列表/空态/邀请 zh 文案断言" },
  { prefix: "apps/web/e2e/flows/14-task-priority.spec.ts", reason: "优先级档位（高/低）与操作列权限 zh 文案断言" },
  { prefix: "apps/web/e2e/flows/15-registration-consent.spec.ts", reason: "中文 describe/test 标题（断言文案取自消息包，不硬编码）" },
  { prefix: "apps/web/e2e/flows/16-moments.spec.ts", reason: "时刻模块空态/弹窗/徽标/速览/删除确认 zh 文案断言" },
  { prefix: "apps/web/e2e/flows/17-tags.spec.ts", reason: "中文 describe/test 标题 + 邀请流空态 zh 文案断言（沿 flow 02 口径）" },
  { prefix: "apps/web/e2e/flows/18-tags-module.spec.ts", reason: "中文 describe/test 标题（断言文案取自消息包/测试锚点，不硬编码）" },
  { prefix: "apps/web/e2e/flows/19-project-detail-tabs.spec.ts", reason: "项目详情 tabs zh 文案断言（tab 标签/评论输入与动态行，断言文案取自消息包）" },
  { prefix: "apps/web/e2e/flows/21-task-move-project.spec.ts", reason: "中文 test 标题 + 详情返回链接 zh 文案断言（「← 返回项目」）" },
  { prefix: "apps/web/e2e/flows/22-mcp-integration.spec.ts", reason: "中文 describe 标题 + MCP token 列表徽章/删除确认 zh 文案断言（断言文案取自消息包）" },
  { prefix: "apps/web/e2e/flows/24-documents.spec.ts", reason: "文档模块 zh 文案断言（位置列/升级确认/删除确认/子页面区块，断言文案取自消息包）" },
  { prefix: "apps/web/e2e/responsive.spec.ts", reason: "响应式路由 zh 就绪断言" },
];

const CJK = /[一-鿿]/;

const REPO_ROOT = join(import.meta.dirname, "../../../..");

const SCAN_ROOTS = [
  join(import.meta.dirname, ".."),
  join(import.meta.dirname, "../../e2e"),
  join(REPO_ROOT, "packages/core/src"),
  join(REPO_ROOT, "apps/mcp/src"),
];

function isWhitelisted(file: string): boolean {
  return [...SRC_WHITELIST, ...E2E_WHITELIST].some((entry) =>
    file.startsWith(entry.prefix),
  );
}

function* walk(dir: string): Generator<string> {
  for (const name of readdirSync(dir)) {
    if (name.endsWith(".test.ts") || name.endsWith(".test.tsx")) continue;
    const full = join(dir, name);
    if (full.endsWith(join("i18n", "messages"))) continue;
    if (name.endsWith(".ts") || name.endsWith(".tsx")) yield full;
    if (!name.includes(".")) yield* walk(full);
  }
}

/** 逐行剥注释（跨行块注释用状态位），返回仍含 CJK 的行号列表。 */
function cjkLines(content: string): number[] {
  const hits: number[] = [];
  let inBlock = false;
  for (const [index, rawLine] of content.split("\n").entries()) {
    let line = rawLine;
    if (inBlock) {
      const end = line.indexOf("*/");
      if (end === -1) continue;
      line = line.slice(end + 2);
      inBlock = false;
    }
    line = line.replace(/\/\*[\s\S]*?\*\//g, "");
    const blockStart = line.indexOf("/*");
    if (blockStart !== -1) {
      line = line.slice(0, blockStart);
      inBlock = true;
    }
    // 剥行注释；[^:] 避免误伤字符串里的 https:// 等协议双斜杠。
    line = line.replace(/(^|[^:])\/\/.*$/, "$1");
    if (CJK.test(line)) hits.push(index + 1);
  }
  return hits;
}

describe("cjk guard", () => {
  it("apps/web 与 packages/core 的源码剥注释后不含白名单外的硬编码中文", () => {
    const offenders: string[] = [];
    for (const root of SCAN_ROOTS) {
      for (const file of walk(root)) {
        const repoPath = repoRelative(REPO_ROOT, file);
        if (isWhitelisted(repoPath)) continue;
        const lines = cjkLines(readFileSync(file, "utf8"));
        for (const line of lines) offenders.push(`${repoPath}:${line}`);
      }
    }
    expect(
      offenders,
      `硬编码中文残留（走 next-intl 消息包，或按理由加入白名单）:\n${offenders.join("\n")}`,
    ).toEqual([]);
  });
});
