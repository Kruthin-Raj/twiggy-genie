import { clearChat, history } from "../../../agent/memory";
import { AppError } from "../../../lib/errors";
import { hostView } from "../../../lib/group";
import { requireUser, route } from "../../../lib/http";
import { trackOrder, usuals } from "../../../lib/orders";
import { NOTHING_STATED } from "../../../lib/types";

/** Everything the web app needs to draw itself. */
export const GET = route(async (req) => {
  const user = await requireUser(req);
  const ctx = { user, stated: NOTHING_STATED };
  const [view, messages, usual, order] = await Promise.all([
    hostView(user), history(user.id, 60), usuals(user.id),
    trackOrder(ctx).catch((e) => { if (e instanceof AppError) return null; throw e; }),
  ]);
  return Response.json({ user, ...view, messages, usual, order });
});

export const DELETE = route(async (req) => {
  await clearChat((await requireUser(req)).id);
  return Response.json({ ok: true });
});
