import { createMcpHandler } from "@modelcontextprotocol/server";
import { getContext, publicBaseUrl } from "@/lib/mcp/context";
import { consumeAllowance, identifyCaller } from "@/lib/mcp/limits";
import { SERVER_NAME, SERVER_VERSION, createDashboardMcpServer } from "@/lib/mcp/server";

/**
 * Remote MCP (Model Context Protocol) endpoint for the Abia State Dashboard,
 * so the dashboard can be added as a connector in Claude, ChatGPT and other
 * MCP clients. Streamable HTTP, stateless: every POST is served by a fresh
 * server instance, with no sessions to keep.
 *
 * v1 is public and read-only, like /api/snapshot — it serves only published
 * data (see src/lib/mcp/context.ts). Setup and the tool list: docs/mcp.md.
 */

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/** JSON-RPC bodies for these tools are tiny; refuse anything larger. */
const MAX_BODY_BYTES = 64 * 1024;

// Public data with no credentials or cookies involved, so any origin may call it.
const CORS_HEADERS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, POST, DELETE, OPTIONS",
  "Access-Control-Allow-Headers":
    "Content-Type, Accept, Authorization, Mcp-Protocol-Version, Mcp-Session-Id, Mcp-Method, Mcp-Name, Last-Event-ID",
  "Access-Control-Expose-Headers": "Mcp-Session-Id, Mcp-Protocol-Version, WWW-Authenticate",
  "Access-Control-Max-Age": "86400",
};

// A fresh server per request; each tool call is first counted against the
// daily limits for whoever sent this request (src/lib/mcp/limits.ts).
const handler = createMcpHandler(
  ({ requestInfo }) => createDashboardMcpServer(getContext, () => consumeAllowance(identifyCaller(requestInfo))),
  {
    // Default response mode: a single JSON body per call, since no tool emits
    // progress or logs — nothing holds a stream open.
    onerror: (error) => console.error("MCP request error:", error.message),
  }
);

function withCors(response: Response): Response {
  const headers = new Headers(response.headers);
  for (const [name, value] of Object.entries(CORS_HEADERS)) headers.set(name, value);
  return new Response(response.body, { status: response.status, statusText: response.statusText, headers });
}

function jsonRpcError(status: number, message: string): Response {
  return Response.json(
    { jsonrpc: "2.0", error: { code: -32600, message }, id: null },
    { status, headers: CORS_HEADERS }
  );
}

export async function OPTIONS() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

export async function POST(request: Request) {
  const declared = Number(request.headers.get("content-length") ?? 0);
  if (declared > MAX_BODY_BYTES) return jsonRpcError(413, "Request body too large.");
  const body = await request.text();
  if (body.length > MAX_BODY_BYTES) return jsonRpcError(413, "Request body too large.");
  let parsedBody: unknown;
  try {
    parsedBody = JSON.parse(body);
  } catch {
    return jsonRpcError(400, "Request body must be JSON.");
  }
  return withCors(await handler.fetch(request, { parsedBody }));
}

export async function GET(request: Request) {
  // MCP clients probing for a server-sent event stream get the protocol's own
  // answer (405: this server is stateless). Anyone else — a person opening the
  // URL in a browser — gets a short description instead of a bare error.
  if ((request.headers.get("accept") ?? "").includes("text/event-stream")) {
    return withCors(await handler.fetch(request));
  }
  return Response.json(
    {
      name: SERVER_NAME,
      version: SERVER_VERSION,
      description:
        "Model Context Protocol (MCP) server for the Abia State Dashboard. Add this URL as a custom connector in Claude or ChatGPT; it is not a web page.",
      transport: "Streamable HTTP (POST JSON-RPC to this URL)",
      authentication: "none (public, read-only)",
      dashboard: publicBaseUrl(),
    },
    { headers: CORS_HEADERS }
  );
}

export async function DELETE(request: Request) {
  return withCors(await handler.fetch(request));
}
