<img src="apps/web/public/logo.svg" width="72" alt="Open Doing logo">

# Open Doing

> 项目与任务进度管理——为人、为团队，也为他们使用的 AI 工具。

[English](README.md) | 简体中文

![license](https://img.shields.io/badge/license-MIT-blue) ![node](https://img.shields.io/badge/node-%E2%89%A520.11-brightgreen) ![pnpm](https://img.shields.io/badge/pnpm-10-orange) ![GHCR](https://img.shields.io/badge/GHCR-open--doing-lightgrey)

Open Doing 是基于 Next.js 与 PostgreSQL 的项目与任务**进度管理**系统：项目进度由任务自动聚合，团队一眼看清谁在扛什么，上级一眼看清工作进展。内嵌 **MCP 服务**，让 AI 工具（Claude、Cursor 等 MCP 客户端）读取项目与任务、查询进度摘要、更新任务或添加评论——权限与界面完全一致，按 API Key 限定范围。界面完全中英双语（English & 中文，无 URL 前缀即可切换）。

![项目列表与进度聚合](docs/readme/projects-list.zh.png)

![时刻倒计时卡片](docs/readme/moments.zh.png)

## 功能

**进度管理是核心**

- **项目** — 项目进度由任务自动聚合（百分比滚动计算），含状态、概览 / 任务 / 动态三个标签页与项目间依赖（阻塞 / 被阻塞，防环校验）。
- **任务** — 跨项目看板与列表视图，含里程碑、子任务、标签、优先级、进度条、行内状态切换与客户端分页。
- **Dashboard** — 个人看「今天该干嘛」（统计卡 + 今天/逾期任务）；团队看项目健康度、重要节点与成员负载。
- **分析** — 只读分析：个人完成趋势、积压、按时率、截止分布；团队吞吐、成员负载、项目健康度、僵尸任务；支持近 7 / 30 / 90 天。

**AI 工具通过 MCP 接入**

- **MCP 服务** — 面向 AI 客户端的 7 个工具，Streamable HTTP（`POST /mcp`）：列出 / 读取项目与任务、进度摘要、更新任务、添加评论。API Key 鉴权，每个 Key 绑定一个团队并可限定项目白名单——AI 的访问权限与界面完全一致。

**工作区其余部分**

- **日历** — 按月查看任务截止日期（月网格 + 本周清单 + 即将到期），只读。
- **动态** — 个人动态流。
- **标签** — 个人与团队标签管理及任务筛选。
- **设置** — 个人账户安全、任务提醒开关、语言（English / 中文）；团队信息、邀请、凭码、成员管理与危险操作。
- **国际化** — 完整中英双语（next-intl）；登录用户以 `users.language` 为准，匿名访客走 `od_locale` Cookie。

## 技术栈

- Next.js 16（App Router、Turbopack）+ React 19 + TypeScript
- Tailwind CSS 4 + 内置 shadcn/ui（Radix primitives）；所有 UI 动效基于 Motion（`motion/react`）
- PostgreSQL 16 + Drizzle ORM / drizzle-kit
- better-auth（数据库会话、注册码）
- Vitest + Playwright，pnpm workspaces

## Monorepo 结构

```
apps/
├── web/                 # Next.js 应用：页面、Server Actions、UI
└── mcp/                 # MCP 服务进程（POST /mcp、API Key 鉴权、7 个工具）

packages/
├── core/                # @open-doing/core：Drizzle schema、领域服务、迁移
└── types/               # @open-doing/types：共享可序列化类型与纯函数
```

依赖方向只能是 apps → core。完整说明见 [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md)。

## 快速开始

前置条件：Node.js ≥ 20.11、pnpm 10、Docker（Compose v2）。

```bash
pnpm install
docker compose up -d --wait
cp .env.example apps/web/.env.local
set -a; source apps/web/.env.local; set +a
pnpm db:migrate
pnpm dev
```

打开 http://localhost:3000 —— 未登录会看到营销首页；登录（或凭注册码注册）后进入个人仪表盘。

关键环境变量（从 `apps/web/.env.local` 解析，不是仓库根目录）：

| 变量 | 用途 |
|---|---|
| `DATABASE_URL` | 开发库（默认 `open_doing`） |
| `TEST_DATABASE_URL` | 仅测试使用的库（默认 `open_doing_test`）——测试会清空它，必须与 `DATABASE_URL` 不同 |
| `BETTER_AUTH_SECRET` | 会话签名密钥；生产环境必须换成强随机值 |
| `CRON_SECRET` | 到期扫描 cron 端点的鉴权密钥 |

> **易错点**：vitest 和 drizzle-kit **不会**读取 `apps/web/.env.local`。跑测试或迁移前先 `set -a; source apps/web/.env.local; set +a`，否则数据库用例会静默跳过。

示例数据、cron 端点约定、环境变量详情与部署方式见 [AGENTS.md](AGENTS.md)。

## 测试

- **单元 / 集成**（Vitest）：先加载环境变量，再执行 `pnpm test`。测试文件串行执行，使用 `TEST_DATABASE_URL`（重放迁移、用例间清库）。需要 Docker 已启动。
- **e2e**（Playwright，端口 3100，独立 `open_doing_e2e` 库）：先停掉 `pnpm dev`（Next 16 有同目录 dev 锁），再执行 `pnpm --filter @open-doing/web test:e2e`。首次需安装 Chromium：`pnpm --filter @open-doing/web exec playwright install chromium`。
- **类型检查**：干净 checkout 上先 `pnpm build`（路由类型由构建生成），再 `pnpm typecheck`。

详见 [AGENTS.md](AGENTS.md)。

## 文档

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) —— 系统是如何构建的
- [AGENTS.md](AGENTS.md) —— 贡献者 / Agent 指南：命令、约定、安全
- [docs/deploy-hk-server.md](docs/deploy-hk-server.md) / [docs/deploy-hk-pg.md](docs/deploy-hk-pg.md) —— 生产部署指南

## 许可证

[MIT](LICENSE)
