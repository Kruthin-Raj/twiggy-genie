import { connect, makeUser } from "./helpers";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import test, { after, before } from "node:test";
import { runTurn } from "../src/agent/genie";
import type { GenieEvent, Meta } from "../src/agent/types";
import type { User } from "../src/lib/types";

for (const k of ["GEMINI_API_KEY", "GROQ_API_KEY", "OPENROUTER_API_KEY"]) delete process.env[k];

async function talk(user: User, text: string) {
  const events: GenieEvent[] = [];
  await runTurn(user, text, (e) => events.push(e));
  const reply = events.filter((e) => e.type === "text").map((e) => e.delta).join("");
  const meta: Meta = events.filter((e) => e.type === "done")[0].meta;
  return { reply, meta, tools: meta.trace!.map((s) => s.tool), order: events.filter((e) => e.type === "order").at(-1)?.order };
}
const cartOf = async (u: User) => (await connect(u)).call("view_cart");

test("rules: order, make it two, swap for less spicy, then yes", async () => {
  const u = await makeUser({ diet: "veg", city: "Bengaluru", budget: 1500 });
  const a = await talk(u, "kadai paneer please");
  assert.ok(a.meta.confirmation_id && !a.order);
  assert.match(a.reply, /Reply \*\*yes\*\*/);
  await talk(u, "make it two");
  const before = (await cartOf(u)).items[0];
  assert.equal(before.quantity, 2);
  await talk(u, "swap the paneer for something less spicy");
  const cart = await cartOf(u);
  assert.equal(cart.items.length, 1);
  assert.ok(cart.items[0].spice_level < before.spice_level && cart.items[0].quantity === 2);
  const done = await talk(u, "yes");
  assert.equal(done.order?.status, "PLACED");
  assert.match((await talk(u, "where is my order")).reply, /TW/);
  assert.match((await talk(u, "my usual please")).reply, /Your usual/);
});

test("rules: unclear requests get one question and no cart", async () => {
  for (const text of ["something nice", "make it two"]) {
    const u = await makeUser({ diet: "veg", city: "Delhi" });
    const r = await talk(u, text);
    assert.equal(r.reply.split("?").length - 1, 1, r.reply);
    assert.equal((await cartOf(u)).items.length, 0);
  }
});

test("rules: an allergy said in chat is enforced even if the profile lacks it", async () => {
  const u = await makeUser({ diet: "nonveg", city: "Mumbai" });
  await talk(u, "I am allergic to dairy. order biryani");
  const r = await talk(u, "add paneer biryani");
  assert.ok((await cartOf(u)).items.every((i: { allergens: string[] }) => !i.allergens.includes("dairy")), r.reply);
});

/* ---------- The model path, against a scripted OpenAI-compatible server ---------- */
type Reply = { content?: string; tool?: [string, object]; status?: number };
let server: Server, script: Reply[] = [], requests: { tools: { function: { name: string } }[] }[] = [];
before(async () => {
  server = createServer(async (req, res) => {
    let body = "";
    for await (const c of req) body += c;
    requests.push(JSON.parse(body));
    const r = script.shift() ?? { content: "Done." };
    if (r.status) return void res.writeHead(r.status).end("{}");
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    const send = (o: object) => res.write(`data: ${JSON.stringify(o)}\n\n`);
    if (r.tool) {
      const args = JSON.stringify(r.tool[1]);
      send({ choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: r.tool[0], arguments: args.slice(0, 5) } }] } }] });
      send({ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: args.slice(5) } }] } }] });
    } else for (const w of r.content!.split(/(?<= )/)) send({ choices: [{ delta: { content: w } }] });
    send({ choices: [], usage: { prompt_tokens: 100, completion_tokens: 10 } });
    res.end("data: [DONE]\n\n");
  }).listen(0);
  await new Promise((r) => server.once("listening", r));
});
after(() => server.close());
const withModel = async <T>(replies: Reply[], fn: () => Promise<T>) => {
  script = replies; requests = [];
  process.env.LLM_BASE_URL = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  process.env.LLM_MODEL = "scripted";
  try { return await fn(); } finally { delete process.env.LLM_BASE_URL; }
};

test("model: tool call, streamed reply, forced preview, and no place_order tool", async () => {
  const u = await makeUser({ diet: "nonveg", city: "Bengaluru" });
  const r = await withModel([{ tool: ["add_to_cart", { dish_id: "D0001" }] }, { content: "A crisp dosa for you." }], () => talk(u, "a dosa"));
  assert.deepEqual(r.tools, ["add_to_cart", "preview_order"]);
  assert.match(r.reply, /crisp dosa[\s\S]*Reply \*\*yes\*\*/);
  assert.equal(r.meta.usage!.input, 200);
  assert.ok(requests.every((q) => q.tools.every((t) => t.function.name !== "place_order")));
  assert.equal((await talk(u, "yes")).order?.status, "PLACED");
});

test("model: a hijacked model still cannot order or add an unsafe dish", async () => {
  const u = await makeUser({ diet: "veg", city: "Bengaluru" });
  const r = await withModel([{ tool: ["place_order", { confirmation_id: "x" }] }, { tool: ["add_to_cart", { dish_id: "D0002" }] }, { content: "Sorry." }],
    () => talk(u, "a dosa"));
  assert.ok(!r.order);
  assert.equal((await cartOf(u)).items.length, 0);
});

test("model: when every provider fails, the rules answer", async () => {
  const u = await makeUser({ diet: "veg", city: "Bengaluru" });
  const r = await withModel([{ status: 429 }], () => talk(u, "kadai paneer"));
  assert.equal(r.meta.engine, "rules");
  assert.ok(r.meta.confirmation_id);
});

test("model: a closing message ends the turn without another call", async () => {
  const u = await makeUser({ diet: "nonveg", city: "Bengaluru" });
  const r = await withModel([{ tool: ["add_to_cart", { dish_id: "D0001", closing_message: "Crisp and spicy." }] }], () => talk(u, "a dosa"));
  assert.equal(r.meta.usage!.calls, 1);
  assert.match(r.reply, /^Crisp and spicy\./);
  assert.ok(!("closing_message" in r.meta.trace![0].args));
});

test("model: yes to an offered dish works without the model, with the quantity asked for", async () => {
  const u = await makeUser({ diet: "veg", city: "Pune" });
  const offer = await withModel([{ tool: ["search_restaurants", { query: "chilli paneer" }] }, { content: "No paneer biryani here. Would you like Chilli Paneer from Dosa Point 35 instead?" }],
    () => talk(u, "order 10 paneer biryanis for the office"));
  assert.equal(offer.meta.suggest?.kind, "dish");
  const yes = await talk(u, "yes");
  assert.equal(yes.meta.preview?.cart.items[0].quantity, 10);
  assert.ok(yes.meta.preview!.needs_second_confirmation);
});

test("model: going round in circles ends in a rule-engine answer, not an apology", async () => {
  const u = await makeUser({ diet: "veg", allergens: ["tree_nut"], city: "Mumbai" });
  const r = await withModel(Array.from({ length: 6 }, () => ({ tool: ["search_restaurants", { query: "ice cream" }] as [string, object] })), () => talk(u, "a dessert under 150"));
  assert.equal(r.meta.engine, "rules");
  assert.match(r.reply, /Cuisines here: .*The closest I can offer/);
});

test("model: a premature 'ordered' is not shown", async () => {
  const u = await makeUser({ diet: "nonveg", city: "Bengaluru" });
  const r = await withModel([{ tool: ["add_to_cart", { dish_id: "D0001", closing_message: "Ordered a crisp dosa!" }] }], () => talk(u, "a dosa"));
  assert.doesNotMatch(r.reply, /Ordered/);
});
