import { afterEach, describe, expect, it, vi } from "vitest";
import { uploadTaskAttachment } from "./upload-task-attachment";

class MockXHR {
  static last: MockXHR | null = null;
  responseType = "";
  response: unknown = null;
  upload = { onprogress: null as null | ((event: { lengthComputable: boolean; loaded: number; total: number }) => void) };
  open = vi.fn();
  setRequestHeader = vi.fn();
  send = vi.fn();
  onload: (() => void) | null = null;
  onerror: (() => void) | null = null;

  constructor() {
    MockXHR.last = this;
  }
}

describe("uploadTaskAttachment", () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it("posts multipart form and reports progress then returns data", async () => {
    class SuccessXHR extends MockXHR {
      override send = vi.fn(() => {
        queueMicrotask(() => {
          this.upload.onprogress?.({ lengthComputable: true, loaded: 4, total: 10 });
          this.response = { ok: true, data: { id: "att-1" } };
          this.onload?.();
        });
      });
    }
    vi.stubGlobal("XMLHttpRequest", SuccessXHR);
    const onProgress = vi.fn();

    const data = await uploadTaskAttachment({
      file: new File(["bytes"], "a.txt"),
      taskId: "task-1",
      onProgress,
    });

    const xhr = SuccessXHR.last!;
    expect(xhr.open).toHaveBeenCalledWith("POST", "/api/task-attachments");
    expect(xhr.send).toHaveBeenCalledOnce();
    const body = xhr.send.mock.calls[0]?.[0] as FormData;
    expect(body.get("taskId")).toBe("task-1");
    expect(body.get("file")).toBeInstanceOf(File);
    expect(onProgress).toHaveBeenCalledWith(40);
    expect(data).toEqual({ id: "att-1" });
  });

  it("rejects with translated server error", async () => {
    class ErrorXHR extends MockXHR {
      override send = vi.fn(() => {
        queueMicrotask(() => {
          this.response = { ok: false, errors: { form: "bad type" } };
          this.onload?.();
        });
      });
    }
    vi.stubGlobal("XMLHttpRequest", ErrorXHR);

    await expect(
      uploadTaskAttachment({ file: new File(["x"], "a.exe"), taskId: "task-1" }),
    ).rejects.toThrow("bad type");
  });
});
