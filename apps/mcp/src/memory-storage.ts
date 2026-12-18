import type { AttachmentStorage } from "@open-doing/core/features/attachments/storage";

/**
 * 内存版 AttachmentStorage：body 原样存 Map，get 时回放成一次性 stream。
 * 只服务测试（mcp tools / resources 套件不依赖真实 MinIO）。
 */
export function memoryStorage(): AttachmentStorage & {
  objects: Map<string, Buffer>;
} {
  const objects = new Map<string, Buffer>();
  return {
    objects,
    async put({ body, key }) {
      objects.set(
        key,
        body instanceof Buffer ? body : Buffer.from(await new Response(body).arrayBuffer()),
      );
    },
    async get(key) {
      const body = objects.get(key);
      if (!body) throw new Error(`object not found: ${key}`);
      return {
        stream: new ReadableStream({
          start(controller) {
            controller.enqueue(body);
            controller.close();
          },
        }),
        contentType: "application/octet-stream",
        contentLength: body.byteLength,
      };
    },
    async remove(key) {
      objects.delete(key);
    },
  };
}
