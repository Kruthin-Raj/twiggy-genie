import { randomBytes } from "node:crypto";
import { z } from "zod";
import { getUser } from "./auth";
import { addToCart, readCart } from "./cart";
import { menu } from "./catalogue";
import { getDb } from "./db";
import { AppError } from "./errors";
import { NOTHING_STATED, type Ctx, type User } from "./types";

/**
 * Group orders: friends add dishes to the host's cart through a shared link, without an account.
 * A guest can only add dishes from one restaurant. They cannot remove, preview, pay or see the host's profile.
 */
const MAX_ADDS = 40;
interface Group { id: string; host_id: string; restaurant_id: string; expires_at: Date }
const ACTIVE = "closed_at IS NULL AND expires_at > now()";

export const GuestAdd = z.object({
  name: z.string().trim().min(1, "Enter your name.").max(30).regex(/^[\p{L}\p{M}\p{N} .'-]+$/u, "Use only letters and numbers in your name."),
  dish_id: z.string().regex(/^D\d{4}$/), quantity: z.number().int().min(1).max(5).default(1),
});

export async function startGroup(host: User, restaurantId: string) {
  const ctx: Ctx = { user: host, stated: NOTHING_STATED };
  const { restaurant } = await menu(restaurantId, ctx);
  if (!restaurant.is_open) throw new AppError("RESTAURANT_CLOSED", `${restaurant.name} is closed and cannot take orders.`);
  if (!restaurant.delivers_to_you) throw new AppError("OUT_OF_RANGE", `${restaurant.name} does not deliver to you.`);
  const cart = await readCart(ctx);
  if (cart.restaurant && cart.restaurant.restaurant_id !== restaurantId) {
    throw new AppError("CART_IN_USE", `Your cart has food from ${cart.restaurant.name}. Empty it first, or share that restaurant.`);
  }
  const db = await getDb();
  await db.tx(async (q) => {
    await q.query(`UPDATE group_orders SET closed_at = now() WHERE host_id = $1 AND closed_at IS NULL`, [host.id]);
    await q.query("INSERT INTO group_orders (id, host_id, restaurant_id, expires_at) VALUES ($1,$2,$3, now() + interval '2 hours')",
      [randomBytes(16).toString("base64url"), host.id, restaurantId]);
  });
  return hostView(host);
}

export async function stopGroup(hostId: string) {
  await (await getDb()).query("UPDATE group_orders SET closed_at = now() WHERE host_id = $1 AND closed_at IS NULL", [hostId]);
}

/** Who added which dish. Names are shown to people only: they are never sent to the language model. */
async function addedBy(groupId: string): Promise<Record<string, string[]>> {
  const rows = await (await getDb()).query<{ dish_id: string; names: string[] }>(
    "SELECT dish_id, jsonb_agg(DISTINCT guest_name) AS names FROM group_items WHERE group_id = $1 GROUP BY dish_id", [groupId]);
  return Object.fromEntries(rows.map((r) => [r.dish_id, r.names]));
}

export async function hostView(host: User) {
  const cart = await readCart({ user: host, stated: NOTHING_STATED });
  const [g] = await (await getDb()).query<Group & { name: string }>(
    `SELECT g.*, r.name FROM group_orders g JOIN restaurants r ON r.id = g.restaurant_id WHERE host_id = $1 AND ${ACTIVE}`, [host.id]);
  return { cart, group: g ? { token: g.id, restaurant: g.name, added_by: await addedBy(g.id) } : null };
}
export type HostView = Awaited<ReturnType<typeof hostView>>;

async function openGroup(token: string) {
  const [g] = await (await getDb()).query<Group>(`SELECT * FROM group_orders WHERE id = $1 AND ${ACTIVE}`, [token]);
  if (!g) throw new AppError("GROUP_CLOSED", "This group order has ended. Ask your friend for a new link.", {}, 404);
  const host = await getUser(g.host_id);
  return { g, host, ctx: { user: host, stated: NOTHING_STATED } satisfies Ctx };
}

export async function guestView(token: string) {
  const { g, host, ctx } = await openGroup(token);
  const [{ restaurant, dishes }, cart, names] = await Promise.all([menu(g.restaurant_id, ctx, true), readCart(ctx), addedBy(g.id)]);
  return {
    host: host.name, restaurant: { name: restaurant.name, cuisine: restaurant.cuisine },
    // Only what a guest needs. Why other dishes are missing is the host's private health information.
    dishes: dishes.map((d) => ({ dish_id: d.dish_id, name: d.name, price: d.price, veg_type: d.veg_type, spice_level: d.spice_level, rating: d.rating, allergens: d.allergens })),
    items: cart.restaurant?.restaurant_id === g.restaurant_id
      ? cart.items.map((i) => ({ dish_id: i.dish_id, name: i.name, quantity: i.quantity, line_total: i.line_total, added_by: names[i.dish_id] ?? [] })) : [],
  };
}
export type GuestView = Awaited<ReturnType<typeof guestView>>;

export async function guestAdd(token: string, input: z.output<typeof GuestAdd>) {
  const { g, ctx } = await openGroup(token);
  const db = await getDb();
  const [{ n }] = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM group_items WHERE group_id = $1", [g.id]);
  if (n >= MAX_ADDS) throw new AppError("GROUP_FULL", "This group order is full.");
  const { dishes } = await menu(g.restaurant_id, ctx, true);
  if (!dishes.some((d) => d.dish_id === input.dish_id)) throw new AppError("NOT_AVAILABLE", "That dish is not available in this group order.");
  try {
    await addToCart(ctx, { dish_id: input.dish_id, quantity: input.quantity });
  } catch (e) {
    if (e instanceof AppError && e.code === "QUANTITY_LIMIT") throw e;
    throw new AppError("NOT_AVAILABLE", "That could not be added. Your friend may have changed the order.");
  }
  await db.query("INSERT INTO group_items (group_id, guest_name, dish_id) VALUES ($1,$2,$3)", [g.id, input.name, input.dish_id]);
  return guestView(token);
}
