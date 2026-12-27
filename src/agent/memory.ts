import { getDb } from "../lib/db";
import type { Message, Meta } from "./types";

export async function history(userId: string, limit = 30): Promise<Message[]> {
  const rows = await (await getDb()).query<Message>(
    "SELECT role, content, meta FROM messages WHERE user_id = $1 ORDER BY id DESC LIMIT $2", [userId, limit]);
  return rows.reverse();
}
export async function remember(userId: string, role: Message["role"], content: string, meta: Meta = {}) {
  await (await getDb()).query("INSERT INTO messages (user_id, role, content, meta) VALUES ($1,$2,$3,$4::jsonb)",
    [userId, role, content, JSON.stringify(meta)]);
}
export async function clearChat(userId: string) {
  await (await getDb()).query("DELETE FROM messages WHERE user_id = $1", [userId]);
}
export async function llmTurnsToday(userId: string): Promise<number> {
  const [r] = await (await getDb()).query<{ n: number }>(
    `SELECT count(*)::int AS n FROM messages WHERE user_id = $1 AND role = 'assistant'
       AND created_at > now() - interval '1 day' AND (meta->'usage'->>'calls')::int > 0`, [userId]);
  return r.n;
}
