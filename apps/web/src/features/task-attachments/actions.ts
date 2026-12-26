"use server";

import { getCurrentUser } from "@/features/auth/session";
import type { ActionResult } from "@/features/auth/actions";
import { standardFailuresForRequest } from "@/lib/action-failure";
import { DomainError } from "@open-doing/core/lib/domain-error";
import type { TaskAttachmentItem } from "@open-doing/types";
import { deleteTaskAttachment } from "@open-doing/core/features/task-attachments/service";
import {
  createS3Storage,
  resolveStorageConfig,
} from "@open-doing/core/features/task-attachments/storage";

export async function deleteTaskAttachmentAction(
  attachmentId: string,
): Promise<ActionResult<TaskAttachmentItem>> {
  const user = await getCurrentUser();
  if (!user) return (await standardFailuresForRequest()).notLoggedIn();

  try {
    const data = await deleteTaskAttachment({
      attachmentId,
      actorId: user.id,
      storage: createS3Storage(resolveStorageConfig()),
    });
    return { ok: true, data };
  } catch (error) {
    const failures = await standardFailuresForRequest();
    if (error instanceof DomainError && error.i18n) {
      return {
        ok: false,
        errors: {
          [error.field ?? "form"]: failures.custom(error.i18n.key, error.i18n.params).errors.form!,
        },
      };
    }
    console.error("[task-attachments] delete action failed", error);
    return failures.unexpected();
  }
}
