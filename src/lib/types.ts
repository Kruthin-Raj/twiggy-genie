export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";
export type VegType = "veg" | "egg" | "nonveg";

export interface Restaurant {
  id: string; name: string; city: string; cuisine: string; description: string;
  lat: number; lng: number; rating: number; open_hours: string; is_open: boolean; price_band: number;
}
export interface Dish {
  id: string; restaurant_id: string; name: string; veg_type: VegType; jain_friendly: boolean;
  spice_level: number; allergens: string[]; price: number; prep_minutes: number; rating: number;
}
export interface User {
  id: string; email: string | null; name: string; diet: Diet; allergens: string[];
  city: string; address: string; lat: number; lng: number; budget: number; is_eval: boolean;
}
/** Limits the user stated in conversation. They can only tighten the saved profile, never loosen it. */
export interface Stated { allergens: string[]; diet: Diet | null; maxTotal: number | null }
export interface Ctx { user: User; stated: Stated }
export const NOTHING_STATED: Stated = { allergens: [], diet: null, maxTotal: null };
