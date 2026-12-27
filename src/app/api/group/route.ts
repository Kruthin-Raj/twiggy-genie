import { z } from "zod";
import { hostView, startGroup, stopGroup } from "../../../lib/group";
import { readJson, requireUser, route } from "../../../lib/http";

export const GET = route(async (req) => Response.json(await hostView(await requireUser(req))));
export const POST = route(async (req) => {
  const user = await requireUser(req);
  const { restaurant_id } = z.object({ restaurant_id: z.string().max(10) }).parse(await readJson(req));
  return Response.json(await startGroup(user, restaurant_id));
});
export const DELETE = route(async (req) => {
  const user = await requireUser(req);
  await stopGroup(user.id);
  return Response.json(await hostView(user));
});
