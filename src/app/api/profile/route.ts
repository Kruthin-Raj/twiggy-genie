import { ProfileInput, updateProfile } from "../../../lib/auth";
import { readJson, requireUser, route } from "../../../lib/http";

export const PUT = route(async (req) => {
  const user = await requireUser(req);
  return Response.json({ user: await updateProfile(user.id, ProfileInput.parse(await readJson(req))) });
});
