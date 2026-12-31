# Open Doing Architecture

Companion doc: [archive/2026-10-21-open-doing-v1-design.md](./archive/2026-10-21-open-doing-v1-design.md)（已退役的历史设计文档）

This document describes the target architecture and how the system is built. What the features are and why they exist is defined in the design document.

## 1. Overview

A monolithic codebase (no microservices) running as two processes in development:

- **Next.js (App Router, React, Turbopack)** hosts pages, Server Actions, and Route Handlers in the web app.
- **`apps/mcp`** is a second, plain `node:http` process exposing the MCP endpoint `POST /mcp` (Streamable HTTP, stateless) for AI clients — API-key auth, 10 tools + document resources, no Next runtime (see §12).
- **PostgreSQL 16** is the relational store; **MinIO** (S3-compatible) holds document image objects; **Drizzle ORM** handles schema, migrations, and queries. Both processes share the database through `@open-doing/core`.
- **better-auth** owns authentication: username + email/password login, DB-backed sessions (`sessions` table), registration gated by registration codes consumed in better-auth hooks (see §6).
- **Motion (`motion/react`)** is the single animation library for all UI motion — landing page effects and the vendored overlays' enter/exit (exit-hold bridge, see §4.1).
- Scheduled scans (due-soon/overdue notifications) run through a protected Route Handler triggered by an external cron — no separate worker process.
- No email sending, no third-party services; no external dependencies other than the database and cron.

```
Browser ──HTTP (RSC / Actions / cron)──▶ apps/web (Next.js, :3000)
                                           app/ routes · features/ Server Actions + components
                                           server/db/ seed, register codes
AI client ──HTTP POST /mcp + Bearer key──▶ apps/mcp (node:http, :3001)
                                              server.ts auth + stateless handshake
                                              tools.ts + tools-documents.ts  10 tools (zod in, JSON out)
                                              resources.ts  document resources (od://documents/{id})
              both import via @open-doing/core/* (apps → core only)
                                   │
                                   ▼
                    packages/core (@open-doing/core)
                      ├── src/server/db/  Drizzle schema, client, test harness
                      ├── src/features/*/ Domain services (incl. features/mcp/api-keys.ts)
                      └── drizzle/        migrations
                                   │
                                   ▼
                    PostgreSQL 16 (Docker for local development)
                    MinIO (document image objects, bucket open-doing-attachments,
                    key prefix document-images/)
```

## 2. Monorepo Layout

pnpm workspaces:

```
apps/
├── web/                 # @open-doing/web, the Next.js app
│   └── src/
│       ├── app/         # routing (see §5)
│       ├── features/    # domain modules: Server Actions + components (see §4)
│       ├── components/  # ui/ shared components, layout/ frame layout
│       ├── hooks/       # generic client hooks
│       ├── lib/         # web-side pure utilities (task-origin, action-failure, …)
│       └── server/db/   # seed.ts, register-codes.ts (schema/client live in core)
└── mcp/                 # @open-doing/mcp, the MCP server process (see §12)
    └── src/
        ├── server.ts    # node:http dispatch, Bearer auth, stateless handshake
        ├── tools.ts     # the 7 project/task tool registrations (zod schemas, core calls)
        ├── tools-documents.ts  # the 3 document tool registrations (linked-doc lists + markdown read)
        ├── resources.ts    # document resources (od://documents/{documentId}, same bounds)
        ├── guard.ts     # per-call tool grant + workspace / guest project scope
        ├── i18n.ts      # per-request translator from users.language
        └── errors.ts    # DomainError → MCP isError result
packages/
├── core/                # @open-doing/core, the data layer
│   ├── src/
│   │   ├── server/db/   # Drizzle schema, client singleton, test harness
│   │   ├── features/    # domain services (data access + business rules, see §4)
│   │   ├── lib/         # shared pure modules (domain-error, today, task-fields, routes, …)
│   │   └── i18n/        # locale config + translator factory
│   └── drizzle/         # migration files
└── types/               # @open-doing/types, domain types and pure computation shared across the boundary
```

- `@open-doing/core` owns the data layer: Drizzle schema/client/migrations and the domain services. `apps/web` and `apps/mcp` import it via `@open-doing/core/*` subpath exports; **the dependency direction is apps → core only — `packages/core` must never import from `apps/web` or `apps/mcp`**.
- `@open-doing/types` holds only **serializable types and pure functions** (e.g. progress calculation); it must not depend on React, access the database, or do IO.
- Database row types (Drizzle infer) stay inside `packages/core`; when data crosses the boundary, map it to the domain models of `@open-doing/types` in the features layer.
- The web package references internal packages via `workspace:*`; `transpilePackages` in `next.config.ts` already includes `@open-doing/types` and `@open-doing/core`.
- If a UI component library or a standalone API client is extracted later, extend the same way as `packages/ui` / `packages/api-client`.

## 3. Technology Decisions

| Aspect | Choice | Rationale |
|---|---|---|
| Framework | Next.js App Router | One app for pages + server logic; RSC reduces data-fetching boilerplate |
| Language | TypeScript (strict) | Shared types across frontend and backend |
| UI components | **shadcn/ui (vendored) on Radix primitives** | Accessible headless behavior (dialog, dropdown, select, alert…) styled with Tailwind; vendored under `components/ui/shadcn/` with per-file adaptation notes |
| Toasts | sonner | Single Toaster in root `providers.tsx`; position/shadow/icons aligned to the prototype `.toast` spec |
| Styling | **Tailwind CSS 4 (preflight enabled)** | theme + preflight + utilities layers; utilities handle layout/spacing/fine-tuning |
| Animation | **Motion (`motion/react`)** | Single animation lib for all UI motion (no CSS keyframes); vendored overlays share an exit-hold bridge (`components/ui/overlay-motion.ts`) so Radix unmount waits for the exit animation; reduced motion via `MotionConfig` + explicit `useReducedMotion()` gates |
| Theme/locale | Design tokens in `tokens.css` (light only) + dayjs locale per request | No runtime theming (`theme.ts` removed); tokens stay 1:1 with the prototypes; locale switches next-intl + dayjs + `<html lang>` |
| Database | PostgreSQL 16 | Relational integrity, cascade deletes, unique constraints (username, UID) |
| ORM | Drizzle | Lightweight, close to SQL, good type inference, built-in migration tooling |
| Local database | Docker compose | Consistent environment, zero manual setup |
| Auth | Username + email/password via **better-auth** (username + nextCookies plugins) | DB-backed sessions (`sessions` table, no hand-rolled JWT); `users` is better-auth's user model and credentials live in `accounts.password`; registration gated by registration codes consumed in database hooks; email required; signing key from `BETTER_AUTH_SECRET` |
| Data mutations | Server Actions | Fits App Router forms / progressive enhancement |
| Scheduled jobs | Protected Route Handler + cron | No worker process, simple deployment |
| MCP transport | Streamable HTTP (stateless) on `node:http`, endpoint `/mcp`, API-key Bearer auth | Separate lightweight process (`apps/mcp`) shares `@open-doing/core`; stateless = no session store; see §12 |
| Package management | pnpm workspaces | Decided |

## 4. Domain Modules

Business code is organized by domain, split by layer: **domain services (data access + business rules) live in `packages/core/src/features/`** (analysis, dashboard/team-overview, documents, kanban, mcp, notifications, projects, tags, task-attachments, tasks, users, workspaces), while **Server Actions and components live in `apps/web/src/features/`** — as do the services tied to web-only infrastructure (auth, admin, calendar, moments, workspace invites/joins/members). Each domain is self-contained:

```
features/                       # domain directory, present in both packages as applicable
├── auth/       Register, login, logout, session
├── users/      User profile, lookup by UID (used for invites), reminder preferences and personal settings components
├── workspaces/ Workspaces, memberships, invites, join requests, roles, guest project whitelist and permission decisions
├── projects/   Project CRUD (project page header actions), inter-project dependencies (blockedBy/blocking)
├── tasks/      Tasks, subtasks, comments, kanban status transitions
├── tags/       Workspace tag pool (project / task tags), usage counts
├── documents/  Top-level Documents module (not a SpaceModule): markdown documents with exactly
│               one location (private default / workspace / project — visibility follows it),
│               sub-documents via parent_id (visibility inherited along the parent chain),
│               per-user pins, and pure-reference task/project links (private-share upgrade
│               migrates the location); core service + permissions + the S3 storage adapter in
│               packages/core, index/editor/card components in features/documents/ (web),
│               image Route Handlers at app/api/documents/images/
├── kanban/     Tasks module's board/list/gantt view implementation: workspace-wide aggregation, filters, done convergence
├── calendar/   Workspace Calendar: month grid aggregated by due date, this-week / this-month due-soon lists
├── analysis/   Workspace Analysis: one unified panel (stat cards / completion trend / project overview / backlog flow / due distribution / zombie tasks) plus member load and tag stats
├── dashboard/  Workspace Dashboard: overview (project health / milestones / member load) and my tasks in the workspace
├── moments/    Top-level Moments module at `/moments`: owner-only count-up / countdown / periodic days
├── landing/    Anonymous landing page at `/`: AI + project-management narrative — hero, workflow, system, documents, MCP, virtual teams, FAQ, CTA
├── mcp/        API-key management for the MCP server: core service (packages/core/src/features/mcp/api-keys.ts) + /mcp-integration page Server Actions / McpIntegrationPanel (apps/web)
└── notifications/ Notifications, read state, due-date scan
```

- **actions/**: Server Actions only validate input, check permissions, call domain logic, and return `ActionResult` (success or a failure object with field errors).
- **components/**: domain-specific components; reusable base components go in `components/ui`.
- Data access functions and business rules (e.g. "a member cannot edit others' tasks") are centralized in each feature's `service.ts` — in `packages/core/src/features/` (imported as `@open-doing/core/features/<domain>/…`) or web-local where the service stayed — never scattered in pages. Pages (RSC) fetch and assemble data; client components only handle interaction.

### 4.1 UI Conventions (shadcn/ui + Tailwind 4)

- **The vendored shadcn/ui set is the component baseline**: dialogs, dropdowns, selects, popovers, tabs, etc. come from `components/ui/shadcn/` (Radix primitives + cva + Tailwind) — do not build your own; each vendored file's header comment documents its adaptations (e.g. next-themes removed, sr-only copy routed through next-intl). `components/ui/` additionally holds project-level composites (ConfirmModal, StatCard, EmptyState, UserAvatar, …). **antd must not be reintroduced** — a guard test (`AtomsShadcn.test.tsx`) fails on any `from "antd"` import or hardcoded sr-only copy.
- **Tailwind handles layout and fine-tuning**: page skeletons, spacing, flex/grid via Tailwind utilities; `globals.css` imports Tailwind 4's theme + preflight + utilities layers (preflight was re-enabled after the antd removal).
- **Client boundary**: Radix interactive components (Dialog, AlertDialog, DropdownMenu, Popover, Select, Sheet, etc.) may only be used in Client Components. Pages stay RSC for data fetching; interactions are pushed down into `"use client"` components that receive serializable data via props.
- **Animation is Motion (`motion/react`), never CSS keyframes**: all UI motion (landing entrance/parallax, overlay enter/exit) uses variants with shared timing tokens (`OD_MS`/`OD_EASE` in `components/ui/overlay-motion.ts`). The vendored overlays share an exit-hold bridge (`createHeldOverlayRoot`): `onOpenChange` fires immediately while the exiting content stays mounted 150–300ms (dialog/alert-dialog/sheet hold the Root open; the pop family closes the Root immediately and keeps Content mounted via `forceMount`). Exiting overlays remain in the DOM, so destructive/submit handlers gate on dialog state (`!open || loading`) to avoid double-fire. Reduced motion is handled by `MotionConfig reducedMotion="user"` (providers) plus explicit `useReducedMotion()` gates for MotionValue-driven styles (e.g. scroll parallax).
- **Root layout**: `providers.tsx` sets the request's dayjs locale and mounts the single sonner Toaster; there is no runtime theme — colors/spacing come from design tokens in `tokens.css`.
- Style conflict rule: prefer token CSS variables (`var(--ink-900)`) over literal hex values; Tailwind must not override shadcn/Radix component internals — never global selectors.
- Kanban drag-and-drop is implemented with `@dnd-kit/core` + `@dnd-kit/sortable` (cards are Tailwind-styled elements using design tokens).
- Confirm semantics: `ConfirmModal` wraps Radix AlertDialog; the confirm button's default close is prevented, so **the consumer closes in its success branch** (failures keep the dialog and its input; `loading` disables Esc and the cancel button — antd `confirmLoading` semantics).

## 5. Routing Structure

The app is a workspace tree: `/space/{workspaceSlug}/{module}`, where `workspaceSlug` is a globally unique workspace slug. Every workspace exposes the same seven modules — `dashboard / projects / tasks / calendar / analysis / tags / settings` (displayed as 工作空间管理). Personal settings are not a workspace module: they live at the top-level `/settings` route, reached from the topbar user menu. Every internal href is built by `packages/core/src/lib/routes.ts`.

```
app/
├── page.tsx                         # `/`: landing page for anonymous visitors; logged-in users redirect to their default workspace dashboard (resolveHomeHref)
├── (auth)/
│   ├── login/page.tsx
│   └── register/page.tsx
├── (dashboard)/                     # logged-in layout: sidebar + top bar (with notification badge)
│   ├── documents/page.tsx           # /documents: Documents index — tabs (recent / mine / shared with me),
│   │                                #   pinned-card area, Name/Location/Last activity table (top-level module, cross-workspace)
│   ├── documents/[docId]/page.tsx   # document editor: Tiptap markdown, inline title, share/move + pin menu, sub-documents
│   ├── moments/page.tsx             # /moments: top-level Moments module (owner-only, independent of workspace)
│   ├── settings/page.tsx            # personal settings (system-level): profile, password, reminders, language, project ordering
│   ├── mcp-integration/page.tsx     # /mcp-integration: MCP token list + generate dialog + client config + tools list (§12.2)
│   ├── invites/page.tsx             # pending workspace invitations (accept/decline) + my join requests, not a workspace page
│   ├── about/page.tsx
│   ├── workspaces/
│   │   ├── new/page.tsx             # create workspace, static page
│   │   └── join/page.tsx            # join by code, static page
│   └── space/[workspaceSlug]/
│       ├── layout.tsx               # membership guard (non-members 404) above every loading boundary
│       ├── dashboard/page.tsx       # workspace Dashboard: stat strip + project health + key milestones + member load + my tasks; guests see only their whitelisted projects
│       ├── projects/page.tsx        # project list with stats
│       ├── projects/new/page.tsx    # create project (owner/admin only; others 404)
│       ├── projects/[projectSlug]/page.tsx # project page (?tab=overview|tasks|activity; tasks tab = list-only + status/tag/priority filters in URL, activity = project_activities + project_comments timeline with replies; dependency rows on overview + properties panel)
│       ├── tasks/page.tsx           # tasks module (board / list / gantt views, ?view/?project/?assignee): workspace-wide aggregation + filters
│       ├── tasks/[taskRef]/page.tsx  # task detail (PREFIX-NUMBER or uuid) — the only task detail route (project tasks and loose tasks included)
│       ├── calendar/page.tsx        # workspace Calendar: month view + this-week / this-month lists (?month)
│       ├── analysis/page.tsx        # workspace Analysis: unified panel (?range)
│       ├── tags/page.tsx            # workspace tag pool (read-only for members, managed by owner/admin)
│       └── settings/page.tsx        # 工作空间管理: rename, invitations, join code and approval queue, members and roles, danger zone
└── api/
    ├── cron/
    │   └── due-scan/route.ts        # due-soon/overdue scan, secret-protected
    ├── notifications/route.ts       # unread-count / list polling for the badge, session-authenticated
    └── documents/images/            # document image upload (POST, ≤10MB extension allowlist)
        └── [key]/route.ts           # image source (GET, session-gated, immutable cache, nosniff)
```

- Every workspace renders the same domain pages with the same seven modules — there is no personal/team variant; role differences (guest read-only, whitelist-scoped views) are resolved in the services (see §5.2–§5.5). **Documents and Moments are not workspace modules**: Documents lives at the fixed top-level routes `/documents` + `/documents/[docId]` and aggregates documents across all workspaces (the location model supports this natively); Moments lives at `/moments` and is owner-only.
- The root `/` route (`app/page.tsx`) calls `getCurrentUser()`: logged-in users are redirected through `resolveHomeHref` to their default workspace's dashboard (`/workspaces/new` when they have none); anonymous visitors get the landing page (`features/landing`), a client-motion showcase whose copy is fully localized. Anonymous locale preference lives in the `od_locale` cookie (`setAnonymousLocaleAction`, no DB access); logged-in language preference stays `users.language` via personal settings.
- Personal settings are a **system-level page** at `/settings`, inside the `(dashboard)` group so it inherits AppShell and `requireUser()`: profile fields, change password, reminder toggles, language, project ordering. MCP API keys are **not** on this page — they live on the separate `/mcp-integration` page (§12.2).
- Route parameters use slugs (workspaces/projects); task details use `PREFIX-NUMBER` identifiers (`workspaces.prefix` + per-workspace monotonic `tasks.number`, allocated by an atomic `next_task_number` counter; uuid links keep working) and documents use opaque internal IDs.
- All `(dashboard)` routes perform login checks server-side (redirect to `/login`); workspace routes 404 for non-members, and role-gated pages such as `projects/new` 404 instead of merely hiding buttons — every Server Action re-authorizes on top of that.
- **Route loading skeleton**: every destination-diverging segment (`space/[workspaceSlug]` and each of its module dirs, `documents`, `documents/[docId]`, `moments`) has a one-line `loading.tsx` re-exporting `components/ui/RouteLoadingSkeleton` (zero text, token colors, static Server Component). Placement is an invariant: differential RSC navigation responses omit shared-segment content, so a boundary at `(dashboard)/loading.tsx` never renders on client navigation — and it would sit above the workspace-layout guard and flush HTTP 200 before `notFound()` (soft-404, pinned by e2e flow 13/20). New module routes must ship their own `loading.tsx` on the diverging segment. The skeleton never flashes on `router.refresh()` (optimistic updates), pinned by flow 20.
- **Membership guard lives in `space/[workspaceSlug]/layout.tsx`** (not the pages): `requireWorkspaceAccess` decides the 404 status above every loading boundary, since a page-level `notFound()` after `await` runs only after the boundary has already flushed 200 (Next then injects `noindex` instead of changing the status). Page-level `notFound()` below a boundary (missing project/task slug, permission denial) therefore renders the not-found UI with HTTP 200 — an accepted streaming trade-off, pinned by flow 13.

### 5.1 Removed routes (no redirects)

`/space/personal/*`, `/teams/*` (including `/teams/new` and `/teams/join`), the former `/my` pages and the project-nested task detail route are removed outright: they 404, and `apps/web/next.config.ts` declares no redirects or rewrites. Workspace create/join live at `/workspaces/new` and `/workspaces/join`; every task detail lives at `/space/{workspaceSlug}/tasks/{taskRef}`. `apps/web/src/app/(dashboard)/route-structure.test.ts` pins the absence of the old directories and the presence of the `/space/[workspaceSlug]` modules.

### 5.2 Navigation (AppShell / SpaceNav)

- `AppShell` props: `{ nav, mobileNav, user, children }`. Layout is an inset shell: an `h-screen overflow-hidden` gray outer shell (`--surface-subtle`) holds a transparent in-flow sidebar (brand / space switcher / nav + bottom `SidebarFooter` with `UserMenu` and `NotificationBell`) and a white rounded `ShellCanvas` card containing `Topbar` (collapse button + mobile nav only) and the only scroll container `<main>`. Below 861px the sidebar hides and the canvas keeps its left `ml-2` margin.
- `SpaceNav`, `SpaceNavData` (`getSpaceNavData()` fetches everything in one pass: the user's workspaces with their role, the pending-invite count, `loggedIn`, `isAdmin`), `SpaceNavMenu` (one module array for every workspace — Dashboard / 项目 / 任务 / Calendar / Analysis / 标签 / 工作空间管理 — shared by the desktop sidebar and the mobile drawer; a separate account group holds **Documents (文档)** and **Moments (时刻)** — top-level modules pointing at `/documents` (with the current workspace carried in `?space=`, propagated through document index/editor links without changing cross-workspace aggregation) and `/moments` — followed by pending-invites, MCP integration (`/mcp-integration`, all logged-in users), admin console (admins only), and about entries), `SpaceSwitcher` (every workspace the user belongs to with the current one highlighted, plus 新建工作空间 / 凭码加入 — no personal entry), and `MobileNav` (hamburger button below 861px, `aria-label="打开导航"` + Radix Sheet drawer). The `?space=` ambient context is validated against the user's own workspace slugs by `resolveAmbientSpaceRef`; forged or dissolved slugs are ignored.
- The desktop sidebar and the mobile Drawer share the same navigation tree; `(dashboard)/layout.tsx` imports are adjusted accordingly.

### 5.3 Workspace Tasks (Kanban board / list / gantt views)

One set of components for every workspace (`features/kanban/`, the tasks module's view implementation directory; `SpaceKanban` takes `workspaceId` / `workspaceSlug` / `role` / `actorId`):

| Route | Data scope |
|---|---|
| `/space/{workspaceSlug}/tasks` | All tasks of the workspace (project tasks + loose tasks, incl. unassigned), aggregated across projects; non-members get 404; guests see only whitelisted projects (loose tasks hidden) |

URL query contract (filter state lives in the URL; the RSC filters the three columns and done count server-side):

| Param | Meaning |
|---|---|
| `project={projectSlug}` | Only that project; unknown or invisible project slug is **silently ignored** (falls back to all, no 500) |
| `assignee=unassigned` | Only unassigned tasks; can combine with `project` |
| (none) | All visible tasks |

- `view=list|gantt` selects the table or the read-only Gantt (default = board); gantt keeps `startDate`/`dueDate` rendering, the four date states, and the week/month/quarter/year density switch in component state.
- Columns are fixed: `todo / in_progress / done`; the done column converges by default to the last 7 days (`completed_at >= today-6`), with an in-place "show N older completed" toggle that is reversible. The expanded state is **not in the URL** (ephemeral view state); any action that triggers `router.refresh()` (drag, mobile status button) resets the expanded view back to 7 days.
- Dragging only changes status, never project ownership; permissions follow `canEditTask` (a member cannot drag others'/unassigned cards, a guest cannot drag at all); below 861px dragging is disabled in favor of in-card status buttons.
- The expansion fetches via Server Action `getOlderDoneTasksAction` (`features/kanban/actions.ts`): it resolves the workspace by slug and re-checks membership (unknown workspace and non-member share `errors.workspaceForbidden`); filter params (`projectSlug` / `unassignedOnly`) are re-resolved to ids inside the action, invalid slugs ignored likewise.
- The page header's "new task" renders only when `canCreateTask(role)` holds (owner/admin/member; guests read-only); project creation is gated separately by `workspace:manage_projects` on `/space/{workspaceSlug}/projects/new`.

### 5.4 Workspace Calendar

One set of components for every workspace (`features/calendar/`; `SpaceCalendar` takes the fetched `SpaceCalendarData`, `taskHrefs`, `basePath` and an optional `createTask` entry):

| Route | Data scope |
|---|---|
| `/space/{workspaceSlug}/calendar` | All visible tasks of the workspace (incl. loose and unassigned), placed by due date; non-members get 404 (does not leak workspace existence); guests see only whitelisted projects |

URL query contract (month lives in the URL; the RSC fetches by query):

| Param | Meaning |
|---|---|
| `month={YYYY-MM}` | Month shown in the grid; month changes are written back by a client component via `router.push` |
| Missing / invalid / array params | **Silently fall back to the current month** (`todayInShanghai().slice(0, 7)`), no 500, no error |

- The month grid is fixed at 42 cells (6 weeks starting Monday, padded with adjacent-month dates), at most 3 chips per cell with "K more" overflow; done tasks are placed on their **original due date**, struck through and dimmed; tasks without `due_date` do not enter the grid (the service still returns their count as `noDueCount`; no UI entry consumes it), and the header hint notes that unassigned tasks appear by due date too.
- The sidebar has two blocks **anchored to "today", independent of the displayed month** (ruling: month paging only changes the grid): ① this week's tasks = the calendar week containing today `[getWeekStart(today), +6]`, grouped by day with today's group on top, **including done** (struck through in place); ② due this month = `(end of this week, end of today's month]`, **excluding done**, ascending by date, 5 by default + an in-place expand/collapse for the remaining K.
- Data is fetched in three independent windows: `getWorkspaceSpaceCalendar` in `features/calendar/service.ts` queries the month-grid window, this-week window, due-this-month window, and no-due-date count in parallel; sorting is uniformly `due_date asc, created_at desc`. Rows `LEFT JOIN users` for the assignee (null when unassigned / member removed).
- Chips are prefixed with the assignee avatar (initial + stable color from hashing `assigneeId`) or an "unassigned" outlined tag.
- Read-only grid: chips / sidebar entries render as detail links via `taskHrefs` (built by the RSC); no drag-to-reschedule; the only write entry is the optional in-cell ＋ opening the new-task dialog, which the page passes only when `canCreateTask(role)` holds (owner/admin/member, not guests). On narrow screens (<861px) the sidebar stacks below the grid.
- Permissions: membership is verified in `space/[workspaceSlug]/layout.tsx` above the loading boundaries (non-members get a real 404 before any stream flushes; pages keep redundant in-RSC checks as defense in depth); the service re-checks membership and scopes guests to whitelisted projects.

### 5.5 Workspace Analysis

One unified panel for every workspace (`features/analysis/`; `SpaceAnalysis` consumes the single `WorkspaceAnalysis` DTO returned by `getWorkspaceAnalysis`), read-only self-drawn charts (no chart library):

| Route | Content |
|---|---|
| `/space/{workspaceSlug}/analysis` | Unified panel over the visible task scope: workspace-wide project health (`getWorkspaceOverview`) for members, whitelisted projects only for guests; member load (+ unassigned callout) and tag stats (workspace tag pool × visible tasks); non-members 404 |

- Sections (render order): 4 snapshot stat cards (in progress / completed this week / currently overdue / on-time rate), completion trend (daily heatmap for 30/90, bars for 7, + pace panel), project overview (bento equal-height card grid, 2 columns ≥861px — per-project card = progress ring hero with brand purple→cyan gradient stroke and center percent (health semantics live in the badge) + a 2×2 KPI grid (done this period / all tasks / to-do · in-progress / last-6-weeks mini bars) + in-period tag ribbon (top-4 segments + gray other, hover tooltip; zero-tag cards show an empty placeholder line) + legend "done/total" chips with +N truncation, all-time per-tag totals via `ProjectOverviewRow.tagTotals`; `drillDown` stays in the DTO for ribbon/statusCounts data — the drill-down UI was retired), created vs completed, upcoming 14-day due distribution, member load (empty for guests), tag stats, zombie tasks (`in_progress` and untouched for 14 days, max 10), one shared 口径说明 footer.
- `?range=7|30|90` determines the trend windows; missing / invalid / array params **silently fall back to 30** (same lenient semantics as the calendar's `month`). Completion trend buckets by day on all ranges (heatmap needs daily cells); created-vs-completed keeps day buckets for 7/30 and calendar-week buckets for 90. Switching is written back to the URL by a client component and the RSC refetches; stat cards are a current snapshot and do not change with range.
- On-time rate uses a fixed 30-day window (decoupled from the header range) over the same visible scope; completion day = `completed_at` (real completion instant, Shanghai calendar day), creation day = `created_at` (no historical snapshot table — trends cannot be rebuilt after a task is deleted, a known boundary); "completed this week" counts from `getWeekStart(today)` (Monday, Shanghai); member load is a current snapshot with no historical lookback.
- The scope predicate is "every task of the workspace visible to the viewer": all workspace tasks (loose tasks included) for owner/admin/member, whitelisted projects only for guests (`resolveAnalysisScope` in `packages/core/src/features/analysis/service.ts`).

## 6. Data Model

Core tables (fields summarized; the Drizzle schema and migrations are authoritative):

```
users                         -- also better-auth's `user` model
  id            uuid primary key (better-auth id, not exposed)
  uid           external identifier, unique, doing_xxxx (used for invites; additionalField)
  username      login name, unique (username plugin; case-sensitive)
  display_username  display form of the username (username plugin; NOT NULL)
  name          display name (NOT NULL; generated user_<5-hex> when blank at registration;
                carries the old nickname semantics in the domain layer)
  email         NOT NULL, globally unique (lowercased on write; required at registration)
  email_verified / image   better-auth profile fields
  gender        male | female | secret (nullable)
  phone         nullable, globally unique
  due_soon_reminder_enabled / overdue_reminder_enabled
  language      zh | en
  mcp_enabled   boolean, default true — account-level MCP kill switch (§12.2;
                off makes every API key resolve to 403)
  default_workspace_id -> workspaces.id (nullable, set null) — the workspace every
                landing / login / brand link resolves to; it cannot be dissolved or transferred
  created_at, updated_at
  -- no password column: password credentials live in accounts.password

sessions                      -- better-auth: DB-backed login sessions
  id, user_id -> users.id (cascade delete), token (unique), expires_at,
  ip_address, user_agent, created_at, updated_at

accounts                      -- better-auth: credential rows
  id, user_id -> users.id (cascade delete), account_id, provider_id, password,
  access_token, refresh_token, access_token_expires_at, refresh_token_expires_at,
  scope, id_token, created_at, updated_at

verifications                 -- better-auth: one-time verification tokens
  id, identifier, value, expires_at, created_at, updated_at

registration_codes            -- closed-beta registration gate
  id, code (unique), max_uses, used_count, created_at

api_keys                      -- MCP API keys (Bearer auth for apps/mcp, §12)
  id            uuid primary key
  user_id -> users.id (cascade delete: deleting the user deletes their keys)
  workspace_id -> workspaces.id (NOT NULL, cascade delete: every key is bound to one workspace)
  name          nullable label shown in the /mcp-integration token list
  key_prefix    first 14 chars (od_ + 11 base64url) — display only, not secret
  key_hash      HMAC-SHA256(raw key, BETTER_AUTH_SECRET) as hex; indexed, the
                only form stored (plaintext exists once, in the generate response)
  tools         text[] default '{}': checked subset of McpToolName (the 10 tools in
                §12.3); non-empty required at create, unknown bits ignored on read
  project_ids   uuid[] nullable — per-key project whitelist (null = all of the
                bound workspace); no per-element FK, stale ids act as not-found
  expires_at    timestamptz nullable — null = never expires
  created_at, last_used_at (nullable; refreshed at most once per 60s per key)

workspaces
  id, name, slug (globally unique), owner_id -> users.id (cascade), created_at
  join_code     8-char code generated by the app layer, globally unique
  join_code_enabled  boolean default true (default workspaces are created with it off)

workspace_memberships
  id, workspace_id -> workspaces.id, user_id -> users.id
  role          owner | admin | member | guest
  joined_at
  UNIQUE(workspace_id, user_id)

workspace_invites
  id, workspace_id -> workspaces.id, invitee_id -> users.id, invited_by_id -> users.id
  status        pending | accepted | declined | rescinded
  role          admin | member | guest (default member; owner is never invitable)
  project_ids   uuid[] default '{}' — guest project whitelist chosen at invite time
  created_at, responded_at
  UNIQUE(workspace_id, invitee_id) WHERE status = 'pending'   -- partial unique index

workspace_join_requests        -- join-by-code applications, approved by owner/admin
  id, workspace_id -> workspaces.id, user_id -> users.id
  status        pending | approved | declined | cancelled
  role / project_ids  the role and guest whitelist decided at approval time
  created_at, responded_at, responded_by_id -> users.id
  UNIQUE(workspace_id, user_id) WHERE status = 'pending'   -- partial unique index

workspace_guest_projects       -- guest project whitelist: (membership_id, project_id) composite PK,
                              -- both FKs cascade; a guest sees only these projects, read-only

projects
  id, name, slug, summary, description, start_date, end_date, created_at
  workspace_id -> workspaces.id (NOT NULL, cascade)
  priority      low | medium | high (default medium; display/filter only, no workflow semantics)
  status        backlog | planned | in_progress | completed | canceled (default backlog; stored since
                2026-11-21, replacing the old progress-derived status; progress stays a task metric)
  lead_id       -> users.id, nullable (project lead; set null when the member leaves)
  -- project_members: (project_id, user_id) composite PK, both FKs cascade; members come from the
     workspace roster; member removal/leave clears rows and nulls lead_id
  UNIQUE(workspace_id, slug)

project_milestones
  id, project_id -> projects.id (cascade delete)
  name          NOT NULL (<= 50 chars, service-validated)
  description   nullable (<= 200 chars)
  due_date      date, nullable (list/detail sort: due_date ASC NULLS LAST, then created_at)

project_dependencies
  id, blocker_id -> projects.id, blocked_id -> projects.id (both cascade delete)
  -- direction: blocker blocks blocked; from one project's view the other side is
     "blocking" (I block it) or "blockedBy" (it blocks me); pair UNIQUE, no self-pairs,
     service-validated (same-space only, cycle check); declared in the project form menu
     and add/remove immediately from the detail page rows

tasks
  id, project_id -> projects.id (nullable: loose tasks not in any project)
  workspace_id -> workspaces.id (NOT NULL, cascade) — the task's only space; there is no space_type column
  title, description
  status         todo | in_progress | done
  priority       low | medium | high (default medium)
  assignee_id -> users.id (nullable: unassigned after member leaves/is removed)
  due_date       date (date only, Asia/Shanghai semantics)
  start_date     date, nullable (must not be later than due_date; service-validated)
  milestone_id   -> project_milestones.id, nullable (set null on milestone delete; cleared when
                    the task moves to a different project)
  created_by_id -> users.id
  created_at, completed_at (null unless done; status = 'done' ⟺ completed_at not null),
  updated_at (content-edit semantics)

subtasks
  id, task_id -> tasks.id (cascade delete), title, completed, created_at, completed_at

comments
  id, task_id -> tasks.id (cascade delete), author_id -> users.id, content, created_at

documents                     -- markdown documents (created by migration 0021, which drops
                              -- attachments); image bodies live in MinIO (§11)
  id            uuid primary key
  workspace_id -> workspaces.id (cascade), owner_id -> users.id (cascade) — nullable,
                constrained by documents_location_check (private documents are
                owner-only rows with no workspace; workspace/project documents are
                workspace-owned with no owner)
  location_type     'private' (default) | 'workspace' | 'project' NOT NULL
  location_project_id -> projects.id (set null) — NOT NULL iff location_type='project'
                (documents_location_project_check); deleting the project demotes the
                documents to workspace location first (service-level)
  parent_id -> documents.id (cascade) — sub-documents, depth unlimited; visibility and
                location resolve on the root document (children inherit the parent chain)
  title, content (markdown), created_by_id -> users.id NOT NULL,
  created_at, updated_at
  indexes: workspace_id / owner_id / updated_at / location_project_id / parent_id

document_pins                 -- per-user pinned documents (index page card area)
  user_id -> users.id (cascade), document_id -> documents.id (cascade)
  UNIQUE (user_id, document_id)

document_links                -- pure-reference link of a document to one task/project
                              -- (grants no visibility)
  document_id -> documents.id (cascade)
  project_id -> projects.id (cascade) | task_id -> tasks.id (cascade) — exactly one via
                document_links_target_check; partial unique indexes per target prevent
                double links

notifications
  id, user_id -> users.id, type, read
  workspace_id / project_id / task_id (used by type, nullable; all cascade on delete)
  actor_id -> users.id (null for system-generated notifications)
  created_at

```

Key constraints and behavior:

- **Authentication** is owned by better-auth: sessions are database rows (`sessions.expires_at` = 30 days), and password hashes live in `accounts.password` (`providerId = "credential"`, `accountId = user id`). Registration is closed-beta: `registration_codes` are consumed atomically in a better-auth database hook (`used_count < max_uses` conditional update), and the same hook generates `uid` and the fallback display name. `email` is required at registration; there is no email delivery.
- `changePasswordAction` calls better-auth with `revokeOtherSessions: true`: **all** sessions are deleted, and a new session/cookie is issued for the current device, so the user stays signed in and other devices are signed out. Because the Server Action's re-render still carries the old cookie, the current device's navigation routes through `/login` and lands on the default workspace's dashboard.
- `users.uid` and `users.username` each get a unique index; UIDs are randomly generated and non-enumerable. `users.email` is NOT NULL and globally unique (lowercased on write); `users.phone` is globally unique and nullable: an empty input is normalized to `NULL` (PostgreSQL unique indexes treat NULLs as distinct).
- **Display name**: better-auth's `users.name` is the display name everywhere (assignee selectors, member lists, notification actor names, avatar initials); `username` remains the login identity. When the optional nickname is left blank at registration, the hook stores a generated `user_<5-hex>` (first 5 lowercase hex chars of `sha256(uid)`) in `name`. Users can change it in `/settings` and it takes effect everywhere; the domain layer still calls this field `nickname` and `displayName(user)` in `@open-doing/types` resolves `nickname`, falling back to `username`. Avatar background color hashes the user id, not the name, so it stays stable across renames.
- **Avatars**: `users.image` stores `NULL` (letter avatar), a preset path `/avatars/presets/{id}.svg` (12 static SVGs in `apps/web/public/avatars/presets/`), or an uploaded object path `/api/avatars/i/{uuid}.{ext}` (MinIO prefix `avatars/`; png/jpg/jpeg/gif/webp ≤ 2MB; svg rejected). `UserAvatar` overlays `<img src="/api/avatars/u/{userId}">` over the initials base; the resolve route looks up `users.image` and 302s to the immutable preset/object URL (`no-store` on the resolve, `private, max-age=31536000, immutable` on uploaded objects); with no avatar / unknown / malformed value it returns a 200 transparent 1×1 GIF placeholder (`no-store`) so the initials show without a broken-image icon. Upload `POST /api/avatars` is session-gated and writes `users.image` via `updateUserImage`; presets/reset go through `updateAvatarAction`; replaced uploads are removed best-effort. Settled in `docs/superpowers/specs/2026-12-20-user-avatar-design.md`.
- **Workspace scoping**: every project, task, tag, document, notification and API key belongs to exactly one workspace (`workspace_id`); there is no personal space and no `space_type`. Visibility requires membership (`workspace_memberships`); a `guest` sees only the projects on their whitelist (`workspace_guest_projects`) and is read-only. Loose tasks (`project_id IS NULL`) are workspace-scoped like any other task.
- **`completed_at` invariant**: `status = 'done' ⟺ completed_at IS NOT NULL`, maintained at every task status transition — entering `done` stamps `now()`, leaving `done` clears it, `done → done` re-assertion leaves the original instant untouched (keyed off the actual status change in `updateTask`, not the mere presence of `status` in the input). The migration backfilled existing done rows from `updated_at`; `pnpm db:seed` writes it for done seed tasks; create paths always insert `todo`. Consumers all read the real column: the kanban done window and done-card date (§5.3), analysis completion-day buckets / on-time rate / throughput (§5.5), dashboard `doneThisWeek`, and MCP's `get_progress_summary`. `updated_at` keeps **content-edit semantics** (tag-only updates do not advance it); the old "completion day = updated_at" proxy is fully retired.
- **Cascade deletes**: deleting a project → its tasks/subtasks/comments, its `document_links`, and related notifications (project-located documents are demoted to workspace location first, so they survive); dissolving a workspace → its projects, memberships, invites, join requests, workspace/project-located documents, notifications. A user's default workspace (`users.default_workspace_id`) cannot be dissolved or transferred. Backed by database foreign keys `ON DELETE CASCADE`, with a second confirmation in the app layer. Document image objects are never tracked in the database, so every delete leaves them behind (orphaned objects accepted — no object-scan GC in v1; clean the bucket manually if it matters).
- Removing a member / leaving: only deletes `workspace_memberships` (plus guest whitelist rows), **not tasks**; their `assignee_id` is nulled and their project memberships / project lead rows are cleared. Demoting a member to `guest` also nulls their assigned tasks and clears project memberships, then requires a non-empty project whitelist.
- The partial unique index `WHERE status = 'pending'` prevents multiple pending invites for the same person (same pattern on `workspace_join_requests`); identifier columns (username, uid, slug, join_code, status, …) use PostgreSQL `text`, whose equality/uniqueness comparison is case-sensitive by default. `email` is case-insensitive in practice because the service lowercases it on write; `phone` is digits-only (enforced by `PHONE_PATTERN`), so case does not apply to it. This choice is documented in the comment on the `email` column in `schema.ts`.

## 7. Permission Model (enforcement points)

The role matrix is in the design document (§5). Architectural enforcement principles:

1. **Every Server Action performs its own authorization** and never trusts that a page merely hides the entry point. Centralized in `packages/core/src/features/workspaces/permissions.ts` and `packages/core/src/features/tasks/permissions.ts`:
   - `getMembership(workspaceId, userId)` → role (`owner | admin | member | guest`) or null; `can(role, action)` / `assertCan(role, action)` for the workspace action vocabulary (`workspace:invite`, `workspace:manage_projects`, `workspace:change_role`, …); `canManageRoleChange(actorRole, targetRole, nextRole)` for role boundaries; `canTransferTo(targetRole)` (member/admin only); `getGuestProjectIds(workspaceId, userId)` for the guest whitelist.
   - Role boundaries: owner only via transfer; admin cannot modify the owner or another admin; only the owner appoints/revokes admins; a guest requires a project whitelist.
   - `canEditTask` in `packages/core/src/features/tasks/permissions`: the assignee themselves or a workspace owner/admin (members may comment but cannot edit others' task content).
2. Data queries carry **visibility filters**: workspace data requires membership; guest reads are restricted to whitelisted projects in the query layer; out-of-scope ids answer not-found (anti-oracle), never permission-denied.
3. Comment permission and task-content edit permission are separate.
4. Workspace management actions (create project, invite, change role, remove member, delete project, dissolve, transfer) are re-validated for owner/admin in the service layer; default-workspace protection is enforced there too.

## 8. Progress Aggregation and Due Dates

Pure computation lives in `@open-doing/types`; the server only fetches data:

- Task progress: with subtasks → completed subtasks / total subtasks; without → status mapping 0 / 0.5 / 1.
- Project progress: equal-weight average of all the project's tasks, empty project 0; workspace progress: equal-weight average across the workspace's projects, 0 when there are none.
- Dashboard aggregations are computed in the database (SQL aggregation of task/subtask counts); the app layer applies the same semantics rather than pulling whole tables into memory.
- `due_date` uses the PostgreSQL `date` type. Overdue: `current date (Asia/Shanghai) > due_date and status != done`; due soon: `due_date IN (today, tomorrow) and not completed`. Timestamps are stored as `timestamptz` (absolute instants), so reads are independent of the database session timezone; calendar-day math is done explicitly in Asia/Shanghai.

## 9. Notifications

- Notifications are produced **synchronously by domain actions** (invite, assign, comment, admin changes), written in the same transaction as the business change to avoid loss.
- Due-soon/overdue notifications come from `POST /api/cron/due-scan` (the scan covers every assigned task in every workspace, loose or project; each notification carries the task's `workspace_id`):
  - Authenticated via a cron secret from env (e.g. `Authorization: Bearer` or a custom header);
  - Idempotent: one notification per task per type per due window (dedupe constraint on `(user_id, task_id, type)` or a pre-write check);
  - Tasks completed after the scan produce no new notifications (historical ones are kept).
- The frontend polls the unread count in the `(dashboard)` layout for the badge; the notification center supports the list and marking as read.

## 10. Server Rendering and Data Fetching Conventions

- Pages are RSC by default: fetch data on the server per session user; `apps/web` exposes no public API of its own.
- Mutations go through Server Actions; Route Handlers are used only for cron, notification polling, and the document image upload/source endpoints (all session- or secret-authenticated; no public REST API in the web app). The only HTTP data surface outside the pages is the separate MCP endpoint in `apps/mcp` (§12), which is Bearer API-key authenticated and calls the same core services.
- Client components are limited to: kanban drag-and-drop, form interactions, notification polling, view switching, and the Tiptap document editor (debounced autosave).
- The database connection lives in `packages/core/src/server/db/client.ts` as a singleton to avoid multiple connections from dev hot reload.

### 10.1 Request-level locale resolution (i18n)

Per-request UI language resolves by the following priority (`getRequestLocale` in `src/i18n/server.ts`, deduped per request via React `cache`):

1. **Logged in: `users.language` is the single authority** — taken from the session user; a language switch takes effect on the next request across devices;
2. **Anonymous: cookie `od_locale`** (validated by `normalizeLocale`, invalid values fall back to zh);
3. **Neither: fall back to `zh`**.

The resolution drives three switches in sync: next-intl message catalog (`getRequestConfig` dynamically imports by locale), the dayjs global locale (root Providers), and `<html lang>` (root layout, `LOCALE_HTML_LANG` maps zh→`zh-CN`, en→`en-US`). Missing any one of the three surfaces as a hydration error or mixed-language date components.

Error translation inside Server Actions goes through `standardFailuresForRequest()` (which picks a translator by request locale), using `failures.custom("<domain ns>.<key>", params)` to translate domain errors onto `field ?? "form"`; `packages/core/src/lib/domain-failure.ts` provides the pure-function variant `domainFailureWith` with an injectable translator for unit testing. Convention details (the cjk-guard / messages-parity enforcement tests, notification `<b>` template parsing) are in the "Internationalization" section of the repo-root `AGENTS.md`.

## 11. Configuration and Environment

Environment variables required by `apps/web` (`.env.local`, not committed):

```
DATABASE_URL=postgres://open-doing:open-doing@localhost:5433/open_doing
TEST_DATABASE_URL=postgres://open-doing:open-doing@localhost:5433/open_doing_test
BETTER_AUTH_SECRET=...            # required in production; signs sessions
# BETTER_AUTH_URL=http://localhost:3000   # optional; inferred from the request when unset
CRON_SECRET=...
S3_ENDPOINT=http://localhost:9000 # MinIO; production containers use http://minio:9000
S3_BUCKET=open-doing-attachments  # document image objects under the document-images/ prefix
S3_ACCESS_KEY_ID=...              # production: server .env, also the MinIO root credentials
S3_SECRET_ACCESS_KEY=...
# S3_REGION=us-east-1             # optional; MinIO accepts a placeholder
```

The `apps/mcp` process fills `DATABASE_URL` and `BETTER_AUTH_SECRET` (the API-key HMAC key — must equal the web app's value) from `apps/web/.env.local` at startup unless the shell already exported them (bare `pnpm dev` needs no `source` step; `apps/mcp/src/env.ts`); `apps/mcp/.env.local` optionally overrides mcp-only values, notably `PORT` (default 3001 — `PORT` is never inherited from the web file because `next dev` reads it there). The mcp process never touches S3/MinIO — document image storage lives entirely in the web app's `api/documents/images/` Route Handlers. Shell exports win over both files; templates live in `apps/mcp/.env.example` and the repo-root `.env.example`.

- `docker-compose.yml` at the repo root starts the local PostgreSQL 16 (host port 5433, overridable via `PG_PORT`) and MinIO (API `127.0.0.1:9000`, console `127.0.0.1:9001` — the dev bucket must be created once via console or `mc mb`; hk/prod compose instead run a one-shot `minio-init` service that idempotently creates `open-doing-attachments`).
- Drizzle config and migration files live in `packages/core` (`src/server/db/` + `drizzle/`), run via `pnpm db:generate / db:migrate` (root scripts delegate to `--filter @open-doing/core`).
- **Production image**: the root `Dockerfile` builds the web app (multi-stage; pnpm workspace + Turbopack build, runtime stage without devDependencies). Its entrypoint (`docker/entrypoint.sh`) replays migrations via `apps/web/scripts/migrate.mjs` (runtime deps only, same journal as drizzle-kit, idempotent) before `next start`; set `SKIP_DB_MIGRATION=1` to migrate externally instead. A single-node deploy example lives in `docker-compose.prod.yml`.
- **Production MinIO**: `docker-compose.hk.yml` / `docker-compose.prod.yml` run a `minio` service pinned to `ghcr.io/<repo>-minio:RELEASE.2026-08-04T00-00-00Z` (healthcheck `mc ready local` — the image ships no curl) plus the one-shot `minio-init` (`ghcr.io/<repo>-mc` pinned to `RELEASE.2026-12-16T00-00-00Z`) that runs `mc mb --ignore-existing local/open-doing-attachments` after minio turns healthy. Both images are **mirrors, not builds**: the `minio` job in `build-push-ghcr.yml` (same pattern as the `nginx` mirror job) pulls `pgsty/minio` / `pgsty/mc` on the GitHub runner and re-pushes them under the repo's GHCR namespace, so servers never pull Docker Hub directly (mainland ECS is denied; GHCR pulls work with the same PAT used for web/mcp). WHY the pgsty source: MinIO deleted its Docker Hub and quay namespaces in 2026-09 (official tags pull-denied everywhere), so `pgsty` — Pigsty's actively maintained republish channel — is the live upstream; bumping a pin means picking the newest tag there, editing `MINIO_SRC`/`MC_SRC` plus the two `docker tag` lines in the workflow and the three compose pins together. MinIO is **not published to the host** — web reaches it via the compose network (`http://minio:9000`; the mcp process has no object-storage dependency); the server `.env` provides `S3_ACCESS_KEY_ID` / `S3_SECRET_ACCESS_KEY`, which double as the MinIO root credentials. Document image objects (key prefix `document-images/`, never recorded in the database) live in the named `minio_data` volume — back it up like a database volume (`docker run --rm -v <project>_minio_data:/data -v $PWD:/backup alpine tar czf /backup/minio-<date>.tgz /data`); deletes leave orphaned objects in the bucket by design. nginx (`docker/nginx/hk.conf`) raises `client_max_body_size` to `25m` so uploads clear the proxy before the app's 10MB per-image cap rejects oversize files.
- **Full dev-DB reset after regenerating migrations**: run
  `DROP SCHEMA public CASCADE; DROP SCHEMA IF EXISTS drizzle CASCADE;` (re-create `public` if your client requires it) before `db:migrate`. Drizzle-kit records applied migrations in its own `drizzle` schema; dropping only `public` leaves the journal behind, so `db:migrate` thinks migrations are applied and silently skips table creation.
- Playwright e2e injects `BETTER_AUTH_URL=http://localhost:3100` and a test-only `BETTER_AUTH_SECRET`; it never reads `.env.local`.

## 12. MCP Server (`apps/mcp`)

A second process exposing a Model Context Protocol endpoint so AI clients can read and update the user's projects/tasks and read shared documents through the same domain services (and therefore the same authorization) as the UI.

### 12.1 Topology and endpoint

- **Dev**: root `pnpm dev` runs web + mcp side by side via `concurrently -k` (either exit kills the other); mcp alone = `pnpm --filter @open-doing/mcp dev` (`tsx watch`, no build step). **Prod**: in the compose stack — the `mcp` service in `docker-compose.hk.yml` / `docker-compose.hk-pg.yml` (image `ghcr.io/...-mcp`, no host ports), exposed same-domain at `<origin>/mcp` via `location = /mcp` in `docker/nginx/hk.conf`; `MCP_PUBLIC_ORIGIN` stays unset so `/mcp-integration` configs render the request origin out of the box.
- Plain `node:http` server (`apps/mcp/src/server.ts`), no Next runtime. `POST /mcp` is the only route: `GET`/`DELETE` → `405`, anything else → `404`.
- **Stateless Streamable HTTP**: `sessionIdGenerator: undefined` — every POST re-handshakes (`initialize` included), no server-side session store, no server→client requests.
- Per request: authenticate → load the key owner's `users.language` → construct an `McpServer` + register the 10 tools and the document resources with a translator bound to that language → `StreamableHTTPServerTransport.handleRequest`. The two processes share one database through `@open-doing/core`; web writes are immediately visible to mcp (no cache layer).

### 12.2 API-key authentication

- **Key format**: `od_` + base64url(32 random bytes) (~46 chars, 256-bit entropy). The plaintext exists only in the `generateApiKeyAction` response; the `/mcp-integration` list shows `key_prefix` (`od_` + 11 chars, 14 total) plus the optional name.
- **Storage**: `HMAC-SHA256(raw key, BETTER_AUTH_SECRET)` hex in `api_keys.key_hash` (indexed). High-entropy keys need no slow hash; reusing `BETTER_AUTH_SECRET` means no new secret — but it **must match between the web app and the mcp process**, or keys minted by web won't resolve.
- **Resolve flow** (`resolveApiKey` in `packages/core/src/features/mcp/api-keys.ts`) returns three states: compute HMAC → lookup by `key_hash` → load user → reject `isDisabled` / expired key → `{ status: "ok", user, apiKey }` carrying the key's `workspaceId`, the owner's current workspace role, and the key's tool/project bounds; malformed / unknown / revoked / expired / disabled-account → `invalid`; `users.mcp_enabled = false` → `disabled`. The endpoint (`apps/mcp/src/server.ts`) maps `invalid` to **`401`** with `WWW-Authenticate: Bearer` and a byte-identical body (all five failure classes indistinguishable, no existence oracle) and `disabled` to a fixed **`403`** body (`Forbidden` — a policy rejection on a valid credential, deliberately distinguishable from credential failure). On success, `last_used_at` is refreshed fire-and-forget only when older than 60s (write-amplification guard).
- **Revoke = hard `DELETE`** (owner-scoped; no tombstone — v1). Non-owner and missing id throw the same `DomainError`, so revocation also leaks nothing.
- Key management UI: `/mcp-integration` page (`apps/web/src/features/mcp/`, `McpIntegrationPanel`) in three blocks — A: token list, revoke, and the `users.mcp_enabled` kill switch (page header); B: client setup config tabs; C: the 10-tool capability card grid (tool name + localized description, header count). Block C renders `MCP_TOOL_MANIFEST` (`apps/web/src/features/mcp/tools-manifest.ts`), derived from `MCP_TOOL_NAMES` in `packages/core/src/features/mcp/tool-scope.ts` — the single source shared with the mcp guard; consistency tests on both sides pin the 10-name contract. The page is account-level and reads no space context: the Block A generate dialog collects name / an explicitly selected workspace (no ambient default; project options are fetched on demand via `listWorkspaceProjectOptionsAction`, cleared on workspace switch) / the tool grant (a readonly / task-collaboration preset radio prefills the 10-tool checkbox list — readonly = the eight read tools, collab adds `update_task` + `add_task_comment`, readonly is the default; unchecked-all is rejected client- and server-side) / project whitelist / expiry, and submits `generateApiKeyAction`, which revalidates every field server-side (workspace membership, project ids within the workspace; core `createApiKey` additionally refuses guests); on success the plaintext enters session-only memory and is revealed once in a one-time dialog; Block B emits only stateless `YOUR_TOKEN` templates. generate/revoke/toggle/list-project-options are ordinary Server Actions that authorize via `getCurrentUser()` and call the core service.
- **Cutover constraint**: migration `0019_damp_phantom_reporter` drops `scopes`, adds `tools` (default `{}`), and clears every `api_keys` row — all existing tokens are invalidated and must be re-minted. The web and mcp images must be upgraded in the same release window: the old mcp image queries the `scopes` column and 500s against the new schema (not 401), and the old web image cannot mint tokens; rolling back to the old images is impossible for the same reason (details in the spec's cutover section, `docs/superpowers/specs/2026-12-14-mcp-tool-granularity-auth-design.md`).

### 12.3 The 10 tools → core service mapping

Tools are thin: zod input schema → call `@open-doing/core` services (identical visibility/permission checks as the UI) → JSON-serialize the domain model. Tool errors are `DomainError`s translated through the key owner's `users.language` and returned as MCP `isError` results with a code; JSON-RPC-level errors are reserved for protocol violations.

| Tool | Args | Core service functions |
|---|---|---|
| `list_my_projects` | — | `listWorkspacesForUser` → the key's bound workspace → `getWorkspaceProjectListWithStats(workspaceId, viewerId, today)`, filtered by the effective project whitelist (non-member → `[]`, same as an empty workspace) |
| `get_project` | `project_id` | `resolveVisibleProject` → workspace must equal the key's `workspaceId` → `getWorkspaceProjectBySlug` + `getProjectProgress` + `listProjectMembers` + `listMembers` (roles) |
| `list_my_tasks` | `status?`, `overdue?`, `due_soon?`, `from?`, `to?`, `project_id?` | `listMyTasks` with `workspaceId` = bound workspace and `projectIds` = effective whitelist (`from`/`to` filter `due_date`) |
| `get_task` | `task_id` | `resolveVisibleTask(taskId, actorId)` → bound-workspace context → `getTaskDetail({ workspaceId, taskId, actorId })` |
| `get_progress_summary` | `from`, `to` | `getWorkSummary` with `workspaceId` = bound workspace and `projectIds` = effective whitelist (completed in range by real `completed_at`, overdue as of `to`, in-progress = current status, updated in range) |
| `update_task` | `task_id` + `title?`/`description?`/`status?`/`due_date?` | `resolveVisibleTask` → bound-workspace context → `updateTask` (permissions, `completed_at` invariant, notifications built in) |
| `add_task_comment` | `task_id`, `content` | `resolveVisibleTask` → bound-workspace context → `addComment` |
| `get_task_documents` | `task_id` | `resolveVisibleTask` → bound-workspace context → `listTaskDocuments` filtered by `documentInBounds` (each row carries its `od://documents/{id}` resource URI) |
| `get_project_documents` | `project_id` | `resolveVisibleProject` → bound-workspace context → `listProjectDocuments` filtered by `documentInBounds` |
| `read_document` | `document_id` | `getDocument(documentId, viewerId)` → `documentInBounds` → markdown text (relative image URLs absolutized against `MCP_PUBLIC_ORIGIN ?? request host`); content over 200KB → `documents.mcpContentTooLarge` |

- Every key is bound to one workspace (§12.2). Results carry `workspaceId` + `workspaceSlug` (the old `spaceKind` / `spaceRef` fields are gone) and an `href` built from `packages/core/src/lib/routes.ts` (`workspaceProjectHref` / `workspaceTaskHref`); document `location` is `workspace` or `project`. A context whose workspace differs from the key's `workspaceId`, or that does not exist, maps to the same not-found error (no existence leak).
- `update_task` writes through the same status-transition code as the UI, so `status='done' ⟺ completed_at` (§6) holds for agent edits too; tag-only semantics (`updated_at` = content edit) are unchanged.
- **Document bounds** (`documentInBounds` in `apps/mcp/src/tools-documents.ts`, shared by the list tools, `read_document`, and the resources): a `private` document is always not-found (an API key carries no identity — even the author's own key is refused); the document's `workspaceId` must equal the key's `workspaceId`; a project-location document must additionally pass the effective project whitelist (null = all of the bound workspace); a workspace-location document is readable only when the whitelist is unset — workspace documents belong to no whitelisted project, and a guest's effective whitelist is never null. Every refusal (private / other workspace / whitelist miss / nonexistent) throws the same `documents.notFound` code (anti-oracle).
- **Document resources** (`apps/mcp/src/resources.ts`, registered beside the tools): the `od://documents/{documentId}` template. `resources/list` walks the bound workspace's root documents (bounds-filtered, sub-document subtrees included) and lists each as a `text/markdown` resource; `resources/read` re-checks the grant and the same bounds plus the 200KB limit. Both are gated on the `read_document` grant — no grant → an empty list / identical not-found; because `resources/read` has no keyed tool-denial channel, every refusal (missing grant, private, out-of-bounds, nonexistent) throws the SDK's identical "Resource … not found" `InvalidParams` error (anti-oracle).
- **No storage dependency**: the document tools read only the database (markdown content, image URLs absolutized for the client) — the mcp process never constructs an S3 client, and missing `S3_*` env vars affect nothing there (image bodies are served by the web app's session-authenticated `api/documents/images/` routes).
- **Guard layer** (`apps/mcp/src/guard.ts`): `requireTool` rejects the call before the handler runs unless the tool is in `effectiveToolsForRole(apiKey.tools, apiKey.role)` — the role is re-applied on every call, so a guest key (or a key whose owner was demoted to guest) is read-only regardless of the tools stored on the key; one keyed `errors.mcpToolDenied` error never reveals which grant is missing. `resolveKeyScope(userId, apiKey)` resolves the effective project whitelist per call: non-guests use the key's `project_ids` (null = all); guests intersect the key's `project_ids` with `getGuestProjectIds(workspaceId, userId)` (a guest's whitelist is never null). `assertProjectInScope` fails closed against that whitelist, coding out-of-whitelist ids identically to nonexistent ones (anti-oracle).
- Tool descriptions are English (model-facing); user-facing error copy goes through the catalogs (zh/en parity enforced by the existing tests).

### 12.4 Client connection

```bash
claude mcp add --transport http open-doing <origin>/mcp --header "Authorization: Bearer od_..."
```

Block B on the `/mcp-integration` page has a Claude Code tab emitting exactly that one-liner plus mcpServers JSON tabs, built from the server-resolved origin (`MCP_PUBLIC_ORIGIN` ?? request host, so dev points at the mcp URL) with a `YOUR_TOKEN` placeholder — configs are stateless templates; the full key is revealed once in a one-time dialog after generation. In dev the mcp process listens on `http://localhost:3001`, so swap the port in the copied line; in production it ships as a reverse proxy routing `<origin>/mcp` to the mcp process (same-domain path, §12.1).

**Config origin in production.** The rendered origin is `MCP_PUBLIC_ORIGIN ?? (X-Forwarded-Proto / Host from the request)` — nothing is hardcoded, so going live is an env/proxy concern only:

- **Same-domain path proxy (recommended, this is what ships):** `MCP_PUBLIC_ORIGIN` stays unset on the web process and the reverse proxy routes `/mcp` to the mcp process. Copied configs then read `https://<域名>/mcp` out of the box. `docker/nginx/hk.conf` carries:

  ```nginx
  # WHY: 精确匹配而非前缀——`location /mcp` 会按最长前缀把 /mcp-integration
  # （web 的 token 管理页面）劫持到 mcp 容器，而 mcp 只服务 pathname === "/mcp"。
  location = /mcp {
      proxy_pass http://mcp:3001;   # compose service running apps/mcp
      proxy_http_version 1.1;
      proxy_set_header Host $host;
      proxy_set_header X-Forwarded-Proto https;
      proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
      proxy_buffering off;          # Streamable HTTP 流式响应不能缓冲
  }
  ```

- **Subdomain:** set `MCP_PUBLIC_ORIGIN=https://mcp.<域名>` on the web process and point that vhost at the mcp process.

**Cutover checklist:**

1. Never carry the dev value `MCP_PUBLIC_ORIGIN=http://localhost:3001` into production env — unset it for the path-proxy shape, or set it to the real origin for the subdomain shape.
2. `X-Forwarded-Proto` must be injected by the proxy (the shipped `docker/nginx/hk.conf` already sends `https`), otherwise configs render `http://` and browsers block mixed content.
3. `/mcp` requires `proxy_buffering off` (Streamable HTTP streams responses).
4. `BETTER_AUTH_SECRET` must be identical on the web and mcp processes (it is the API-key HMAC key).
5. Configs copied while on localhost keep the old origin inside the client — re-copy the template after cutover (the `YOUR_TOKEN` placeholder itself never changes).
