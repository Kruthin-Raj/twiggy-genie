import { foodWords, tokens } from "../lib/catalogue";
import { readLimits } from "../lib/safety";
import type { Suggestion, Turn } from "./types";

/**
 * Genie without a language model. It covers the common requests with plain parsing over the same MCP tools, so the
 * app keeps working when every free LLM quota is used up. It is less flexible than the model, but just as safe.
 */
/* eslint-disable @typescript-eslint/no-explicit-any */
const NUMBERS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, ek: 1, teen: 3, double: 2, dozen: 12 };
const NUM = `(\\d{1,2}|${Object.keys(NUMBERS).join("|")})`;
const toNumber = (w: string) => NUMBERS[w.toLowerCase()] ?? Number(w);
const CUISINES = ["South Indian", "North Indian", "Chinese", "Street Food", "Healthy", "Biryani", "Seafood", "Desserts"];

function parse(text: string, menuWords: Set<string>) {
  const t = text.toLowerCase();
  const limits = readLimits(text);
  const minutes = /(\d{1,3})\s*(?:min|mins|minutes)\b/.exec(t);
  const from = /\b(?:from|at)\s+([a-z0-9' ]+?)(?=\s+(?:under|with|without|no)\b|[,.!?]|$)/.exec(t)?.[1];
  // Take prices, times, allergies and the restaurant name out before looking for a quantity or a dish.
  const core = t.replace(/(?:under|below|within|less than|max|upto|up to|in)?\s*(?:rs\.?|₹)?\s*\d{2,5}\s*(?:rs|rupees|min\w*|ke andar|se kam|tak)?\b/g, (m) => (/^\s*\d{1,2}\s*$/.test(m) ? m : " "))
    .replace(/\b(?:no|without|allergic to|avoid|bina)\s+[a-z ]+?(?=,|\.|$|\bunder\b|\bbut\b)/g, " ").replace(/\b\w+[- ]free\b/g, " ")
    .replace(from ? new RegExp(`\\b(?:from|at)\\s+${from}`) : /$^/, " ");
  const qty = new RegExp(`\\b${NUM}\\b`).exec(core.replace(/\bdo\b/g, " "));
  const words = tokens(core).filter((w) => menuWords.has(w));
  if (!words.length && /\bsweet\b|\bmeetha\b|\bmithai\b/.test(t)) words.push("dessert");
  return {
    ...limits, from, words,
    maxEta: minutes ? Number(minutes[1]) : undefined,
    quantity: qty ? Math.min(20, Math.max(1, toNumber(qty[1]))) : 1,
    spicy: /\bspicy|\bteekh?a|\bhot\b|\bchatpat/.test(t) && !/\b(?:less|not|non)[ -](?:too )?spicy|kam teekh?a/.test(t),
    mild: /\bmild|\b(?:less|not|non)[ -](?:too )?spicy|\bkam teekh?a/.test(t), light: /\blight\b|\bhalka\b|\bhealthy\b/.test(t),
    cheap: /\bcheap|\bsasta/.test(t), fast: /\bfast(?:est)?\b|\bquick|\bjaldi\b/.test(t),
  };
}
type Parsed = ReturnType<typeof parse>;
export const quantityIn = (text: string) => parse(text, new Set()).quantity;

const offer = (turn: Turn, d: any, quantity: number, replace = false): Suggestion =>
  (turn.meta.suggest = { kind: "dish", dish_id: d.dish_id, quantity, replace });

/** Tries within the usual budget first. A price the user said is a hard limit, the saved budget is only a preference. */
async function find(turn: Turn, p: Parsed, extra: Record<string, unknown>) {
  const inBudget = await findWithin(turn, p, extra, p.maxTotal ?? turn.budget);
  return inBudget.options.length || p.maxTotal ? inBudget : findWithin(turn, p, extra, null);
}
async function findWithin(turn: Turn, p: Parsed, extra: Record<string, unknown>, limit: number | null) {
  const { data } = await turn.call("search_restaurants", {
    ...(limit ? { max_price: Math.floor(limit / p.quantity) } : {}), ...(p.maxEta ? { max_eta_minutes: p.maxEta } : {}),
    ...(p.spicy ? { min_spice: 3 } : {}), ...(p.mild ? { max_spice: 2 } : {}),
    ...(p.cheap ? { sort_by: "price" } : p.fast ? { sort_by: "eta" } : {}), limit: 8, ...extra });
  const options = (data.restaurants ?? []).map((r: any) => ({ ...r.matching_dishes[0], restaurant: r.name, cuisine: r.cuisine }));
  return { data, options };
}

export async function runRules(turn: Turn): Promise<void> {
  const { text, cart, call, say } = turn;
  const t = text.toLowerCase();
  const menuWords = await foodWords();
  const p = parse(text, menuWords);
  const items = cart.items;
  const cartItem = () => items.find((i) => tokens(i.name).some((w) => p.words.includes(w)));

  if (/\bcancel\b/.test(t)) {
    const { ok, data } = await call("track_order");
    if (!ok) return say("You have no order to cancel.");
    const out = await call("cancel_order", { order_id: data.order_id });
    return say(out.ok ? `Order **${data.order_id}** is cancelled.` : out.data.message);
  }
  if (/\btrack\b|\bstatus\b|where(?:'s| is) my|\bkahan\b|how long/.test(t)) {
    const { ok, data } = await call("track_order");
    return say(ok ? `Order **${data.order_id}** is ${data.status.toLowerCase().replace(/_/g, " ")}. ${data.minutes_left ? `About ${data.minutes_left} min to go.` : ""}` : data.message);
  }
  if (/\b(?:show|view|what'?s in|see)\b.*\bcart\b|\bcheck ?out\b/.test(t)) {
    if (!items.length) return say("Your cart is empty. What are you in the mood for?");
    await call("preview_order");
    return;
  }

  // "make it two", "2 kar do"
  const amount = new RegExp(`\\b(?:make (?:it|that|them)|change (?:it|that)? ?to|i want)\\s+${NUM}\\b\\s*[.!]?$|\\b${NUM} kar ?do\\b|\\b(double) it\\b`).exec(t);
  if (amount) {
    if (!items.length) return say("Happy to, but your cart is empty. Which dish would you like, and how many?");
    const target = cartItem() ?? (items.length === 1 ? items[0] : undefined);
    if (!target) return say(`Which one should I change: ${items.map((i) => i.name).join(" or ")}?`);
    const word = amount[1] ?? amount[2];
    const { ok, data } = await call("update_cart_item", { dish_id: target.dish_id, quantity: word ? toNumber(word) : target.quantity * 2 });
    return ok ? undefined : say(data.message);
  }

  const swap = /\b(?:swap|replace|change)\b(.*?)(?:\b(?:for|with|to)\b(.*))?$/.exec(t);
  if (swap && items.length) return swapDish(turn, p, swap[1], swap[2] ?? "");

  if (/\b(?:remove|delete|hata|take out)\b/.test(t) && items.length) {
    const target = cartItem() ?? (items.length === 1 ? items[0] : undefined);
    if (!target) return say(`Which one should I remove: ${items.map((i) => i.name).join(" or ")}?`);
    await call("update_cart_item", { dish_id: target.dish_id, quantity: 0 });
    return say(`Removed ${target.name}.${turn.cart.items.length ? "" : " Your cart is empty now."}`);
  }

  if (/\busual\b|\bsame as last\b|\blast time\b|\bphir se\b/.test(t)) {
    const past = usualFor(turn);
    if (!past) return say("I don't have a past order to go by yet. What would you like today?");
    const { ok, data } = await call("add_to_cart", { dish_id: past.dish_id, quantity: p.quantity });
    return say(ok ? `Your usual, ${past.name} from ${past.restaurant}.` : data.message);
  }

  if (p.from) {
    const { data, options } = await find(turn, p, { query: p.from });
    if (options.length) return pick(turn, options[0], p);
    if (data.did_you_mean?.length) {
      const [best] = data.did_you_mean;
      turn.meta.suggest = { kind: "restaurant", restaurant_id: best.restaurant_id };
      return say(`I couldn't find "${p.from.replace(/\b\w/g, (c) => c.toUpperCase())}" in ${data.city}. Did you mean **${best.name}**?`);
    }
    if (!p.words.length) return say(`${data.explanation} Which dish or cuisine would you like instead?`);
  }

  const signal = p.words.length || p.spicy || p.mild || p.light || p.cheap || p.fast || p.maxTotal || p.maxEta || p.diet || p.allergens.length;
  if (!signal) {
    if (/^\s*(?:hi|hello|hey|namaste)\b/.test(t)) return say("Hi! Tell me what you feel like eating, for example \"something spicy under ₹300\".");
    return say("Happy to help you choose. Are you in the mood for something in particular: a proper meal like biryani or curry, street food, or something sweet?");
  }

  // Adding to an open cart: look on the same restaurant's menu first, because one order is one restaurant.
  if (items.length && p.words.length) {
    const { data } = await call("get_menu", { restaurant_id: cart.restaurant!.restaurant_id, only_orderable: true });
    const same = data.dishes.filter((d: any) => p.words.every((w) => tokens(d.name).includes(w))).sort((a: any, b: any) => b.rating - a.rating)[0];
    if (same) return pick(turn, same, p);
  }

  const query = p.words.length ? { query: p.words.join(" ") } : p.light ? { cuisine: "Healthy" } : {};
  let { data, options } = await find(turn, p, query);
  if (!p.words.length && !options.length && p.light) ({ data, options } = await find(turn, { ...p, mild: true }, {}));
  if (!p.words.length) options = options.filter((o: any) => o.cuisine !== "Desserts");
  if (options.length) return pick(turn, options[0], p);

  // Nothing fits. Say why, then offer the closest thing that does.
  const why = data.explanation;
  const isCuisine = p.words.length === 1 && CUISINES.some((c) => tokens(c).includes(p.words[0]));
  for (const attempt of [...(p.words.length > 1 ? p.words.map((w) => ({ query: w })) : []), {}]) {
    const alt = (await find(turn, p, attempt)).options.filter((o: any) => isCuisine || o.cuisine !== "Desserts" || p.words.length === 0);
    if (!alt.length) continue;
    offer(turn, alt[0], p.quantity, items.length > 0);
    return say(`${why} The closest I can offer is **${alt[0].name}** from ${alt[0].restaurant} for ₹${alt[0].price}, about ${alt[0].eta_minutes} min. Would you like ${p.quantity > 1 ? `${p.quantity} of those` : "that"} instead?`);
  }
  const limits = [p.maxTotal && `₹${p.maxTotal}`, p.maxEta && `${p.maxEta} minutes`].filter(Boolean).join(" and ");
  say(`${why} ${limits ? `Nothing else that suits you fits within ${limits} either. Should I look beyond that?` : "Which other dish would you like?"}`);
}

async function pick(turn: Turn, d: any, p: Parsed) {
  const { ok, data } = await turn.call("add_to_cart", { dish_id: d.dish_id, quantity: p.quantity });
  if (ok) return turn.say(`${d.name}${d.restaurant ? ` from ${d.restaurant}` : ""} fits best: rated ${d.rating}, spice ${d.spice_level} out of 5.`);
  if (data.error === "DIFFERENT_RESTAURANT") {
    offer(turn, d, p.quantity, true);
    return turn.say(`${d.name} comes from ${d.restaurant}, but your cart has food from ${turn.cart.restaurant!.name}. Should I empty the cart and start with this?`);
  }
  turn.say(data.message);
}

async function swapDish(turn: Turn, p: Parsed, oldPart: string, newPart: string) {
  const oldWords = tokens(oldPart), wanted = tokens(newPart).filter((w) => p.words.includes(w));
  const { items, restaurant } = turn.cart;
  const old = items.find((i) => tokens(i.name).some((w) => oldWords.includes(w))) ?? (items.length === 1 ? items[0] : undefined);
  if (!old) return turn.say(`Which one should I swap: ${items.map((i) => i.name).join(" or ")}?`);
  const { data } = await turn.call("get_menu", { restaurant_id: restaurant!.restaurant_id, only_orderable: true });
  const cheaper = /cheap|sasta/.test(newPart);
  const base = (n: string) => n.replace(/\s*\(.*\)/, "");
  const options = data.dishes.filter((d: any) => base(d.name) !== base(old.name)
    && (!p.mild || d.spice_level < old.spice_level) && (!cheaper || d.price < old.unit_price) && (!p.spicy || d.spice_level > old.spice_level)
    && wanted.every((w) => tokens(d.name).includes(w))).sort((a: any, b: any) => b.rating - a.rating);
  if (!options.length) return turn.say(`${restaurant!.name} has nothing like that which suits you. Should I look at other restaurants?`);
  const added = await turn.call("add_to_cart", { dish_id: options[0].dish_id, quantity: old.quantity });
  if (!added.ok) return turn.say(added.data.message);
  await turn.call("update_cart_item", { dish_id: old.dish_id, quantity: 0 });
  turn.say(`Swapped ${old.name} (spice ${old.spice_level}) for ${options[0].name} (spice ${options[0].spice_level}).`);
}

function usualFor(turn: Turn) {
  const place = tokens(/from\s+(.+)$/i.exec(turn.text)?.[1] ?? "");
  const past = turn.usuals;
  return past.find((u) => place.length > 0 && place.every((w) => tokens(u.restaurant).includes(w))) ?? (place.length ? undefined : past[0]);
}
