import { issueToken, revokeMcpTokens } from "../../../lib/auth";
import { requireUser, route } from "../../../lib/http";

export const POST = route(async (req) => {
  const user = await requireUser(req);
  await revokeMcpTokens(user.id);
  return Response.json({ token: await issueToken(user.id, "mcp") });
});
