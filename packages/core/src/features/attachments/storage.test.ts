import { describe, expect, it } from "vitest";

import { resolveStorageConfig } from "./storage";

const fullEnv = {
  S3_ENDPOINT: "http://localhost:9000",
  S3_BUCKET: "open-doing-attachments",
  S3_ACCESS_KEY_ID: "minio-root",
  S3_SECRET_ACCESS_KEY: "minio-password",
};

describe("resolveStorageConfig", () => {
  it("全量环境变量解析出完整配置", () => {
    expect(resolveStorageConfig({ ...fullEnv })).toEqual({
      endpoint: "http://localhost:9000",
      bucket: "open-doing-attachments",
      accessKeyId: "minio-root",
      secretAccessKey: "minio-password",
      region: undefined,
    });
  });

  it("S3_REGION 可选，提供时透传", () => {
    expect(resolveStorageConfig({ ...fullEnv, S3_REGION: "us-east-1" }).region).toBe(
      "us-east-1",
    );
  });

  it.each([
    ["S3_ENDPOINT"],
    ["S3_BUCKET"],
    ["S3_ACCESS_KEY_ID"],
    ["S3_SECRET_ACCESS_KEY"],
  ])("缺少 %s 时 throw 且消息点名变量", (name) => {
    const env = { ...fullEnv };
    delete env[name as keyof typeof fullEnv];

    expect(() => resolveStorageConfig(env)).toThrow(name);
  });
});
