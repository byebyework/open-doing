import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  // WHY: resolveApiKey runs against the db singleton, which is bound to DATABASE_URL
  // at import time; repoint it at the test database before server.ts loads so the
  // auth gate never reads development data (same pattern as web auth/service.test).
  if (process.env.TEST_DATABASE_URL) {
    process.env.DATABASE_URL = process.env.TEST_DATABASE_URL;
  }
});

import { createApiKey, resolveApiKey, revokeApiKey } from "@open-doing/core/features/mcp/api-keys";
import { MCP_TOOL_NAMES } from "@open-doing/core/features/mcp/tool-scope";
import { createWorkspace } from "@open-doing/core/features/workspaces/service";
import { DomainError } from "@open-doing/core/lib/domain-error";
import { generateUid } from "@open-doing/core/lib/uid";
import type { DbClient } from "@open-doing/core/server/db/client";
import { users } from "@open-doing/core/server/db/schema";
import { closeTestDb, setupTestDb } from "@open-doing/core/server/db/testing";
import type { User } from "@open-doing/types";

import { toToolError } from "./errors";
import { translatorForUser } from "./i18n";
import { loadRequestUser, startServer } from "./server";

const hasTestDatabase = Boolean(process.env.TEST_DATABASE_URL);

if (!hasTestDatabase) {
  console.warn(
    "[mcp/endpoint.test] TEST_DATABASE_URL not set; database-backed cases skipped. Run `docker compose up -d --wait`, source apps/web/.env.local, then `pnpm test`.",
  );
}

const opened: Array<{ url: string; close(): Promise<void> }> = [];

afterEach(async () => {
  await Promise.all(opened.splice(0).map((server) => server.close()));
});

async function listen() {
  const server = await startServer(0);
  opened.push(server);
  return server;
}

async function createUser(
  db: DbClient,
  username: string,
  language: "zh" | "en" = "zh",
): Promise<{ id: string }> {
  const id = crypto.randomUUID();
  await db.insert(users).values({
    id,
    uid: generateUid(),
    username,
    name: `nick-${username}`,
    email: `${id}@test.local`,
    displayUsername: username,
    language,
  });
  return { id };
}

async function createBoundWorkspace(db: DbClient, ownerId: string): Promise<{ id: string }> {
  return createWorkspace({ prefix: nextTestPrefix(), name: `workspace-${ownerId.slice(0, 8)}` }, ownerId, db);
}

// WHY: drizzle-orm is not a dependency of @open-doing/mcp, so the query
// builder's eq() is unavailable here — plain-SQL execute is the only door.
async function setUserMcpEnabled(db: DbClient, userId: string, enabled: boolean): Promise<void> {
  await db.execute(`UPDATE users SET mcp_enabled = ${enabled} WHERE id = '${userId}'`);
}

const INITIALIZE_BODY = {
  jsonrpc: "2.0",
  id: 1,
  method: "initialize",
  params: {
    protocolVersion: "2025-06-18",
    capabilities: {},
    clientInfo: { name: "endpoint-test", version: "0.0.0" },
  },
};

function postInitialize(url: string, authorization?: string): Promise<Response> {
  return fetch(`${url}/mcp`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      ...(authorization ? { authorization } : {}),
    },
    body: JSON.stringify(INITIALIZE_BODY),
  });
}

interface RpcPayload {
  result?: { serverInfo?: { name: string; version: string } };
}

async function readRpcPayload(response: Response): Promise<RpcPayload> {
  const contentType = response.headers.get("content-type") ?? "";
  if (contentType.includes("application/json")) {
    return (await response.json()) as RpcPayload;
  }
  const text = await response.text();
  const dataLine = text.split("\n").find((line) => line.startsWith("data: "));
  if (!dataLine) throw new Error(`no SSE data line in response: ${text}`);
  return JSON.parse(dataLine.slice("data: ".length)) as RpcPayload;
}

describe.skipIf(!hasTestDatabase)("POST /mcp api key auth + stateless handshake", () => {
  let db: DbClient;

  beforeEach(async () => {
    db = await setupTestDb();
  });

  afterAll(async () => {
    await closeTestDb();
  });

  it("missing header / invalid key / revoked key / expired key all answer byte-identical 401", async () => {
    const { url } = await listen();
    const owner = await createUser(db, "mcp-401-owner");
    const workspace = await createBoundWorkspace(db, owner.id);
    const { id, key } = await createApiKey(owner.id, { workspaceId: workspace.id, tools: [...MCP_TOOL_NAMES] }, db);
    await revokeApiKey(owner.id, id, db);
    const { key: expiredKey } = await createApiKey(
      owner.id,
      { workspaceId: workspace.id, tools: [...MCP_TOOL_NAMES], expiresAt: new Date(Date.now() - 60_000) },
      db,
    );

    const responses = [
      await postInitialize(url),
      await postInitialize(url, "Bearer bad"),
      await postInitialize(url, `Bearer ${key}`),
      await postInitialize(url, `Bearer ${expiredKey}`),
    ];
    const bodies = await Promise.all(responses.map((response) => response.text()));

    expect(responses.map((response) => response.status)).toEqual([401, 401, 401, 401]);
    for (const body of bodies) {
      expect(body).toBe("Unauthorized");
    }
    for (const response of responses) {
      expect(response.headers.get("content-type")).toContain("text/plain");
      expect(response.headers.get("www-authenticate")).toBe("Bearer");
    }
  });

  it("valid key with mcp_enabled=false answers 403 with a uniform plain body", async () => {
    const { url } = await listen();
    const owner = await createUser(db, "mcp-403-owner");
    const workspace = await createBoundWorkspace(db, owner.id);
    const { key } = await createApiKey(owner.id, { workspaceId: workspace.id, tools: [...MCP_TOOL_NAMES] }, db);
    const other = await createUser(db, "mcp-403-other");
    const otherWorkspace = await createBoundWorkspace(db, other.id);
    const { key: otherKey } = await createApiKey(other.id, { workspaceId: otherWorkspace.id, tools: [...MCP_TOOL_NAMES] }, db);
    await setUserMcpEnabled(db, owner.id, false);
    await setUserMcpEnabled(db, other.id, false);

    const responses = [
      await postInitialize(url, `Bearer ${key}`),
      await postInitialize(url, `Bearer ${otherKey}`),
    ];
    const bodies = await Promise.all(responses.map((response) => response.text()));

    expect(responses.map((response) => response.status)).toEqual([403, 403]);
    for (const body of bodies) {
      expect(body).toBe("Forbidden");
    }
    for (const response of responses) {
      expect(response.headers.get("content-type")).toContain("text/plain");
      expect(response.headers.get("www-authenticate")).toBeNull();
    }
  });

  it("after the kill switch is restored the same key answers 200 initialize", async () => {
    const { url } = await listen();
    const owner = await createUser(db, "mcp-403-restore");
    const workspace = await createBoundWorkspace(db, owner.id);
    const { key } = await createApiKey(owner.id, { workspaceId: workspace.id, tools: [...MCP_TOOL_NAMES] }, db);

    await setUserMcpEnabled(db, owner.id, false);
    const forbidden = await postInitialize(url, `Bearer ${key}`);
    expect(forbidden.status).toBe(403);

    await setUserMcpEnabled(db, owner.id, true);
    const allowed = await postInitialize(url, `Bearer ${key}`);
    expect(allowed.status).toBe(200);

    const payload = await readRpcPayload(allowed);
    expect(payload.result?.serverInfo).toMatchObject({
      name: expect.any(String),
      version: expect.any(String),
    });
  });

  it("expired key with mcp_enabled=false still answers the shared 401", async () => {
    const { url } = await listen();
    const owner = await createUser(db, "mcp-401-expired-order");
    const workspace = await createBoundWorkspace(db, owner.id);
    const { key } = await createApiKey(
      owner.id,
      { workspaceId: workspace.id, tools: [...MCP_TOOL_NAMES], expiresAt: new Date(Date.now() - 60_000) },
      db,
    );
    await setUserMcpEnabled(db, owner.id, false);

    const response = await postInitialize(url, `Bearer ${key}`);
    const body = await response.text();

    expect(response.status).toBe(401);
    expect(body).toBe("Unauthorized");
    expect(response.headers.get("content-type")).toContain("text/plain");
    expect(response.headers.get("www-authenticate")).toBe("Bearer");
  });

  it("valid key + initialize answers 200 with result.serverInfo and no session id", async () => {
    const { url } = await listen();
    const owner = await createUser(db, "mcp-init-owner");
    const workspace = await createBoundWorkspace(db, owner.id);
    const { key } = await createApiKey(owner.id, { workspaceId: workspace.id, tools: [...MCP_TOOL_NAMES] }, db);

    const response = await postInitialize(url, `Bearer ${key}`);
    expect(response.status).toBe(200);
    expect(response.headers.get("mcp-session-id")).toBeNull();

    const payload = await readRpcPayload(response);
    expect(payload.result?.serverInfo).toMatchObject({
      name: expect.any(String),
      version: expect.any(String),
    });
  });

  it("assembly fetches the key owner's users.language and feeds the translator", async () => {
    const owner = await createUser(db, "mcp-lang-owner", "en");
    const workspace = await createBoundWorkspace(db, owner.id);
    const { key } = await createApiKey(owner.id, { workspaceId: workspace.id, tools: [...MCP_TOOL_NAMES] }, db);

    const resolved = await resolveApiKey(key);
    expect(resolved.status).toBe("ok");
    if (resolved.status !== "ok") throw new Error("expected ok");

    const assembled = await loadRequestUser(resolved.user);
    expect(assembled.language).toBe("en");

    const t = translatorForUser(assembled);
    expect(t("errors.forbidden")).toBe(translatorForUser({ language: "en" })("errors.forbidden"));
    expect(t("errors.forbidden")).not.toBe(translatorForUser({ language: "zh" })("errors.forbidden"));
  });
});

describe("toToolError localization", () => {
  const failure = new DomainError("server-side fallback", undefined, {
    key: "errors.forbidden",
  });

  it("zh owner gets the zh message, en owner gets the en message, both carry the code", () => {
    const tZh = translatorForUser({ language: "zh" });
    const tEn = translatorForUser({ language: "en" });
    const zh = toToolError(failure, tZh);
    const en = toToolError(failure, tEn);

    expect(zh.isError).toBe(true);
    expect(en.isError).toBe(true);
    expect(zh.content).toHaveLength(2);
    expect(en.content).toHaveLength(2);
    expect(zh.content[0]!.text).toBe(tZh("errors.forbidden"));
    expect(en.content[0]!.text).toBe(tEn("errors.forbidden"));
    expect(zh.content[0]!.text).toMatch(/[一-鿿]/);
    expect(zh.content[0]!.text).not.toBe(en.content[0]!.text);
    expect(zh.content[1]!.text).toBe("errors.forbidden");
    expect(en.content[1]!.text).toBe("errors.forbidden");
  });

  it("non-DomainError falls back to the translated generic message with internalError code", () => {
    const t = translatorForUser({ language: "en" });
    const result = toToolError(new Error("connection reset"), t);

    expect(result.isError).toBe(true);
    expect(result.content).toHaveLength(2);
    expect(result.content[0]!.text).toBe(t("errors.operationFailed"));
    expect(result.content[1]!.text).toBe("internalError");
  });

  it("rejects a bare domain User at compile time", () => {
    // @ts-expect-error domain User carries no language — an optional param would silently take the zh branch for an en user
    translatorForUser({} as User);
  });
});

let testPrefixSeq = 0;
function nextTestPrefix(): string {
  testPrefixSeq += 1;
  return `P${testPrefixSeq.toString(36).toUpperCase().padStart(2, "0")}`;
}
