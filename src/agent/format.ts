import type { Preview, ToolResult } from "./types";

/* eslint-disable @typescript-eslint/no-explicit-any */
const dishLine = (d: any) =>
  `${d.dish_id} ${d.name} ₹${d.price} ${d.veg_type}${d.jain_friendly ? " jain-ok" : ""} spice${d.spice_level} ${d.rating}★ ${d.eta_minutes}min`
  + (d.allergens.length ? ` has:${d.allergens.join("/")}` : "");

/** Short text for the model: about a fifth of the JSON tokens, and no free text written by restaurants. */
export function compact(tool: string, { ok, data }: ToolResult): string {
  if (!ok) return JSON.stringify(data);
  switch (tool) {
    case "search_restaurants":
      return data.total_matching_dishes
        ? `${data.total_matching_dishes} dishes match in ${data.city}.\n` + data.restaurants.map((r: any) =>
          `${r.restaurant_id} ${r.name} (${r.cuisine}, ${r.rating}★)\n` + r.matching_dishes.map((d: any) => `  ${dishLine(d)}`).join("\n")).join("\n")
        : `${data.explanation}` + (data.did_you_mean.length ? ` Similar names: ${data.did_you_mean.map((r: any) => `${r.name} (${r.restaurant_id})`).join(", ")}` : " Do not try other words for the same thing. Search once more without a query, then offer the best dish you find, or say that nothing fits.");
    case "get_menu":
      return `${data.restaurant.name}, ${data.restaurant.is_open ? "open" : "CLOSED"}. Dishes this user can have:\n`
        + (data.dishes.filter((d: any) => d.can_order).map(dishLine).join("\n") || "none");
    case "preview_order": return `Preview shown to the user. Total ₹${data.total}, ${data.eta_minutes} min.`;
    case "track_order": case "cancel_order":
      return `Order ${data.order_id}: ${data.status}, ${data.items.map((i: any) => `${i.quantity}x ${i.name}`).join(", ")}, ₹${data.total}, ${data.minutes_left ?? 0} min left`;
    default: return cartText(data);
  }
}
export function cartText(cart: any): string {
  if (!cart.items.length) return "Cart is empty.";
  return `Cart from ${cart.restaurant.name}: ${cart.items.map((i: any) => `${i.quantity}x ${i.name} (${i.dish_id}, ₹${i.unit_price}, spice${i.spice_level})`).join("; ")}. Total ₹${cart.total}.`;
}

/** One line for the visible tool trace. */
export function summarise(tool: string, { ok, data }: ToolResult): string {
  if (!ok) return data.message ?? "Failed";
  switch (tool) {
    case "search_restaurants": return data.total_matching_dishes ? `${data.total_matching_dishes} safe matches in ${data.city}` : data.explanation;
    case "get_menu": return `${data.restaurant.name}: ${data.dishes.filter((d: any) => d.can_order).length} of ${data.dishes.length} dishes suit you`;
    case "preview_order": return `₹${data.total}, arrives in about ${data.eta_minutes} min`;
    case "place_order": case "track_order": case "cancel_order": return `${data.order_id}: ${data.status.toLowerCase().replace(/_/g, " ")}`;
    default: return data.items.length ? `${data.items.length} item${data.items.length > 1 ? "s" : ""}, ₹${data.total}` : "Cart is empty";
  }
}

export function previewText(p: Preview): string {
  return [
    `Here's your order from **${p.cart.restaurant!.name}**:`,
    ...p.cart.items.map((i) => `- ${i.quantity} × ${i.name}, ₹${i.line_total}`),
    `Total **₹${p.total}**, about **${p.eta_minutes} min** to ${p.delivery_address}.`,
    ...(p.limit_reasons.length ? [`Heads-up: this is ${p.limit_reasons.join(" and ")}, so I'll check with you twice.`] : []),
    ...(p.warning ? [p.warning] : []),
    "Reply **yes** to order, or tell me what to change.",
  ].join("\n");
}
