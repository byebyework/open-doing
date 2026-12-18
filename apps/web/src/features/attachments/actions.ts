"use server";

import { revalidatePath } from "next/cache";

import { deleteAttachment } from "@open-doing/core/features/attachments/service";
import {
  createS3Storage,
  resolveStorageConfig,
} from "@open-doing/core/features/attachments/storage";
import { DomainError } from "@open-doing/core/lib/domain-error";

import type { ActionResult } from "@/features/auth/actions";
import { getCurrentUser } from "@/features/auth/session";
import { standardFailuresForRequest } from "@/lib/action-failure";

type Failure = Extract<ActionResult<never>, { ok: false }>;

/** 领域错误 -> 字段错误；未知错误只返回通用提示，避免泄露内部信息。 */
async function toFailure(error: unknown): Promise<Failure> {
  if (error instanceof DomainError) {
    // AttachmentError 的 key 已带 attachments 前缀；无 i18n 通道时回退 message（zh 兜底）。
    if (error.i18n) {
      const failures = await standardFailuresForRequest();
      return {
        ok: false,
        errors: {
          [error.field ?? "form"]: failures
            .custom(error.i18n.key, error.i18n.params).errors.form!,
        },
      };
    }
    return { ok: false, errors: { [error.field ?? "form"]: error.message } };
  }

  console.error("[attachments] Server Action 执行失败", error);
  return (await standardFailuresForRequest()).unexpected();
}

/**
 * 删除附件（上传者本人或 owner/admin，服务层校验）。
 *
 * 项目附件删除后失效两个项目详情路由的缓存（个人任务页不在其列）；
 * 任务附件（projectId 为 null）不触发 revalidate。
 */
export async function deleteAttachmentAction(
  fileId: string,
): Promise<ActionResult<{ projectId: string | null }>> {
  const user = await getCurrentUser();
  if (!user) {
    return (await standardFailuresForRequest()).notLoggedIn();
  }

  try {
    const storage = createS3Storage(resolveStorageConfig());
    const data = await deleteAttachment({ fileId, actorId: user.id, storage });
    if (data.projectId !== null) {
      revalidatePath("/space/personal/projects/[projectSlug]", "page");
      revalidatePath("/space/[teamSlug]/projects/[projectSlug]", "page");
    }
    return { ok: true, data: { projectId: data.projectId } };
  } catch (error) {
    return toFailure(error);
  }
}
