import { requireUser, route } from "../../../lib/http";
import { weatherIn } from "../../../lib/weather";

export const GET = route(async (req) => Response.json({ weather: await weatherIn((await requireUser(req)).city) }));
