import type { TranslateFn } from "@open-doing/core/i18n/translate";
import { createTranslator } from "@open-doing/core/i18n/translate";
import en from "../../web/src/i18n/messages/en.json";
import zh from "../../web/src/i18n/messages/zh.json";

/** WHY: the domain User type has no language column; callers pass the key owner's
 *  users.language (fetched after auth) so tool errors follow the single source of truth. */
export function translatorForUser(user: { language?: string | null }): TranslateFn {
  return createTranslator(user.language === "en" ? en : zh);
}
