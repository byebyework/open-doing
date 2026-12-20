import { createS3Storage, resolveStorageConfig } from "@open-doing/core/features/documents/storage";
import { parseUploadedAvatarKey } from "@open-doing/core/features/users/avatar";

/** 尽力删除旧的上传头像对象；失败只记日志（孤儿对象可接受，与文档图片策略一致）。 */
export async function removeUploadedAvatarObject(image: string | null): Promise<void> {
  const key = parseUploadedAvatarKey(image);
  if (!key) return;
  try {
    await createS3Storage(resolveStorageConfig()).remove(key);
  } catch (error) {
    console.error("[avatars] 删除旧头像失败", error);
  }
}
