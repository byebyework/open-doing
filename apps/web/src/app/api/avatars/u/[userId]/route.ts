import { NextResponse, type NextRequest } from "next/server";

import { safeAvatarPath } from "@open-doing/core/features/users/avatar";
import { getUserImage } from "@open-doing/core/features/users/service";

import { getCurrentUser } from "@/features/auth/session";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// WHY: 1×1 透明 GIF。无头像时返回 200 透明图而非 404，否则 `<img>` 加载失败
// 会渲染破图占位（遮住/污染下面的字母头像）。
const TRANSPARENT_GIF = Buffer.from(
  "R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7",
  "base64",
);

function transparentPlaceholder(): NextResponse {
  return new NextResponse(new Uint8Array(TRANSPARENT_GIF), {
    status: 200,
    headers: {
      "Content-Type": "image/gif",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff",
    },
  });
}

/**
 * GET /api/avatars/u/{userId} —— 头像解析路由。
 *
 * 会话鉴权；查 `users.image` 并仅对受控的相对路径（预置静态 SVG 或上传
 * 回源路径）302；无头像/未知用户/非法值返回 200 的透明 1×1 GIF
 * （`UserAvatar` 叠层透出其下的字母头像，且不出现破图占位）。
 * `no-store` 保证切换头像后下一次渲染立即生效。
 */
export async function GET(
  request: NextRequest,
  { params }: { params: Promise<{ userId: string }> },
) {
  const user = await getCurrentUser();
  if (!user) {
    return NextResponse.json({ ok: false }, { status: 401 });
  }

  const { userId } = await params;
  // WHY: 非 UUID（如空串哨兵、团队 id）直接返回透明占位，避免 Postgres uuid 报错变 500。
  if (!UUID_PATTERN.test(userId)) {
    return transparentPlaceholder();
  }

  let image: string | null = null;
  try {
    image = await getUserImage(userId);
  } catch (error) {
    console.error("[avatars] 头像解析失败", error);
  }

  const path = safeAvatarPath(image);
  if (!path) {
    return transparentPlaceholder();
  }

  const response = NextResponse.redirect(new URL(path, request.url), 302);
  response.headers.set("Cache-Control", "no-store");
  return response;
}
