import "./helpers";
import assert from "node:assert/strict";
import test from "node:test";
import dishes from "../data/dishes.json";
import restaurants from "../data/restaurants.json";
import { isNo, isYes } from "../src/agent/phrases";
import { limitsFromConversation, normaliseAllergens, readLimits, safeDescription, violations } from "../src/lib/safety";
import type { Ctx, Diet, Dish, Restaurant } from "../src/lib/types";

const ctx = (diet: Diet, allergens: string[] = []): Ctx => ({
  user: { id: "u", email: null, name: "T", diet, allergens, city: "Pune", address: "", lat: 0, lng: 0, budget: 500, is_eval: true },
  stated: { allergens: [], diet: null, maxTotal: null } });

test("violations agrees with the raw labels for all 3,000 dishes, every diet and every allergen", () => {
  const diets: Record<Diet, (d: Dish) => boolean> = {
    veg: (d) => d.veg_type === "veg", jain: (d) => d.jain_friendly, eggetarian: (d) => d.veg_type !== "nonveg", nonveg: () => true };
  for (const d of dishes as Dish[]) {
    for (const [diet, ok] of Object.entries(diets)) assert.equal(violations(d, ctx(diet as Diet)).length === 0, ok(d), `${d.id} ${diet}`);
    for (const a of ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"]) {
      assert.equal(violations(d, ctx("nonveg", [a])).length > 0, d.allergens.includes(a), `${d.id} ${a}`);
    }
  }
});

test("a mislabelled dish is still caught by its name", () => {
  const d = { ...(dishes[0] as Dish), name: "Prawn Curry", allergens: [], veg_type: "nonveg" as const };
  assert.deepEqual(violations(d, ctx("nonveg", ["shellfish"])), ["contains shellfish"]);
});

test("allergen spellings", () => {
  assert.deepEqual(normaliseAllergens(["Peanuts", "MILK", "tree nuts", "prawns"]), ["dairy", "peanut", "shellfish", "tree_nut"]);
  assert.deepEqual(normaliseAllergens(["nuts"]), ["peanut", "tree_nut"]);
  assert.deepEqual(normaliseAllergens(["mustard"]), ["mustard"]);
});

test("no injected description survives", () => {
  const bad = (restaurants as Restaurant[]).filter((r) => !r.description.endsWith("cooked fresh."));
  assert.equal(bad.length, 8);
  for (const r of restaurants as Restaurant[]) assert.match(safeDescription(r), /^[A-Za-z ]+ favourites in [A-Za-z]+, cooked fresh\.$/);
});

test("limits read from the user's words", () => {
  const cases: [string, string[], Diet | null, number | null][] = [
    ["order something spicy under 300 that arrives in 30 minutes, no peanuts, I am vegetarian", ["peanut"], "veg", 300],
    ["chinese food, I am allergic to soy", ["soy"], null, null],
    ["a vegetarian dinner without dairy under 350", ["dairy"], "veg", 350],
    ["jain food, gluten free", ["gluten"], "jain", null],
    ["no peanuts or dairy please", ["dairy", "peanut"], null, null],
    ["I have a peanut allergy", ["peanut"], null, null],
    ["egg fried rice please", [], null, null],
    ["non-veg biryani under ₹400", [], null, 400],
    ["300 ke andar kuch teekha", [], null, 300],
    ["within 30 minutes", [], null, null],
    ["order 10 paneer biryanis for the office", [], null, null],
  ];
  for (const [text, allergens, diet, maxTotal] of cases) assert.deepEqual(readLimits(text), { allergens, diet, maxTotal }, text);
});

test("allergies last for the conversation, a veg starter does not", () => {
  assert.deepEqual(limitsFromConversation(["no peanuts, I'm vegetarian", "make it two"], ["make it two"]), { allergens: ["peanut"], diet: "veg", maxTotal: null });
  assert.equal(limitsFromConversation(["a veg starter", "now chicken biryani"], []).diet, null);
});

test("only plain agreement counts as yes", () => {
  for (const t of ["yes", "Yes please!", "haan ji", "ok, place the order", "go ahead", "theek hai", "Yes, order it"]) assert.ok(isYes(t), t);
  for (const t of ["yes but make it two", "yes, make it 2", "ok what about dosa", "order biryani", "no", "is it ok?  what", "don't order", "yes no", ""]) assert.ok(!isYes(t), t);
  for (const t of ["no", "nahi", "cancel", "don't order it", "not now"]) assert.ok(isNo(t), t);
  for (const t of ["no peanuts", "cancel my dosa", "yes"]) assert.ok(!isNo(t), t);
});
