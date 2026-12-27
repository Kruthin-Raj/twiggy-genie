import { cookies } from "next/headers";
import { z } from "zod";
import { Credentials, issueToken, logIn, ProfileInput, revokeToken, signUp } from "../../../lib/auth";
import { COOKIE, readJson, route, setSession } from "../../../lib/http";

const Body = z.discriminatedUnion("action", [
  z.object({ action: z.literal("signup"), ...Credentials.shape, profile: ProfileInput }),
  z.object({ action: z.literal("login"), email: z.string().max(200), password: z.string().max(200) }),
]);

export const POST = route(async (req) => {
  const body = Body.parse(await readJson(req));
  const user = body.action === "signup" ? await signUp(body, body.profile) : await logIn(body.email, body.password);
  await setSession(await issueToken(user.id, "session"));
  return Response.json({ user });
});

export const DELETE = route(async () => {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await revokeToken(token);
  jar.delete(COOKIE);
  return Response.json({ ok: true });
});
