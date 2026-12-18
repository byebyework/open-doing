import { NextResponse, type NextRequest } from "next/server";

import { getAttachmentForDownload } from "@open-doing/core/features/attachments/service";
import { createS3Storage, resolveStorageConfig } from "@open-doing/core/features/attachments/storage";
import { DomainError } from "@open-doing/core/lib/domain-error";

import { getCurrentUser } from "@/features/auth/session";

/**
 * RFC 5987 的 ASCII 兜底文件名：非打印 ASCII 一律换成 `_`，`"` 转义为
 * `\"`，保证 quoted-string 恒为合法形态。
 */
function asciiFallbackFileName(fileName: string): string {
  return fileName.replace(/[^\x20-\x7e]/g, "_").replace(/"/g, '\\"');
}

/**
 * GET /api/attachments/{fileId}/download —— 附件下载入口。
 *
 * 可见性（个人仅 owner / 团队成员）由 service 层判定，不可见与不存在
 * 一律按 404 返回，不泄露存在性。文件名按 RFC 5987 双写：ASCII 兜底
 * `filename=` + UTF-8 编码的 `filename*=`，中文原文件名原样回传。
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ fileId: string }> },
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  const { fileId } = await params;

  try {
    const download = await getAttachmentForDownload(fileId, user.id);
    const object = await createS3Storage(resolveStorageConfig()).get(download.objectKey);

    return new NextResponse(object.stream, {
      headers: {
        "Content-Type": download.contentType,
        "Content-Length": String(download.sizeBytes),
        "x-content-type-options": "nosniff",
        "Content-Disposition": `attachment; filename="${asciiFallbackFileName(download.meta.fileName)}"; filename*=UTF-8''${encodeURIComponent(download.meta.fileName)}`,
      },
    });
  } catch (error) {
    if (error instanceof DomainError && error.i18n?.key === "attachments.notFound") {
      return NextResponse.json({ ok: false }, { status: 404 });
    }
    console.error("[attachments] 附件下载失败", error);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
