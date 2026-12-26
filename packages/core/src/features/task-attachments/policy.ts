/**
 * Browser-safe task attachment policy.
 *
 * Keep this module free of database, filesystem, and Node-only imports so client
 * forms can validate selected files before uploading. The server service reuses
 * the same constants and extension allowlist as its authoritative validation.
 */

/** Single attachment size limit: 20MB. */
export const MAX_TASK_ATTACHMENT_FILE_SIZE = 20 * 1024 * 1024;

const ALLOWED_EXTENSIONS = new Set([
  "pdf",
  "doc",
  "docx",
  "xls",
  "xlsx",
  "ppt",
  "pptx",
  "png",
  "jpg",
  "jpeg",
  "gif",
  "webp",
  "txt",
  "md",
  "zip",
]);

export const TASK_ATTACHMENT_ALLOWED_EXTENSIONS = Object.freeze(
  Array.from(ALLOWED_EXTENSIONS),
);

export function isAllowedTaskAttachmentFileName(name: string): boolean {
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || dot === name.length - 1) return false;
  return ALLOWED_EXTENSIONS.has(name.slice(dot + 1).toLowerCase());
}
