import { cookies } from "next/headers";
import { z } from "zod";
import { userForToken } from "./auth";
import { AppError } from "./errors";
import type { User } from "./types";

export const COOKIE = "twiggy_session";
export const bearer = (req: Request) => /^Bearer\s+(\S+)$/i.exec(req.headers.get("authorization") ?? "")?.[1] ?? null;

/** Browser session cookie, or a bearer token for scripts such as the eval runner. */
export async function requireUser(req: Request): Promise<User> {
  const user = await userForToken(bearer(req) ?? (await cookies()).get(COOKIE)?.value);
  if (!user) throw new AppError("UNAUTHORISED", "Please log in.", {}, 401);
  return user;
}

export async function setSession(token: string) {
  (await cookies()).set(COOKIE, token, {
    httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production" && !process.env.INSECURE_COOKIES, path: "/", maxAge: 60 * 86_400 });
}

export async function readJson(req: Request): Promise<unknown> {
  try {
    return await req.json();
  } catch {
    throw new AppError("BAD_JSON", "The request body must be JSON.");
  }
}

/** Turns expected errors into clean JSON and hides unexpected ones. */
export function route<A extends unknown[]>(fn: (req: Request, ...rest: A) => Promise<Response>) {
  return async (req: Request, ...rest: A): Promise<Response> => {
    try {
      return await fn(req, ...rest);
    } catch (e) {
      if (e instanceof AppError) return Response.json({ ...e.details, error: e.code, message: e.message }, { status: e.status });
      if (e instanceof z.ZodError) return Response.json({ error: "INVALID_INPUT", message: e.issues[0]?.message ?? "Invalid input." }, { status: 400 });
      console.error("request failed", e);
      return Response.json({ error: "INTERNAL", message: "Something went wrong. Please try again." }, { status: 500 });
    }
  };
}

/** Server-sent events response. */
export function sse(run: (send: (event: object) => void, signal: AbortSignal) => Promise<void>, signal: AbortSignal): Response {
  const enc = new TextEncoder();
  const body = new ReadableStream({
    async start(c) {
      const send = (e: object) => { if (!signal.aborted) c.enqueue(enc.encode(`data: ${JSON.stringify(e)}\n\n`)); };
      try {
        await run(send, signal);
      } catch (e) {
        if (!(e instanceof AppError)) console.error("stream failed", e);
        send({ type: "error", message: e instanceof AppError ? e.message : "Something went wrong. Please try again." });
      } finally {
        try { c.close(); } catch { /* the client already left */ }
      }
    },
  });
  return new Response(body, { headers: { "Content-Type": "text/event-stream", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" } });
}
