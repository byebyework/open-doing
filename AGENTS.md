# AGENTS.md

This file provides guidance to AI coding agents (Claude Code, CodeBuddy, etc.) when working with code in this repository. It is the repo-wide constitution: rules, invariants, and traps that cannot be read from the code. It deliberately does not restate what the code or other docs already own.

## Documentation map (read by scope before changing code)

Root `AGENTS.md` (this file) — repo-wide rules, invariants, and traps. Always applies.

Subdirectory `AGENTS.md` files (read before working in that package):

- `apps/web/AGENTS.md` — web package: Next.js caveats, directory map, web env/commands, and web-only details (auth flows, avatars, tasks URL contract, project tabs/dependencies, task attachments, design guards, component testing).
- `apps/mcp/AGENTS.md` — MCP server process: endpoint, API-key auth, tool/resource bounds, env loading, client setup, deployment.
- `packages/core/AGENTS.md` — data layer: schema/migrations, service and error conventions, storage adapter, database testing.

Authoritative docs (read the relevant section before changing code):

- `docs/ARCHITECTURE.md` — "how it's built": tool → service mapping, deployment (§12).
- `docs/design-system.md` — the single visual authority: UI tiers (font scale, spacing, radius, colors), component rules (Button / PageHeader / CARD_SHELL / PageContainer), token extension, guard anchors.
- `docs/archive/prototypes/` — HTML prototypes, retired 2026-12-12; local-only history kept for reference (not git-tracked), never the visual baseline.

How to use:

- This root file does not duplicate sub-document or authoritative-doc content — it keeps rules and pointers.
- Each sub-document owns its scope; update only the owning document when its facts change.
- Conflicts: hard rules in `AGENTS.md` win; implementation facts defer to code and the authoritative docs.

## Project Overview

Open Doing: a workspace-based task and project management system. Monolithic Next.js (App Router, React, Turbopack) + PostgreSQL 16 + MinIO (S3-compatible object storage) + Drizzle ORM + vendored shadcn/ui (Radix primitives) + Tailwind CSS 4, with **better-auth** owning authentication and **Motion (`motion/react`)** driving all UI animation. A second process, `apps/mcp`, exposes an MCP Streamable-HTTP endpoint (`POST /mcp`) for AI clients over the same database and `@open-doing/core` services. The UI is fully localized (zh/en via next-intl, no URL locale prefix). The root route `/` is a marketing landing page (`features/landing`) for anonymous visitors; logged-in users are redirected server-side to their default workspace's dashboard (`resolveHomeHref` in `apps/web/src/features/workspaces/home.ts`). Pages are RSC by default; write operations go through Server Actions — binary uploads/downloads are the exception and use session-gated Route Handlers (details in `apps/web/AGENTS.md`). After login, the app is organized by workspaces: there is no separate personal space — every user gets a default workspace at registration (`users.default_workspace_id`) and every former team is a workspace, all sharing the Dashboard / Projects / Tasks / Calendar / Analysis / Tags / Settings (工作空间管理) module navigation under `/space/{workspaceSlug}/{module}` (`SpaceRef` in `packages/core/src/lib/routes.ts` is a workspace slug). Documents and Moments are **top-level modules outside the workspace tree**: Documents is aggregated across workspaces (`/documents`, `/documents/{docId}`), and Moments lives at `/moments`, is visible only to its owner, and is neither a workspace module nor a dashboard widget; personal settings live at top-level `/settings`, workspace create/join at `/workspaces/new` and `/workspaces/join`, invitations and join requests at `/invites`, and the admin console at `/admin` (separate layout, outside `AppShell`). Route and UI details live in `apps/web/AGENTS.md`.

## Build and Test Commands (repo root)

```bash
docker compose up -d --wait   # dev PostgreSQL 16 (open_doing + open_doing_test + open_doing_e2e, host port 5433) and MinIO (loopback 9000/9001)
pnpm install
cp .env.example apps/web/.env.local   # Next.js resolves env from apps/web, not the repo root; variable list lives in .env.example
pnpm dev                      # dual process: web (http://localhost:3000) + mcp (http://localhost:3001/mcp) via concurrently -k
pnpm build
pnpm lint                     # all packages
pnpm typecheck                # see ordering requirement below
pnpm test                     # all Vitest tests (projects: types / core / mcp / web, serial)
pnpm vitest run packages/core/src/lib/slug.test.ts   # a single test file
pnpm db:generate              # generate a migration after changing packages/core/src/server/db/schema.ts
pnpm db:migrate               # applies migrations
pnpm db:seed                  # idempotent sample data (development only)
pnpm register-codes 10        # generate registration codes (or --list)
pnpm --filter @open-doing/mcp dev              # the mcp process alone
pnpm --filter @open-doing/web test:e2e          # Playwright e2e (port 3100, separate db open_doing_e2e)
pnpm --filter @open-doing/web test:e2e -- flows/04-cron-reminder.spec.ts   # a single e2e flow
```

Environment variable gotchas:

- **vitest and drizzle-kit do NOT read `apps/web/.env.local`**. Run `set -a; source apps/web/.env.local; set +a` first (or export the vars another way) before running tests/migrations, otherwise database tests silently skip.
- The database pointed to by `TEST_DATABASE_URL` is **wiped by tests**; it must be a different database from the dev `DATABASE_URL`.
- **`PORT` must be set per process file, never in the shared shell.** `next dev` reads `PORT` from `apps/web/.env.local` (web-only there — the mcp process deliberately does not inherit `PORT` from that file); mcp reads it from the shell or `apps/mcp/.env.local` (default 3001). Keep the `PORT` line commented in `.env.example`; a shell-exported `PORT` is inherited by both processes and is only safe when running one of them.
- Upload features (document images, avatars, task attachments) need MinIO running and the `S3_*` variables; in dev the bucket must be created once manually (see `.env.example` / `docker-compose.yml`).
- Typecheck ordering: on a clean checkout, run `pnpm build` (or `pnpm --filter @open-doing/web exec next typegen`) before `pnpm typecheck` — Next.js route types are generated at build time.
- Before running e2e for the first time: `pnpm --filter @open-doing/web exec playwright install chromium`.
- **Full dev-DB reset after regenerating migrations**: run `DROP SCHEMA public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE;` before `pnpm db:migrate`. Drizzle-kit records applied migrations in its own `drizzle` schema; dropping only `public` leaves the journal behind, so `db:migrate` silently skips table creation.

## Architecture

### Monorepo (pnpm workspaces)

- `apps/web` (`@open-doing/web`) — the Next.js app: pages + Server Actions + Route Handlers + UI.
- `apps/mcp` (`@open-doing/mcp`) — the MCP server: a plain `node:http` process (no Next runtime) exposing `POST /mcp` over `@open-doing/core` services (see `apps/mcp/AGENTS.md`).
- `packages/core` (`@open-doing/core`) — the data layer: Drizzle schema/client/migrations, domain services, shared pure lib and translator (see `packages/core/AGENTS.md`).
- `packages/types` (`@open-doing/types`) — **serializable types and pure functions** shared between frontend and backend. Rules: no React dependency, no database access, no IO.

**Import direction is apps → core only**: `packages/core` must never import from `apps/web` or `apps/mcp`. Drizzle row types stay inside `packages/core`; when crossing the boundary, map them to domain models in the features layer.

### Feature domain modules

Self-contained by domain: data access + business rules live in `packages/core/src/features/`, Server Actions and components in `apps/web/src/features/`; web-only services (auth / admin / calendar / moments / workspace invites·joins·members) remain in `apps/web/src/features/`. Each domain has:

- `actions.ts` — Server Actions: validate input → check permissions → call service → return `ActionResult<T>` (`{ ok: true, data }` or `{ ok: false, errors: { form?, <field>?: string } }`). Field errors are mapped back to the corresponding form fields by client forms.
- `service.ts` — data access and business rules (e.g. "a member cannot edit others' tasks"); never scattered inside pages.
- `components/` — domain components; cross-domain generic components go in `src/components/ui`.

The `documents` domain is the top-level Documents module: every document has exactly one **location** — `private` (default, author-only) / `workspace` / `project` — and visibility follows it; sub-documents resolve location/visibility on their root document and are listed only under the parent editor; links are pure references to tasks/projects that grant no visibility (linking a private document requires explicit confirmation and migrates its location); pins are per-user. Details in `apps/web/AGENTS.md`, `packages/core/AGENTS.md`, and the schema.

### Authentication (better-auth)

- Authentication is **better-auth** (`apps/web/src/features/auth/server.ts`), not a hand-rolled JWT. Sessions are database rows (`sessions` table, 30-day expiry); password hashes live in `accounts.password`; the `users` table is better-auth's user model (`name` carries the display name; the domain layer still exposes `nickname`, mapped from `name`).
- **Email is required at registration** (NOT NULL, globally unique, lowercased). Registration is closed-beta: registration codes are consumed atomically in better-auth hooks, which also generate the `doing_xxxx` uid and the fallback display name.
- Login is by username (username plugin; case-sensitive). `changePasswordAction` revokes **all** sessions (`revokeOtherSessions: true`) and issues a new session for the current device — the current device routes through `/login` and lands on the default workspace dashboard.
- Env: `BETTER_AUTH_SECRET` signs sessions (production throws when missing); `BETTER_AUTH_URL` is optional and inferred from the request.
- Security-sensitive auth flows must keep `nextCookies()` as the last plugin; it is what writes session cookies from Server Actions.
- Web-specific auth flow details live in `apps/web/AGENTS.md`.

### Server/client boundary

- Pages are RSC by default: the server fetches data per session user, without going through a public API; the `(dashboard)` routes uniformly redirect to `/login` via `requireUser()`.
- Radix-based interactive components (Dialog, AlertDialog, DropdownMenu, Popover, Select, Sheet, etc.) may only be used inside `"use client"` components; pages push interactions down into client wrappers and pass serializable data via props. Components with optimistic updates use the "sync props → state during render" pattern (`if (props !== synced) { ... }`) to integrate with `router.refresh()`.

### Permission model (must follow)

- **Every Server Action performs its own authorization** — never trust that a page merely hides the entry point; permission decisions are centralized in `packages/core/src/features/workspaces/permissions.ts` (`can`, `assertCan`, `canManageRoleChange`, `canTransferTo`, `canAccessProject`, plus the `getMembership` / `getGuestProjectIds` lookups) and `packages/core/src/features/tasks/permissions.ts` (`canCreateTask`, `canComment`, `canEditTask` / `canDeleteTask` / `canAssignTask({ role, actorId, assigneeId })`), plus each feature's service.
- Roles are per workspace: `owner | admin | member | guest`. `owner` is obtained only by transfer (`canTransferTo` accepts `member` / `admin`); an `admin` cannot change the owner or another admin, and only the owner appoints or revokes admins; demoting a member to `guest` requires a project whitelist and clears their task assignments, `project_members` rows and project `lead_id`. The default workspace cannot be dissolved or transferred.
- Data queries carry visibility filters: workspace data requires membership; a `guest` sees only whitelisted projects (`workspace_guest_projects`), is read-only, and never sees loose tasks without a project. Out-of-scope ids share the not-found response (anti-oracle).
- Comment permission and content-edit permission are separate; members may comment and view details, but can only edit / delete / reassign tasks assigned to themselves (owner/admin: any task).
- Documents follow the location model (`packages/core/src/features/documents/permissions.ts`): private = author only; workspace/project location = owner/admin/member may view **and edit** (visible = editable, collaboration semantics), while a guest is read-only and only for whitelisted project-located documents (workspace-located documents are invisible to guests); delete = the author or a workspace owner/admin; sub-documents inherit everything along the parent chain (Share/move operates only on root documents).
- Task attachments: anyone who can view the task may list and download; upload is owner/admin/member; delete is limited to the uploader or a workspace owner/admin. Out-of-scope ids share the not-found response (anti-oracle).

### UI conventions (shadcn/ui + Tailwind 4)

- Components come from the **vendored shadcn/ui set** in `apps/web/src/components/ui/shadcn/` (Radix primitives + cva + Tailwind) — do not build your own, and **do not reintroduce antd** (a guard test fails on any `from "antd"` import and on hardcoded sr-only copy). Project-level composites live in `src/components/ui/`; Tailwind is only for layout/spacing/fine-tuning.
- `globals.css` imports Tailwind 4's theme + **preflight** + utilities layers; do not override shadcn/Radix internals with global selectors.
- **All UI animation goes through Motion (`motion/react`)** — no CSS keyframes for UI motion. Vendored overlays share an exit-hold bridge (`components/ui/overlay-motion.ts`): `onOpenChange` fires immediately but exiting content stays mounted 150–300ms; because the exiting overlay is still in the DOM, destructive/submit handlers must gate on the dialog state (`!open || loading`) to avoid double-fire. Reduced motion: `MotionConfig reducedMotion="user"` gates transform/layout animations; MotionValue-driven styles need an explicit `useReducedMotion()` gate.
- There is **no runtime theme**: design tokens live solely in `apps/web/src/app/tokens.css` (imported by `globals.css`). In components use token CSS variables (`var(--ink-900)`), never literal hex values — the design guard tests in `apps/web/src/design/` enforce this. Build new UI against `docs/design-system.md`.
- Global toasts are sonner (Toaster mounted once in the root `providers.tsx`). `ConfirmModal` does **not** auto-close on confirm (Radix Action's default close is prevented; the consumer closes in its success branch, so failures keep the dialog and its input), and while `loading` is set, Esc and the cancel button are disabled — antd `confirmLoading` semantics.
- **Frozen contract**: `AppShell` props and the `(dashboard)/layout.tsx` import structure must not be modified (see `docs/design-system.md`). The `shell-contract.test.ts` guard covers `className` interpolation and the `AttrPill` focus ring, not the AppShell contract itself.
- **UI Copy & Minimalism**: Copy authority is the zh/en message catalogs (`apps/web/src/i18n/messages/`) and the live UI. Do NOT add unsolicited helper text, explanatory banners/alerts, tooltips, or metric-definition captions unless the message catalogs already carry them or the user requests them. Keep forms and cards minimal — render only core labels, inputs, titles, and data.

### Internationalization (i18n, mandatory)

- All UI copy goes through next-intl (no URL locale prefix): message catalogs live in `apps/web/src/i18n/messages/{zh,en}.json`; request-level locale resolution is in `apps/web/src/i18n/server.ts`.
- **All user-visible copy must go into the message catalogs — hardcoding is forbidden**: the cjk-guard test scans every workspace (`apps/web/src`, `apps/web/e2e`, `packages/core/src`, `apps/mcp/src`) and fails on any CJK character (after stripping comments), listing file:line. Non-copy Chinese requires a per-entry whitelist entry with a justification inside the test itself.
- **New features (components/forms/errors/notifications) must ship both zh and en entries**: the messages-parity test enforces identical key structure between the two catalogs.
- Server-side error copy: the service layer throws `new <X>Error(zh fallback, field, { key, params })`; the action layer's `toFailure` routes through `standardFailuresForRequest()` and translates via `failures.custom("<domain ns>.<key>", params)` onto `field ?? "form"` (`packages/core/src/lib/domain-failure.ts` also provides `domainFailureWith` with an injectable translator). Domain error keys go in the corresponding domain namespace; generic failures go in the `errors` namespace. The Chinese in constructor args is only a fallback and must never be displayed directly.
- Notification template bodies contain `<b>` bold markers, parsed into segments by `parseBoldSegments`; keep zh/en in sync when changing templates.
- Language preference: for logged-in users, `users.language` is the single source of truth (switching takes effect immediately across devices); for anonymous users, the `od_locale` cookie; both fall back to zh. Switch UIs: landing nav (`setAnonymousLocaleAction`, cookie only) and personal settings (`updateLanguageAction`, writes both DB and cookie).
- dayjs locale and `html lang` are switched per request by the root Providers and root layout (`LOCALE_HTML_LANG`); client-side copy such as the success toast after a language switch renders only after the RSC refresh delivers the new message catalog.

### Date semantics

"Today" is always computed in Asia/Shanghai (`packages/core/src/lib/today.ts`, same convention as the notification cron). RSCs pass `today` as a prop to client components for overdue/due-soon checks, guaranteeing server/client render consistency; do not use the local timezone to get the current date inside components. `due_date` is a PostgreSQL `date` type.

### Database

- Schema: `packages/core/src/server/db/schema.ts` (Drizzle `pg-core`); migrations in `packages/core/drizzle/` (replayable on an empty database). Tables use native `uuid` primary keys with `gen_random_uuid()`; timestamps are `timestamptz` (absolute instants, no custom timestamp type). Slugs locate workspaces (globally unique) and projects (unique per workspace); documents use opaque IDs, task details are addressed by `PREFIX-NUMBER` (`workspaces.prefix` + per-workspace `tasks.number`, uuid links stay valid). Table and column definitions live in the schema — do not enumerate them here.
- Workspace model: `workspaces` / `workspace_memberships` / `workspace_invites` / `workspace_join_requests` / `workspace_guest_projects`; every business table carries `workspace_id` (`projects`, `tags`, `tasks`, `notifications`, `api_keys`; `documents.workspace_id` with location `private | workspace | project`). There is no `tasks.space_type` and no personal-space rows. `users.default_workspace_id` marks each user's default workspace (created at registration and by the migration backfill with its join code disabled) — it cannot be dissolved or transferred.
- Auth tables: `users` doubles as better-auth's user model (`name` carries the display name); `sessions` / `accounts` / `verifications` are better-auth's core tables. There is no `users.password_hash` / `users.nickname` column — credentials live in `accounts.password` and `email` is NOT NULL. `users.mcp_enabled` is the account-level MCP kill switch — off makes every API key resolve to 403.
- First-admin bootstrap: run `UPDATE users SET is_admin = true WHERE uid = 'doing_xxxx';` manually once before the admin workbench is usable — there is no self-service escalation. After that, grant/revoke via the admin UI.
- Cascading deletes rely on foreign keys `ON DELETE CASCADE` as the safety net; removing a member / leaving deletes only the membership (guest whitelist rows cascade) and nulls that member's `assignee_id`, `project_members` rows and project `lead_id` inside the workspace — it does not delete tasks. Dissolving a workspace deletes only the `workspaces` row; projects, tasks, memberships, invites, join requests, guest whitelists, workspace-owned documents (workspace/project location), notifications and API keys cascade. Tasks link to milestones via nullable `tasks.milestone_id` (set null on milestone delete; cleared on task project move).
- Object storage: uploads live in MinIO/S3 (one bucket, `S3_*` env). Document image and avatar object keys are **not** persisted in the database (the key embedded in the URL is the credential); task attachment metadata persists its `object_key`. Deleting a document/task/project never removes stored objects (orphaned objects are accepted — no object-scan GC, bucket cleanup is manual); deleting a task attachment removes its object first, then the row, but deleting the owning task cascades metadata and leaves objects behind. Deleting a project demotes its project-located documents to workspace location first (service-level, keeps the location CHECK satisfiable).
- `packages/core/src/server/db/testing.ts` replays migrations + truncates the test database.

## Code Comments & Self-Documentation

- **Zero "What" comments**: NEVER write comments that explain *what* the code is doing, restate the function/variable name, or act as section dividers (e.g., `// Helpers`, `// Fetch user`). Use clear naming, small functions, and TypeScript types instead.
- **Zero "Excuse" comments**: NEVER write comments to justify a workaround, temporary patch, or `useEffect`/timer hack. Fix the root cause instead.
- **Only `// WHY:` is allowed**: Only add a comment (prefixed with `// WHY: `) when explaining a non-obvious business rule, a deliberate trade-off, or a workaround for an external library/browser bug.
- **Clean up before finishing**: Before completing a task, review your diff and delete any redundant comments you generated.

## React Coding Guidelines

- **Strictly forbid using `useEffect` in business components.**
- Use the following alternatives instead:
  1. **Data Fetching**: Use the project's data-fetching library (e.g., TanStack Query / SWR). Never `fetch` inside `useEffect`.
  2. **Derived State**: Calculate values directly during render (e.g., `const fullName = first + last`) instead of using `useEffect` + `useState`.
  3. **User Interactions**: Put logic directly inside event handlers (e.g., `onClick`, `onSubmit`) rather than updating a state and watching it in `useEffect`.
  4. **Resetting Component State**: Pass a different `key` prop to reset a component instead of using `useEffect` to watch props and call `setState`.

## Code Style Guidelines

- TypeScript throughout; match the surrounding style of the file you are editing.
- Keep domain logic in feature `service.ts` files; do not leak it into pages or client components.
- Cross-boundary data must be serializable — map Drizzle row types to domain models at the features layer.
- Never hardcode user-visible copy (see i18n section); never fetch dates from the local timezone (see Date semantics).
- Prefer the vendored shadcn/ui components over custom-built ones; Tailwind only for layout/spacing/fine-tuning.

## Testing Instructions

- Unit/integration tests: Vitest, configured at the repo root. **Test files run serially** (`fileParallelism: false`) — multiple files share one test database and TRUNCATE each other; do not enable parallelism.
- Database tests require the local PostgreSQL 16 container (`docker compose up -d --wait`); they replay the Drizzle migrations and TRUNCATE the test database between tests.
- The test database (`TEST_DATABASE_URL`) is truncated between tests; it must never be the dev database.
- e2e tests: Playwright, port 3100, against the separate `open_doing_e2e` database (details in `apps/web/AGENTS.md`).
- **Stop the dev server before running e2e**: Next 16 holds a per-directory dev lock — with `pnpm dev` already running, Playwright's `next dev` fails with "Another next dev server is already running." Root `pnpm dev` starts **two** processes (web + mcp) via `concurrently -k`; Ctrl-C stops both, but `concurrently -k` can leave orphaned children — verify with `lsof -i:3000 -i:3001` and kill leftovers by port/PID before e2e, then restart `pnpm dev` afterwards.
- Running e2e (or `pnpm dev`) from an agent session needs `env -u AI_AGENT -u CLAUDECODE`: Next 16's detect-agent nudge otherwise kills the e2e dev server on the first agent-triggered run.
- Before `pnpm typecheck` on a clean checkout, generate route types via `pnpm build` or `pnpm --filter @open-doing/web exec next typegen`.

## Security Considerations

- **Authorize inside every Server Action independently.** Hiding a UI entry point is not access control.
- Apply visibility filters in every query: workspace data requires membership; guests are limited to their whitelisted projects.
- `POST /api/cron/due-scan` is authenticated by `CRON_SECRET` and designed to be idempotent — keep it that way.
- Never commit real credentials. Use `.env.local` (gitignored) for local secrets; `.env.example` documents required variables.
- Secrets such as `DATABASE_URL`, `TEST_DATABASE_URL`, `BETTER_AUTH_SECRET`, and `CRON_SECRET` must never appear in code, logs, or tests.
- Never point `TEST_DATABASE_URL` at the development database — tests wipe it.

## Commit and Pull Request Guidelines

Commit messages follow Conventional Commits:

```
<type>(<scope>): <subject>
```

- Common types: `feat`, `fix`, `refactor`, `test`, `docs`, `chore`. Use the scope that matches the touched domain (e.g. `feat(i18n): migrate tasks module`, `test(e2e): add english locale smoke flow`).
- Subject: English, lowercase start, imperative mood, no trailing period; keep it to one line. Use the body for context and rationale when needed.
- Examples from this repo: `fix(ui): align sonner toast shadow and icons with prototype`, `refactor(i18n): converge shared action fallback messages to error keys`.

- When shipping a new feature, include in the same change: zh + en message catalog entries, and updated tests (including the cjk-guard / messages-parity tests).
- Before opening a PR: run `pnpm lint`, `pnpm test`, e2e flows affected by the change, and `pnpm typecheck` (after generating route types).

## Deployment Notes

- The web app is a single Next.js deployment (`apps/web`); PostgreSQL 16 and MinIO (S3 API) are the only external services. `apps/mcp` runs as a second container in the same compose project (see the compose files and `apps/mcp/AGENTS.md`), exposed same-domain at `<origin>/mcp` via nginx (`docker/nginx/hk.conf`, `location = /mcp`) — path shape, so `MCP_PUBLIC_ORIGIN` stays unset. Compose/nginx details are readable from the files; the invariants below are what must hold.
- MinIO: the hk / hk-pg / prod compose files add a `minio` service (not published to the host — web reaches it via the compose network) and a one-shot `minio-init` service that idempotently creates the bucket; the server `.env` must carry `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` (they double as the MinIO root credentials). Document image and avatar objects are outside the database and task-attachment objects outlive deleted tasks — back up the named `minio_data` volume and treat orphaned objects as accepted overhead (no object-scan GC; bucket cleanup is manual).
- Nginx `client_max_body_size` must stay above the app-level upload caps (document images 10MB, task attachments 20MB) — oversize uploads are rejected by the route handler, not nginx.
- Database schema changes are applied via Drizzle migrations (`pnpm db:generate` then `pnpm db:migrate`); migrations are replayable on an empty database and production entrypoints replay them on deploy.
- MCP config origin: the `/mcp-integration` page renders `MCP_PUBLIC_ORIGIN ?? request forwarded host` — in production either leave `MCP_PUBLIC_ORIGIN` unset behind a same-origin proxy that routes `/mcp` to the mcp process or set it to the MCP subdomain; never ship the dev value `http://localhost:3001`. Nginx snippet + cutover checklist: `docs/ARCHITECTURE.md` §12.4.
- Web env vars are resolved from `apps/web` (Next.js), not the repo root — configure production env accordingly. The mcp process resolves its own environment first, falling back to `apps/web/.env.local` at startup (dev convenience only — production must export them), and `PORT` (default 3001) from the environment or `apps/mcp/.env.local`.
- Sample/seed data (`pnpm db:seed`) is for development only; never run it against production.

## Documentation Maintenance

- **Keep docs in sync**: Whenever your changes alter the directory structure, database schema, build/test commands, environment variables, or core architectural patterns, you MUST update the owning `AGENTS.md` / `docs/ARCHITECTURE.md` / `docs/design-system.md` in the same task before finishing. Root `AGENTS.md` keeps rules and pointers; package specifics belong in that package's `AGENTS.md`.
