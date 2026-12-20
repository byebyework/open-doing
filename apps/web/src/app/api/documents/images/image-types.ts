/**
 * 图片上传/回源共享常量：白名单扩展名、大小上限、对象前缀与
 * 扩展名 → Content-Type 映射。回源 Content-Type 一律按扩展名推导，
 * 不信任存储元数据（防止 Content-Type 混淆）。
 */

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;

export const IMAGE_KEY_PREFIX = "document-images";

export const EXTENSION_CONTENT_TYPES: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

export const ALLOWED_IMAGE_EXTENSIONS = new Set(Object.keys(EXTENSION_CONTENT_TYPES));

export function extensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot + 1).toLowerCase();
}
