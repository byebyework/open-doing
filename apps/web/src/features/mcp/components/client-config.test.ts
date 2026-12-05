import { describe, expect, it } from "vitest";

import {
  buildClientConfig,
  TOKEN_PLACEHOLDER,
  type ClientTab,
} from "./client-config";

const ORIGIN = "https://mcp.example.com";

const ALL_TABS: ClientTab[] = [
  "claude-code",
  "workbuddy",
  "cursor",
  "claude-desktop",
  "generic",
];

// WHY: claude-code 输出是 shell 命令而非 JSON；其余四 tab 均为 mcpServers JSON。
const JSON_TABS: ClientTab[] = ["workbuddy", "cursor", "claude-desktop", "generic"];

// WHY: JSON.stringify(..., 2) 不产生空行，首个空行即 JSON 与附加段（curl）的分界。
function extractJsonPart(output: string): string {
  return output.split("\n\n")[0];
}

describe("buildClientConfig", () => {
  it("every tab embeds the ${origin}/mcp url and the token placeholder", () => {
    for (const tab of ALL_TABS) {
      const output = buildClientConfig(tab, ORIGIN);
      expect(output, tab).toContain(`${ORIGIN}/mcp`);
      expect(output, tab).toContain(TOKEN_PLACEHOLDER);
    }
  });

  it("template never embeds a real-looking od_ key", () => {
    for (const tab of ALL_TABS) {
      expect(buildClientConfig(tab, ORIGIN), tab).not.toContain("od_");
    }
  });

  it("claude-code tab emits the claude mcp add one-liner", () => {
    const output = buildClientConfig("claude-code", ORIGIN);
    expect(output).toBe(
      `claude mcp add --transport http open-doing ${ORIGIN}/mcp --header "Authorization: Bearer ${TOKEN_PLACEHOLDER}"`,
    );
    expect(output).not.toContain("mcpServers");
  });

  it("generic appends a curl health-check line", () => {
    const output = buildClientConfig("generic", ORIGIN);
    const curlLine = output.split("\n").find((line) => line.startsWith("curl "));
    expect(curlLine).toBeDefined();
    expect(curlLine).toContain(`POST ${ORIGIN}/mcp`);
    expect(curlLine).toContain("Content-Type: application/json");
    expect(curlLine).toContain("Accept");
    expect(curlLine).toContain("-d '{}'");

    for (const tab of ["claude-code", "workbuddy", "cursor", "claude-desktop"] as const) {
      expect(buildClientConfig(tab, ORIGIN)).not.toContain("curl ");
    }
  });

  it("JSON part of every JSON tab output parses", () => {
    for (const tab of JSON_TABS) {
      const parsed = JSON.parse(extractJsonPart(buildClientConfig(tab, ORIGIN)));
      expect(parsed, tab).toEqual({
        mcpServers: {
          "open-doing": {
            type: "http",
            url: `${ORIGIN}/mcp`,
            headers: { Authorization: `Bearer ${TOKEN_PLACEHOLDER}` },
          },
        },
      });
    }
  });
});
