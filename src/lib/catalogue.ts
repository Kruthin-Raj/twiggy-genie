import { getDb } from "./db";
import { AppError } from "./errors";
import { distanceKm, MAX_DELIVERY_KM, travelMinutes } from "./geo";
import { allergensOf, safeDescription, violations } from "./safety";
import type { Ctx, Dish, Restaurant } from "./types";

interface Catalogue { restaurants: Restaurant[]; dishes: Dish[]; byId: Map<string, Restaurant> }
let cache: { at: number; value: Promise<Catalogue> } | undefined;

/** 3,120 rows that rarely change: cached for ten minutes. Ordering re-reads live rows, so stale data cannot slip through. */
function catalogue(): Promise<Catalogue> {
  if (!cache || Date.now() - cache.at > 600_000) {
    const value = loadCatalogue();
    cache = { at: Date.now(), value };
    value.catch(() => { cache = undefined; }); // do not remember a failure
  }
  return cache.value;
}
async function loadCatalogue(): Promise<Catalogue> {
  const db = await getDb();
  const [restaurants, dishes] = await Promise.all([
    db.query<Restaurant>("SELECT * FROM restaurants ORDER BY id"), db.query<Dish>("SELECT * FROM dishes ORDER BY id")]);
  return { restaurants, dishes, byId: new Map(restaurants.map((r) => [r.id, r])) };
}

export interface SearchInput {
  query?: string; cuisine?: string; veg_only?: boolean; max_price?: number; min_rating?: number;
  max_eta_minutes?: number; min_spice?: number; max_spice?: number; include_closed?: boolean;
  sort_by?: "rating" | "price" | "eta"; limit?: number;
}

const STOP = new Set(("a an the some any something anything food foods dish dishes meal meals dinner lunch breakfast snack me my i want "
  + "order get please for from with and or of in to near best good nice veg vegetarian nonveg jain spicy light restaurant restaurants").split(" "));
export function tokens(text: string): string[] {
  return text.toLowerCase().replace(/'s\b/g, "").replace(/[^a-z0-9 ]+/g, " ").split(/\s+/)
    .filter((w) => w && !STOP.has(w)).map((w) => (w.length > 3 ? w.replace(/s$/, "") : w));
}
const hasAll = (hay: string, words: string[]) => {
  const have = hay.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/);
  return words.every((w) => have.some((h) => h === w || (w.length > 3 && h.startsWith(w))));
};

export function dishView(d: Dish, ctx: Ctx, travel: number) {
  const blocked = violations(d, ctx);
  return {
    dish_id: d.id, name: d.name, price: d.price, veg_type: d.veg_type, jain_friendly: d.jain_friendly,
    spice_level: d.spice_level, allergens: d.allergens, rating: d.rating, prep_minutes: d.prep_minutes,
    eta_minutes: d.prep_minutes + travel, can_order: blocked.length === 0, blocked_because: blocked,
  };
}
function restaurantView(r: Restaurant, ctx: Ctx) {
  const km = distanceKm(ctx.user, r);
  return {
    restaurant_id: r.id, name: r.name, city: r.city, cuisine: r.cuisine, description: safeDescription(r),
    rating: r.rating, price_band: r.price_band, open_hours: r.open_hours, is_open: r.is_open,
    distance_km: Math.round(km * 10) / 10, travel_minutes: travelMinutes(km), delivers_to_you: km <= MAX_DELIVERY_KM,
  };
}

export async function search(input: SearchInput, ctx: Ctx) {
  const { restaurants, dishes, byId } = await catalogue();
  const travel = new Map(restaurants.map((r) => [r.id, travelMinutes(distanceKm(ctx.user, r))]));
  const words = tokens(input.query ?? "");
  const cuisine = input.cuisine ? tokens(input.cuisine) : [];
  const local = dishes.filter((d) => byId.get(d.restaurant_id)!.city === ctx.user.city);

  // Dish and cuisine words win over restaurant names: "dosa" means the food, not the dessert shop "Dosa Junction 7".
  let named = words.length ? local.filter((d) => hasAll(`${d.name} ${byId.get(d.restaurant_id)!.cuisine}`, words)) : local;
  if (words.length && !named.length) named = local.filter((d) => hasAll(byId.get(d.restaurant_id)!.name, words));
  if (cuisine.length) named = named.filter((d) => hasAll(byId.get(d.restaurant_id)!.cuisine, cuisine));

  const filters: [string, (d: Dish) => boolean][] = [
    ["closed right now", (d) => !!input.include_closed || byId.get(d.restaurant_id)!.is_open],
    ["not suitable for your diet or allergies", (d) => violations(d, ctx).length === 0],
    ["not vegetarian", (d) => !input.veg_only || d.veg_type === "veg"],
    ["outside the spice range", (d) => d.spice_level >= (input.min_spice ?? 0) && d.spice_level <= (input.max_spice ?? 5)],
    ["above the price limit", (d) => d.price <= (input.max_price ?? Infinity)],
    ["below the rating", (d) => byId.get(d.restaurant_id)!.rating >= (input.min_rating ?? 0)],
    ["too slow to arrive", (d) => d.prep_minutes + travel.get(d.restaurant_id)! <= (input.max_eta_minutes ?? Infinity)],
  ];
  const removed: string[] = [];
  let left = named;
  for (const [label, keep] of filters) {
    const next = left.filter(keep);
    if (next.length < left.length) removed.push(`${left.length - next.length} ${label}`);
    left = next;
  }

  const eta = (d: Dish) => d.prep_minutes + travel.get(d.restaurant_id)!;
  const rank: Record<string, (a: Dish, b: Dish) => number> = {
    rating: (a, b) => b.rating - a.rating || a.price - b.price,
    price: (a, b) => a.price - b.price || b.rating - a.rating,
    eta: (a, b) => eta(a) - eta(b) || b.rating - a.rating,
  };
  left = [...left].sort(rank[input.sort_by ?? "rating"]);
  const groups = new Map<string, Dish[]>();
  for (const d of left) groups.set(d.restaurant_id, [...(groups.get(d.restaurant_id) ?? []), d]);

  const results = [...groups].slice(0, input.limit ?? 5).map(([id, ds]) => ({
    ...restaurantView(byId.get(id)!, ctx),
    matching_dishes: ds.slice(0, 3).map((d) => dishView(d, ctx, travel.get(id)!)), matching_dish_count: ds.length,
  }));

  let explanation: string | null = null;
  let did_you_mean: { restaurant_id: string; name: string }[] = [];
  if (!left.length) {
    if (named.length) explanation = `I found ${named.length} matching dishes in ${ctx.user.city}, but none that work: ${removed.join(", ")}.`;
    else {
      const similar = restaurants
        .filter((r) => r.city === ctx.user.city && r.is_open)
        .map((r) => ({ r, hits: tokens(r.name).filter((w) => words.includes(w)).reduce((n, w) => n + (/\d/.test(w) ? 3 : 1), 0) }))
        .filter((x) => x.hits > 0).sort((a, b) => b.hits - a.hits);
      // Only the closest: a weaker match beside it just invites a wrong guess.
      did_you_mean = similar.filter((x) => x.hits === similar[0].hits).slice(0, 3).map(({ r }) => ({ restaurant_id: r.id, name: r.name }));
      explanation = `Nothing in ${ctx.user.city} matches "${[input.query, input.cuisine].filter(Boolean).join(" ")}".`
        + (did_you_mean.length ? "" : ` Cuisines here: ${[...new Set(restaurants.filter((r) => r.city === ctx.user.city).map((r) => r.cuisine))].join(", ")}.`);
    }
  }
  return {
    city: ctx.user.city, total_matching_dishes: left.length, restaurants: results, explanation, did_you_mean,
    applied: { diet: ctx.stated.diet ?? ctx.user.diet, excluded_allergens: allergensOf(ctx) },
  };
}

export async function menu(restaurantId: string, ctx: Ctx, onlyOrderable = false) {
  const { byId, dishes } = await catalogue();
  const r = byId.get(restaurantId);
  if (!r) throw new AppError("RESTAURANT_NOT_FOUND", `There is no restaurant ${restaurantId}.`, {}, 404);
  const view = restaurantView(r, ctx);
  const items = dishes.filter((d) => d.restaurant_id === r.id).map((d) => dishView(d, ctx, view.travel_minutes));
  return { restaurant: view, dishes: onlyOrderable ? items.filter((d) => d.can_order) : items };
}

/** Every food word on the menus, used to tell "paneer biryani" from small talk. */
export async function foodWords(): Promise<Set<string>> {
  const { dishes, restaurants } = await catalogue();
  const drop = new Set(["combo", "large", "regular", "special", "coastal", "masala"]);
  return new Set([...dishes.flatMap((d) => tokens(d.name)), ...restaurants.flatMap((r) => tokens(r.cuisine))].filter((w) => !drop.has(w)));
}
