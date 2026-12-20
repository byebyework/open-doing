import { NextResponse, type NextRequest } from "next/server";

import { createS3Storage, resolveStorageConfig } from "@open-doing/core/features/documents/storage";
import {
  AVATAR_EXTENSION_CONTENT_TYPES,
  AVATAR_KEY_PREFIX,
  MAX_AVATAR_BYTES,
  avatarExtensionOf,
  uploadedAvatarUrl,
} from "@open-doing/core/features/users/avatar";
import { updateUserImage } from "@open-doing/core/features/users/service";

import { getCurrentUser } from "@/features/auth/session";
import { removeUploadedAvatarObject } from "@/features/users/avatar-storage";
import { standardFailuresForRequest } from "@/lib/action-failure";

/**
 * POST /api/avatars —— 上传自定义头像（multipart `file`）。
 *
 * 扩展名白名单 png/jpg/jpeg/gif/webp（拒绝 svg），≤2MB；落对象
 * `avatars/{uuid}.{ext}` 并把 `/api/avatars/i/{uuid}.{ext}` 写入
 * `users.image`。成功后尽力删除旧上传对象，写库失败则清理新对象。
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
    return NextResponse.json(failures.custom("users.avatar.required"), { status: 400 });
  }
  if (file.size > MAX_AVATAR_BYTES) {
    return NextResponse.json(failures.custom("users.avatar.tooLarge"), { status: 400 });
  }
  const extension = avatarExtensionOf(file.name);
  const contentType = AVATAR_EXTENSION_CONTENT_TYPES[extension];
  if (!contentType) {
    return NextResponse.json(failures.custom("users.avatar.typeNotAllowed"), {
      status: 400,
    });
  }

  const key = `${crypto.randomUUID()}.${extension}`;
  const image = uploadedAvatarUrl(key);
  try {
    const body = Buffer.from(await file.arrayBuffer());
    await createS3Storage(resolveStorageConfig()).put({
      key: `${AVATAR_KEY_PREFIX}/${key}`,
      body,
      contentType,
      contentLength: body.length,
    });
    const { previous } = await updateUserImage({ userId: user.id, image });
    await removeUploadedAvatarObject(previous);
    return NextResponse.json({ ok: true, data: { image } });
  } catch (error) {
    console.error("[avatars] 头像上传失败", error);
    await removeUploadedAvatarObject(image);
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
