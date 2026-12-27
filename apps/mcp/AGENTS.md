# @open-doing/mcp

The MCP server workspace: a plain `node:http` process (no Next runtime) exposing `POST /mcp` (Streamable HTTP, stateless) for AI clients over the same database and `@open-doing/core` services. For repo-wide rules (permissions, i18n, comments, commit conventions) read the root `AGENTS.md` first — this file covers what is specific to the MCP process. Import direction is apps → core only.

## Endpoint and transport

- `POST /mcp` on `PORT` (dev 3001), Streamable HTTP, stateless (`sessionIdGenerator: undefined` — every request re-handshakes, no session tracking). `GET`/`DELETE /mcp` → 405; other paths → 404.
- The process never touches S3/MinIO — document image and task attachment storage lives entirely in the web app.

## Authentication (API-key only)

- No session/cookie surface: `Authorization: Bearer <key>`.
- Keys are minted through the `/mcp-integration` page's generate dialog (`generateApiKeyAction` → `createApiKey`, which revalidates every field server-side: tools required, non-empty, deduped and whitelisted against `MCP_TOOL_NAMES`, expiry ∈ 30/90/180 days or permanent, bound-team required) and managed there (header kill switch plus three blocks: A token list + generate dialog, B client setup, C the tool capability list rendered from `MCP_TOOL_MANIFEST`, derived from core `MCP_TOOL_NAMES`). The plaintext key is shown once, the list keeps only `key_prefix` (`od_` + 11 base64url chars).
- Token model: `tools` (`text[]` — the checked subset of the tools; the dialog's readonly/collab presets prefill the checkboxes, readonly = the eight read tools, is the default) × `team_id` (NOT NULL — every key is bound to one team) × `project_ids` (nullable whitelist; null = all of the bound team) × `expires_at` (nullable) × the account-level `users.mcp_enabled` kill switch. Storage is `HMAC-SHA256(key, BETTER_AUTH_SECRET)` in `api_keys.key_hash` (same secret as web — it is the HMAC key).
- `resolveApiKey` returns three states: malformed / unknown / revoked / expired / disabled-account → `invalid` → uniform `401` + `WWW-Authenticate: Bearer` with a byte-identical body (no existence oracle); kill switch off → `disabled` → fixed `403` body (policy rejection, distinguishable from credential failure); ok → the key's tool/team/project bounds for the guard. `last_used_at` refreshes only when older than 60s. Revoke = hard `DELETE`, owner-scoped.

## Tools and resources

- **10 tools** (`list_my_projects`, `get_project`, `list_my_tasks`, `get_task`, `get_progress_summary`, `update_task`, `add_task_comment`, `get_task_documents`, `get_project_documents`, `read_document`; vocabulary in `packages/core/src/features/mcp/tool-scope.ts` — `READ_TOOLS`/`WRITE_TOOLS` are the readonly/collab preset groups) — thin wrappers: zod input validation + call into `@open-doing/core` services (same authorization as the UI) + JSON-serialized domain models. Every call first passes `requireTool` (`apps/mcp/src/guard.ts` — the tool must be in the key's `tools` set; one keyed `errors.mcpToolDenied` denial never reveals which grant is missing) and is data-bounded to the key's bound team plus its `project_ids` whitelist (out-of-whitelist ids share the not-found code, anti-oracle). Errors translate via the key owner's `users.language` (see `docs/ARCHITECTURE.md` for the tool → service table).
- The three document tools (`apps/mcp/src/tools-documents.ts`) read markdown documents: `get_task_documents` / `get_project_documents` list the documents linked to a task/project, `read_document` returns the markdown body — relative image URLs are absolutized against `MCP_PUBLIC_ORIGIN ?? request host` (the AI gets addressable placeholders; it never reads MinIO itself), content over 200KB → `documents.mcpContentTooLarge`.
- Document bounds (`documentInBounds`): **private documents are always not-found** (an API key has no identity — even the author's own key sees nothing); the document's owning team (team location's `team_id`; a project location's project team) must equal the key's bound team; project-location documents must additionally pass the `project_ids` whitelist (null = all of the bound team); team-location documents are readable only when the whitelist is unset (they belong to no whitelisted project) — every refusal shares the same not-found code, anti-oracle.
- The tools are also exposed as **resources** (`od://documents/{documentId}` in `apps/mcp/src/resources.ts`): `resources/list` walks the bound team's root documents (bounds-filtered, subtrees included) and `resources/read` apply the same bounds — both are gated on the `read_document` grant (no grant → empty list / identical not-found; because `resources/read` has no keyed denial channel, every refusal throws the SDK's identical "Resource … not found" error, anti-oracle).
- Task attachments are not exposed through MCP tools.

## Connect a client

- `claude mcp add --transport http open-doing <origin>/mcp --header "Authorization: Bearer <key>"`. Block B on the `/mcp-integration` page offers a Claude Code tab emitting exactly that one-liner, plus mcpServers JSON tabs (Workbuddy / Cursor / Claude Desktop / Generic HTTP), built from the server-resolved origin (`MCP_PUBLIC_ORIGIN` ?? request host) as `YOUR_TOKEN` templates — copy and substitute your own key; the full key itself is revealed once in a one-time dialog right after generation (session-memory only, never persisted).
- In dev the mcp process is on `http://localhost:3001`, so swap the port; in production the reverse proxy already routes `<origin>/mcp` to the mcp process (same-domain path, `docker/nginx/hk.conf` `location = /mcp`), so the copied command needs no port change.

## Env and lifecycle

- The mcp process fills `DATABASE_URL` and `BETTER_AUTH_SECRET` from `apps/web/.env.local` at startup when the shell has not exported them (`apps/mcp/src/env.ts`, values already in the environment always win), so bare `pnpm dev` works with no manual sourcing; `apps/mcp/.env.local` (optional) overrides mcp-only values such as `PORT` (default 3001 — never inherited from the web file, because `next dev` reads `PORT` there).
- The mcp process needs **no S3/MinIO vars** (leftover `S3_*` entries in `apps/mcp/.env.example` and in the hk / hk-pg compose `mcp` blocks are inert). Templates: repo-root `.env.example` and `apps/mcp/.env.example`.
- `MCP_PUBLIC_ORIGIN` (web env, optional) overrides the origin the `/mcp-integration` page prints in its `claude mcp add` command and `mcpServers` JSON — set it to the mcp URL in dev (`http://localhost:3001`), leave unset in production (falls back to the site origin, correct behind a same-origin reverse proxy).
- Dev lifecycle: root `pnpm dev` runs web + mcp via `concurrently -k` (one exiting kills the other); `pnpm --filter @open-doing/mcp dev` runs mcp alone (tsx watch).

## Testing and i18n

- The cjk-guard test scans `apps/mcp/src` too — no hardcoded CJK outside comments; `DomainError` constructor Chinese is a fallback only, never displayed directly (clients render by key, translated via the key owner's `users.language`).
- Tests in `apps/mcp/src/*.test.ts` run under the root Vitest `mcp` project (serial with the other projects).
