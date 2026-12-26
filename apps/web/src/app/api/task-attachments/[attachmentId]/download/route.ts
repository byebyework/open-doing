import { NextResponse, type NextRequest } from "next/server";

import { getCurrentUser } from "@/features/auth/session";
import { DomainError } from "@open-doing/core/lib/domain-error";
import { getTaskAttachmentForDownload } from "@open-doing/core/features/task-attachments/service";
import {
  createS3Storage,
  resolveStorageConfig,
} from "@open-doing/core/features/task-attachments/storage";

function asciiFallbackFileName(fileName: string): string {
  return fileName.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, '\\"');
}

export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ attachmentId: string }> },
) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ ok: false }, { status: 401 });

  const { attachmentId } = await params;

  try {
    const download = await getTaskAttachmentForDownload(attachmentId, user.id);
    const object = await createS3Storage(resolveStorageConfig()).get(download.objectKey);

    return new NextResponse(object.stream, {
      headers: {
        "Content-Type": download.contentType,
        "Content-Length": String(download.sizeBytes),
        "X-Content-Type-Options": "nosniff",
        "Content-Disposition": `attachment; filename="${asciiFallbackFileName(download.meta.fileName)}"; filename*=UTF-8''${encodeURIComponent(download.meta.fileName)}`,
      },
    });
  } catch (error) {
    if (error instanceof DomainError && error.i18n?.key === "taskAttachments.notFound") {
      return NextResponse.json({ ok: false }, { status: 404 });
    }
    console.error("[task-attachments] download failed", error);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
