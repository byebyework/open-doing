/**
 * 附件上传（XHR）：唯一需要上传进度回调的场景走 `XMLHttpRequest`，
 * `fetch` 不暴露 `upload.onprogress`。
 *
 * 失败抛 `Error(message)`，message 取服务端已按请求 locale 翻译的
 * `errors.form` 文案，调用方直接展示；网络层失败 message 为空，由调用方
 * 兜底为通用网络错误文案。
 */
export interface UploadAttachmentInput {
  file: File;
  taskId?: string;
  projectId?: string;
  /** 0 ~ 100 的上传百分比回调（XHR `upload.onprogress`）。 */
  onProgress?: (percent: number) => void;
}

interface UploadResponsePayload {
  ok: boolean;
  errors?: { form?: string };
}

export async function uploadAttachment({
  file,
  taskId,
  projectId,
  onProgress,
}: UploadAttachmentInput): Promise<void> {
  const body = new FormData();
  body.append("file", file);
  if (taskId) body.append("taskId", taskId);
  if (projectId) body.append("projectId", projectId);

  const payload = await new Promise<UploadResponsePayload | null>(
    (resolve, reject) => {
      const xhr = new XMLHttpRequest();
      xhr.open("POST", "/api/attachments");
      xhr.responseType = "json";
      xhr.upload.onprogress = (event) => {
        if (!onProgress || !event.lengthComputable || event.total === 0) return;
        onProgress(Math.round((event.loaded / event.total) * 100));
      };
      xhr.onload = () => {
        // responseType "json" 在非 JSON 响应（如代理 502 页面）下为 null。
        resolve(xhr.response as UploadResponsePayload | null);
      };
      xhr.onerror = () => {
        reject(new Error(""));
      };
      xhr.send(body);
    },
  );

  if (!payload?.ok) {
    throw new Error(payload?.errors?.form ?? "");
  }
}
