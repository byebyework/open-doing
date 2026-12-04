export type ClientTab = "workbuddy" | "cursor" | "claude-desktop" | "generic";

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

export function buildClientConfig(
  tab: ClientTab,
  origin: string,
  key: string,
): string {
  const json = buildMcpServersJson(origin, key);
  if (tab !== "generic") return json;
  return `${json}\n\n${buildHealthCheckLine(origin)}`;
}
