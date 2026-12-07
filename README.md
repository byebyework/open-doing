<img src="apps/web/public/logo.svg" width="72" alt="Open Doing logo">

# Open Doing

> Project & task progress management — for people, teams, and the AI tools they work with.

English | [简体中文](README.zh-CN.md)

![license](https://img.shields.io/badge/license-MIT-blue) ![node](https://img.shields.io/badge/node-%E2%89%A520.11-brightgreen) ![pnpm](https://img.shields.io/badge/pnpm-10-orange) ![GHCR](https://img.shields.io/badge/GHCR-open--doing-lightgrey)

Open Doing is a project and task **progress management** system built with Next.js and PostgreSQL: projects roll up progress from their tasks, teams see who is carrying what, and managers see how work is going at a glance. An embedded **MCP server** lets AI tools (Claude, Cursor, and other MCP clients) read your projects and tasks, check progress summaries, and update tasks or leave comments — with the same permissions as the UI, scoped per API key. The interface is fully localized (English & 中文, switchable without a URL prefix).

![Projects list with rolled-up progress](docs/readme/projects-list.en.png)

![Moments countdown cards](docs/readme/moments.en.png)

## Features

**Progress management at the core**

- **Projects** — every project aggregates progress from its tasks (auto-rolled-up %), with statuses, overview / tasks / activity tabs, and inter-project dependencies (blocking / blocked-by, cycle-checked).
- **Tasks** — kanban board and list view across projects, with milestones, subtasks, tags, priorities, progress bars, inline status switching, and client-side pagination.
- **Dashboard** — personal "what to do today" (stats + due/overdue tasks); team project health, milestones, and member workload.
- **Analysis** — read-only insights: personal completion trends, backlog, on-time rate, due-date distribution; team throughput, workload, project health, zombie tasks; 7 / 30 / 90-day windows.

**AI tools plug in via MCP**

- **MCP server** — 7 tools for AI clients over Streamable HTTP (`POST /mcp`): list/get projects and tasks, progress summaries, update tasks, add comments. Auth is by API key, each key bound to one team with an optional project whitelist — AI access follows the same permission model as the UI.

**The rest of the workspace**

- **Calendar** — monthly view of task due dates (grid + this-week list + coming-soon), read-only.
- **Moments** — personal activity feed.
- **Tags** — personal and team tag management with task filtering.
- **Settings** — personal account security, task-reminder toggles, language (en/中文); team info, invitations, join codes, member management, danger zone.
- **i18n** — full en/中文 localization via next-intl; `users.language` for logged-in users, `od_locale` cookie for anonymous visitors.

## Tech stack

- Next.js 16 (App Router, Turbopack) + React 19 + TypeScript
- Tailwind CSS 4 + vendored shadcn/ui (Radix primitives); Motion (`motion/react`) for all UI animation
- PostgreSQL 16 + Drizzle ORM / drizzle-kit
- better-auth (database-backed sessions, registration codes)
- Vitest + Playwright, pnpm workspaces

## Monorepo structure

```
apps/
├── web/                 # Next.js app: pages, Server Actions, UI
└── mcp/                 # MCP server process (POST /mcp, API-key auth, 7 tools)

packages/
├── core/                # @open-doing/core: Drizzle schema, domain services, migrations
└── types/               # @open-doing/types: shared serializable types and pure functions
```

Import direction is apps → core only. See [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) for the full picture.

## Quickstart

Prerequisites: Node.js ≥ 20.11, pnpm 10, Docker (Compose v2).

```bash
pnpm install
docker compose up -d --wait
cp .env.example apps/web/.env.local
set -a; source apps/web/.env.local; set +a
pnpm db:migrate
pnpm dev
```

Open http://localhost:3000 — anonymous visitors land on the marketing page; log in (or register with a code) to reach your dashboard.

Key environment variables (resolved from `apps/web/.env.local`, not the repo root):

| Variable | Purpose |
|---|---|
| `DATABASE_URL` | Development database (default `open_doing`) |
| `TEST_DATABASE_URL` | Test-only database (default `open_doing_test`) — wiped by tests, must differ from `DATABASE_URL` |
| `BETTER_AUTH_SECRET` | Session signing secret; use a strong random value in production |
| `CRON_SECRET` | Auth key for the due-scan cron endpoint |

> **Gotcha:** vitest and drizzle-kit do **not** read `apps/web/.env.local`. Always `set -a; source apps/web/.env.local; set +a` before running tests or migrations, otherwise database tests silently skip.

For seed data, the cron endpoint contract, environment details, and deployment, see [AGENTS.md](AGENTS.md).

## Testing

- **Unit / integration** (Vitest): source the env file, then `pnpm test`. Test files run serially against `TEST_DATABASE_URL` (replays migrations, truncates between tests). Docker must be up.
- **e2e** (Playwright, port 3100, separate `open_doing_e2e` database): stop `pnpm dev` first (Next 16 holds a per-directory dev lock), run `pnpm --filter @open-doing/web test:e2e`. Install Chromium once with `pnpm --filter @open-doing/web exec playwright install chromium`.
- **Typecheck**: on a clean checkout run `pnpm build` first (route types are generated), then `pnpm typecheck`.

Details: [AGENTS.md](AGENTS.md).

## Documentation

- [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) — how it's built
- [AGENTS.md](AGENTS.md) — agent/contributor guide: commands, conventions, security
- [docs/deploy-hk-server.md](docs/deploy-hk-server.md) / [docs/deploy-hk-pg.md](docs/deploy-hk-pg.md) — production deployment guides

## License

[MIT](LICENSE)
