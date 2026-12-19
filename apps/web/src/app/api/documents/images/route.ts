import { NextResponse, type NextRequest } from "next/server";

import { createS3Storage, resolveStorageConfig } from "@open-doing/core/features/documents/storage";

import { getCurrentUser } from "@/features/auth/session";
import { standardFailuresForRequest } from "@/lib/action-failure";

import {
  ALLOWED_IMAGE_EXTENSIONS,
  extensionOf,
  IMAGE_KEY_PREFIX,
  MAX_IMAGE_BYTES,
} from "./image-types";

/**
 * POST /api/documents/images —— 文档编辑器图片上传入口（multipart）。
 *
 * 路由只做会话与入参兜底（大小 / 扩展名白名单，.svg 拒绝）；成功后
 * 以 `document-images/{uuid}.{ext}` 落对象存储，返回可回源的相对
 * url（`/api/documents/images/{key}`）。失败统一为
 * `{ ok: false, errors: { form } }`（经请求 locale 翻译）。
 */
export async function POST(request: NextRequest) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  const failures = await standardFailuresForRequest();

  const form = await request.formData().catch(() => null);
  const file = form?.get("file");
  if (!(file instanceof File) || file.size === 0) {
    return NextResponse.json(failures.custom("documents.imageRequired"), { status: 400 });
  }
  if (file.size > MAX_IMAGE_BYTES) {
    return NextResponse.json(failures.custom("documents.imageTooLarge"), { status: 400 });
  }
  const extension = extensionOf(file.name);
  if (!ALLOWED_IMAGE_EXTENSIONS.has(extension)) {
    return NextResponse.json(failures.custom("documents.imageTypeNotAllowed"), { status: 400 });
  }

  try {
    const key = `${crypto.randomUUID()}.${extension}`;
    const body = Buffer.from(await file.arrayBuffer());
    await createS3Storage(resolveStorageConfig()).put({
      key: `${IMAGE_KEY_PREFIX}/${key}`,
      body,
      contentType: file.type || "application/octet-stream",
      contentLength: body.length,
    });
    return NextResponse.json({
      ok: true,
      data: { key, url: `/api/documents/images/${key}` },
    });
  } catch (error) {
    console.error("[documents] 图片上传失败", error);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
