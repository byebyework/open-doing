import type { ResolvedApiKey } from "@open-doing/core/features/mcp/api-keys";
import {
  effectiveToolsForRole,
  type McpToolName,
} from "@open-doing/core/features/mcp/tool-scope";
import { getGuestProjectIds } from "@open-doing/core/features/workspaces/permissions";
import { DomainError } from "@open-doing/core/lib/domain-error";

export interface KeyScope {
  workspaceId: string;
  projectIds: string[] | null;
}

// WHY: one keyed error for every missing bit — the message must not reveal
// which tool the token lacks, only that it cannot run this one. The role is
// re-applied on every call (guest = read-only) so a key whose stored tools
// predate a demotion to guest cannot write through this process.
export function requireTool(apiKey: ResolvedApiKey, tool: McpToolName): void {
  if (effectiveToolsForRole(apiKey.tools, apiKey.role).includes(tool)) return;
  throw new DomainError("API 密钥缺少执行该操作的权限", undefined, {
    key: "errors.mcpToolDenied",
  });
}

// WHY: guest 的白名单每次调用重新解析并与密钥自身的 project_ids 取交集——
// 进程不信任入库的边界（成员降级为 guest、白名单调整后旧 key 仍在流通）。
// 非 guest 且未设白名单时为 null（绑定工作空间内全部项目）。
export async function resolveKeyScope(
  userId: string,
  apiKey: ResolvedApiKey,
): Promise<KeyScope> {
  if (apiKey.role !== "guest") {
    return { workspaceId: apiKey.workspaceId, projectIds: apiKey.projectIds };
  }

  const guestProjectIds = await getGuestProjectIds(apiKey.workspaceId, userId);
  const projectIds =
    apiKey.projectIds === null
      ? guestProjectIds
      : apiKey.projectIds.filter((projectId) => guestProjectIds.includes(projectId));
  return { workspaceId: apiKey.workspaceId, projectIds };
}

// WHY: 出界与不存在必须同码同文（anti-oracle）——notFound 由调用方注入
// （项目工具传 projectNotFound、任务工具传 taskNotFound），白名单未设（null）
// 或调用方尚无 projectId 时按「非空且不在名单内」失败关闭。
export function assertProjectInScope(
  scope: KeyScope,
  projectId: string | null,
  notFound: () => DomainError,
): void {
  if (scope.projectIds === null) return;
  if (projectId === null || !scope.projectIds.includes(projectId)) throw notFound();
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
