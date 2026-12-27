/** The dataset has no photos, so each dish is drawn from above: a vessel, the food in its real colour, and a garnish. */
type Look = [vessel: "thali" | "leaf" | "handi" | "paper" | "bowl", food: string, garnish: string, shape?: "rice" | "disc" | "pieces"];
const LOOKS: [RegExp, Look][] = [
  [/Biryani/, ["handi", "#e3a02f", "#8a3b12", "rice"]], [/Dosa/, ["leaf", "#d9943a", "#f4ead2", "disc"]], [/Idli|Vada$|Medu/, ["leaf", "#f3e6c8", "#c8571b", "pieces"]],
  [/Upma|Khichdi/, ["leaf", "#ecc766", "#4f8a3a", "rice"]], [/Lemon Rice|Jeera Rice/, ["leaf", "#f2cf4a", "#5b3a1a", "rice"]], [/Fried Rice/, ["bowl", "#d9803a", "#4f9a3a", "rice"]],
  [/Noodles/, ["bowl", "#d8a045", "#c73d22", "rice"]], [/Manchurian|Chilli Paneer|Kung Pao/, ["bowl", "#8f2f17", "#5da03e", "pieces"]],
  [/Butter|Makhani/, ["handi", "#d9612a", "#fbe9d0", "disc"]], [/Kadai|Rogan|Curry|Crab|Chettinad/, ["handi", "#a93a1a", "#4f8a3a", "pieces"]],
  [/Chole|Pav Bhaji/, ["thali", "#b5521f", "#f1cf8e", "pieces"]], [/Paratha|Roll|Fish/, ["thali", "#cf9340", "#7a4312", "disc"]], [/Thali/, ["thali", "#e0a83a", "#a93a1a", "pieces"]],
  [/Puri|Pav|Dabeli|Chaat/, ["paper", "#dca04a", "#4f9a3a", "pieces"]], [/Gulab/, ["bowl", "#7d3413", "#f3d9a4", "pieces"]], [/Rasmalai|Custard/, ["bowl", "#f7e3a6", "#6f9a3a", "pieces"]],
  [/Brownie|Chikki/, ["paper", "#6b3a1c", "#d7a45c", "pieces"]], [/Salad|Bowl/, ["bowl", "#7fb04a", "#d9542e", "pieces"]],
];
const CUISINE: Record<string, string> = { Biryani: "Biryani", "South Indian": "Dosa", "North Indian": "Butter", Chinese: "Noodles", "Street Food": "Puri", Healthy: "Salad", Seafood: "Curry", Desserts: "Gulab" };

export function Art({ name, cuisine, size = 72 }: { name?: string; cuisine?: string; size?: number }) {
  const key = name?.replace(/\s*\(.*\)/, "") ?? CUISINE[cuisine ?? ""] ?? "";
  const [vessel, food, garnish, shape = "pieces"] = LOOKS.find(([re]) => re.test(key))?.[1] ?? ["thali", "#d9943a", "#4f8a3a"] as Look;
  // Same name, same picture: positions come from the letters, not from chance.
  let seed = [...key].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);
  const rnd = () => ((seed = (seed * 1103515245 + 12345) >>> 0) % 1000) / 1000;
  const round = (n: number) => Math.round(n * 10) / 10;
  const spots = (n: number, reach: number) => Array.from({ length: n }, (_, i) => {
    const a = (i / n) * 6.283 + rnd() * 0.7, r = reach * (0.35 + rnd() * 0.6);
    return { x: round(50 + Math.cos(a) * r), y: round(50 + Math.sin(a) * r), turn: Math.round(rnd() * 180) };
  });
  return <svg className="art" viewBox="0 0 100 100" width={size} height={size} aria-hidden="true">
    {vessel === "leaf" ? <><ellipse cx="50" cy="50" rx="48" ry="40" fill="#3f8f45" /><path d="M4 50H96" stroke="#2f7337" strokeWidth="2" /></>
      : vessel === "paper" ? <><rect x="8" y="8" width="84" height="84" rx="8" fill="#f4e7d0" transform="rotate(7 50 50)" /><rect x="13" y="13" width="74" height="74" rx="6" fill="#fbf4e6" transform="rotate(-4 50 50)" /></>
        : <><circle cx="50" cy="50" r="47" fill={{ thali: "#c9ced6", handi: "#8c3f22", bowl: "#20354f" }[vessel]} /><circle cx="50" cy="50" r="40" fill={{ thali: "#e6e9ee", handi: "#6d2d17", bowl: "#f6f1e8" }[vessel]} /></>}
    <circle cx="50" cy="50" r={shape === "disc" ? 31 : 33} fill={food} />
    {shape === "rice" && spots(34, 32).map((s, i) => <rect key={i} x={s.x - 4} y={s.y - 1} width="8" height="2.4" rx="1.2" fill={i % 4 ? "#fff6dc" : garnish} opacity=".85" transform={`rotate(${s.turn} ${s.x} ${s.y})`} />)}
    {shape === "disc" && <><circle cx="50" cy="50" r="22" fill="none" stroke={garnish} strokeWidth="2.5" opacity=".55" /><circle cx="50" cy="50" r="12" fill="none" stroke={garnish} strokeWidth="2.5" opacity=".55" /></>}
    {shape === "pieces" && spots(7, 26).map((s, i) => <circle key={i} cx={s.x} cy={s.y} r="7.5" fill="#fff" opacity=".22" />)}
    {spots(shape === "rice" ? 5 : 7, 24).map((s, i) => <ellipse key={`g${i}`} cx={s.x} cy={s.y} rx="4.4" ry="2.4" fill={garnish} transform={`rotate(${s.turn} ${s.x} ${s.y})`} />)}
  </svg>;
}
