import { NextResponse, type NextRequest } from "next/server";

import { createS3Storage, resolveStorageConfig } from "@open-doing/core/features/documents/storage";
import {
  AVATAR_EXTENSION_CONTENT_TYPES,
  AVATAR_KEY_PREFIX,
  avatarExtensionOf,
} from "@open-doing/core/features/users/avatar";

import { getCurrentUser } from "@/features/auth/session";

/**
 * GET /api/avatars/i/{key} —— 上传头像回源。
 *
 * 仅会话用户可读；白名单扩展名之外的 key 一律 404（不区分不存在与格式
 * 不符）。Content-Type 按扩展名映射；key 含 uuid 故内容不可变。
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
  const contentType = AVATAR_EXTENSION_CONTENT_TYPES[avatarExtensionOf(key)];
  if (!contentType) {
    return NextResponse.json({ ok: false }, { status: 404 });
  }

  try {
    const object = await createS3Storage(resolveStorageConfig()).get(
      `${AVATAR_KEY_PREFIX}/${key}`,
    );
    return new NextResponse(object.stream, {
      headers: {
        "Content-Type": contentType,
        "Cache-Control": "private, max-age=31536000, immutable",
        "X-Content-Type-Options": "nosniff",
      },
    });
  } catch (error) {
    console.error("[avatars] 头像回源失败", error);
    return NextResponse.json({ ok: false }, { status: 404 });
  }
}
