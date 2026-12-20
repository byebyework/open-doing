export const AVATAR_PRESETS = [
  "cat",
  "bear",
  "panda",
  "bunny",
  "frog",
  "chick",
  "penguin",
  "cloud",
  "cactus",
  "mushroom",
  "flower",
  "planet",
] as const;

export type AvatarPresetId = (typeof AVATAR_PRESETS)[number];

export function isAvatarPresetId(value: string): value is AvatarPresetId {
  return (AVATAR_PRESETS as readonly string[]).includes(value);
}

export function presetImageUrl(id: AvatarPresetId): string {
  return `/avatars/presets/${id}.svg`;
}

export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

export const AVATAR_EXTENSION_CONTENT_TYPES: Readonly<Record<string, string>> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
};

export function avatarExtensionOf(name: string): string {
  const dot = name.lastIndexOf(".");
  return dot === -1 ? "" : name.slice(dot + 1).toLowerCase();
}

export const AVATAR_KEY_PREFIX = "avatars";

export function uploadedAvatarUrl(key: string): string {
  return `/api/avatars/i/${key}`;
}

const UPLOADED_AVATAR_PATTERN =
  /^\/api\/avatars\/i\/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})\.(png|jpg|jpeg|gif|webp)$/i;

const PRESET_AVATAR_PATTERN = /^\/avatars\/presets\/([a-z]+)\.svg$/;

export function parseUploadedAvatarKey(image: string | null): string | null {
  if (!image) return null;
  const match = UPLOADED_AVATAR_PATTERN.exec(image);
  if (!match) return null;
  return `${AVATAR_KEY_PREFIX}/${match[1]}.${match[2]!.toLowerCase()}`;
}

export function safeAvatarPath(image: string | null): string | null {
  if (!image) return null;
  const preset = PRESET_AVATAR_PATTERN.exec(image);
  if (preset && isAvatarPresetId(preset[1]!)) return image;
  if (parseUploadedAvatarKey(image) !== null) return image;
  return null;
}
