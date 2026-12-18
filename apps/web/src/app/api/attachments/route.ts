import { NextResponse, type NextRequest } from "next/server";

import { createProjectAttachment, createTaskAttachment, MAX_FILE_SIZE, type UploadFile } from "@open-doing/core/features/attachments/service";
import { createS3Storage, resolveStorageConfig } from "@open-doing/core/features/attachments/storage";
import { DomainError } from "@open-doing/core/lib/domain-error";

import { getCurrentUser } from "@/features/auth/session";
import { standardFailuresForRequest } from "@/lib/action-failure";

/**
 * 请求体总字节上限：MAX_FILE_SIZE 之外再放宽 6MB 给 multipart 边界与
 * 表单字段开销。`request.formData()` 会把整个 body 缓冲进内存，超限
 * 请求必须在解析前按 Content-Length 拒掉（无该头的 chunked 请求放行，
 * 由前置反代的 client_max_body_size 兜底）。
 */
const MAX_REQUEST_BYTES = MAX_FILE_SIZE + 6 * 1024 * 1024;

/** 从 multipart 表单取非空字符串字段。 */
function stringField(form: FormData, name: string): string | null {
  const value = form.get(name);
  return typeof value === "string" && value.length > 0 ? value : null;
}

/**
 * POST /api/attachments —— 附件上传入口（multipart form）。
 *
 * `file`（File）+ `taskId` 或 `projectId` 二选一；挂靠上下文的可见性与
 * 团队角色校验都在 service 层完成，路由只做会话与入参兜底。
 * 失败统一为 `{ ok: false, errors: { form } }`（经请求 locale 翻译，
 * 与 actions 层同源）；未知错误不透传内部细节，返回 500。
 */
export async function POST(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  const failures = await standardFailuresForRequest();

  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
    return NextResponse.json(failures.custom("attachments.fileTooLarge"), { status: 400 });
  }

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json(failures.custom("attachments.fileRequired"), { status: 400 });
  }

  const taskId = stringField(form!, "taskId");
  const projectId = stringField(form!, "projectId");
  if ((taskId === null) === (projectId === null)) {
    return NextResponse.json(failures.custom("attachments.invalidTarget"), { status: 400 });
  }

  try {
    const storage = createS3Storage(resolveStorageConfig());
    const uploadFile: UploadFile = {
      name: file.name,
      mimeType: file.type || "application/octet-stream",
      size: file.size,
      body: Buffer.from(await file.arrayBuffer()),
    };
    const data = taskId
      ? await createTaskAttachment({ actorId: user.id, taskId, file: uploadFile, storage })
      : await createProjectAttachment({
          actorId: user.id,
          projectId: projectId as string,
          file: uploadFile,
          storage,
        });
    return NextResponse.json({ ok: true, data });
  } catch (error) {
    if (error instanceof DomainError && error.i18n) {
      return NextResponse.json(failures.custom(error.i18n.key, error.i18n.params), { status: 400 });
    }
    console.error("[attachments] 附件上传失败", error);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
