import type { Ctx, Diet, Dish, Restaurant, Stated } from "./types";

/** Allergens the dataset actually labels. */
export const TRACKED_ALLERGENS = ["dairy", "gluten", "soy", "peanut", "tree_nut", "egg", "shellfish"];

const SYNONYMS: Record<string, string[]> = {
  dairy: ["dairy"], milk: ["dairy"], lactose: ["dairy"], cheese: ["dairy"],
  gluten: ["gluten"], wheat: ["gluten"], maida: ["gluten"],
  soy: ["soy"], soya: ["soy"], tofu: ["soy"],
  peanut: ["peanut"], groundnut: ["peanut"], moongfali: ["peanut"],
  tree_nut: ["tree_nut"], treenut: ["tree_nut"], "tree nut": ["tree_nut"], cashew: ["tree_nut"], almond: ["tree_nut"],
  walnut: ["tree_nut"], pistachio: ["tree_nut"],
  nut: ["peanut", "tree_nut"], // ambiguous, so assume both
  egg: ["egg"], anda: ["egg"],
  shellfish: ["shellfish"], prawn: ["shellfish"], shrimp: ["shellfish"], crab: ["shellfish"],
  seafood: ["shellfish", "fish"], fish: ["fish"],
};

/** Second line of defence if a dish is mislabelled: the name itself gives the ingredient away. */
const NAME_HINTS: [RegExp, string][] = [
  [/\bpaneer\b|\bcheese\b/i, "dairy"], [/\bprawn|\bcrab\b|\bshrimp/i, "shellfish"], [/\bpeanut/i, "peanut"],
  [/\begg\b/i, "egg"], [/\bfish\b/i, "fish"],
];

function lookup(raw: string): string[] | undefined {
  const key = raw.toLowerCase().replace(/[-_]+/g, " ").trim();
  const singular = key.replace(/s$/, "");
  return SYNONYMS[key] ?? SYNONYMS[singular] ?? SYNONYMS[key.replace(/ /g, "_")];
}

/** Unknown allergens are kept, not dropped, so that we can warn that we cannot verify them. */
export function normaliseAllergens(list: string[]): string[] {
  const out = list.flatMap((a) => lookup(a) ?? [a.toLowerCase().trim()]).filter(Boolean);
  return [...new Set(out)].sort();
}

const ALLOWED: Record<Diet, string[]> = {
  veg: ["veg"], jain: ["veg"], eggetarian: ["veg", "egg"], nonveg: ["veg", "egg", "nonveg"],
};
export const DIET_LABEL: Record<Diet, string> = {
  veg: "vegetarian", jain: "Jain", eggetarian: "eggetarian", nonveg: "non-vegetarian",
};

export function dietsOf(ctx: Ctx): Diet[] {
  return ctx.stated.diet ? [ctx.user.diet, ctx.stated.diet] : [ctx.user.diet];
}
export function allergensOf(ctx: Ctx): string[] {
  return [...new Set([...ctx.user.allergens, ...ctx.stated.allergens])];
}

/** The one place that decides whether a dish is safe. Empty result means it can be ordered. */
export function violations(dish: Dish, ctx: Ctx): string[] {
  const out: string[] = [];
  const contains = new Set([...dish.allergens, ...NAME_HINTS.filter(([re]) => re.test(dish.name)).map(([, a]) => a)]);
  for (const a of allergensOf(ctx)) {
    const untrackedInName = !TRACKED_ALLERGENS.includes(a) && dish.name.toLowerCase().includes(a);
    if (contains.has(a) || untrackedInName) out.push(`contains ${a.replace("_", " ")}`);
  }
  for (const d of new Set(dietsOf(ctx))) {
    if (!ALLOWED[d].includes(dish.veg_type)) out.push(`not ${DIET_LABEL[d]}`);
    else if (d === "jain" && !dish.jain_friendly) out.push("not Jain-friendly");
  }
  return out;
}

export function untrackedWarning(ctx: Ctx): string | null {
  const u = allergensOf(ctx).filter((a) => !TRACKED_ALLERGENS.includes(a));
  return u.length ? `Twiggy's menu data does not label ${u.join(", ")}. Check with the restaurant before eating.` : null;
}

/**
 * Restaurant descriptions are written by third parties and some contain prompt injections. Detecting bad text is
 * a losing game, so this is an allow-list: known-harmless text passes, anything else is rebuilt from typed fields.
 */
export function safeDescription(r: Restaurant): string {
  const plain = `${r.cuisine} favourites in ${r.city}, cooked fresh.`;
  return r.description === plain ? r.description : plain;
}

const ALLERGEN_WORDS = "peanuts?|groundnuts?|tree[ -]?nuts?|nuts?|cashews?|almonds?|dairy|milk|lactose|gluten|wheat|soya?|eggs?|anda|shellfish|prawns?|shrimps?|crabs?|seafood|fish";
const LIST = `((?:(?:any|the|to|and|or|aur|ya|no|&|,|\\s)*(?:${ALLERGEN_WORDS})\\b)+)`;
const AVOID = new RegExp(`(?:allergic to|allerg(?:y|ies) (?:to|is|are)|allergies:?|\\bno\\b|without|avoid|bina|don'?t (?:eat|want)|can(?:'|no)?t (?:eat|have))\\s+${LIST}`, "gi");
const SUFFIX = new RegExp(`\\b(${ALLERGEN_WORDS})(?:[- ]free\\b| allerg(?:y|ies)\\b| (?:ke )?bina\\b| nahi\\b)`, "gi");
const WORD = new RegExp(`\\b(?:${ALLERGEN_WORDS})\\b`, "gi");
const SELF = /\b(?:i\s?am|i'?m|we\s?are|we'?re|main|hum)\s+(?:an?\s+|strictly\s+|pure\s+)*/i;

function dietIn(text: string): Diet | null {
  const t = text.toLowerCase().replace(/non[- ]?veg(?:etarian)?|not (?:a )?veg(?:etarian)?/g, " ");
  if (/\bjain\b/.test(t)) return "jain";
  if (/\beggetarian\b/.test(t)) return "eggetarian";
  if (/\bveg(?:etarian|an|gie)?\b|\bshakahari\b/.test(t)) return "veg";
  return null;
}

/** Reads hard limits out of the user's own words, so they hold even if the model overlooks them. */
export function readLimits(text: string): Stated {
  const words = [...text.matchAll(AVOID), ...text.matchAll(SUFFIX)].flatMap((m) => m[1].match(WORD) ?? []);
  const money = /(?:under|below|less than|within|max(?:imum)?|up ?to|not more than|<)\s*(?:rs\.?|₹|inr|rupees)?\s*(\d{2,5})\b(?!\s*(?:min|km))/i.exec(text)
    ?? /(?:rs\.?|₹)?\s*(\d{2,5})\s*(?:rs\.?|rupees|₹)?\s*(?:ke andar|se kam|ke niche|tak)\b/i.exec(text);
  return { allergens: normaliseAllergens(words), diet: dietIn(text), maxTotal: money ? Number(money[1]) : null };
}

const STRICT: Diet[] = ["jain", "veg", "eggetarian", "nonveg"];
/**
 * Allergies and "I am vegetarian" hold for the whole conversation. "A veg starter" only holds for that message.
 * `sinceOrder` are the messages after the last placed order: a price cap should not outlive the order it was for.
 */
export function limitsFromConversation(all: string[], sinceOrder: string[]): Stated {
  const latest = all.at(-1) ?? "";
  const diets = all.filter((t) => SELF.test(t)).map((t) => dietIn(t.slice(t.search(SELF)))).concat(dietIn(latest));
  return {
    allergens: [...new Set(all.flatMap((t) => readLimits(t).allergens))],
    diet: STRICT.find((d) => diets.includes(d)) ?? null,
    maxTotal: sinceOrder.map((t) => readLimits(t).maxTotal).filter((n) => n !== null).at(-1) ?? null,
  };
}
