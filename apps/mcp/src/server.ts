// WHY: must stay the first import — @open-doing/core's db client binds
// DATABASE_URL when it is imported, so the local env files have to load first.
import "./env";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import type { AttachmentStorage } from "@open-doing/core/features/attachments/storage";
import { createS3Storage, resolveStorageConfig } from "@open-doing/core/features/attachments/storage";
import { resolveApiKey, type ResolvedApiKey } from "@open-doing/core/features/mcp/api-keys";
import { getUserLanguage } from "@open-doing/core/features/users/service";
import type { User } from "@open-doing/types";

import { registerAttachmentResources } from "./resources";
import type { LocalizedUser } from "./i18n";
import { registerTools } from "./tools";

const SERVER_INFO = { name: "open-doing-mcp", version: "0.0.0" } as const;

// WHY: missing / invalid / revoked / expired keys must be indistinguishable —
// one shared body and headers so responses stay byte-identical (no existence oracle).
const UNAUTHORIZED_BODY = "Unauthorized";

function writeUnauthorized(res: ServerResponse): void {
  res
    .writeHead(401, {
      "content-type": "text/plain; charset=utf-8",
      "www-authenticate": "Bearer",
    })
    .end(UNAUTHORIZED_BODY);
}

// WHY: a key that resolves but hits the MCP kill switch is a policy rejection,
// not a credential failure — a fixed 403 body keeps the two failure classes
// distinguishable without localizing or leaking anything about the key.
const FORBIDDEN_BODY = "Forbidden";

function writeForbidden(res: ServerResponse): void {
  res.writeHead(403, { "content-type": "text/plain; charset=utf-8" }).end(FORBIDDEN_BODY);
}

function bearerToken(req: IncomingMessage): string | null {
  const header = req.headers.authorization;
  if (!header) return null;
  return /^Bearer\s+(\S+)$/i.exec(header.trim())?.[1] ?? null;
}

type AuthResult =
  | { status: "ok"; user: User; apiKey: ResolvedApiKey }
  | { status: "unauthorized" }
  | { status: "forbidden" };

async function authenticate(req: IncomingMessage): Promise<AuthResult> {
  const token = bearerToken(req);
  if (!token) return { status: "unauthorized" };
  const resolved = await resolveApiKey(token);
  if (resolved.status === "ok") {
    return { status: "ok", user: resolved.user, apiKey: resolved.apiKey };
  }
  return resolved.status === "disabled"
    ? { status: "forbidden" }
    : { status: "unauthorized" };
}

// WHY: domain User carries no language, so users.language is fetched here and
// attached — tool registration builds translators from this value.
export async function loadRequestUser(user: User): Promise<LocalizedUser> {
  const language = await getUserLanguage(user.id);
  return { ...user, language };
}

// WHY: per-request assembly — the localized key owner (users.language) and the
// resolved key's tool/team/project bounds are threaded into tool registration
// so every handler translates via translatorForUser and filters via the guard.
export function createMcpServer(
  user: LocalizedUser,
  apiKey: ResolvedApiKey,
  createStorage: () => AttachmentStorage,
): McpServer {
  const server = new McpServer(SERVER_INFO);
  registerTools(server, user, apiKey, createStorage);
  registerAttachmentResources(server, user, apiKey, createStorage);
  return server;
}

// WHY: storage 构造延迟到第一次文件读取——S3 环境变量缺失只应让 4 个文件
// 工具报错，不能在装配期炸掉其余 7 个既有工具的每次请求。
function createS3AttachmentStorage(): AttachmentStorage {
  return createS3Storage(resolveStorageConfig());
}

async function handlePost(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const auth = await authenticate(req);
  if (auth.status === "forbidden") {
    writeForbidden(res);
    return;
  }
  if (auth.status === "unauthorized") {
    writeUnauthorized(res);
    return;
  }

  const user = await loadRequestUser(auth.user);
  const mcpServer = createMcpServer(user, auth.apiKey, createS3AttachmentStorage);
  const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
  res.on("close", () => {
    void transport.close().catch((error) => console.error("Error closing transport:", error));
    void mcpServer.close().catch((error) => console.error("Error closing MCP server:", error));
  });

  try {
    await mcpServer.connect(transport);
    await transport.handleRequest(req, res);
  } catch (error) {
    console.error("Error handling MCP request:", error);
    if (!res.headersSent) {
      res
        .writeHead(500, { "content-type": "application/json" })
        .end(
          JSON.stringify({
            jsonrpc: "2.0",
            error: { code: -32603, message: "Internal server error" },
            id: null,
          }),
        );
    }
  }
}

function dispatch(req: IncomingMessage, res: ServerResponse): void {
  const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
  if (pathname !== "/mcp") {
    res.writeHead(404).end();
    return;
  }
  if (req.method === "GET" || req.method === "DELETE") {
    res.writeHead(405).end();
    return;
  }
  if (req.method !== "POST") {
    res.writeHead(404).end();
    return;
  }
  handlePost(req, res).catch((error) => {
    console.error("Error handling MCP request:", error);
    if (!res.headersSent) {
      res
        .writeHead(500, { "content-type": "text/plain; charset=utf-8" })
        .end("Internal Server Error");
    } else {
      res.end();
    }
  });
}

export function startServer(port?: number): Promise<{ url: string; close(): Promise<void> }> {
  const requestedPort = port ?? Number(process.env.PORT ?? 3001);
  const server = createServer(dispatch);

  return new Promise((resolve, reject) => {
    const onListenError = (error: Error) => reject(error);
    server.once("error", onListenError);
    server.listen(requestedPort, () => {
      server.off("error", onListenError);
      const address = server.address();
      const boundPort = typeof address === "object" && address !== null ? address.port : requestedPort;
      let closed = false;
      resolve({
        url: `http://localhost:${boundPort}`,
        close: () => {
          if (closed) return Promise.resolve();
          closed = true;
          return new Promise<void>((closeResolve, closeReject) => {
            server.close((error) => (error ? closeReject(error) : closeResolve()));
            server.closeAllConnections();
          });
        },
      });
    });
  });
}

const entry = process.argv[1] ? pathToFileURL(path.resolve(process.argv[1])).href : "";
if (import.meta.url === entry) {
  startServer().then(
    ({ url }) => console.log(`mcp listening on ${url}`),
    (error) => {
      console.error(error);
      process.exit(1);
    },
  );
}
