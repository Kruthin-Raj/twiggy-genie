import { requireUser, route, sse } from "../../../../../lib/http";
import { trackOrder } from "../../../../../lib/orders";
import { NOTHING_STATED } from "../../../../../lib/types";

export const maxDuration = 300;

/** Pushes each status change. The browser reconnects by itself if the host closes a long stream. */
export const GET = route(async (req, { params }: { params: Promise<{ id: string }> }) => {
  const user = await requireUser(req);
  const { id } = await params;
  const ctx = { user, stated: NOTHING_STATED };
  await trackOrder(ctx, id); // a 404 for someone else's order, before the stream starts
  return sse(async (send, signal) => {
    const until = Date.now() + 280_000;
    let last = "";
    while (!signal.aborted && Date.now() < until) {
      const order = await trackOrder(ctx, id);
      if (order.status !== last) send({ type: "order", order });
      last = order.status;
      if (order.next_change_ms === null) return send({ type: "end" });
      // Wake at the next change, but at least every 10 s so that a cancellation shows up.
      await new Promise((r) => setTimeout(r, Math.min(order.next_change_ms! + 50, 10_000)));
    }
  }, req.signal);
});
