import { WebStandardStreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js";
import { userForToken } from "../../lib/auth";
import { bearer } from "../../lib/http";
import { buildServer } from "../../mcp/server";

export const maxDuration = 60;

const CORS = {
  "Access-Control-Allow-Origin": "*", // safe: access needs a bearer token, never a cookie
  "Access-Control-Allow-Methods": "POST, OPTIONS",
  "Access-Control-Allow-Headers": "Authorization, Content-Type, Accept, Mcp-Session-Id, Mcp-Protocol-Version",
  "Access-Control-Expose-Headers": "Mcp-Session-Id",
};
const rpcError = (status: number, message: string, headers: Record<string, string> = {}) =>
  Response.json({ jsonrpc: "2.0", error: { code: -32001, message }, id: null }, { status, headers: { ...CORS, ...headers } });

/** Stateless Streamable HTTP: any server instance can answer any request, which is what serverless needs. */
export async function POST(req: Request) {
  const user = await userForToken(bearer(req));
  if (!user) return rpcError(401, "Missing or invalid bearer token.", { "WWW-Authenticate": 'Bearer realm="twiggy"' });
  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true });
  await buildServer(user).connect(transport);
  const res = await transport.handleRequest(req);
  for (const [k, v] of Object.entries(CORS)) res.headers.set(k, v);
  return res;
}
// No server-initiated stream and no session to delete, so the spec asks for 405.
const notAllowed = () => rpcError(405, "Use POST.", { Allow: "POST, OPTIONS" });
export const GET = notAllowed;
export const DELETE = notAllowed;
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
