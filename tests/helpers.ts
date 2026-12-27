process.env.PGLITE_DIR = "memory://";
delete process.env.DATABASE_URL;
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { createEvalUser, ProfileInput } from "../src/lib/auth";
import type { Stated, User } from "../src/lib/types";
import { buildServer, readResult } from "../src/mcp/server";

export const makeUser = (profile: object) => createEvalUser(ProfileInput.parse(profile));

/** A real MCP client, so the schemas and the protocol are tested too. */
export async function connect(user: User, stated?: Stated) {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const client = new Client({ name: "test", version: "1" });
  await Promise.all([buildServer(user, stated).connect(b), client.connect(a)]);
  await client.listTools(); // makes the client check every result against its output schema
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const call = async (name: string, args: object = {}): Promise<any> => {
    const r = await client.callTool({ name, arguments: args as Record<string, unknown> });
    return readResult(r);
  };
  return { client, call };
}
