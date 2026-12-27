import { TOOLS } from "../mcp/server";
import { requireUser } from "./http";
import { NOTHING_STATED } from "./types";

/** The REST API runs the MCP tools' own code and input schemas, so manual orders obey exactly the same rules as Genie. */
export async function runForUser(req: Request, tool: keyof typeof TOOLS, args: unknown = {}): Promise<Response> {
  const user = await requireUser(req);
  const t = TOOLS[tool];
  return Response.json(await t.run({ user, stated: NOTHING_STATED }, t.input.parse(args)));
}
