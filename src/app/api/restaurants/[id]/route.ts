import { runForUser } from "../../../../lib/commerce";
import { route } from "../../../../lib/http";

export const GET = route(async (req, { params }: { params: Promise<{ id: string }> }) =>
  runForUser(req, "get_menu", { restaurant_id: (await params).id }));
