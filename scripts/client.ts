import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

export const flag = (name: string) => process.argv.find((a) => a.startsWith(`--${name}=`))?.split("=").slice(1).join("=");
export const BASE = (flag("url") ?? "http://localhost:3000").replace(/\/$/, "");

export async function newToken(profile: object): Promise<string> {
  const r = await fetch(`${BASE}/api/eval/token`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(profile) });
  if (!r.ok) throw new Error(`token: ${r.status} ${await r.text()}`);
  return (await r.json()).token;
}
export async function mcp(token: string) {
  const client = new Client({ name: "twiggy-scripts", version: "1.0.0" });
  await client.connect(new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), { requestInit: { headers: { Authorization: `Bearer ${token}` } } }));
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = async (name: string, args: object = {}): Promise<any> => {
    const r = await client.callTool({ name, arguments: args as never });
    return JSON.parse((r.content as { text: string }[])[0].text);
  };
  return { client, call };
}
