import type { Cart } from "../lib/cart";
import type { Order } from "../lib/orders";

export interface TraceStep { tool: string; args: Record<string, unknown>; ok: boolean; ms: number; summary: string }
export interface Preview {
  confirmation_id: string; expires_at: string; cart: Cart; total: number; eta_minutes: number; delivery_address: string;
  needs_second_confirmation: boolean; limit_reasons: string[]; warning: string | null;
}
/** Something Genie offered. A plain "yes" next turn accepts it. */
export type Suggestion = { kind: "dish"; dish_id: string; quantity: number; replace: boolean } | { kind: "restaurant"; restaurant_id: string };
export interface Usage { input: number; output: number; calls: number }
export interface Meta {
  trace?: TraceStep[]; preview?: Preview; order?: Order; confirmation_id?: string; suggest?: Suggestion;
  /** Dish ids shown this turn, so "the second one" works next turn. */
  shown?: string; options?: DishOption[]; engine?: string; usage?: Usage; ms?: number;
}
export interface DishOption { dish_id: string; name: string; price: number; veg_type: string; spice_level: number; rating: number; eta_minutes: number; restaurant: string }
export interface Message { role: "user" | "assistant"; content: string; meta: Meta }

export type GenieEvent =
  | { type: "tool_start"; tool: string; args: Record<string, unknown> }
  | { type: "tool_end"; step: TraceStep }
  | { type: "text"; delta: string }
  | { type: "cart"; cart: Cart }
  | { type: "preview"; preview: Preview }
  | { type: "order"; order: Order }
  | { type: "done"; meta: Meta }
  | { type: "error"; message: string };
export type Emit = (e: GenieEvent) => void;

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type ToolResult = { ok: boolean; data: any };
export interface Turn {
  text: string; history: Message[]; cart: Cart; budget: number;
  usuals: { dish_id: string; name: string; restaurant: string; times: number }[];
  call: (tool: string, args?: Record<string, unknown>) => Promise<ToolResult>;
  say: (text: string) => void;
  meta: Meta;
}
