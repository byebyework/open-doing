import { afterEach, describe, expect, it } from "vitest";
import { startServer } from "./server";

const opened: Array<{ url: string; close(): Promise<void> }> = [];

afterEach(async () => {
  await Promise.all(opened.splice(0).map((server) => server.close()));
});

async function listen() {
  const server = await startServer(0);
  opened.push(server);
  return server;
}

describe("startServer", () => {
  it("answers 405 for GET /mcp", async () => {
    const { url } = await listen();
    const response = await fetch(`${url}/mcp`);
    expect(response.status).toBe(405);
  });

  it("answers 401 for POST /mcp without Authorization", async () => {
    const { url } = await listen();
    const response = await fetch(`${url}/mcp`, { method: "POST" });
    expect(response.status).toBe(401);
  });

  it("answers 404 for any other path", async () => {
    const { url } = await listen();
    const response = await fetch(`${url}/`);
    expect(response.status).toBe(404);
  });

  it("closes cleanly after serving a request", async () => {
    const server = await listen();
    const response = await fetch(`${server.url}/mcp`);
    expect(response.status).toBe(405);
    await server.close();
    await expect(fetch(`${server.url}/mcp`)).rejects.toThrow();
  });
});
