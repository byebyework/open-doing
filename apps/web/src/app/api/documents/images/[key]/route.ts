import { NextResponse, type NextRequest } from "next/server";

import { createS3Storage, resolveStorageConfig } from "@open-doing/core/features/documents/storage";

import { getCurrentUser } from "@/features/auth/session";

import { extensionOf, EXTENSION_CONTENT_TYPES, IMAGE_KEY_PREFIX } from "../image-types";

/**
 * GET /api/documents/images/{key} —— 编辑器图片回源。
 *
 * 仅会话用户可读（API key 不放行）；未知 key 与非白名单扩展名一律 404，
 * 不区分「不存在」与「格式不符」，不泄露对象存在性。图片内容不可变
 * （key 含 uuid），缓存头放一年 immutable；Content-Type 按扩展名映射。
 */
export async function GET(
  _request: NextRequest,
  { params }: { params: Promise<{ key: string }> },
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  const { key } = await params;
  const contentType = EXTENSION_CONTENT_TYPES[extensionOf(key)];
  if (!contentType) {
    return NextResponse.json({ ok: false }, { status: 404 });
  }

  try {
    const object = await createS3Storage(resolveStorageConfig()).get(
      `${IMAGE_KEY_PREFIX}/${key}`,
    );
    return new NextResponse(object.stream, {
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "public, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("[documents] 图片回源失败", error);
    return NextResponse.json({ ok: false }, { status: 404 });
  }
}
