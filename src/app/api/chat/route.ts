import { z } from "zod";
import { runTurn } from "../../../agent/genie";
import { readJson, requireUser, route, sse } from "../../../lib/http";

export const maxDuration = 120;
const Body = z.object({ message: z.string().trim().min(1).max(1000), mode: z.enum(["auto", "rules"]).default("auto") });

export const POST = route(async (req) => {
  const user = await requireUser(req);
  const { message, mode } = Body.parse(await readJson(req));
  return sse((send) => runTurn(user, message, send, mode), req.signal);
});
