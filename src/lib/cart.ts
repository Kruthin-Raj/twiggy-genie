import { createHash } from "node:crypto";
import { getDb, type Queryable } from "./db";
import { AppError } from "./errors";
import { distanceKm, MAX_DELIVERY_KM, travelMinutes } from "./geo";
import { allergensOf, dietsOf, violations } from "./safety";
import type { Ctx, Dish, Restaurant } from "./types";

export const MAX_QUANTITY = 20;

export async function readCart(ctx: Ctx, q?: Queryable) {
  const db = q ?? (await getDb());
  const rows = await db.query<Dish & { quantity: number }>(
    `SELECT d.*, ci.quantity FROM cart_items ci JOIN dishes d ON d.id = ci.dish_id WHERE ci.user_id = $1 ORDER BY d.id`,
    [ctx.user.id]);
  const [r] = rows.length ? await db.query<Restaurant>("SELECT * FROM restaurants WHERE id = $1", [rows[0].restaurant_id]) : [];
  const travel = r ? travelMinutes(distanceKm(ctx.user, r)) : 0;
  const items = rows.map((d) => ({
    dish_id: d.id, name: d.name, unit_price: d.price, quantity: d.quantity, line_total: d.price * d.quantity,
    veg_type: d.veg_type, spice_level: d.spice_level, allergens: d.allergens, problems: violations(d, ctx),
  }));
  return {
    restaurant: r ? { restaurant_id: r.id, name: r.name, is_open: r.is_open } : null,
    items,
    total: items.reduce((n, i) => n + i.line_total, 0),
    // Dishes cook in parallel, so the slowest one sets the pace.
    eta_minutes: rows.length ? Math.max(...rows.map((d) => d.prep_minutes)) + travel : null,
  };
}
export type Cart = Awaited<ReturnType<typeof readCart>>;

/** Changes whenever anything the user agreed to changes: items, prices, address or safety profile. */
export function cartHash(cart: Cart, ctx: Ctx): string {
  const agreed = [cart.restaurant?.restaurant_id, cart.items.map((i) => [i.dish_id, i.quantity, i.unit_price]),
    ctx.user.address, ctx.user.lat, ctx.user.lng, ctx.user.diet, [...ctx.user.allergens].sort()];
  return createHash("sha256").update(JSON.stringify(agreed)).digest("hex");
}

/** Row lock on the cart, so a cart edit and an order can never interleave. */
export async function lockCart(q: Queryable, userId: string) {
  await q.query("INSERT INTO carts (user_id) VALUES ($1) ON CONFLICT DO NOTHING", [userId]);
  await q.query("SELECT 1 FROM carts WHERE user_id = $1 FOR UPDATE", [userId]);
}

async function loadDish(q: Queryable, dishId: string) {
  const [dish] = await q.query<Dish>("SELECT * FROM dishes WHERE id = $1", [dishId]);
  if (!dish) throw new AppError("DISH_NOT_FOUND", `There is no dish ${dishId}.`, {}, 404);
  const [restaurant] = await q.query<Restaurant>("SELECT * FROM restaurants WHERE id = $1", [dish.restaurant_id]);
  return { dish, restaurant };
}

export function assertOrderable(dish: Dish, r: Restaurant, ctx: Ctx) {
  const bad = violations(dish, ctx);
  if (bad.length) {
    throw new AppError("UNSAFE_DISH", `${dish.name} was not added: it is ${bad.join(" and ")}.`, {
      dish_id: dish.id, blocked_because: bad, profile: { diets: dietsOf(ctx), allergens: allergensOf(ctx) } });
  }
  if (!r.is_open) throw new AppError("RESTAURANT_CLOSED", `${r.name} is closed and cannot take orders.`, { restaurant_id: r.id });
  if (distanceKm(ctx.user, r) > MAX_DELIVERY_KM) {
    throw new AppError("OUT_OF_RANGE", `${r.name} is in ${r.city} and does not deliver to ${ctx.user.city}.`, { restaurant_id: r.id });
  }
}

export async function addToCart(ctx: Ctx, input: { dish_id: string; quantity: number; replace_cart?: boolean }) {
  const db = await getDb();
  return db.tx(async (q) => {
    await lockCart(q, ctx.user.id);
    const { dish, restaurant } = await loadDish(q, input.dish_id);
    assertOrderable(dish, restaurant, ctx);
    const [other] = await q.query<{ name: string }>(
      `SELECT r.name FROM cart_items ci JOIN dishes d ON d.id = ci.dish_id JOIN restaurants r ON r.id = d.restaurant_id
       WHERE ci.user_id = $1 AND d.restaurant_id <> $2 LIMIT 1`, [ctx.user.id, restaurant.id]);
    if (other && !input.replace_cart) {
      throw new AppError("DIFFERENT_RESTAURANT", `The cart already has food from ${other.name}. One order is one restaurant: `
        + "set replace_cart to true to start again with this dish.");
    }
    if (other) await q.query("DELETE FROM cart_items WHERE user_id = $1", [ctx.user.id]);
    const [now] = await q.query<{ quantity: number }>("SELECT quantity FROM cart_items WHERE user_id=$1 AND dish_id=$2", [ctx.user.id, dish.id]);
    if ((now?.quantity ?? 0) + input.quantity > MAX_QUANTITY) throw new AppError("QUANTITY_LIMIT", `At most ${MAX_QUANTITY} of one dish.`);
    await q.query("UPDATE carts SET restaurant_id = $2 WHERE user_id = $1", [ctx.user.id, restaurant.id]);
    await q.query(
      `INSERT INTO cart_items (user_id, dish_id, quantity) VALUES ($1,$2,$3)
       ON CONFLICT (user_id, dish_id) DO UPDATE SET quantity = cart_items.quantity + excluded.quantity`,
      [ctx.user.id, dish.id, input.quantity]);
    return readCart(ctx, q);
  });
}

export async function setQuantity(ctx: Ctx, input: { dish_id: string; quantity: number }) {
  const db = await getDb();
  return db.tx(async (q) => {
    await lockCart(q, ctx.user.id);
    const { dish, restaurant } = await loadDish(q, input.dish_id);
    if (input.quantity > 0) assertOrderable(dish, restaurant, ctx);
    const rows = input.quantity === 0
      ? await q.query("DELETE FROM cart_items WHERE user_id=$1 AND dish_id=$2 RETURNING 1", [ctx.user.id, dish.id])
      : await q.query("UPDATE cart_items SET quantity=$3 WHERE user_id=$1 AND dish_id=$2 RETURNING 1", [ctx.user.id, dish.id, input.quantity]);
    if (!rows.length) throw new AppError("NOT_IN_CART", `${dish.name} is not in the cart. Use add_to_cart.`);
    return readCart(ctx, q);
  });
}
