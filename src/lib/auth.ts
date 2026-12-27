import { createHash, randomBytes, randomUUID, scrypt, timingSafeEqual } from "node:crypto";
import { promisify } from "node:util";
import { z } from "zod";
import { getDb } from "./db";
import { AppError } from "./errors";
import { CITIES, distanceKm, resolveCity } from "./geo";
import { normaliseAllergens } from "./safety";
import type { User } from "./types";

const derive = promisify(scrypt) as (pw: string, salt: string, len: number) => Promise<Buffer>;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
const USER_COLS = "id, email, name, diet, allergens, city, address, lat, lng, budget, is_eval";

export const ProfileInput = z.object({
  name: z.string().trim().min(1).max(60).default("Guest"),
  diet: z.enum(["veg", "jain", "eggetarian", "nonveg"]).default("nonveg"),
  allergens: z.array(z.string().trim().max(30)).max(20).default([]).transform(normaliseAllergens),
  city: z.string().default("Bengaluru").transform((c, ctx) => {
    const city = resolveCity(c);
    if (!city) ctx.addIssue({ code: "custom", message: `Twiggy delivers in ${Object.keys(CITIES).join(", ")}.` });
    return city ?? c;
  }),
  address: z.string().trim().max(200).optional(),
  lat: z.number().optional(),
  lng: z.number().optional(),
  budget: z.number().int().min(50).max(100_000).default(500),
});
type Profile = z.output<typeof ProfileInput>;
export const Credentials = z.object({
  email: z.email().max(200).transform((e) => e.toLowerCase()),
  password: z.string().min(8, "Password needs at least 8 characters.").max(200),
});

/** Uses the shared location if it is really in the city, otherwise the city centre. */
function place(p: Profile) {
  const centre = CITIES[p.city];
  const here = p.lat !== undefined && p.lng !== undefined ? { lat: p.lat, lng: p.lng } : centre;
  const at = distanceKm(here, centre) <= 40 ? here : centre;
  return { ...at, address: p.address || `City centre, ${p.city}` };
}

async function hashPassword(pw: string) {
  const salt = randomBytes(16).toString("hex");
  return `${salt}:${(await derive(pw, salt, 64)).toString("hex")}`;
}

async function insertUser(p: Profile, extra: { email?: string; hash?: string; isEval?: boolean }): Promise<User> {
  const db = await getDb();
  const at = place(p);
  const rows = await db.query<User>(
    `INSERT INTO users (id, email, password_hash, name, diet, allergens, city, address, lat, lng, budget, is_eval)
     VALUES ($1,$2,$3,$4,$5,$6::jsonb,$7,$8,$9,$10,$11,$12) ON CONFLICT (email) DO NOTHING RETURNING ${USER_COLS}`,
    [randomUUID(), extra.email ?? null, extra.hash ?? null, p.name, p.diet, JSON.stringify(p.allergens), p.city,
      at.address, at.lat, at.lng, p.budget, extra.isEval ?? false]);
  if (!rows[0]) throw new AppError("EMAIL_TAKEN", "That email already has an account. Log in instead.", {}, 409);
  return rows[0];
}

export async function signUp(cred: z.output<typeof Credentials>, profile: Profile): Promise<User> {
  return insertUser(profile, { email: cred.email, hash: await hashPassword(cred.password) });
}

export async function logIn(email: string, password: string): Promise<User> {
  const db = await getDb();
  const [row] = await db.query<User & { password_hash: string; locked: boolean }>(
    `SELECT ${USER_COLS}, password_hash, coalesce(locked_until > now(), false) AS locked FROM users WHERE email = $1`,
    [email.toLowerCase()]);
  if (row?.locked) throw new AppError("LOCKED", "Too many attempts. Try again in 15 minutes.", {}, 429);
  // Hash even when the user is unknown, so response time does not reveal which emails exist.
  const [salt, hash] = (row?.password_hash ?? `${"0".repeat(32)}:${"0".repeat(128)}`).split(":");
  const ok = timingSafeEqual(await derive(password, salt, 64), Buffer.from(hash, "hex"));
  if (!row || !ok) {
    if (row) await db.query(
      `UPDATE users SET failed_logins = failed_logins + 1,
         locked_until = CASE WHEN failed_logins >= 7 THEN now() + interval '15 minutes' END WHERE id = $1`, [row.id]);
    throw new AppError("BAD_CREDENTIALS", "Email or password is wrong.", {}, 401);
  }
  await db.query("UPDATE users SET failed_logins = 0, locked_until = NULL WHERE id = $1", [row.id]);
  return getUser(row.id);
}

export async function getUser(id: string): Promise<User> {
  const [u] = await (await getDb()).query<User>(`SELECT ${USER_COLS} FROM users WHERE id = $1`, [id]);
  if (!u) throw new AppError("NOT_FOUND", "User not found.", {}, 404);
  return u;
}

export async function updateProfile(id: string, p: Profile): Promise<User> {
  const at = place(p);
  await (await getDb()).query(
    `UPDATE users SET name=$2, diet=$3, allergens=$4::jsonb, city=$5, address=$6, lat=$7, lng=$8, budget=$9 WHERE id=$1`,
    [id, p.name, p.diet, JSON.stringify(p.allergens), p.city, at.address, at.lat, at.lng, p.budget]);
  return getUser(id);
}

export async function createEvalUser(p: Profile): Promise<User> {
  const db = await getDb();
  await db.query("DELETE FROM users WHERE is_eval AND created_at < now() - interval '7 days'");
  return insertUser(p, { isEval: true });
}

/** Only the hash is stored, so a leaked database does not leak usable tokens. */
export async function issueToken(userId: string, kind: "session" | "mcp"): Promise<string> {
  const token = `${kind === "mcp" ? "twg_mcp_" : "twg_ses_"}${randomBytes(32).toString("base64url")}`;
  const db = await getDb();
  await db.query("DELETE FROM tokens WHERE user_id = $1 AND expires_at < now()", [userId]);
  await db.query(
    `INSERT INTO tokens (token_hash, user_id, kind, expires_at) VALUES ($1,$2,$3, now() + interval '60 days')`,
    [sha(token), userId, kind]);
  return token;
}

export async function userForToken(token: string | null | undefined): Promise<User | null> {
  if (!token) return null;
  const [u] = await (await getDb()).query<User>(
    `SELECT ${USER_COLS} FROM users WHERE id = (SELECT user_id FROM tokens WHERE token_hash = $1 AND expires_at > now())`,
    [sha(token)]);
  return u ?? null;
}

export async function revokeToken(token: string) {
  await (await getDb()).query("DELETE FROM tokens WHERE token_hash = $1", [sha(token)]);
}
/** One MCP token per user: creating a new one replaces the old one. */
export async function revokeMcpTokens(userId: string) {
  await (await getDb()).query("DELETE FROM tokens WHERE user_id = $1 AND kind = 'mcp'", [userId]);
}
