import { NextResponse, type NextRequest } from "next/server";

import { safeAvatarPath } from "@open-doing/core/features/users/avatar";
import { getUserImage } from "@open-doing/core/features/users/service";

import { getCurrentUser } from "@/features/auth/session";

const UUID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function notFound(): NextResponse {
  return NextResponse.json(
    { ok: false },
    { status: 404, headers: { "Cache-Control": "no-store" } },
  );
}

/**
 * GET /api/avatars/u/{userId} —— 头像解析路由。
 *
 * 会话鉴权；查 `users.image` 并仅对受控的相对路径（预置静态 SVG 或上传
 * 回源路径）302；无头像/未知用户/非法值一律 404（`UserAvatar` 叠层
 * `<img>` 加载失败后露出字母头像）。`no-store` 保证切换头像后下一次
 * 渲染立即生效。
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
  // WHY: 非 UUID（如空串哨兵、团队 id）直接 404，避免 Postgres uuid 报错变 500。
  if (!UUID_PATTERN.test(userId)) {
    return notFound();
  }

  let image: string | null = null;
  try {
    image = await getUserImage(userId);
  } catch (error) {
    console.error("[avatars] 头像解析失败", error);
  }

  const path = safeAvatarPath(image);
  if (!path) {
    return notFound();
  }

  const response = NextResponse.redirect(new URL(path, request.url), 302);
  response.headers.set("Cache-Control", "no-store");
  return response;
}
