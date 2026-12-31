<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

# @open-doing/web

The Next.js web app of the monorepo: pages + Server Actions + Route Handlers + UI (the data layer lives in `@open-doing/core`; the MCP server is the separate `apps/mcp` workspace). For repo-wide conventions, commands, and the permission/i18n/date rules, read the root `AGENTS.md` first — this file covers only what is specific to this package.

## Quick facts

- Next.js App Router, React Server Components by default; mutations go through Server Actions. Route Handlers exist only for cron (`api/cron/`), notification polling (`api/notifications/`), and session-gated binary upload/download endpoints (`api/documents/images/`, `api/avatars/`, `api/task-attachments/`) — see `app/api/`; there is no public REST API.
- PostgreSQL 16 via Drizzle ORM (`pg-core`); schema at `@open-doing/core` (`packages/core/src/server/db/schema.ts`), migrations in `packages/core/drizzle/` (drizzle-kit scripts live in `@open-doing/core`, invoked via root `pnpm db:generate` / `pnpm db:migrate`). Primary keys are native `uuid`s with `gen_random_uuid()`; timestamps are `timestamptz` (absolute instants, no custom timestamp type).
- UI is the vendored shadcn/ui set (`src/components/ui/shadcn/`, Radix + cva) + Tailwind 4 (preflight enabled in `globals.css`); there is no runtime theme — colors come from design tokens in `src/app/tokens.css` (the sole visual baseline; see `docs/design-system.md`), and antd must not be reintroduced (a guard test pins this).
- All UI animation is Motion (`motion/react`) — no CSS keyframes. Vendored overlays share the exit-hold bridge in `src/components/ui/overlay-motion.ts` (`createHeldOverlayRoot`: `onOpenChange` fires immediately, exiting content stays mounted 150–300ms; the pop family runs in immediate mode with a `forceMount` exit). Gate destructive/submit handlers on `open`/`loading` so they cannot double-fire during the exit window.
- All user-visible copy lives in `src/i18n/messages/{zh,en}.json` (next-intl). Hardcoded CJK strings fail the cjk-guard test; new features must ship both locales.
- "Today" is computed in Asia/Shanghai (`packages/core/src/lib/today.ts`); RSCs pass `today` down as a prop — never read the local timezone in components.
- Authentication is better-auth (`features/auth/server.ts`): DB-backed sessions (`sessions`), password in `accounts.password`, `users` as its user model, email required at registration, registration codes consumed via hooks. `nextCookies()` must remain the last plugin.

## Directory map (`src/`)

```
app/            Routes: page.tsx (landing for anonymous / redirect for logged in),
                (auth)/, (dashboard)/ (guarded by requireUser(); top-level
                documents/page.tsx = /documents index + documents/[docId]/ =
                editor and moments/page.tsx = /moments (owner-only, independent
                of workspace), neither a workspace module; personal settings at
                top-level settings/; invites/ (workspace invitations + my join
                requests); workspaces/new + workspaces/join; mcp-integration,
                about; space/[workspaceSlug]/ with dashboard, projects (+ new,
                [projectSlug]), tasks (+ [taskId]), calendar, analysis, tags,
                settings),
                admin/ (separate admin console layout, requireAdmin() guard, outside
                AppShell / (dashboard)/layout.tsx), api/ (cron/, notifications/,
                documents/images/, avatars/, task-attachments/)
features/       Domain modules: admin, analysis, auth, calendar, dashboard, documents
                (editor/index/share/link components + image upload helper), kanban
                (the tasks module's view implementation directory), landing, mcp
                (integration page: actions.ts, McpIntegrationPanel,
                GenerateTokenDialog, client-config, tools-manifest), moments,
                notifications, projects, tags, task-attachments, tasks, users,
                workspaces (access.ts, home.ts, actions.ts, components/,
                invites/, joins/, members/).
                Each has actions.ts (Server Actions) / components/; domain
                services (data access + business rules) live in
                @open-doing/core (packages/core/src/features/) — web keeps only
                the web-local services (auth, admin, calendar, moments,
                workspace invites/joins/members). landing is the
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

Next.js resolves `.env.local` from `apps/web`, not the repo root. Variable list lives in the repo-root `.env.example`.

Required to run the app:

```
DATABASE_URL=...
BETTER_AUTH_SECRET=...
CRON_SECRET=...
```

Optional: `BETTER_AUTH_URL` (inferred from the request when unset).

Required for upload/attachment features (document images, avatars, task attachments) — `resolveStorageConfig()` throws at request time when missing. In dev the root `docker-compose.yml` runs MinIO on loopback (`127.0.0.1:9000`) and the bucket must be created once manually:

```
S3_ENDPOINT=http://localhost:9000
S3_BUCKET=open-doing-attachments
S3_ACCESS_KEY_ID=...
S3_SECRET_ACCESS_KEY=...
```

Required only for database tests (Vitest) and e2e tooling — not used by the running app:

```
TEST_DATABASE_URL=...
```

Playwright injects `DATABASE_URL` (the separate `open_doing_e2e` db), `BETTER_AUTH_URL=http://localhost:3100`, test-only auth/cron secrets, and `S3_*` values defaulting to the dev MinIO/bucket (see `e2e/utils/env.ts`; e2e only truncates attachment rows and leaves orphan objects by design).

Gotcha: vitest and drizzle-kit do NOT read `.env.local` — export the variables in the shell before running tests or migrations.

`PORT` in this directory's `.env.local` moves the web process only — the mcp process never inherits `PORT` from here (it takes its own, default 3001, from the shell or `apps/mcp/.env.local`; see root `AGENTS.md`). A shell-exported `PORT` reaches both processes and would collide during `pnpm dev`.

## App-scoped commands (from repo root)

```bash
pnpm dev                                        # dual process: web (http://localhost:3000) + mcp (http://localhost:3001/mcp); web only = pnpm --filter @open-doing/web dev
pnpm --filter @open-doing/web exec next typegen # generate route types BEFORE pnpm typecheck on a clean checkout
pnpm db:generate                               # generate a migration after editing packages/core schema.ts (forwards to @open-doing/core)
pnpm db:migrate                                # applies migrations (forwards to @open-doing/core)
pnpm --filter @open-doing/web db:seed          # idempotent sample data, development only
pnpm register-codes 10                         # generate registration codes (or --list)
pnpm --filter @open-doing/web test:e2e         # Playwright e2e, port 3100, separate DB open_doing_e2e
pnpm --filter @open-doing/web test:e2e -- flows/04-cron-reminder.spec.ts   # a single e2e flow
pnpm --filter @open-doing/web exec playwright install chromium   # first e2e run only
```

## Writing code here

- Server Actions: validate input → check permissions (every action authorizes itself; centralized helpers in `@open-doing/core/features/workspaces/permissions` and `@open-doing/core/features/tasks/permissions`) → call service → return `ActionResult<T>` with field errors.
- Business rules and data access live in feature `service.ts`, never in pages.
- Radix-based interactive components (Dialog, AlertDialog, DropdownMenu, Popover, Select, Sheet) only inside `"use client"` components; pages pass serializable props. Optimistic updates use the "sync props → state during render" pattern with `router.refresh()`. `ConfirmModal` does not auto-close on confirm — the consumer closes in its success branch; `loading` disables Esc and the cancel button.
- Domain errors: service throws `<X>Error(zh fallback, field, { key, params })`; never display the constructor's Chinese directly — it is translated per request locale.
- Routes use slugs for workspaces/projects, task identifiers for task details (`/space/{workspaceSlug}/tasks/{taskRef}`, `taskRef` = `PREFIX-NUMBER` with legacy uuid links still resolving) and opaque IDs for documents (`/documents/[docId]`); every internal href comes from `packages/core/src/lib/routes.ts` (`workspaceTaskHref` takes the identifier). Workspace slugs are globally unique — there is no reserved spaceRef, and `/space/personal` / `/teams/*` are removed (404, no redirects).
- Component interaction tests use jsdom (`@vitest-environment jsdom` pragma) + `createRoot` + React `act` + `vi.useFakeTimers` — there is no @testing-library in this repo; static components may use `renderToStaticMarkup`. Overlay tests assert the exit-hold contract (content present during the hold window, removed after `OD_MS.* + 50`).

## Workspaces, roles and guests

- Access: `features/workspaces/access.ts` resolves `{ workspace, membership, guestProjectIds, userId }` by slug; `requireWorkspaceAccess` calls `notFound()` for unknown workspaces and non-members (anti-oracle). `space/[workspaceSlug]/layout.tsx` runs it above every loading boundary; pages re-check it themselves.
- Roles are `owner | admin | member | guest` (`@open-doing/core/features/workspaces/permissions`). UI gates on `can(role, action)`, but every Server Action re-authorizes. Guests are read-only, are scoped to whitelisted projects inside queries (`getGuestProjectIds`), never see loose tasks, and get only the minimal settings view.
- Sidebar: `SpaceSwitcher` lists every workspace the user belongs to (no personal entry) plus 新建工作空间 / 凭码加入; `SpaceNavMenu` renders the same seven modules for every workspace (工作空间管理 = the `settings` route) and keeps 文档 / 时刻 / 待处理邀请 / MCP 集成 / 管理控制台 / 关于系统 in the account group.
- `/space/{workspaceSlug}/settings` is 工作空间管理: rename, invitations (role, plus the guest project whitelist), join code and approval queue, members with role control, and transfer / dissolve / leave (transfer and dissolve are not rendered for the default workspace).
- Documents location copy is 工作空间 / Workspace (`documents.locationWorkspace`); the enum is `private | workspace | project`.

## Design guards (`src/design/`)

`color-guard` (no unwhitelisted hex/rgba literals or undefined `var()`), `overlay-shadow-guard` (no Tailwind built-in shadows in overlay files), `brand-gradient-guard` (gradient variant confined to brand-entry surfaces), plus `date-guard`, `dead-token-guard`, `dialog-guard`, `form-token`, `menu-surface-guard`, `tailwind-candidate-guard`, and `shell-contract` (guards against `${…}` interpolation in double-quoted `className` strings and pins the `AttrPill` focus ring — it is not the AppShell frozen-contract test; see `docs/design-system.md`). Also `components/ui/AtomsShadcn.test.tsx` bans `from "antd"` and hardcoded sr-only copy.

## Avatars

- `users.image` is written only by the avatar UI (personal settings `/settings` → `AvatarSetting`) and holds one of three values: `NULL` (default letter avatar), `/avatars/presets/{presetId}.svg` (one of the 12 preset ids in `packages/core/src/features/users/avatar.ts`; static SVGs in `apps/web/public/avatars/presets/`), or `/api/avatars/i/{uuid}.{ext}` (uploaded object stored at `avatars/{uuid}.{ext}` in MinIO).
- Avatar routes live in `apps/web/src/app/api/avatars/`: `POST /api/avatars` uploads a multipart `file` (png/jpg/jpeg/gif/webp ≤ 2MB; svg rejected) and writes `users.image` — session-gated; upload is a Route Handler (not a Server Action) because Server Actions cap request bodies at 1MB. `GET /api/avatars/i/{key}` streams the uploaded object (session-gated, `private, max-age=31536000, immutable`, `nosniff`). `GET /api/avatars/u/{userId}` resolves a user's avatar: 302 to the stored preset/upload path; for null/unknown/malformed values (malformed userIds are rejected before querying) it returns a 200 transparent 1×1 GIF placeholder (not 404, which would render a broken-image icon over the initials); responses are `no-store` so avatar changes show on the next render. Presets and reset use `updateAvatarAction`; replaced uploaded objects are deleted best-effort.
- `UserAvatar` (client component) keeps the initials + userId-hashed color underneath and overlays `<img src="/api/avatars/u/{userId}">`; with no avatar the transparent placeholder leaves the initials visible (a failed 401/network request likewise reveals them), so all existing call sites show custom avatars without threading `image` through data shapes. `bumpAvatarVersion()` makes mounted avatars refetch right after a change (`?v=N` cache-buster).

## Task attachments

- Core service/permissions/policy/storage in `packages/core/src/features/task-attachments/` (storage re-exports the documents S3 adapter); Server Actions, upload helper, and components in `apps/web/src/features/task-attachments/`; Route Handlers in `apps/web/src/app/api/task-attachments/` (`POST /api/task-attachments` multipart `file` + `taskId`; `GET /api/task-attachments/{attachmentId}/download` streams with `Content-Disposition: attachment` and `nosniff`) — Route Handlers because the 20MB limit exceeds the Server Action body cap.
- Policy: ≤20MB, extension allowlist (`policy.ts`). Object key `task-attachments/{attachmentId}/{sanitizedFileName}` in the shared MinIO bucket; the metadata row persists `object_key`. Upload failure rolls back the stored object; deleting an attachment removes the object then the row; deleting the owning task cascades metadata and leaves objects orphaned. Roles (`permissions.ts`): owner/admin/member upload, owner/admin delete anything and members only their own uploads, guests may list and download attachments of whitelisted project tasks but neither upload nor delete. Task attachments are not exposed via MCP tools.

## Tasks module URL contract

`/space/{workspaceSlug}/tasks` is the single tasks surface: board by default, `?view=list` for the table, `?view=gantt` for the read-only Gantt timeline (three fixed left columns — title / due date / time remaining — grouped by project beside a density-switchable timeline; color encodes schedule health only — overdue red, due-soon amber, everything else neutral; older-done and unscheduled tasks collapse at the bottom; the status and project filters apply) (filters: `?project=`, `?assignee=unassigned`, `?status` / `?overdue` / `?dueSoon`). The list view paginates client-side (10 rows per page, 20 / 50 selectable) and carries its position only through task-detail origin params: `?from=tasks[&view=list&page&size]` on the detail link. `lib/task-origin.ts` is the single place that builds/parses these params; the single task detail page `/space/{workspaceSlug}/tasks/{taskRef}` uses it to render "← Back to tasks" (returning to the same list page) instead of "← Back to project". Entries from project / calendar / dashboard / notifications stay unchanged. There is no project-nested task detail route — every task, project tasks included, links through `workspaceTaskHref`. The task list also carries a milestone column (`tasks.milestone_id` LEFT JOIN) and a milestone filter that renders only with project context (project detail tasks tab always; tasks module only when `?project=` is selected — options injected via `ListFiltersContextValue.milestoneOptions`); the project tab mirrors the milestone value into `?milestone=` alongside `?status=&priority=&tag=`.

Project detail pages (`/space/{workspaceSlug}/projects/{slug}`) carry tabs `?tab=tasks|activity` (default overview; parser in `lib/project-tab.ts`, tab row in `ProjectDetailTabs`). The tasks tab is a **list-only** view (`SpaceTaskTable` via `ProjectTasksList`) with status/tag/priority filters whose values mirror into `?status=&priority=&tag=` (replaceState, restored on tab remount by `parseProjectTaskFilters`); links from it carry `?from=project[&view=list&page&size]` and the task detail page renders "← Back to project" back to `?tab=tasks` at the same view position (`projectTasksBackHref` in `lib/task-origin.ts`). The activity tab renders `project_activities` (append-only diff-based audit rows written in the services) merged with `project_comments` via `listProjectTimeline` (`packages/core/src/features/projects/activities.ts`) — comments support **single-level replies** (`parent_id`, flattened to the root at write time, nested under the root at read time); comments are author-delete-only (deleting a root cascades its replies). The shared `TaskListFilters` dropdowns (status/priority/tag) also serve the tasks module list view, which passes its own `tagOptions` and keeps filters local (non-URL).

Project **dependencies** (`project_dependencies`, `blocker_id`/`blocked_id`, pair-unique, no self-pairs) express inter-project blocking within one workspace: from a project's view the two directions are `blocking` (I block the other) and `blockedBy` (it blocks me). They are declared in the project form's dependencies menu (draft state, saved on submit) and add/remove immediately from the dependency rows on the detail page (overview + properties panel); the service enforces same-workspace candidates, validates pairs, and rejects cycles (guests only see dependencies between whitelisted projects). Edit hosts mounting `ProjectForm` must pass `project.dependencies` — omitting the field means "don't touch" (the submit payload skips `dependencies` when the draft was not initialized from loaded data). The `project` prop identity must be stable, since the sync-props pattern resets the form draft whenever identity changes.
