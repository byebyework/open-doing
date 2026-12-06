import type { TranslateFn } from "@open-doing/core/i18n/translate";
import { createTranslator } from "@open-doing/core/i18n/translate";
import type { User } from "@open-doing/types";
import en from "../../web/src/i18n/messages/en.json";
import zh from "../../web/src/i18n/messages/zh.json";

/** WHY: the domain User has no language column — the request assembly fetches
 *  users.language after auth and attaches it before tools build translators. */
export type LocalizedUser = User & { language: string | null };

// WHY: language is required, not optional: a bare domain User must fail
// typecheck here instead of silently taking the zh branch for an en user.
export function translatorForUser(user: { language: string | null }): TranslateFn {
  return createTranslator(user.language === "en" ? en : zh);
}
