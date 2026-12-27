import { createEvalUser, issueToken, ProfileInput } from "../../../../lib/auth";
import { readJson, route } from "../../../../lib/http";

/** Required by the brief: a fresh user with the given profile. Public by design, so these users hold no real data. */
export const POST = route(async (req) => {
  const user = await createEvalUser(ProfileInput.parse(await readJson(req)));
  return Response.json({ token: await issueToken(user.id, "mcp") });
});
