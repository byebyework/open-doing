import type { TaskAttachmentItem } from "@open-doing/types";

export interface UploadTaskAttachmentInput {
  file: File;
  taskId: string;
  onProgress?: (percent: number) => void;
}

interface UploadResponse {
  ok: boolean;
  data?: TaskAttachmentItem;
  errors?: { form?: string };
}

export function uploadTaskAttachment({
  file,
  taskId,
  onProgress,
}: UploadTaskAttachmentInput): Promise<TaskAttachmentItem> {
  const body = new FormData();
  body.append("file", file);
  body.append("taskId", taskId);

  return new Promise((resolve, reject) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/task-attachments");
    xhr.responseType = "json";
    xhr.upload.onprogress = (event) => {
      if (!onProgress || !event.lengthComputable || event.total === 0) return;
      onProgress(Math.round((event.loaded / event.total) * 100));
    };
    xhr.onload = () => {
      const payload = xhr.response as UploadResponse | null;
      if (payload?.ok && payload.data) {
        resolve(payload.data);
        return;
      }
      reject(new Error(payload?.errors?.form ?? ""));
    };
    xhr.onerror = () => reject(new Error(""));
    xhr.send(body);
  });
}
