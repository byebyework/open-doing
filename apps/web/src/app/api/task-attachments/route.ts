import { NextResponse, type NextRequest } from "next/server";

import { getCurrentUser } from "@/features/auth/session";
import { standardFailuresForRequest } from "@/lib/action-failure";
import { DomainError } from "@open-doing/core/lib/domain-error";
import {
  MAX_TASK_ATTACHMENT_FILE_SIZE,
  createTaskAttachment,
  type UploadTaskAttachmentFile,
} from "@open-doing/core/features/task-attachments/service";
import {
  createS3Storage,
  resolveStorageConfig,
} from "@open-doing/core/features/task-attachments/storage";

const MAX_REQUEST_BYTES = MAX_TASK_ATTACHMENT_FILE_SIZE + 6 * 1024 * 1024;

function stringField(form: FormData, name: string): string | null {
  const value = form.get(name);
  return typeof value === "string" && value.length > 0 ? value : null;
}

export async function POST(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });

  const failures = await standardFailuresForRequest();
  const contentLength = Number(request.headers.get("content-length"));
  if (Number.isFinite(contentLength) && contentLength > MAX_REQUEST_BYTES) {
    return NextResponse.json(failures.custom("taskAttachments.fileTooLarge"), { status: 400 });
  }

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json(failures.custom("taskAttachments.fileRequired"), { status: 400 });
  }

  const taskId = stringField(form!, "taskId");
  if (!taskId) {
    return NextResponse.json(failures.custom("taskAttachments.invalidTarget"), { status: 400 });
  }

  try {
    const uploadFile: UploadTaskAttachmentFile = {
      name: file.name,
      mimeType: file.type || "application/octet-stream",
      size: file.size,
      body: Buffer.from(await file.arrayBuffer()),
    };
    const data = await createTaskAttachment({
      actorId: user.id,
      taskId,
      file: uploadFile,
      storage: createS3Storage(resolveStorageConfig()),
    });
    return NextResponse.json({ ok: true, data });
  } catch (error) {
    if (error instanceof DomainError && error.i18n) {
      return NextResponse.json(
        failures.custom(error.i18n.key, error.i18n.params),
        { status: 400 },
      );
    }
    console.error("[task-attachments] upload failed", error);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
