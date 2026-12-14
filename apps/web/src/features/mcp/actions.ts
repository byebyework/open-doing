"use server";

import type { ActionResult } from "@/features/auth/actions";
import { getCurrentUser } from "@/features/auth/session";
import { standardFailuresForRequest } from "@/lib/action-failure";
import {
  createApiKey,
  revokeApiKey,
} from "@open-doing/core/features/mcp/api-keys";
import {
  MCP_TOOL_NAMES,
  type McpToolName,
} from "@open-doing/core/features/mcp/tool-scope";
import { listTeamProjects } from "@open-doing/core/features/projects/service";
import { listTeamsForUser } from "@open-doing/core/features/teams/service";
import { toggleMcpEnabled } from "@open-doing/core/features/users/service";
import { DomainError } from "@open-doing/core/lib/domain-error";
import { and, eq, inArray } from "drizzle-orm";
import { db } from "@open-doing/core/server/db/client";
import { projects } from "@open-doing/core/server/db/schema";

const EXPIRES_DAY_OPTIONS = [30, 90, 180] as const;

export async function generateApiKeyAction(input: {
  name?: string;
  teamId: string;
  tools: McpToolName[];
  projectIds?: string[] | null;
  expiresDays: 30 | 90 | 180 | null;
}): Promise<ActionResult<{ id: string; key: string; keyPrefix: string }>> {
  const user = await getCurrentUser();
  if (!user) {
    return (await standardFailuresForRequest()).notLoggedIn();
  }

  try {
    const failures = await standardFailuresForRequest();
    // WHY: Server Action 入参是不可信 JSON——TS 形参类型在运行时不存在，
    // 每个字段都必须独立重校验（客户端校验只服务于 UX）。
    if (!input || typeof input !== "object") {
      return failures.custom("mcpPage.createFailed");
    }
    const { teamId, name, tools, projectIds, expiresDays } = input;
    if (typeof teamId !== "string" || teamId.length === 0) {
      return failures.custom("mcpPage.createFailed");
    }
    if (name !== undefined && typeof name !== "string") {
      return failures.custom("mcpPage.createFailed");
    }
    if (
      !Array.isArray(tools) ||
      tools.length === 0 ||
      !tools.every((tool) => (MCP_TOOL_NAMES as readonly string[]).includes(tool))
    ) {
      return failures.custom("mcpPage.createFailed");
    }
    if (expiresDays !== null && !EXPIRES_DAY_OPTIONS.includes(expiresDays)) {
      return failures.custom("mcpPage.createFailed");
    }
    if (
      projectIds != null &&
      (!Array.isArray(projectIds) ||
        !projectIds.every((projectId) => typeof projectId === "string"))
    ) {
      return failures.custom("mcpPage.createFailed");
    }

    const memberTeams = await listTeamsForUser(user.id);
    if (!memberTeams.some((team) => team.id === teamId)) {
      return failures.custom("mcpPage.createFailed");
    }

    if (projectIds != null && projectIds.length > 0) {
      const uniqueIds = [...new Set(projectIds)];
      const ownedRows = await db
        .select({ id: projects.id })
        .from(projects)
        .where(and(eq(projects.teamId, teamId), inArray(projects.id, uniqueIds)));
      if (ownedRows.length !== uniqueIds.length) {
        return failures.custom("mcpPage.createFailed");
      }
    }

    const expiresAt =
      expiresDays === null
        ? null
        : new Date(Date.now() + expiresDays * 24 * 60 * 60 * 1000);

    const created = await createApiKey(user.id, {
      teamId,
      name: typeof name === "string" ? name.trim() || null : null,
      tools: [...new Set(tools)] as McpToolName[],
      projectIds: projectIds ?? null,
      expiresAt,
    });
    return { ok: true, data: created };
  } catch (error) {
    console.error("[mcp] generateApiKeyAction failed", error);
    return (await standardFailuresForRequest()).custom(
      "mcpPage.createFailed",
    );
  }
}

export async function revokeApiKeyAction(
  keyId: string,
): Promise<ActionResult<void>> {
  const user = await getCurrentUser();
  if (!user) {
    return (await standardFailuresForRequest()).notLoggedIn();
  }

  try {
    await revokeApiKey(user.id, keyId);
    return { ok: true, data: undefined };
  } catch (error) {
    // WHY: revokeApiKey 的 DomainError i18n key（apiKeyNotFound）不在消息目录，
    // createTranslator 缺键会抛——任何 DomainError 必须先固定映射到 revokeFailed 再翻译。
    if (error instanceof DomainError) {
      return (await standardFailuresForRequest()).custom(
        "mcpPage.revokeFailed",
      );
    }
    console.error("[mcp] revokeApiKeyAction failed", error);
    return (await standardFailuresForRequest()).custom(
      "mcpPage.revokeFailed",
    );
  }
}

// WHY: 熔断是用户级不变量——更新必须以会话本人的 id 为 where 条件，任何
// 被篡改的调用都不能翻转其他账号的 mcp_enabled。
export async function toggleMcpEnabledAction(): Promise<
  ActionResult<{ enabled: boolean }>
> {
  const user = await getCurrentUser();
  if (!user) {
    return (await standardFailuresForRequest()).notLoggedIn();
  }

  try {
    const enabled = await toggleMcpEnabled(user.id);
    return { ok: true, data: { enabled } };
  } catch (error) {
    console.error("[mcp] toggleMcpEnabledAction failed", error);
    return (await standardFailuresForRequest()).custom(
      "mcpPage.toggleFailed",
    );
  }
}

export async function listTeamProjectOptionsAction(
  teamId: string,
): Promise<ActionResult<{ id: string; name: string }[]>> {
  const user = await getCurrentUser();
  if (!user) {
    return (await standardFailuresForRequest()).notLoggedIn();
  }

  try {
    // WHY: teamId 来自客户端——归属必须服务端复核，非成员与不存在同拒
    // （forbidden），不给项目枚举留存在性 oracle。
    const teams = await listTeamsForUser(user.id);
    if (!teams.some((team) => team.id === teamId)) {
      return (await standardFailuresForRequest()).forbidden();
    }
    const rows = await listTeamProjects(teamId);
    return {
      ok: true,
      data: rows.map((row) => ({ id: row.id, name: row.name })),
    };
  } catch (error) {
    console.error("[mcp] listTeamProjectOptionsAction failed", error);
    return (await standardFailuresForRequest()).custom(
      "errors.operationFailed",
    );
  }
}
