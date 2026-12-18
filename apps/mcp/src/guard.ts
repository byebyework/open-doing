import type { ResolvedApiKey } from "@open-doing/core/features/mcp/api-keys";
import type { McpToolName } from "@open-doing/core/features/mcp/tool-scope";
import { DomainError } from "@open-doing/core/lib/domain-error";

// WHY: one keyed error for every missing bit — the message must not reveal
// which tool the token lacks, only that it cannot run this one.
export function requireTool(apiKey: ResolvedApiKey, tool: McpToolName): void {
  if (apiKey.tools.includes(tool)) return;
  throw new DomainError("API 密钥缺少执行该操作的权限", undefined, {
    key: "errors.mcpToolDenied",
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

// WHY: exported as the single anti-oracle reference — every task tool (read and
// write) must answer with this exact code, and the tests assert against the same
// constant so the write path cannot drift from get_task.
export const TASK_NOT_FOUND_KEY = "tasks.taskNotFound";

export function taskNotFound(): DomainError {
  return new DomainError("任务不存在或无权访问", undefined, { key: TASK_NOT_FOUND_KEY });
}

export function projectNotFound(): DomainError {
  return new DomainError("项目不存在或无权访问", undefined, {
    key: "projects.projectNotFound",
  });
}
