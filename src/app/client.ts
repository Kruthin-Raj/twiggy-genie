import type { Cart } from "../lib/cart";
import type { HostView } from "../lib/group";
import type { Order } from "../lib/orders";
import type { User } from "../lib/types";
import type { Message } from "../agent/types";

export interface AppState {
  user: User; cart: Cart; group: HostView["group"]; messages: Message[]; order: Order | null; usual: { dish_id: string; name: string; restaurant: string; times: number }[];
}
type Result<T> = { ok: true; status: number; data: T } | { ok: false; status: number; message: string; code?: string; data?: Record<string, unknown> };

export async function api<T>(url: string, method = "GET", body?: unknown): Promise<Result<T>> {
  try {
    const res = await fetch(url, { method, headers: body ? { "Content-Type": "application/json" } : {}, body: body ? JSON.stringify(body) : undefined });
    const data = await res.json();
    return res.ok ? { ok: true, status: res.status, data } : { ok: false, status: res.status, message: data.message ?? "Something went wrong.", code: data.error, data };
  } catch {
    return { ok: false, status: 0, message: "Can't reach Twiggy. Check your connection." };
  }
}

export async function readEvents<E>(res: Response, onEvent: (e: E) => void) {
  const reader = res.body!.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = "";
  for (;;) {
    const { value, done } = await reader.read();
    if (done) return;
    const parts = (buffer + value).split("\n\n");
    buffer = parts.pop()!;
    for (const p of parts) if (p.startsWith("data: ")) onEvent(JSON.parse(p.slice(6)));
  }
}
