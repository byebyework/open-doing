# @open-doing/core

The data layer of the monorepo: Drizzle schema/client/migrations, domain services (data access + business rules), shared pure lib and translator. Imported by `apps/web` and `apps/mcp` via `@open-doing/core/*` subpath exports. **Import direction is apps → core only** — this package must never import from `apps/web` or `apps/mcp`. Repo-wide rules live in the root `AGENTS.md`.

## Layout

- `src/server/db/` — `schema.ts` (authoritative table/column definitions), `client.ts`, `testing.ts` (replays migrations + truncates the test database).
- `drizzle/` — generated SQL migrations, replayable on an empty database.
- `src/features/<domain>/` — domain services (`service.ts`), permission helpers (`permissions.ts`), and domain-specific modules; each domain's schema tables live in `schema.ts`. `workspaces/` owns workspaces, memberships, roles, invites, join requests and the guest project whitelist (`service.ts`, `members.ts`, `permissions.ts`).
- `src/lib/` — shared pure helpers (e.g. `today.ts` for Asia/Shanghai "today", `domain-error.ts`, `domain-failure.ts`, `slug.ts`, `routes.ts` — the single source of internal hrefs).
- `src/i18n/` — translator shared by server-side code.

## Schema and migrations

- Primary keys are native `uuid` with `gen_random_uuid()`; timestamps are `timestamptz` (absolute instants, no custom timestamp type). Slugs locate workspaces (globally unique) and projects (unique per workspace); documents use opaque IDs, task details are addressed by `PREFIX-NUMBER`: `workspaces.prefix` (`^[A-Z][A-Z0-9]{1,4}$`, unique per owner, editable via `updateWorkspacePrefix` — display follows the current prefix) + per-workspace monotonic `tasks.number` (never reused; `createTask` allocates it by atomically incrementing `workspaces.next_task_number` inside the transaction; unique index `(workspace_id, number)`). `formatTaskIdentifier` / `parseTaskIdentifier` / `suggestWorkspacePrefix` pure helpers live in `@open-doing/types`.
- Every business table carries `workspace_id` (`projects`, `tags`, `tasks`, `notifications`, `api_keys`; `documents.workspace_id` with location `private | workspace | project`); `tasks.space_type` is gone and `users.default_workspace_id` marks each user's default workspace.
- Change `src/server/db/schema.ts`, then from the repo root run `pnpm db:generate` (drizzle-kit generate) and `pnpm db:migrate` (drizzle-kit migrate). drizzle-kit does NOT read `apps/web/.env.local` — export env vars first.
- Migrations must stay replayable on an empty database; production entrypoints replay them on deploy. Never edit applied migrations — generate a new one.

## Services and errors

- Keep data access and business rules in `src/features/<domain>/service.ts`; never scatter them into pages/actions. Workspace-level decisions live in `features/workspaces/permissions.ts` (`can` / `assertCan` / `canManageRoleChange` / `canTransferTo` / `canAccessProject` are pure; `getMembership` / `getGuestProjectIds` query the DB). The task, document and task-attachment `permissions.ts` modules stay pure — they import `WorkspaceRole` type-only — while visibility (membership, guest whitelist) is resolved in the service.
- Service errors are `DomainError` subclasses: `new <X>Error(zh fallback, field, { key, params })`. The Chinese constructor message is a fallback only and must never be displayed directly; clients render by key. Domain error keys go in the domain's i18n namespace, generic failures in `errors`.
- Never hardcode user-visible copy — the cjk-guard test scans `packages/core/src` and fails on CJK outside comments/whitelist.
- Drizzle row types stay inside core; map them to serializable domain models (defined in `@open-doing/types`) at the features layer when crossing the boundary.
- Date semantics: "today" is always computed in Asia/Shanghai via `src/lib/today.ts`; `due_date` is a PostgreSQL `date`.

## Object storage

- `src/features/documents/storage.ts` is the shared S3/MinIO adapter (`put` / `get` / `remove`); `task-attachments/storage.ts` re-exports it. It is used by the web process only — `apps/mcp` never touches storage.
- `resolveStorageConfig()` requires `S3_ENDPOINT`, `S3_BUCKET`, `S3_ACCESS_KEY_ID`, `S3_SECRET_ACCESS_KEY` and throws when missing.
- Document image and avatar object keys are not persisted in the database (the key in the URL is the credential); task attachment metadata persists its `object_key`. See the root `AGENTS.md` Database section for the orphan-object policy.

## Testing

- Database tests use `src/server/db/testing.ts`, which replays migrations and TRUNCATEs the test database between tests. `TEST_DATABASE_URL` must never point at the development database.
- Test files run serially (`fileParallelism: false`) because they share one test database — do not enable parallelism.
- Export public surface through the `@open-doing/core/*` subpath exports; avoid deep relative imports from apps.
