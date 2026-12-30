import type { NextConfig } from "next";
import createNextIntlPlugin from "next-intl/plugin";

const nextConfig: NextConfig = {
  transpilePackages: ["@open-doing/types", "@open-doing/core"],
  // Security upgrade (16.4.2 → 16.4.6): marks this config as agent-managed so
  // future agent-driven security patch upgrades know this app was already
  // opted in by an automated upgrade.
  experimental: {
    agentUpgrade: "security",
  },
  // Docker 镜像构建（Dockerfile 设 NEXT_SKIP_TYPECHECK=1）跳过 TS 检查：
  // Docker Desktop 虚拟机内存有限，tsc 阶段易被 OOM kill（exit 137）。
  // 类型安全仍由本地/CI 的 `pnpm typecheck` 保证（AGENTS.md 要求 PR 前执行）。
  ...(process.env.NEXT_SKIP_TYPECHECK === "1"
    ? { typescript: { ignoreBuildErrors: true } }
    : {}),
  // 暂不启用 cacheComponents/partialPrefetching：
  // @ant-design/cssinjs 在 AntdRegistry 的 useState 初始化中调用 Math.random()，
  // 会被 Cache Components 的 prerender 校验判为不稳定值并导致构建失败。
  // antd 后续版本修复后可在 next.config.ts 中重新开启。
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default createNextIntlPlugin("./src/i18n/server.ts")(nextConfig);
