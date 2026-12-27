import { runForUser } from "../../../../../lib/commerce";
import { route } from "../../../../../lib/http";

export const POST = route(async (req, { params }: { params: Promise<{ id: string }> }) =>
  runForUser(req, "cancel_order", { order_id: (await params).id }));
