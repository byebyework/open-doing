"use server";

import type { ActionResult } from "@/features/auth/actions";
import { getCurrentUser } from "@/features/auth/session";
import { standardFailuresForRequest } from "@/lib/action-failure";
import {
  createApiKey,
  revokeApiKey,
} from "@open-doing/core/features/mcp/api-keys";
import { DomainError } from "@open-doing/core/lib/domain-error";

export async function generateApiKeyAction(
  name?: string,
): Promise<ActionResult<{ id: string; key: string; keyPrefix: string }>> {
  const user = await getCurrentUser();
  if (!user) {
    return (await standardFailuresForRequest()).notLoggedIn();
  }

  try {
    const created = await createApiKey(user.id, name?.trim() || null);
    return { ok: true, data: created };
  } catch (error) {
    console.error("[mcp] generateApiKeyAction failed", error);
    return (await standardFailuresForRequest()).custom(
      "settings.apiAccess.createFailed",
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
        "settings.apiAccess.revokeFailed",
      );
    }
    console.error("[mcp] revokeApiKeyAction failed", error);
    return (await standardFailuresForRequest()).custom(
      "settings.apiAccess.revokeFailed",
    );
  }
}
