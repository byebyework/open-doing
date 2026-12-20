# AGENTS.md

This file provides guidance to AI coding agents (Claude Code, CodeBuddy, etc.) when working with code in this repository.

## Project Overview

Open Doing: a personal + team task and project management system. Monolithic Next.js (App Router, React, Turbopack) + PostgreSQL 16 + MinIO (S3-compatible object storage for document image uploads) + Drizzle ORM + vendored shadcn/ui (Radix primitives) + Tailwind CSS 4, with **better-auth** owning authentication and **Motion (`motion/react`)** driving all UI animation. A second process, `apps/mcp`, exposes an MCP Streamable-HTTP endpoint (`POST /mcp`) for AI clients over the same database and `@open-doing/core` services (see the "MCP server" section). The UI is fully localized (zh/en via next-intl, no URL locale prefix). The root route `/` is a marketing landing page (`features/landing`) for anonymous visitors — product showcase with Motion-driven effects, full zh/en copy, anonymous locale preference via the `od_locale` cookie; logged-in users are redirected server-side to their personal dashboard. Pages are RSC by default; write operations go through Server Actions. After login, the app is organized by spaces: the personal space and each team space share the same Dashboard / Projects / Tasks / Calendar / Moments(personal) / Analysis / Tags / Settings module navigation, with routes unified as `/space/{spaceRef}/{module}` (`spaceRef` = `personal` or a team slug). Documents is a **top-level module outside the space tree**: one sidebar entry pointing at the fixed routes `/documents` (index) and `/documents/{docId}` (editor), aggregated across spaces.

Authoritative docs (read the relevant section before changing code):

- `docs/ARCHITECTURE.md` — "how it's built"
- `docs/design-system.md` — the design system spec: the authority for UI tiers (font scale, spacing, radius, colors), component rules (Button / PageHeader / CARD_SHELL / PageContainer), and how to extend `tokens.css`
- `docs/archive/prototypes/` — HTML prototypes, retired 2026-12-12; local-only history kept for reference (not git-tracked), never the visual baseline

Frozen contracts (e.g. `AppShell`, the import relationships in `(dashboard)/layout.tsx`) must not be modified.

- **UI Copy & Minimalism**: Copy authority is the zh/en message catalogs (`apps/web/src/i18n/messages/`) and the live UI. Do NOT add unsolicited helper text, explanatory banners/alerts, tooltips, or metric-definition captions unless the message catalogs already carry them or the user requests them. Keep forms and cards minimal—render only core labels, inputs, titles, and data.

`apps/web/AGENTS.md`: Next.js has breaking changes relative to typical training data. Before writing Next-related code, read the relevant guides in `apps/web/node_modules/next/dist/docs/` and watch for deprecation notices.

## Build and Test Commands (repo root)

```bash
docker compose up -d --wait   # Start PostgreSQL 16 (dev db open_doing + test db open_doing_test + e2e db open_doing_e2e, host port 5433)
pnpm install
cp .env.example apps/web/.env.local   # Next.js resolves env from apps/web, not the repo root
pnpm dev                      # dual process: web (http://localhost:3000) + mcp (http://localhost:3001/mcp) via concurrently -k
pnpm build
pnpm lint                     # all packages
pnpm typecheck                # see ordering requirement below
pnpm test                     # all Vitest tests (projects: types / core / mcp / web, serial)
pnpm vitest run packages/core/src/lib/slug.test.ts   # a single test file
pnpm db:generate              # generate a migration after changing packages/core/src/server/db/schema.ts (forwards to @open-doing/core)
pnpm db:migrate               # applies migrations (forwards to @open-doing/core)
pnpm db:seed                  # idempotent sample data, runs in @open-doing/web (login 林夏 / seed-password, uid doing_x7k2m9)
pnpm --filter @open-doing/mcp dev              # the mcp process alone (tsx watch, PORT 3001)
pnpm --filter @open-doing/mcp typecheck        # typecheck the mcp workspace (also covered by pnpm typecheck)
pnpm --filter @open-doing/web test:e2e          # Playwright e2e (port 3100, separate db open_doing_e2e)
pnpm --filter @open-doing/web test:e2e -- flows/04-cron-reminder.spec.ts   # a single e2e flow
```

Environment variable gotchas:

- **vitest and drizzle-kit do NOT read `apps/web/.env.local`**. Run `set -a; source apps/web/.env.local; set +a` first (or export the vars another way) before running tests/migrations, otherwise database tests silently skip.
- The database pointed to by `TEST_DATABASE_URL` is **wiped by tests**; it must be a different database from the dev `DATABASE_URL`.
- **`PORT` must be set per process file, never in the shared shell.** `next dev` reads `PORT` from `apps/web/.env.local` (web-only there — the mcp process deliberately does not inherit `PORT` from that file); mcp reads it from the shell or `apps/mcp/.env.local` (default 3001). Keep the `PORT` line commented in `.env.example` (defaults: web 3000, mcp 3001); a shell-exported `PORT` is inherited by both processes and is only safe when running one of them.
- Typecheck ordering: on a clean checkout, run `pnpm build` (or `pnpm --filter @open-doing/web exec next typegen`) before `pnpm typecheck` — Next.js route types are generated at build time.
- Before running e2e for the first time: `pnpm --filter @open-doing/web exec playwright install chromium`.
- **Full dev-DB reset after regenerating migrations**: run `DROP SCHEMA public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE;` before `pnpm db:migrate`. Drizzle-kit records applied migrations in its own `drizzle` schema; dropping only `public` leaves the journal behind, so `db:migrate` silently skips table creation.

## Architecture

### Monorepo (pnpm workspaces)

- `apps/web` (`@open-doing/web`) — the Next.js app: pages + Server Actions + Route Handlers + UI.
- `apps/mcp` (`@open-doing/mcp`) — the MCP server: a plain `node:http` process (no Next runtime) exposing `POST /mcp` (Streamable HTTP, stateless) with API-key Bearer auth, registering the 10 MCP tools and the document resources (`od://documents/{documentId}`) over `@open-doing/core` services. Import direction is the same: apps → core only.
- `packages/core` (`@open-doing/core`) — the data layer: Drizzle schema/client/migrations (`src/server/db/`, `drizzle/`), domain services (`src/features/*/service.ts`, `permissions.ts`, …), shared pure lib (`src/lib/`) and translator (`src/i18n/`), imported by `apps/web` and `apps/mcp` via `@open-doing/core/*` subpath exports. Import direction is apps → core only: `packages/core` must never import from `apps/web` or `apps/mcp`.
- `packages/types` (`@open-doing/types`) — **serializable types and pure functions** shared between frontend and backend (e.g. `getTaskProgress`, `isOverdue`, `PROJECT_STATUSES`). Rules: no React dependency, no database access, no IO. Drizzle row types stay inside `packages/core`; when crossing the boundary, map them to domain models in the features layer.

### Feature domain modules (services in `packages/core/src/features/`, actions/components in `apps/web/src/features/`)

Self-contained by domain: auth / users / teams / projects / tasks / tags / documents / kanban / calendar / moments / analysis / notifications / personal / dashboard / landing / mcp (`kanban` is the tasks module's view implementation directory, not a user-facing module). Domain services (data access + business rules) live in `packages/core/src/features/` and are imported as `@open-doing/core/features/<domain>/…`; Server Actions and components stay in `apps/web/src/features/` (web-only services — auth / admin / calendar / moments / dashboard my-tasks / team invites·joins·members — also remain there). The `mcp` domain holds API-key management: `packages/core/src/features/mcp/api-keys.ts` (create/list/revoke/resolve) plus the Server Actions, `McpIntegrationPanel`, and `tools-manifest` (the `/mcp-integration` page — token list + generate dialog, client setup, and the 10-tool list) in `apps/web/src/features/mcp/`. The `documents` domain is the top-level Documents module: index `/documents` + Tiptap editor `/documents/[docId]` (not a `SpaceModule`; one sidebar entry, cross-space aggregated). Every document has exactly one **location** — `private` (default, author-only) / `team` / `project` (`documents.location_type` + `location_project_id`) — and visibility follows it; sub-documents (`parent_id`, unlimited depth) resolve location/visibility on their root document and are listed only under the parent editor; links (`document_links`) are pure references to tasks/projects that grant no visibility (linking a private document requires explicit confirmation and migrates its location — the private-share upgrade); pins (`document_pins`) are per-user and drive the index page's pinned-card area. Core service/permissions/S3 storage adapter at `packages/core/src/features/documents/`; Server Actions + components (`DocsIndex`, `DocumentEditor`, `ShareDialog`, `DocumentsCard`, `LinkDocumentDialog`) in `apps/web/src/features/documents/`; image Route Handlers at `apps/web/src/app/api/documents/images/` (upload `POST /api/documents/images` ≤10MB png/jpg/jpeg/gif/webp; source `GET /api/documents/images/{key}` session-gated; object key `document-images/{uuid}.{ext}` is never persisted in the database). Each domain has:

- `actions.ts` (`apps/web/src/features/`) — Server Actions: validate input → check permissions → call service → return `ActionResult<T>` (`{ ok: true, data }` or `{ ok: false, errors: { form?, <field>?: string } }`). Field errors are mapped back to the corresponding form fields by client forms.
- `service.ts` (`packages/core/src/features/`, or web-local when it stayed) — data access and business rules (e.g. "a member cannot edit others' tasks"); never scattered inside pages.
- `components/` (`apps/web/src/features/`) — domain components; cross-domain generic components go in `src/components/ui`.

### Authentication (better-auth)

- Authentication is **better-auth** (`apps/web/src/features/auth/server.ts`), not a hand-rolled JWT. Sessions are database rows (`sessions` table, 30-day expiry) and password hashes live in `accounts.password`; the `users` table is better-auth's `user` model (`name` / `email` / `emailVerified` / `image` / `displayUsername`). The domain layer still exposes `nickname`, mapped from better-auth's `name`.
- **Email is required at registration** (NOT NULL, globally unique, lowercased). Registration is closed-beta: registration codes (`registration_codes`, `used_count < max_uses`) are consumed atomically in better-auth database/request hooks, which also generate the `doing_xxxx` uid and the fallback display name.
- Login is by username (username plugin; case-sensitive). `changePasswordAction` calls `changePassword` with `revokeOtherSessions: true`: **all** sessions are deleted and a new session/cookie is issued for the current device, so the user stays signed in while other devices are signed out. The action's re-render still carries the old cookie, so the current device routes through `/login` and lands on the personal dashboard.
- Env: `BETTER_AUTH_SECRET` signs sessions (production throws when missing); `BETTER_AUTH_URL` is optional and inferred from the request. Playwright injects `BETTER_AUTH_URL=http://localhost:3100` plus a test-only secret.
- Security-sensitive auth flows must keep `nextCookies()` as the last plugin; it is what writes session cookies from Server Actions.

### Avatars (custom user avatars)

- `users.image` is written only by the avatar UI (personal settings `/settings` → `AvatarSetting`) and holds one of three values: `NULL` (default letter avatar), `/avatars/presets/{presetId}.svg` (one of 12 preset ids in `packages/core/src/features/users/avatar.ts`; static SVGs in `apps/web/public/avatars/presets/`), or `/api/avatars/i/{uuid}.{ext}` (uploaded object stored at `avatars/{uuid}.{ext}` in MinIO).
- Avatar routes live in `apps/web/src/app/api/avatars/`: `POST /api/avatars` uploads a multipart `file` (png/jpg/jpeg/gif/webp ≤ 2MB; svg rejected) and writes `users.image` — session-gated; upload is a Route Handler (not a Server Action) because Server Actions cap request bodies at 1MB. `GET /api/avatars/i/{key}` streams the uploaded object (session-gated, `private, max-age=31536000, immutable`, `nosniff`). `GET /api/avatars/u/{userId}` resolves a user's avatar: 302 to the stored preset/upload path; for null/unknown/malformed values (malformed userIds are rejected before querying) it returns a 200 transparent 1×1 GIF placeholder (not 404, which would render a broken-image icon over the initials); responses are `no-store` so avatar changes show on the next render. Presets and reset use `updateAvatarAction`; replaced uploaded objects are deleted best-effort.
- `UserAvatar` (client component) keeps the initials + userId-hashed color underneath and overlays `<img src="/api/avatars/u/{userId}">`; with no avatar the transparent placeholder leaves the initials visible (a failed 401/network request likewise reveals them), so all existing call sites show custom avatars without threading `image` through data shapes. `bumpAvatarVersion()` makes mounted avatars refetch right after a change (`?v=N` cache-buster).

### MCP server (`apps/mcp`)

- **Endpoint**: `POST /mcp` on `PORT` (dev 3001), Streamable HTTP, stateless (`sessionIdGenerator: undefined` — every request re-handshakes, no session tracking). `GET`/`DELETE /mcp` → 405; other paths → 404.
- **Auth is API-key only** (no session/cookie surface): `Authorization: Bearer <key>`. Keys are minted through the page's generate dialog (`generateApiKeyAction` → `createApiKey`, which revalidates every field server-side: tools required, non-empty, deduped and whitelisted against `MCP_TOOL_NAMES`, expiry ∈ 30/90/180 days or permanent, bound-team required) and managed on `/mcp-integration` (header kill switch plus three blocks: A token list + generate dialog, B client setup, C the 10-tool capability list rendered from `MCP_TOOL_MANIFEST`, derived from core `MCP_TOOL_NAMES`); the plaintext key is shown once, the list keeps only `key_prefix` (`od_` + 11 base64url chars). Token model: `tools` (`text[]` — the checked subset of the 10 tools; the dialog's readonly/collab presets prefill the checkboxes, readonly = the eight read tools, is the default) × `team_id` (NOT NULL — every key is bound to one team) × `project_ids` (nullable whitelist; null = all of the bound team) × `expires_at` (nullable) × the account-level `users.mcp_enabled` kill switch. Storage is `HMAC-SHA256(key, BETTER_AUTH_SECRET)` in `api_keys.key_hash`; `resolveApiKey` returns three states — malformed / unknown / revoked / expired / disabled-account → `invalid` → uniform `401` + `WWW-Authenticate: Bearer` with a byte-identical body (no existence oracle), kill switch off → `disabled` → fixed `403` body (policy rejection, distinguishable from credential failure), ok → the key's tool/team/project bounds for the guard — and refreshes `last_used_at` only when older than 60s. Revoke = hard `DELETE`, owner-scoped.
- **10 tools** (`list_my_projects`, `get_project`, `list_my_tasks`, `get_task`, `get_progress_summary`, `update_task`, `add_task_comment`, `get_task_documents`, `get_project_documents`, `read_document`; vocabulary in `packages/core/src/features/mcp/tool-scope.ts` — READ_TOOLS/WRITE_TOOLS are the readonly/collab preset groups) — thin wrappers: zod input validation + call into `@open-doing/core` services (same authorization as the UI) + JSON-serialized domain models; every call first passes `requireTool` (`apps/mcp/src/guard.ts` — the tool must be in the key's `tools` set; one keyed `errors.mcpToolDenied` denial never reveals which grant is missing) and is data-bounded to the key's bound team plus its `project_ids` whitelist (out-of-whitelist ids share the not-found code, anti-oracle); errors translate via the key owner's `users.language` (see `docs/ARCHITECTURE.md` for the tool → service table). The three document tools (`apps/mcp/src/tools-documents.ts`) read markdown documents: `get_task_documents` / `get_project_documents` list the documents linked to a task/project, `read_document` returns the markdown body — relative image URLs are absolutized against `MCP_PUBLIC_ORIGIN ?? request host` (the AI gets addressable placeholders; it never reads MinIO itself), content over 200KB → `documents.mcpContentTooLarge`. Document bounds (`documentInBounds`): **private documents are always not-found** (an API key has no identity — even the author's own key sees nothing); the document's owning team (team location's `team_id`; a project location's project team) must equal the key's bound team; project-location documents must additionally pass the `project_ids` whitelist (null = all of the bound team); team-location documents are readable only when the whitelist is unset (they belong to no whitelisted project) — every refusal shares the same not-found code, anti-oracle. The tools are also exposed as **resources** (`od://documents/{documentId}` in `apps/mcp/src/resources.ts`): `resources/list` walks the bound team's root documents (bounds-filtered, subtrees included) and `resources/read` apply the same bounds — both are gated on the `read_document` grant (no grant → empty list / identical not-found; because `resources/read` has no keyed denial channel, every refusal throws the SDK's identical "Resource … not found" error, anti-oracle). The mcp process never touches S3/MinIO — document image storage lives entirely in the web app.
- **Connect a client**: `claude mcp add --transport http open-doing <origin>/mcp --header "Authorization: Bearer <key>"`. Block B on the `/mcp-integration` page offers a Claude Code tab emitting exactly that one-liner, plus mcpServers JSON tabs (Workbuddy / Cursor / Claude Desktop / Generic HTTP), built from the server-resolved origin (`MCP_PUBLIC_ORIGIN` ?? request host) as `YOUR_TOKEN` templates — copy and substitute your own key; the full key itself is revealed once in a one-time dialog right after generation (session-memory only, never persisted). In dev the mcp process is on `http://localhost:3001`, so swap the port; in production the reverse proxy already routes `<origin>/mcp` to the mcp process (same-domain path, `docker/nginx/hk.conf` `location = /mcp`), so the copied command needs no port change.
- **Env**: the mcp process fills `DATABASE_URL` and `BETTER_AUTH_SECRET` (must match web's — it is the HMAC key) from `apps/web/.env.local` at startup when the shell has not exported them (`apps/mcp/src/env.ts`, values already in the environment always win), so bare `pnpm dev` works with no manual sourcing; `apps/mcp/.env.local` (optional) overrides mcp-only values such as `PORT` (default 3001 — never inherited from the web file, because `next dev` reads `PORT` there). The mcp process needs **no S3/MinIO vars** (document image storage lives entirely in the web app; leftover `S3_*` entries in `apps/mcp/.env.example` and in the hk/prod compose `mcp` blocks are inert). Templates: repo-root `.env.example` and `apps/mcp/.env.example`. `MCP_PUBLIC_ORIGIN` (web env, optional) overrides the origin the `/mcp-integration` page prints in its `claude mcp add` command and `mcpServers` JSON — set it to the mcp URL in dev (`http://localhost:3001`), leave unset in production (falls back to the site origin, correct behind a same-origin reverse proxy).
- **Dev lifecycle**: root `pnpm dev` runs web + mcp via `concurrently -k` (one exiting kills the other); `pnpm --filter @open-doing/mcp dev` runs mcp alone.

### Server/client boundary

- Pages are RSC by default: the server fetches data per session user, without going through a public API; the `(dashboard)` routes uniformly redirect to `/login` via `requireUser()`.
- Radix-based interactive components (Dialog, AlertDialog, DropdownMenu, Popover, Select, Sheet, etc.) may only be used inside `"use client"` components; pages push interactions down into client wrappers and pass serializable data via props. Components with optimistic updates use the "sync props → state during render" pattern (`if (props !== synced) { ... }`) to integrate with `router.refresh()`.

### Tasks module URL contract

`/space/{spaceRef}/tasks` is the single tasks surface: board by default, `?view=list` for the table, `?view=gantt` for the read-only Gantt timeline (three fixed left columns — title / due date / time remaining — grouped by project beside a density-switchable timeline; color encodes schedule health only — overdue red, due-soon amber, everything else neutral; older-done and unscheduled tasks collapse at the bottom; the status and project filters apply) (filters: `?project=`, `?assignee=unassigned`, `?status` / `?overdue` / `?dueSoon`). The list view paginates client-side (10 rows per page, 20 / 50 selectable) and carries its position only through task-detail origin params: `?from=tasks[&view=list&page&size]` on the detail link. `lib/task-origin.ts` is the single place that builds/parses these params; team and personal detail pages use it to render "← Back to tasks" (returning to the same list page) instead of "← Back to project". Entries from project / calendar / dashboard / notifications stay unchanged. The task list also carries a milestone column (`tasks.milestone_id` LEFT JOIN) and a milestone filter that renders only with project context (project detail tasks tab always; tasks module only when `?project=` is selected — options injected via `ListFiltersContextValue.milestoneOptions`); the project tab mirrors the milestone value into `?milestone=` alongside `?status=&priority=&tag=`.

Project detail pages (`/space/{spaceRef}/projects/{slug}`) carry tabs `?tab=tasks|activity` (default overview; parser in `lib/project-tab.ts`, tab row in `ProjectDetailTabs`). The tasks tab is a **list-only** view (`SpaceTaskTable` via `ProjectTasksList`) with status/tag/priority filters whose values mirror into `?status=&priority=&tag=` (replaceState, restored on tab remount by `parseProjectTaskFilters`); links from it carry `?from=project[&view=list&page&size]` and the detail pages render "← Back to project" back to `?tab=tasks` at the same view position (`projectTasksBackHref` in `lib/task-origin.ts`). The activity tab renders `project_activities` (append-only diff-based audit rows written in the services) merged with `project_comments` via `listProjectTimeline` (`packages/core/src/features/projects/activities.ts`) — comments support **single-level replies** (`parent_id`, flattened to the root at write time, nested under the root at read time); comments are author-delete-only (deleting a root cascades its replies). The shared `TaskListFilters` dropdowns (status/priority/tag) also serve the tasks module list view, which passes its own `tagOptions` and keeps filters local (non-URL).

Project **dependencies** (`project_dependencies`, `blocker_id`/`blocked_id`, pair-unique, no self-pairs) express inter-project blocking within one space: from a project's view the two directions are `blocking` (I block the other) and `blockedBy` (it blocks me). They are declared in the project form's dependencies menu (draft state, saved on submit) and add/remove immediately from the dependency rows on the detail page (overview + properties panel); the service enforces same-space candidates, validates pairs, and rejects cycles. Edit hosts mounting `ProjectForm` must pass `project.dependencies` — omitting the field means "don't touch" (the submit payload skips `dependencies` when the draft was not initialized from loaded data). The `project` prop identity must be stable, since the sync-props pattern resets the form draft whenever identity changes.

### Permission model (must follow)

- **Every Server Action performs its own authorization** — never trust that a page merely hides the entry point; permission decisions are centralized in `packages/core/src/features/teams` (`can`, `assertCan`) and `packages/core/src/features/tasks` (`canEditTask({ role, actorId, assigneeId })`), plus each feature's service.
- Data queries carry visibility filters: team data requires membership; personal-space data (personal tasks / personal projects) is visible only to the owner.
- Comment permission and content-edit permission are separate; members may comment and view details, but cannot edit others' tasks.
- Documents follow the location model (`packages/core/src/features/documents/permissions.ts`): private = author only; team/project location = any member may view **and edit** (visible = editable, collaboration semantics); delete = the author or a space owner/admin; sub-documents inherit everything along the parent chain (Share/move operates only on root documents).

### UI conventions (shadcn/ui + Tailwind 4)

- Components come from the **vendored shadcn/ui set** in `apps/web/src/components/ui/shadcn/` (Radix primitives + cva + Tailwind; each file's header comment documents its adaptations) — do not build your own, and **do not reintroduce antd** (a guard test in `components/ui/AtomsShadcn.test.tsx` fails on any `from "antd"` import and on hardcoded sr-only copy). Project-level composites (ConfirmModal, StatCard, EmptyState, …) live in `src/components/ui/`; Tailwind is only for layout/spacing/fine-tuning.
- `globals.css` imports Tailwind 4's theme + **preflight** + utilities layers (preflight was re-enabled once antd was removed); do not override shadcn/Radix internals with global selectors.
- **All UI animation goes through Motion (`motion/react`)** — no CSS keyframes for UI motion (the old `app/motion.css` was deleted when the overlays were migrated). The vendored overlays (dialog, alert-dialog, popover, dropdown-menu, select, sheet, tooltip) share an exit-hold bridge in `components/ui/overlay-motion.ts` (`createHeldOverlayRoot`): `onOpenChange` fires immediately, but the exiting content stays mounted for 150–300ms so the exit animation can play (dialog/alert-dialog/sheet hold the Root open; the pop family — popover, dropdown-menu, select, tooltip — closes the Root immediately and keeps Content mounted via `forceMount`). Because the exiting overlay is still in the DOM, destructive/submit handlers must gate on the dialog state (`!open || loading`) to avoid double-fire — see `ConfirmModal` and the form dialogs. Reduced motion: `MotionConfig reducedMotion="user"` in `providers.tsx` gates transform/layout animations; MotionValue-driven styles need an explicit `useReducedMotion()` gate.
- There is **no runtime theme** (`theme.ts` is gone): design tokens live solely in `apps/web/src/app/tokens.css` (imported by `globals.css`; brand purple `#7d2ae8`, gradient `#7d2ae8→#00c4cc`). In components use token CSS variables (`var(--ink-900)`), never literal hex values — a color guard test in `apps/web/src/design/color-guard.test.ts` fails on any unwhitelisted hex/rgba literal or undefined `var()` reference, an overlay-shadow guard (`overlay-shadow-guard.test.ts`) bans Tailwind built-in shadows in overlay files, and a brand-gradient guard (`brand-gradient-guard.test.ts`) confines the gradient variant to brand-entry surfaces. Build new UI against `docs/design-system.md` (tier tables + component rules).
- Global toasts are sonner (Toaster mounted once in the root `providers.tsx`; shadow/icons aligned to the prototype `.toast` spec). `ConfirmModal` does **not** auto-close on confirm (Radix Action's default close is prevented; the consumer closes in its success branch, so failures keep the dialog and its input), and while `loading` is set, Esc and the cancel button are disabled — antd `confirmLoading` semantics.

### Internationalization (i18n, mandatory)

- All UI copy goes through next-intl (no URL locale prefix): message catalogs live in `apps/web/src/i18n/messages/{zh,en}.json`; request-level locale resolution is in `apps/web/src/i18n/server.ts`.
- **All user-visible copy must go into the message catalogs — hardcoding is forbidden**: `src/i18n/cjk-guard.test.ts` scans `apps/web/src`, `apps/web/e2e`, and `packages/core/src` and fails on any CJK character (after stripping comments), listing file:line. Non-copy Chinese requires a per-entry whitelist entry with a justification inside the test itself.
- **New features (components/forms/errors/notifications) must ship both zh and en entries**: `src/i18n/messages-parity.test.ts` enforces identical key structure between the two catalogs.
- Server-side error copy: the service layer throws `new <X>Error(zh fallback, field, { key, params })`; the action layer's `toFailure` routes through `standardFailuresForRequest()` (which picks a translator by request locale) and translates via `failures.custom("<domain ns>.<key>", params)` onto `field ?? "form"` (`packages/core/src/lib/domain-failure.ts` also provides the pure-function variant `domainFailureWith` with an injectable translator). Domain error keys go in the corresponding domain namespace; generic failures (403, rate limiting, etc.) go in the `errors` namespace. The Chinese in constructor args is only a fallback and must never be displayed directly.
- Notification template bodies contain `<b>` bold markers, parsed into segments by `parseBoldSegments` in `features/notifications/components/notification-format.ts`; keep zh/en in sync when changing templates.
- Language preference: for logged-in users, `users.language` is the single source of truth (switching takes effect immediately across devices); for anonymous users, the `od_locale` cookie; both fall back to zh. Switch UIs: the landing nav (anonymous; `setAnonymousLocaleAction` in `features/landing/actions.ts` writes only the cookie) and personal settings (`updateLanguageAction` in `users/actions.ts` writes both DB and cookie).
- dayjs locale and `html lang` are switched per request by the root Providers and root layout (`LOCALE_HTML_LANG`); client-side copy such as the success toast after a language switch renders only after the RSC refresh delivers the new message catalog.

### Date semantics

"Today" is always computed in Asia/Shanghai (`packages/core/src/lib/today.ts`, same convention as the notification cron). RSCs pass `today` as a prop to client components for overdue/due-soon checks, guaranteeing server/client render consistency; do not use the local timezone to get the current date inside components. `due_date` is a PostgreSQL `date` type.

### Database

- Schema: `packages/core/src/server/db/schema.ts` (Drizzle `pg-core`); migrations in `packages/core/drizzle/` (replayable on an empty database). Tables use native `uuid` primary keys with `gen_random_uuid()`; timestamps are `timestamptz` (absolute instants, no custom timestamp type). Slugs locate teams/projects; task details use opaque IDs.
- Auth tables: `users` doubles as better-auth's user model (`name` carries the display name); `sessions` / `accounts` / `verifications` are better-auth's core tables. There is no `users.password_hash` / `users.nickname` column — credentials live in `accounts.password` and `email` is NOT NULL. `users.mcp_enabled` (boolean, default true) is the account-level MCP kill switch — off makes every API key resolve to 403.
- `api_keys` (MCP credentials): `user_id` (cascade delete), `team_id` (NOT NULL, cascade delete — every key is bound to one team), optional `name`, `key_prefix` (display, `od_` + 11 base64url chars), `key_hash` (HMAC-SHA256 of the raw key keyed by `BETTER_AUTH_SECRET` — the plaintext exists only in the generate response), `tools` (`text[]`, default `{}` — the checked subset of the 10 MCP tools; migration `0019` dropped `scopes` and cleared all rows, invalidating every old token), `project_ids` (`uuid[]` nullable whitelist, null = all of the bound team), `expires_at` (nullable timestamptz), `created_at`, `last_used_at` (throttled refresh, >60s). Revocation is a hard `DELETE`; there is no tombstone. Written/read only by `packages/core/src/features/mcp/api-keys.ts`.
- `documents` / `document_pins` / `document_links` (created by migration `0021`, which also **drops `attachments`**): `documents` carries markdown content plus exactly one location — `location_type` ∈ `private|team|project` with `location_project_id` (NOT NULL iff location is `project`, via `documents_location_project_check`); `team_id` / `owner_id` are mutually exclusive (`documents_space_check` — private documents are owner-only rows, team/project documents are team-owned), and `parent_id` (self-FK, cascade delete) builds sub-document trees whose location/visibility resolve on the root. `document_pins` is a per-user pin list (unique on user+document) feeding the index page's pinned-card area. `document_links` attaches a document to exactly one project or task (target CHECK + partial unique indexes) — a pure reference with no visibility grant; task/project deletes cascade the links, and deleting a project demotes its project-located documents to team location first (service-level, keeps the location CHECK satisfiable). Image bodies live in MinIO under the `document-images/` key prefix with **no database record** (the uuid key embedded in the markdown URL is the credential); document/project/task deletes never remove the objects — orphaned objects are accepted (bucket cleanup is manual, see Deployment Notes).
- First-admin bootstrap: run `UPDATE users SET is_admin = true WHERE uid = 'doing_xxxx';` manually once before the admin workbench is usable — there is no self-service escalation. After that, grant/revoke via the admin UI.
- Cascading deletes rely on foreign keys `ON DELETE CASCADE` as the safety net; removing a member only deletes the membership and nulls the tasks' `assignee_id` — it does not delete tasks. Tasks link to milestones via nullable `tasks.milestone_id` (set null on milestone delete; cleared on task project move).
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
- e2e tests: Playwright, port 3100, against the separate `open_doing_e2e` database. Install chromium first (`pnpm --filter @open-doing/web exec playwright install chromium`).
- **Stop the dev server before running e2e**: Next 16 holds a per-directory dev lock — with `pnpm dev` already running, Playwright's `next dev` fails with "Another next dev server is already running." (it prints the existing PID and a `kill <PID>` hint). Root `pnpm dev` now starts **two** processes (web + mcp) via `concurrently -k`; Ctrl-C stops both, but `concurrently -k` can leave orphaned children (e.g. a surviving `tsx watch`/`next` grandchild) — verify with `lsof -i:3000 -i:3001` and kill leftovers by port/PID before e2e, then restart `pnpm dev` afterwards.
- Running e2e (or `pnpm dev`) from an agent session needs `env -u AI_AGENT -u CLAUDECODE`: Next 16's detect-agent nudge otherwise kills the e2e dev server on the first agent-triggered run.
- Before `pnpm typecheck` on a clean checkout, generate route types via `pnpm build` or `pnpm --filter @open-doing/web exec next typegen`.

## Security Considerations

- **Authorize inside every Server Action independently.** Hiding a UI entry point is not access control.
- Apply visibility filters in every query: team data requires membership; personal-space data is owner-only.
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

- The web app is a single Next.js deployment (`apps/web`); PostgreSQL 16 and MinIO (document image storage, S3 API) are the only external services. `apps/mcp` runs as a second container in the same compose project: `docker-compose.hk.yml` / `docker-compose.hk-pg.yml` carry the `mcp` service (image `ghcr.io/byebyework/open-doing-mcp:latest`, built by the `mcp` job in `build-push-ghcr`, no host ports), exposed same-domain at `<origin>/mcp` via `location = /mcp` in `docker/nginx/hk.conf` (path shape — `MCP_PUBLIC_ORIGIN` stays unset).
- MinIO: the hk / hk-pg / prod compose files add a `minio` service (not published to the host — web reaches it via the compose network at `http://minio:9000`) and a one-shot `minio-init` service that idempotently creates the `open-doing-attachments` bucket (`mc mb --ignore-existing`) once minio is healthy; the server `.env` must carry `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY` (they become both the MinIO root credentials and the app's S3 keys). Document image objects (object keys under the `document-images/` prefix) are outside the database — the key is never persisted, so deleting a document/task/project leaves the objects behind by design: back up the named volume `minio_data` (`docker run --rm -v open-doing-hk_minio_data:/data -v <backup-dir>:/backup alpine tar czf /backup/minio-<date>.tgz /data`; check the actual volume name with `docker volume ls`) and treat orphaned objects as accepted overhead (no object-scan GC; bucket cleanup is manual).
- Nginx: `docker/nginx/hk.conf` sets `client_max_body_size 25m` to stay well above the app-level 10MB per-image document-upload cap (uploads beyond the app cap are rejected by the route handler, not nginx).
- Database schema changes are applied via Drizzle migrations (`pnpm db:generate` then `pnpm db:migrate`); migrations are replayable on an empty database.
- Migration `0021` creates the `documents` / `document_pins` / `document_links` tables and **drops `attachments`** — after merging, run `pnpm db:migrate` against the dev DB (production entrypoints replay migrations on deploy); the old attachment upload/download routes and the four MCP file tools are removed in the same release, and old tokens whose `tools` arrays still carry the removed tool names keep working for the remaining tools (unknown names are simply never matched).
- MCP config origin: the `/mcp-integration` page renders `MCP_PUBLIC_ORIGIN ?? request forwarded host` — in production either leave `MCP_PUBLIC_ORIGIN` unset behind a same-origin proxy that routes `/mcp` to the mcp process (configs then read `https://<domain>/mcp` automatically) or set it to the MCP subdomain; never ship the dev value `http://localhost:3001`. Nginx snippet + cutover checklist: ARCHITECTURE §12.4.
- Web env vars are resolved from `apps/web` (Next.js), not the repo root — configure production env accordingly. The mcp process resolves `DATABASE_URL` / `BETTER_AUTH_SECRET` from its own environment first, falling back to `apps/web/.env.local` at startup (dev convenience only — production must export them), and `PORT` (default 3001) from the environment or `apps/mcp/.env.local`.

## Documentation Maintenance
- **Keep docs in sync**: Whenever your changes alter the directory structure, database schema, build/test commands, environment variables, or core architectural patterns, you MUST update `AGENTS.md` / `apps/web/AGENTS.md` (or `docs/ARCHITECTURE.md`) in the same task before finishing.

- Sample/seed data (`pnpm db:seed`) is for development only; never run it against production.
