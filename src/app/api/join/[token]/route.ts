import { GuestAdd, guestAdd, guestView } from "../../../../lib/group";
import { readJson, route } from "../../../../lib/http";

type P = { params: Promise<{ token: string }> };
/** No login: the unguessable link is the permission, and it only allows adding dishes. */
export const GET = route(async (_req, { params }: P) => Response.json(await guestView((await params).token)));
export const POST = route(async (req, { params }: P) => Response.json(await guestAdd((await params).token, GuestAdd.parse(await readJson(req)))));
