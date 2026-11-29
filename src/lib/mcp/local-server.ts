/**
 * Local test server for the MCP endpoint — serves the real route handlers
 * from src/app/api/mcp/route.ts on their own port, without starting Next.js,
 * so an MCP client (Claude Code, MCP Inspector) can talk to the dashboard
 * while `yarn dev` is running or stopped.
 *
 *   node_modules/.bin/tsx --env-file=.env src/lib/mcp/local-server.ts
 *   claude mcp add --transport http abia-dashboard-local http://localhost:7411/api/mcp
 *
 * Without --env-file (no database credentials) every data tool reports that
 * the data is unavailable. Use Node 22 or later.
 * Never imported by the app; see docs/mcp.md.
 */
import { createServer } from "node:http";
import { DELETE, GET, OPTIONS, POST } from "../../app/api/mcp/route";

const PORT = Number(process.env.MCP_LOCAL_PORT || 7411);
const PATH = "/api/mcp";

const handlers: Record<string, (request: Request) => Promise<Response>> = {
  GET,
  POST,
  DELETE,
  OPTIONS: () => OPTIONS(),
};

createServer(async (req, res) => {
  const started = Date.now();
  try {
    const url = new URL(req.url ?? "/", `http://localhost:${PORT}`);
    const handle = handlers[req.method ?? ""];
    if (url.pathname.replace(/\/$/, "") !== PATH || !handle) {
      res.writeHead(404, { "content-type": "application/json" }).end(JSON.stringify({ error: `Use ${PATH}` }));
      return;
    }
    const chunks: Buffer[] = [];
    for await (const chunk of req) chunks.push(chunk as Buffer);
    const headers = new Headers();
    for (const [name, value] of Object.entries(req.headers)) {
      if (value != null) headers.set(name, Array.isArray(value) ? value.join(", ") : value);
    }
    const hasBody = req.method === "POST" && chunks.length > 0;
    const body = hasBody ? Buffer.concat(chunks).toString("utf8") : undefined;
    const response = await handle(new Request(url, { method: req.method, headers, body }));

    let rpc = "";
    try {
      const parsed = body ? JSON.parse(body) : null;
      rpc = parsed?.method ? ` ${parsed.method}${parsed.params?.name ? `(${parsed.params.name})` : ""}` : "";
    } catch {
      /* logged as a plain request */
    }
    res.writeHead(response.status, Object.fromEntries(response.headers));
    res.end(Buffer.from(await response.arrayBuffer()));
    console.log(`${req.method}${rpc} -> ${response.status} (${Date.now() - started} ms)`);
  } catch (err) {
    console.error(err);
    if (!res.headersSent) res.writeHead(500, { "content-type": "application/json" });
    res.end(JSON.stringify({ error: "Local MCP server error" }));
  }
}).listen(PORT, "127.0.0.1", () => {
  console.log(`Abia Dashboard MCP (local test) listening on http://localhost:${PORT}${PATH}`);
});
