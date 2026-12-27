import { runForUser } from "../../../lib/commerce";
import { readJson, route } from "../../../lib/http";

export const GET = route((req) => runForUser(req, "view_cart"));
/** Add: { dish_id, quantity?, replace_cart? } */
export const POST = route(async (req) => runForUser(req, "add_to_cart", await readJson(req)));
/** Set an exact quantity, 0 removes: { dish_id, quantity } */
export const PATCH = route(async (req) => runForUser(req, "update_cart_item", await readJson(req)));
