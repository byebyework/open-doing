import { describe, expect, it } from "vitest";

import { buildClientConfig, type ClientTab } from "./client-config";

const ORIGIN = "https://mcp.example.com";
const KEY = "od_test_key_value";

const ALL_TABS: ClientTab[] = [
  "workbuddy",
  "cursor",
  "claude-desktop",
  "generic",
];

// WHY: JSON.stringify(..., 2) 不产生空行，首个空行即 JSON 与附加段（curl）的分界。
function extractJsonPart(output: string): string {
  return output.split("\n\n")[0];
}

describe("buildClientConfig", () => {
  it("every tab embeds the ${origin}/mcp url and Authorization Bearer", () => {
    for (const tab of ALL_TABS) {
      const output = buildClientConfig(tab, ORIGIN, KEY);
      expect(output, tab).toContain(`${ORIGIN}/mcp`);
      expect(output, tab).toContain("Authorization");
      expect(output, tab).toContain(`Bearer ${KEY}`);
    }
  });

  it("generic appends a curl health-check line", () => {
    const output = buildClientConfig("generic", ORIGIN, KEY);
    const curlLine = output.split("\n").find((line) => line.startsWith("curl "));
    expect(curlLine).toBeDefined();
    expect(curlLine).toContain(`POST ${ORIGIN}/mcp`);
    expect(curlLine).toContain("Content-Type: application/json");
    expect(curlLine).toContain("Accept");
    expect(curlLine).toContain("-d '{}'");

    for (const tab of ["workbuddy", "cursor", "claude-desktop"] as const) {
      expect(buildClientConfig(tab, ORIGIN, KEY)).not.toContain("curl ");
    }
  });

  it("JSON part of every tab output parses", () => {
    for (const tab of ALL_TABS) {
      const parsed = JSON.parse(
        extractJsonPart(buildClientConfig(tab, ORIGIN, KEY)),
      );
      expect(parsed, tab).toEqual({
        mcpServers: {
          "open-doing": {
            type: "http",
            url: `${ORIGIN}/mcp`,
            headers: { Authorization: `Bearer ${KEY}` },
          },
        },
      });
    }
  });
});
