import type { ResolvedApiKey } from "@open-doing/core/features/mcp/api-keys";
import { TOOL_SCOPES, type McpToolName } from "@open-doing/core/features/mcp/tool-scope";
import { DomainError } from "@open-doing/core/lib/domain-error";

// WHY: one keyed error for every missing bit — the message must not reveal
// which scope the token lacks, only that it cannot run this tool.
export function requireScope(apiKey: ResolvedApiKey, tool: McpToolName): void {
  if (apiKey.scopes.includes(TOOL_SCOPES[tool])) return;
  throw new DomainError("API 密钥缺少执行该操作的权限", undefined, {
    key: "errors.mcpScopeDenied",
  });
}

// WHY: 出界与不存在必须同码同文（anti-oracle）——notFound 由调用方注入
// （项目工具传 projectNotFound、任务工具传 taskNotFound），白名单未设（null）
// 或调用方尚无 projectId 时按「非空且不在名单内」失败关闭。
export function assertProjectInScope(
  apiKey: ResolvedApiKey,
  projectId: string | null,
  notFound: () => DomainError,
): void {
  if (apiKey.projectIds === null) return;
  if (projectId === null || !apiKey.projectIds.includes(projectId)) throw notFound();
}
