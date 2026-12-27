import { randomBytes } from "node:crypto";
import { assertOrderable, cartHash, lockCart, readCart, type Cart } from "./cart";
import { getDb, type Queryable } from "./db";
import { AppError } from "./errors";
import { untrackedWarning } from "./safety";
import type { Ctx, Dish, Restaurant } from "./types";

export const HIGH_VALUE = 2000;
const CONFIRMATION_MINUTES = 10;

async function checkedCart(ctx: Ctx, q: Queryable): Promise<Cart> {
  const cart = await readCart(ctx, q);
  if (!cart.items.length) throw new AppError("EMPTY_CART", "The cart is empty.");
  for (const i of cart.items) { // the profile or the restaurant may have changed since the dish was added
    const [d] = await q.query<Dish>("SELECT * FROM dishes WHERE id = $1", [i.dish_id]);
    const [r] = await q.query<Restaurant>("SELECT * FROM restaurants WHERE id = $1", [d.restaurant_id]);
    assertOrderable(d, r, ctx);
  }
  return cart;
}

/** Reasons to ask the user a second time. A budget said out loud replaces the default one in the profile. */
function limitReasons(total: number, ctx: Ctx): string[] {
  const reasons: string[] = [];
  if (total > HIGH_VALUE) reasons.push(`above the ₹${HIGH_VALUE} safety limit`);
  const budget = ctx.stated.maxTotal ?? ctx.user.budget;
  if (total > budget) reasons.push(`above your ₹${budget} budget`);
  return reasons;
}

async function issueConfirmation(q: Queryable, ctx: Ctx, cart: Cart, reasons: string[], stage: number) {
  const id = `cnf_${randomBytes(16).toString("hex")}`;
  // The newest preview is the only valid one.
  await q.query("DELETE FROM confirmations WHERE user_id = $1 AND used_at IS NULL", [ctx.user.id]);
  const [row] = await q.query<{ expires_at: Date }>(
    `INSERT INTO confirmations (id, user_id, cart_hash, reasons, stage, expires_at)
     VALUES ($1,$2,$3,$4::jsonb,$5, now() + make_interval(mins => $6)) RETURNING expires_at`,
    [id, ctx.user.id, cartHash(cart, ctx), JSON.stringify(reasons), stage, CONFIRMATION_MINUTES]);
  return { id, expires_at: new Date(row.expires_at).toISOString() };
}

export async function previewOrder(ctx: Ctx) {
  const db = await getDb();
  return db.tx(async (q) => {
    await lockCart(q, ctx.user.id);
    const cart = await checkedCart(ctx, q);
    const reasons = limitReasons(cart.total, ctx);
    const c = await issueConfirmation(q, ctx, cart, reasons, 1);
    return {
      confirmation_id: c.id, expires_at: c.expires_at, cart, total: cart.total, eta_minutes: cart.eta_minutes!,
      delivery_address: ctx.user.address, needs_second_confirmation: reasons.length > 0, limit_reasons: reasons,
      warning: untrackedWarning(ctx),
      next_step: "Show this to the user. Call place_order only after they say yes.",
    };
  });
}

export async function placeOrder(ctx: Ctx, confirmationId: string) {
  const db = await getDb();
  const result = await db.tx(async (q) => {
    await lockCart(q, ctx.user.id);
    // Single atomic claim: a wrong, foreign, expired or already used id matches no row.
    const [claim] = await q.query<{ cart_hash: string; reasons: string[]; stage: number }>(
      `UPDATE confirmations SET used_at = now()
       WHERE id = $1 AND user_id = $2 AND used_at IS NULL AND expires_at > now() RETURNING cart_hash, reasons, stage`,
      [confirmationId, ctx.user.id]);
    if (!claim) {
      throw new AppError("INVALID_CONFIRMATION", "That confirmation id is not valid, has expired or was already used. "
        + "Call preview_order and show the user the new preview.");
    }
    const cart = await checkedCart(ctx, q);
    if (claim.cart_hash !== cartHash(cart, ctx)) {
      throw new AppError("CART_CHANGED", "The cart, address or profile changed after the preview. Call preview_order again.");
    }
    if (claim.reasons.length && claim.stage === 1) {
      const c = await issueConfirmation(q, ctx, cart, claim.reasons, 2);
      return { second: c, reasons: claim.reasons, total: cart.total }; // returned, not thrown: this must commit
    }
    const id = `TW${randomBytes(5).toString("hex").toUpperCase()}`;
    await q.query(
      `INSERT INTO orders (id, user_id, confirmation_id, restaurant_id, total, eta_minutes, address, sim_speed)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
      [id, ctx.user.id, confirmationId, cart.restaurant!.restaurant_id, cart.total, cart.eta_minutes, ctx.user.address,
        Number(process.env.SIM_SPEED ?? 10)]);
    for (const i of cart.items) {
      await q.query("INSERT INTO order_items VALUES ($1,$2,$3,$4,$5)", [id, i.dish_id, i.name, i.unit_price, i.quantity]);
    }
    await q.query("DELETE FROM cart_items WHERE user_id = $1", [ctx.user.id]);
    await q.query("UPDATE group_orders SET closed_at = now() WHERE host_id = $1 AND closed_at IS NULL", [ctx.user.id]);
    return { orderId: id };
  });
  if ("second" in result) {
    throw new AppError("NEEDS_SECOND_CONFIRMATION", `Not placed yet: ₹${result.total} is ${result.reasons!.join(" and ")}. Ask the user again. `
      + "If they still agree, call place_order with second_confirmation_id.", {
      second_confirmation_id: result.second!.id, expires_at: result.second!.expires_at, total: result.total, reasons: result.reasons });
  }
  return trackOrder(ctx, result.orderId);
}

/* ---------- Status simulator ----------
 * A pure function of time. No cron or worker is needed, stages cannot be skipped, and it keeps running on
 * serverless hosting. SIM_SPEED=10 plays a 30-minute delivery in 3 minutes. */
export const STAGES = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"] as const;
export type Status = (typeof STAGES)[number] | "CANCELLED";
const STARTS_AT = [0, 0.08, 0.2, 0.6, 1];

interface OrderRow {
  id: string; restaurant_id: string; restaurant_name: string; total: number; eta_minutes: number; address: string;
  sim_speed: number; placed_at: Date; cancelled_at: Date | null;
}
export function statusAt(o: Pick<OrderRow, "eta_minutes" | "sim_speed" | "placed_at" | "cancelled_at">, now: number) {
  const start = new Date(o.placed_at).getTime();
  const length = (o.eta_minutes * 60_000) / o.sim_speed;
  const end = o.cancelled_at ? new Date(o.cancelled_at).getTime() : now;
  const done = Math.max(0, (end - start) / length);
  const stage = STARTS_AT.findLastIndex((s) => done >= s);
  const history = STAGES.slice(0, stage + 1).map((status, i) => ({ status: status as Status, at: new Date(start + STARTS_AT[i] * length).toISOString() }));
  if (o.cancelled_at) history.push({ status: "CANCELLED", at: new Date(end).toISOString() });
  return {
    status: history.at(-1)!.status, history,
    next_change_ms: o.cancelled_at || stage === 4 ? null : Math.max(0, start + STARTS_AT[stage + 1] * length - now),
    minutes_left: o.cancelled_at ? null : Math.max(0, Math.ceil(o.eta_minutes * (1 - done))),
  };
}

async function loadOrder(q: Queryable, ctx: Ctx, orderId?: string, lock = false): Promise<OrderRow> {
  const [o] = await q.query<OrderRow>(
    `SELECT o.*, (SELECT name FROM restaurants r WHERE r.id = o.restaurant_id) AS restaurant_name FROM orders o
     WHERE o.user_id = $1 AND ($2::text IS NULL OR o.id = $2) ORDER BY o.placed_at DESC LIMIT 1 ${lock ? "FOR UPDATE" : ""}`,
    [ctx.user.id, orderId ?? null]);
  if (!o) throw new AppError("ORDER_NOT_FOUND", orderId ? `You have no order ${orderId}.` : "You have no orders yet.", {}, 404);
  return o;
}

export async function trackOrder(ctx: Ctx, orderId?: string) {
  const db = await getDb();
  const o = await loadOrder(db, ctx, orderId);
  const items = await db.query<{ dish_id: string; name: string; unit_price: number; quantity: number }>(
    "SELECT dish_id, name, unit_price, quantity FROM order_items WHERE order_id = $1 ORDER BY dish_id", [o.id]);
  return {
    order_id: o.id, restaurant: { restaurant_id: o.restaurant_id, name: o.restaurant_name }, items, total: o.total,
    delivery_address: o.address, eta_minutes: o.eta_minutes, ...statusAt(o, Date.now()),
  };
}
export type Order = Awaited<ReturnType<typeof trackOrder>>;

export async function cancelOrder(ctx: Ctx, orderId: string) {
  const db = await getDb();
  await db.tx(async (q) => {
    const o = await loadOrder(q, ctx, orderId, true);
    const { status } = statusAt(o, Date.now());
    if (status === "CANCELLED") throw new AppError("ALREADY_CANCELLED", `Order ${o.id} is already cancelled.`);
    if (status === "OUT_FOR_DELIVERY" || status === "DELIVERED") {
      throw new AppError("TOO_LATE", `Order ${o.id} is ${status.toLowerCase().replace(/_/g, " ")} and can no longer be cancelled.`);
    }
    await q.query("UPDATE orders SET cancelled_at = now() WHERE id = $1", [o.id]);
  });
  return trackOrder(ctx, orderId);
}

export async function listOrders(ctx: Ctx, limit = 20): Promise<Order[]> {
  const rows = await (await getDb()).query<{ id: string }>(
    "SELECT id FROM orders WHERE user_id = $1 ORDER BY placed_at DESC LIMIT $2", [ctx.user.id, limit]);
  return Promise.all(rows.map((r) => trackOrder(ctx, r.id)));
}

/** Preference memory: what this user orders most, most frequent first. */
export async function usuals(userId: string) {
  return (await getDb()).query<{ dish_id: string; name: string; restaurant: string; times: number }>(
    `SELECT oi.dish_id, oi.name, r.name AS restaurant, count(*)::int AS times
     FROM order_items oi JOIN orders o ON o.id = oi.order_id JOIN restaurants r ON r.id = o.restaurant_id
     WHERE o.user_id = $1 AND o.cancelled_at IS NULL GROUP BY 1,2,3 ORDER BY times DESC, max(o.placed_at) DESC LIMIT 5`, [userId]);
}
