"use server";

import type { ActionResult } from "@/features/auth/actions";
import { getCurrentUser } from "@/features/auth/session";
import { standardFailuresForRequest } from "@/lib/action-failure";
import {
  createApiKey,
  revokeApiKey,
} from "@open-doing/core/features/mcp/api-keys";
import { listTeamsForUser } from "@open-doing/core/features/teams/service";
import { toggleMcpEnabled } from "@open-doing/core/features/users/service";
import { DomainError } from "@open-doing/core/lib/domain-error";

export async function generateApiKeyAction(
  name?: string,
): Promise<ActionResult<{ id: string; key: string; keyPrefix: string }>> {
  const user = await getCurrentUser();
  if (!user) {
    return (await standardFailuresForRequest()).notLoggedIn();
  }

  try {
    // WHY: interim binding until the action gains an explicit teamId input —
    // keys are team-scoped (spec D3), so a user with no team cannot mint one.
    const [team] = await listTeamsForUser(user.id);
    if (!team) {
      return (await standardFailuresForRequest()).custom(
        "mcpPage.createFailed",
      );
    }
    const created = await createApiKey(user.id, {
      teamId: team.id,
      name: name?.trim() || null,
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

/** 熔断开关只作用于会话本人：`toggleMcpEnabled` 以 getCurrentUser 的 id 为 where 条件。 */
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
