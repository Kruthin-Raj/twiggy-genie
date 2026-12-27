import { runForUser } from "../../../../lib/commerce";
import { route } from "../../../../lib/http";

export const GET = route(async (req, { params }: { params: Promise<{ id: string }> }) =>
  runForUser(req, "track_order", { order_id: (await params).id }));
