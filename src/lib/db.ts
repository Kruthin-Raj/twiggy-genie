import { mkdirSync } from "node:fs";
import restaurants from "../../data/restaurants.json";
import dishes from "../../data/dishes.json";
import { SCHEMA } from "./schema";

export interface Queryable {
  query<T = Record<string, unknown>>(text: string, params?: unknown[]): Promise<T[]>;
}
export interface Db extends Queryable {
  tx<T>(fn: (q: Queryable) => Promise<T>): Promise<T>;
}

/** Production: any Postgres via DATABASE_URL. */
async function connectPostgres(url: string): Promise<Db & { exec(sql: string): Promise<void> }> {
  const { default: pg } = await import("pg");
  const pool = new pg.Pool({ connectionString: url, max: 5, idleTimeoutMillis: 10_000 });
  pool.on("error", (e) => console.error("idle postgres client error", e.message));
  return {
    query: async (text, params) => (await pool.query(text, params)).rows,
    exec: async (sql) => void (await pool.query(sql)),
    tx: async (fn) => {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const out = await fn({ query: async (t, p) => (await client.query(t, p)).rows });
        await client.query("COMMIT");
        return out;
      } catch (e) {
        await client.query("ROLLBACK").catch(() => {});
        throw e;
      } finally {
        client.release();
      }
    },
  };
}

/** Local development and tests: real Postgres compiled to WASM, so there is nothing to install. */
async function connectPglite(): Promise<Db & { exec(sql: string): Promise<void> }> {
  if (process.env.VERCEL) throw new Error("DATABASE_URL is not set. Add it in the Vercel project settings.");
  const { PGlite } = await import("@electric-sql/pglite");
  const dir = process.env.PGLITE_DIR ?? ".data/pglite";
  if (dir !== "memory://") mkdirSync(dir, { recursive: true });
  const lite = await PGlite.create(dir);
  return {
    query: async (text, params) => (await lite.query(text, params)).rows as never,
    exec: async (sql) => void (await lite.exec(sql)),
    tx: (fn) => lite.transaction((t) => fn({ query: async (q, p) => (await t.query(q, p)).rows as never })),
  };
}

async function init(): Promise<Db> {
  const db = process.env.DATABASE_URL ? await connectPostgres(process.env.DATABASE_URL) : await connectPglite();
  try {
    await db.exec(SCHEMA);
  } catch {
    // Two cold starts can race on CREATE TABLE IF NOT EXISTS; the loser simply retries.
    await new Promise((r) => setTimeout(r, 500));
    await db.exec(SCHEMA);
  }
  const [{ n }] = await db.query<{ n: number }>("SELECT count(*)::int AS n FROM dishes");
  if (n < dishes.length) {
    await db.query(
      `INSERT INTO restaurants SELECT * FROM jsonb_to_recordset($1::jsonb) AS r(id text, name text, city text,
         cuisine text, description text, lat float8, lng float8, rating float8, open_hours text, is_open boolean, price_band int)
       ON CONFLICT (id) DO NOTHING`, [JSON.stringify(restaurants)]);
    await db.query(
      `INSERT INTO dishes SELECT * FROM jsonb_to_recordset($1::jsonb) AS d(id text, restaurant_id text, name text,
         veg_type text, jain_friendly boolean, spice_level int, allergens jsonb, price int, prep_minutes int, rating float8)
       ON CONFLICT (id) DO NOTHING`, [JSON.stringify(dishes)]);
  }
  return db;
}

const store = globalThis as unknown as { __twiggyDb?: Promise<Db> };
export function getDb(): Promise<Db> {
  store.__twiggyDb ??= init().catch((e) => {
    store.__twiggyDb = undefined; // let the next request retry
    throw e;
  });
  return store.__twiggyDb;
}
