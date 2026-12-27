import { runForUser } from "../../../lib/commerce";
import { route } from "../../../lib/http";

const TEXT = new Set(["query", "cuisine", "sort_by"]);

/** GET /api/restaurants?query=dosa&max_price=300&veg_only=true&max_eta_minutes=30&min_rating=4&sort_by=price */
export const GET = route(async (req) => {
  const args = Object.fromEntries([...new URL(req.url).searchParams].map(([k, v]) =>
    [k, TEXT.has(k) ? v : v === "true" ? true : v === "false" ? false : Number(v)]));
  return runForUser(req, "search_restaurants", args);
});
