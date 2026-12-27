import { runForUser } from "../../../lib/commerce";
import { readJson, requireUser, route } from "../../../lib/http";
import { listOrders } from "../../../lib/orders";
import { NOTHING_STATED } from "../../../lib/types";

export const GET = route(async (req) => Response.json({ orders: await listOrders({ user: await requireUser(req), stated: NOTHING_STATED }) }));
/** Place: { confirmation_id } from POST /api/orders/preview */
export const POST = route(async (req) => runForUser(req, "place_order", await readJson(req)));
