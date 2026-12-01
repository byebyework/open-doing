import { createServer } from "node:http";
import path from "node:path";
import { pathToFileURL } from "node:url";

export function startServer(port?: number): Promise<{ url: string; close(): Promise<void> }> {
  const requestedPort = port ?? Number(process.env.PORT ?? 3001);
  const server = createServer((req, res) => {
    const pathname = new URL(req.url ?? "/", "http://localhost").pathname;
    if (pathname === "/mcp" && req.method === "POST") {
      res.writeHead(401).end();
      return;
    }
    if (pathname === "/mcp" && req.method === "GET") {
      res.writeHead(405).end();
      return;
    }
    res.writeHead(404).end();
  });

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
