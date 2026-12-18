import {
  DeleteObjectCommand,
  GetObjectCommand,
  PutObjectCommand,
  S3Client,
} from "@aws-sdk/client-s3";

/**
 * MinIO / S3 对象存储薄封装。
 *
 * 接口收窄成 put / get / remove 三个方法（spec「存储封装」），便于测试时
 * 伪造内存版 storage，不依赖真实 MinIO。`forcePathStyle: true` 是 MinIO
 * 的要求（桶名走路径而不是虚拟主机）。
 */

export interface AttachmentStorage {
  put(input: {
    key: string;
    body: ReadableStream | Buffer;
    contentType: string;
    contentLength: number;
  }): Promise<void>;
  get(key: string): Promise<{
    stream: ReadableStream;
    contentType: string;
    contentLength: number;
  }>;
  remove(key: string): Promise<void>;
}

export interface S3StorageConfig {
  endpoint: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** MinIO 可给占位值；缺省落 us-east-1。 */
  region?: string;
}

const REQUIRED_STORAGE_ENV_VARS = [
  "S3_ENDPOINT",
  "S3_BUCKET",
  "S3_ACCESS_KEY_ID",
  "S3_SECRET_ACCESS_KEY",
] as const;

/** 从环境变量解析存储配置；缺必填变量时 throw，消息点名缺失变量。 */
export function resolveStorageConfig(
  env: NodeJS.ProcessEnv = process.env,
): S3StorageConfig {
  const missing = REQUIRED_STORAGE_ENV_VARS.filter((name) => !env[name]);
  if (missing.length > 0) {
    throw new Error(`缺少 S3 存储环境变量: ${missing.join(", ")}`);
  }
  return {
    endpoint: env.S3_ENDPOINT!,
    bucket: env.S3_BUCKET!,
    accessKeyId: env.S3_ACCESS_KEY_ID!,
    secretAccessKey: env.S3_SECRET_ACCESS_KEY!,
    region: env.S3_REGION,
  };
}

export function createS3Storage(config: S3StorageConfig): AttachmentStorage {
  const client = new S3Client({
    endpoint: config.endpoint,
    region: config.region ?? "us-east-1",
    credentials: {
      accessKeyId: config.accessKeyId,
      secretAccessKey: config.secretAccessKey,
    },
    forcePathStyle: true,
  });

  return {
    async put({ key, body, contentType, contentLength }) {
      await client.send(
        new PutObjectCommand({
          Bucket: config.bucket,
          Key: key,
          Body: body,
          ContentType: contentType,
          ContentLength: contentLength,
        }),
      );
    },
    async get(key) {
      const result = await client.send(
        new GetObjectCommand({ Bucket: config.bucket, Key: key }),
      );
      if (!result.Body) {
        throw new Error(`S3 对象无内容: ${key}`);
      }
      return {
        stream: result.Body.transformToWebStream(),
        contentType: result.ContentType ?? "application/octet-stream",
        contentLength: result.ContentLength ?? 0,
      };
    },
    async remove(key) {
      await client.send(
        new DeleteObjectCommand({ Bucket: config.bucket, Key: key }),
      );
    },
  };
}
