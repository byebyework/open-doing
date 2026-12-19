/** 上传成功响应体（POST /api/documents/images 的 `data`）。 */
export interface UploadedDocumentImage {
  key: string;
  url: string;
}

/**
 * 文档图片上传（XHR 才有 upload.onprogress，fetch 没有）。
 * onprogress 收到 0-100 整数百分比；非 2xx / ok:false / 网络失败一律 reject，
 * message 优先取服务端翻译过的表单错误。
 */
export function uploadDocumentImage(
  file: File,
  onProgress?: (percent: number) => void,
): Promise<UploadedDocumentImage> {
  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/documents/images");
    xhr.responseType = "json";
    if (xhr.upload) {
      xhr.upload.onprogress = (event) => {
        if (event.lengthComputable && event.total > 0) {
          onProgress?.(Math.min(100, Math.round((event.loaded / event.total) * 100)));
        }
      };
    }
    xhr.onload = () => {
      const body: unknown = xhr.response;
      if (xhr.status >= 200 && xhr.status < 300 && isUploaded(body)) {
        resolve(body.data);
        return;
      }
      reject(new Error(readFailureMessage(body, xhr.status)));
    };
    xhr.onerror = () => reject(new Error("network"));
    const form = new FormData();
    form.append("file", file);
    xhr.send(form);
  });
}

function isUploaded(body: unknown): body is { ok: true; data: UploadedDocumentImage } {
  if (typeof body !== "object" || body === null) return false;
  const candidate = body as { ok?: unknown; data?: { key?: unknown; url?: unknown } };
  return (
    candidate.ok === true &&
    typeof candidate.data?.key === "string" &&
    typeof candidate.data?.url === "string"
  );
}

function readFailureMessage(body: unknown, status: number): string {
  const form = (body as { errors?: { form?: unknown } } | null)?.errors?.form;
  return typeof form === "string" && form !== "" ? form : `HTTP ${status}`;
}
