import type { Usage } from "./types";

interface ToolCall { id: string; type: "function"; function: { name: string; arguments: string }; extra_content?: unknown }
export interface ChatMessage { role: "system" | "user" | "assistant" | "tool"; content: string | null; tool_calls?: ToolCall[]; tool_call_id?: string }
export interface ToolSpec { type: "function"; function: { name: string; description?: string; parameters: unknown } }
interface Provider { name: string; url: string; key: string; model: string }

/** Tried in order. All three have a free tier and speak the OpenAI chat format, so one small client covers them. */
export function providers(): Provider[] {
  const e = process.env;
  return [
    { name: "custom", url: e.LLM_BASE_URL ?? "", key: e.LLM_API_KEY ?? "none", model: e.LLM_MODEL ?? "" },
    // Free limits are counted per model, so a second Gemini model is a useful first fallback.
    ...(e.GEMINI_MODEL || "gemini-flash-lite-latest,gemini-3.1-flash-lite").split(",").map((model) => (
      { name: "gemini", url: "https://generativelanguage.googleapis.com/v1beta/openai", key: e.GEMINI_API_KEY ?? "", model: model.trim() })),
    { name: "groq", url: "https://api.groq.com/openai/v1", key: e.GROQ_API_KEY ?? "", model: e.GROQ_MODEL || "openai/gpt-oss-120b" },
    { name: "openrouter", url: "https://openrouter.ai/api/v1", key: e.OPENROUTER_API_KEY ?? "", model: e.OPENROUTER_MODEL || "openrouter/free" },
  ].filter((p) => p.url && p.key);
}

/** Some providers reject JSON Schema keywords they do not know. The MCP server still enforces all of them. */
export function plainSchema(s: unknown): unknown {
  if (Array.isArray(s)) return s.map(plainSchema);
  if (!s || typeof s !== "object") return s;
  const drop = new Set(["$schema", "additionalProperties", "exclusiveMinimum", "exclusiveMaximum", "pattern", "default", "minimum", "maximum", "minLength", "maxLength"]);
  return Object.fromEntries(Object.entries(s).filter(([k]) => !drop.has(k)).map(([k, v]) => [k, plainSchema(v)]));
}

async function streamOne(p: Provider, messages: ChatMessage[], tools: ToolSpec[], usage: Usage, onText: (d: string) => void): Promise<ChatMessage> {
  // extra_content holds Gemini's thought signatures; other providers reject unknown fields.
  const clean = p.name === "gemini" ? messages
    : messages.map((m) => m.tool_calls ? { ...m, tool_calls: m.tool_calls.map(({ extra_content: _, ...c }) => c) } : m);
  const res = await fetch(`${p.url}/chat/completions`, {
    method: "POST", signal: AbortSignal.timeout(12_000),
    headers: { Authorization: `Bearer ${p.key}`, "Content-Type": "application/json" },
    body: JSON.stringify({ model: p.model, messages: clean, tools, temperature: 0.2, stream: true, stream_options: { include_usage: true } }),
  });
  usage.calls++;
  if (!res.ok || !res.body) {
    const body = await res.text();
    throw new Error(`${p.name} ${p.model} ${res.status}: ${/"quotaId":\s*"([^"]+)"/.exec(body)?.[1] ?? body.replace(/\s+/g, " ").slice(0, 200)}`);
  }

  let content = "", buffer = "";
  const calls: ToolCall[] = [];
  let counted: { prompt_tokens?: number; completion_tokens?: number } | undefined;
  const decoder = new TextDecoder();
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    buffer += decoder.decode(chunk, { stream: true });
    const lines = buffer.split("\n");
    buffer = lines.pop()!;
    for (const line of lines) {
      const data = line.replace(/^data:\s*/, "").trim();
      if (!line.startsWith("data:") || data === "[DONE]") continue;
      const part = JSON.parse(data);
      if (part.error) throw new Error(`${p.name}: ${part.error.message ?? "stream error"}`);
      counted = part.usage ?? counted;
      const delta = part.choices?.[0]?.delta;
      if (delta?.content) { content += delta.content; onText(delta.content); }
      for (const t of delta?.tool_calls ?? []) {
        // Gemini may leave out the index and send each call whole.
        const at = t.index !== undefined ? t.index : calls.length;
        const c = (calls[at] ??= { id: t.id || `call_${at}_${Date.now()}`, type: "function", function: { name: "", arguments: "" } });
        c.function.name += t.function?.name ?? "";
        c.function.arguments += t.function?.arguments ?? "";
        if (t.extra_content) c.extra_content = t.extra_content;
      }
    }
  }
  usage.input += counted?.prompt_tokens ?? 0;
  usage.output += counted?.completion_tokens ?? 0;
  const tool_calls = calls.filter(Boolean);
  if (!content && !tool_calls.length) throw new Error(`${p.name}: empty reply`);
  return { role: "assistant", content: content || null, ...(tool_calls.length ? { tool_calls } : {}) };
}

/** Keeps to one provider while it works, and moves down the list when it fails. Never moves back within a turn. */
export function createChat(usage: Usage) {
  const list = providers();
  return {
    get name() { return list[0] ? `${list[0].name}:${list[0].model}` : "none"; },
    async next(messages: ChatMessage[], tools: ToolSpec[], onText: (d: string) => void): Promise<ChatMessage | null> {
      while (list.length) {
        let spoke = false;
        try {
          return await streamOne(list[0], messages, tools, usage, (d) => { spoke = true; onText(d); });
        } catch (e) {
          console.warn("llm failed:", (e as Error).message);
          if (spoke) return null; // the user already saw half a sentence; do not repeat it with another model
          list.shift();
        }
      }
      return null;
    },
  };
}
