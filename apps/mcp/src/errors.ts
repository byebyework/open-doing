import type { TranslateFn } from "@open-doing/core/i18n/translate";
import { DomainError } from "@open-doing/core/lib/domain-error";
import { domainFailureWith } from "@open-doing/core/lib/domain-failure";

// WHY: a type alias (not an interface) — object literal types get an implicit
// index signature, which the SDK's CallToolResult (zod catchall) requires.
export type ToolErrorResult = {
  content: [{ type: "text"; text: string }, { type: "text"; text: string }];
  isError: true;
};

export function toToolError(error: unknown, t: TranslateFn): ToolErrorResult {
  const failure = domainFailureWith(t, t("errors.operationFailed"))(error);
  const code =
    error instanceof DomainError ? error.i18n?.key ?? "internalError" : "internalError";
  const [message] = Object.values(failure.errors);

  return {
    content: [
      { type: "text", text: message },
      { type: "text", text: code },
    ],
    isError: true,
  };
}
