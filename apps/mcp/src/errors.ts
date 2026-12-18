import type { CallToolResult } from "@modelcontextprotocol/sdk/types.js";

import type { TranslateFn } from "@open-doing/core/i18n/translate";
import { TaskPermissionError } from "@open-doing/core/features/tasks/permissions";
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

// WHY: core task services throw bare i18n keys (taskNotFound, dueDateFormat, …)
// meant for the action layer's `tasks.` prefixing (features/*/actions.ts); the
// MCP translator resolves full catalog paths only, so bare keys are namespaced
// here before translation. TaskPermissionError carries no i18n channel — map it
// to errors.forbidden the same way the web actions do. Task services are the
// only bare-key throwers reachable from these tools; other read paths return
// null instead of throwing.
function normalizeToolError(error: unknown): unknown {
  if (error instanceof TaskPermissionError) {
    return new DomainError(error.message, undefined, { key: "errors.forbidden" });
  }
  if (error instanceof DomainError && error.i18n && !error.i18n.key.includes(".")) {
    return new DomainError(error.message, error.field, {
      key: `tasks.${error.i18n.key}`,
      params: error.i18n.params,
    });
  }
  return error;
}

// WHY: keyed tool errors can only surface from inside the try — run() failures
// (including requireTool denials) funnel through toToolError so every tool in
// the server answers failures with the same two-block shape.
export async function respond(t: TranslateFn, run: () => Promise<unknown>): Promise<CallToolResult> {
  try {
    return { content: [{ type: "text", text: JSON.stringify(await run()) }] };
  } catch (error) {
    return toToolError(normalizeToolError(error), t);
  }
}
