<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# @open-doing/web

The Next.js web app of the monorepo: pages + Server Actions + Route Handlers + UI (the data layer lives in `@open-doing/core`; the MCP server is the separate `apps/mcp` workspace). For repo-wide conventions, commands, and the permission/i18n/date rules, read the root `AGENTS.md` first — this file covers only what is specific to this package.

## Quick facts

- Next.js App Router, React Server Components by default; mutations go through Server Actions (no public REST API — Route Handlers exist only for cron, notification polling (`api/notifications/`), and the document image upload/source endpoints `api/documents/images/`, which authenticate per request and stream multipart bodies / image bytes that Server Actions cannot carry).
- PostgreSQL 16 via Drizzle ORM (`pg-core`); schema at `@open-doing/core` (`packages/core/src/server/db/schema.ts`), migrations in `packages/core/drizzle/` (drizzle-kit scripts live in `@open-doing/core`, invoked via root `pnpm db:generate` / `pnpm db:migrate`). Primary keys are native `uuid`s with `gen_random_uuid()`; timestamps are `timestamptz` (absolute instants, no custom timestamp type).
- UI is the vendored shadcn/ui set (`src/components/ui/shadcn/`, Radix + cva) + Tailwind 4 (preflight enabled in `globals.css`); there is no runtime theme — colors come from design tokens in `src/app/tokens.css` (the sole visual baseline; see `docs/design-system.md`), and antd must not be reintroduced (a guard test pins this).
- All UI animation is Motion (`motion/react`) — no CSS keyframes. Vendored overlays share the exit-hold bridge in `src/components/ui/overlay-motion.ts` (`createHeldOverlayRoot`: `onOpenChange` fires immediately, exiting content stays mounted 150–300ms; the pop family runs in immediate mode with a `forceMount` exit). Gate destructive/submit handlers on `open`/`loading` so they cannot double-fire during the exit window.
- All user-visible copy lives in `src/i18n/messages/{zh,en}.json` (next-intl). Hardcoded CJK strings fail the cjk-guard test; new features must ship both locales.
- "Today" is computed in Asia/Shanghai (`packages/core/src/lib/today.ts`); RSCs pass `today` down as a prop — never read the local timezone in components.
- Authentication is better-auth (`features/auth/server.ts`): DB-backed sessions (`sessions`), password in `accounts.password`, `users` as its user model, email required at registration, registration codes consumed via hooks. `nextCookies()` must remain the last plugin.

## Directory map (`src/`)

```
app/            Routes: page.tsx (landing for anonymous / redirect for logged in),
                (auth)/, (dashboard)/ (incl. the top-level documents module:
                documents/page.tsx = /documents index + documents/[docId]/ = editor;
                not a space module), api/cron/, api/notifications/ (badge/list
                polling), api/documents/images/ (image upload POST ≤10MB allowlist +
                [key]/ source GET; session-authenticated, immutable cache).
                (dashboard) is guarded by requireUser()
features/       Domain modules: auth, users, teams, projects, tasks, documents
                (editor/index/share/link components + image upload helper),
                kanban
                (the tasks module's view implementation directory), calendar,
                analysis, notifications, personal, dashboard, landing, mcp
                (mcp integration page: actions.ts, McpIntegrationPanel,
                GenerateTokenDialog, client-config).
                Each has actions.ts (Server Actions) / components/; domain
                services (data access + business rules) live in
                @open-doing/core (packages/core/src/features/) — web keeps only
                the web-local services (auth, admin, calendar, moments,
                dashboard my-tasks, team invites/joins/members). landing is the
                exception (showcase components + one anonymous locale action,
                no service/DB access)
components/     ui/ shared components (ConfirmModal, StatCard, … + vendored shadcn/
                primitives in ui/shadcn/), layout/ frame layout (AppShell etc.)
hooks/          Generic client hooks
lib/            Pure utilities web-side (task-origin, action-failure,
                date-display, project-tab, task-sort, ...)
server/db/      seed.ts, register-codes.ts, schema.test.ts (db client / schema /
                testing live in packages/core/src/server/db/)
i18n/           server.ts (request locale), messages/{zh,en}.json
```

## Env is resolved from this directory

Next.js resolves `.env.local` from `apps/web`, not the repo root. Required to run the app:

```
DATABASE_URL=...
BETTER_AUTH_SECRET=...
CRON_SECRET=...
```

Required only for database tests (Vitest) and e2e tooling — not used by the running app:

```
TEST_DATABASE_URL=...
```

Gotcha: vitest and drizzle-kit do NOT read `.env.local` — export the variables in the shell before running tests or migrations.

`PORT` in this directory's `.env.local` moves the web process only — the mcp process never inherits `PORT` from here (it takes its own, default 3001, from the shell or `apps/mcp/.env.local`; see root `AGENTS.md`). A shell-exported `PORT` reaches both processes and would collide during `pnpm dev`.

## App-scoped commands (from repo root)

```bash
pnpm dev                                        # dual process: web (http://localhost:3000) + mcp (http://localhost:3001/mcp); web only = pnpm --filter @open-doing/web dev
pnpm --filter @open-doing/web exec next typegen # generate route types BEFORE pnpm typecheck on a clean checkout
pnpm db:generate                               # generate a migration after editing packages/core schema.ts (forwards to @open-doing/core)
pnpm db:migrate                                # applies migrations (forwards to @open-doing/core)
pnpm --filter @open-doing/web db:seed          # idempotent sample data, development only
pnpm --filter @open-doing/web test:e2e         # Playwright e2e, port 3100, separate DB open_doing_e2e
pnpm --filter @open-doing/web exec playwright install chromium   # first e2e run only
```

## Writing code here

- Server Actions: validate input → check permissions (every action authorizes itself; centralized helpers in `features/teams`) → call service → return `ActionResult<T>` with field errors.
- Business rules and data access live in feature `service.ts`, never in pages.
- Radix-based interactive components (Dialog, AlertDialog, DropdownMenu, Popover, Select, Sheet) only inside `"use client"` components; pages pass serializable props. Optimistic updates use the "sync props → state during render" pattern with `router.refresh()`. `ConfirmModal` does not auto-close on confirm — the consumer closes in its success branch; `loading` disables Esc and the cancel button.
- Domain errors: service throws `<X>Error(zh fallback, field, { key, params })`; never display the constructor's Chinese directly — it is translated per request locale.
- Routes use slugs for teams/projects and opaque IDs for task details and documents (`/documents/[docId]`). `personal` is a reserved spaceRef.
- Component interaction tests use jsdom (`@vitest-environment jsdom` pragma) + `createRoot` + React `act` + `vi.useFakeTimers` — there is no @testing-library in this repo; static components may use `renderToStaticMarkup`. Overlay tests assert the exit-hold contract (content present during the hold window, removed after `OD_MS.* + 50`).
