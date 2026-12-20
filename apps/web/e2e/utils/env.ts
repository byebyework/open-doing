/**
 * Playwright e2e 环境的显式配置。
 *
 * 该模块同时被 playwright.config.ts（启动 dev server 前注入环境变量）、
 * global-setup.ts（迁移与清库）和 spec（cron 鉴权）引用。
 *
 * 约束（对应 Track X Task 2 / Review Focus 1）：
 * - DATABASE_URL 只能指向独立的 Playwright 库 `open_doing_e2e`；
 * - 绝不能指向开发库 `open_doing` 或 Vitest 测试库 `open_doing_test`；
 * - BETTER_AUTH_SECRET / CRON_SECRET 仅为测试值，不用于任何真实环境。
 */
/**
 * 连接参数与 `scripts/e2e-with-db-guard.sh` 保持一致：默认本机 5433（docker
 * compose 的 PostgreSQL 映射端口），可用 `PGUSER` / `PGPASSWORD` /
 * `PGHOST` / `PGPORT` 覆盖（例如端口冲突时换用其他端口）。
 * 端口变量两种写法都接受：libpq 的 `PGPORT`，以及 docker compose 的
 * `${PG_PORT}` 覆盖变量；两者同时存在时以 `PGPORT` 为准。
 * 库名固定为 `open_doing_e2e`，并由 `assertE2EDatabaseUrl` 再次校验。
 */
const E2E_DB_USER = encodeURIComponent(process.env.PGUSER ?? "open-doing");
const E2E_DB_PASSWORD = encodeURIComponent(
  process.env.PGPASSWORD ?? "open-doing",
);
const E2E_DB_HOST = process.env.PGHOST ?? "localhost";
const E2E_DB_PORT = process.env.PGPORT ?? process.env.PG_PORT ?? "5433";

export const E2E_DATABASE_URL = `postgres://${E2E_DB_USER}:${E2E_DB_PASSWORD}@${E2E_DB_HOST}:${E2E_DB_PORT}/open_doing_e2e`;

export const E2E_AUTH_SECRET = "e2e-session-secret-not-for-production";
export const E2E_CRON_SECRET = "e2e-cron-secret-not-for-production";

/**
 * 附件对象存储（S3 / MinIO）：默认与 dev compose 的 MinIO（localhost:9000）
 * 和 dev bucket（`open-doing-attachments`，需一次性手动建好）共用——e2e 结束
 * 只 TRUNCATE 附件行，对象遗留为孤儿（AGENTS.md 已接受该口径）。可用同名
 * 环境变量整体覆盖（如换独立 e2e bucket）。
 */
export const E2E_S3_ENDPOINT = process.env.S3_ENDPOINT ?? "http://127.0.0.1:9000";
export const E2E_S3_BUCKET = process.env.S3_BUCKET ?? "open-doing-attachments";
export const E2E_S3_ACCESS_KEY_ID = process.env.S3_ACCESS_KEY_ID ?? "minioadmin";
export const E2E_S3_SECRET_ACCESS_KEY =
  process.env.S3_SECRET_ACCESS_KEY ?? "minioadmin";

/** e2e dev server 端口：与宿主机 `pnpm dev` (3000) 错开。 */
export const E2E_PORT = 3100;
export const E2E_BASE_URL = `http://127.0.0.1:${E2E_PORT}`;

/**
 * 断言连接串指向 `open_doing_e2e`。
 *
 * 在任何迁移 / TRUNCATE 之前调用；不匹配时直接抛错终止整套用例，
 * 避免误清开发库或 Vitest 测试库。
 */
export function assertE2EDatabaseUrl(url: string): void {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(`[e2e] 非法的 DATABASE_URL：${url}`);
  }

  const database = parsed.pathname.replace(/^\//, "");
  if (database !== "open_doing_e2e") {
    throw new Error(
      `[e2e] 拒绝执行：DATABASE_URL 必须指向 open_doing_e2e，实际为「${database}」`,
    );
  }
}
