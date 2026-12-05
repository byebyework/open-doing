export type ClientTab =
  | "claude-code"
  | "workbuddy"
  | "cursor"
  | "claude-desktop"
  | "generic";

function buildMcpServersJson(origin: string, key: string): string {
  return JSON.stringify(
    {
      mcpServers: {
        "open-doing": {
          type: "http",
          url: `${origin}/mcp`,
          headers: { Authorization: `Bearer ${key}` },
        },
      },
    },
    null,
    2,
  );
}

// WHY: 鉴权先于 JSON-RPC 解析——不带 Authorization 的 initialize 裸 POST
// 必得 401，据此可在不消耗 token 的情况下探测服务可达性。
function buildHealthCheckLine(origin: string): string {
  return [
    "# health check: expect HTTP 401 without a key — service is up",
    `curl -i -sS -X POST ${origin}/mcp -H 'Content-Type: application/json' -H 'Accept: application/json, text/event-stream' -d '{}'`,
  ].join("\n");
}

// WHY: Claude Code 的一次性接入走 CLI 而非手贴 JSON——恢复设置卡片时代
// 的 `claude mcp add` 直达命令，主客户端零手工改写。
function buildClaudeAddCommand(origin: string, key: string): string {
  return `claude mcp add --transport http open-doing ${origin}/mcp --header "Authorization: Bearer ${key}"`;
}

export function buildClientConfig(
  tab: ClientTab,
  origin: string,
  key: string,
): string {
  if (tab === "claude-code") return buildClaudeAddCommand(origin, key);
  const json = buildMcpServersJson(origin, key);
  if (tab !== "generic") return json;
  return `${json}\n\n${buildHealthCheckLine(origin)}`;
}
