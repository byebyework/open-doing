import { existsSync, readFileSync } from "node:fs";

// WHY: bare `pnpm dev` exports nothing, but the mcp process must agree with web
// on DATABASE_URL and BETTER_AUTH_SECRET (the API-key HMAC key) — otherwise every
// key web mints 401s here. Only those two are inherited from apps/web/.env.local:
// the rest of that file (notably PORT — `next dev` reads it there) is web-only so
// the two dev processes can never bind the same port. Shell-exported values win.
const SHARED_WITH_WEB = new Set(["DATABASE_URL", "BETTER_AUTH_SECRET"]);

function applyEnvFile(file: URL, keys?: ReadonlySet<string>): void {
  if (!existsSync(file)) return;
  for (const rawLine of readFileSync(file, "utf8").split("\n")) {
    const line = rawLine.trim();
    if (!line || line.startsWith("#")) continue;
    const separator = line.indexOf("=");
    if (separator === -1) continue;
    const key = line.slice(0, separator).trim().replace(/^export\s+/, "");
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    if (keys && !keys.has(key)) continue;
    if (process.env[key] !== undefined) continue;
    let value = line.slice(separator + 1).trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1);
    } else if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
      value = value.slice(1, -1);
    }
    process.env[key] = value;
  }
}

applyEnvFile(new URL("../.env.local", import.meta.url));
applyEnvFile(new URL("../../web/.env.local", import.meta.url), SHARED_WITH_WEB);
