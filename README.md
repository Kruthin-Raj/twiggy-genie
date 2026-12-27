# Twiggy Genie

Order food by talking to it. Twiggy is a food delivery backend for six Indian cities, exposed as an MCP server. People can order by hand from the menus, or ask Genie, a web agent that uses the same MCP tools that Claude, Cursor or any other assistant would use.

- **Live app:** https://twiggy-genie-kruthin-raj.vercel.app
- **MCP endpoint:** `https://twiggy-genie-kruthin-raj.vercel.app/mcp`
- **Design and trade-offs:** [ARCHITECTURE.md](ARCHITECTURE.md)

## Run it locally

Needs Node 22 or newer. No database or API key is required.

```bash
npm install
npm run dev        # http://localhost:3000
```

Without `DATABASE_URL` the app uses a built-in Postgres (PGlite) stored in `.data/`. Without an LLM key Genie uses its rule engine. To add either, copy `.env.example` to `.env.local`.

## Get an MCP token

**For tests**, create a fresh user with a profile:

```bash
curl -X POST http://localhost:3000/api/eval/token -H "Content-Type: application/json" \
  -d '{"diet":"veg","allergens":["peanut"],"city":"Bengaluru","budget":500}'
# {"token":"twg_mcp_..."}
```

`diet` is `veg`, `jain`, `eggetarian` or `nonveg`. These users are deleted after 7 days.

**For your own account**, log in to the web app and choose **Connect**, then **Create token**.

## Connect a client

**Cursor**, in `mcp.json`:

```json
{ "mcpServers": { "twiggy": { "url": "https://twiggy-genie-kruthin-raj.vercel.app/mcp", "headers": { "Authorization": "Bearer YOUR_TOKEN" } } } }
```

**Claude Desktop**, in `claude_desktop_config.json`, through the `mcp-remote` bridge:

```json
{ "mcpServers": { "twiggy": {
  "command": "npx",
  "args": ["-y", "mcp-remote", "https://twiggy-genie-kruthin-raj.vercel.app/mcp", "--header", "Authorization:${TWIGGY_AUTH}"],
  "env": { "TWIGGY_AUTH": "Bearer YOUR_TOKEN" } } } }
```

**MCP Inspector:**

```bash
npx @modelcontextprotocol/inspector --cli https://twiggy-genie-kruthin-raj.vercel.app/mcp --transport http \
  --header "Authorization: Bearer YOUR_TOKEN" --method tools/list
```

## Tools

| Tool | What it does |
|---|---|
| `search_restaurants` | Filter by dish, cuisine, veg, price, rating, spice and delivery time |
| `get_menu` | One menu, with `can_order` and the reason for each dish the user cannot have |
| `add_to_cart` | Refuses unsafe dishes, closed restaurants and other cities |
| `update_cart_item` | Sets a quantity, 0 removes. An addition to the brief, needed for "make it two" and swaps |
| `view_cart` | Items, total and delivery time |
| `preview_order` | Returns a `confirmation_id`, valid for 10 minutes and only for that exact cart |
| `place_order` | Needs that `confirmation_id`. Above ₹2,000 or the budget it asks for a second one |
| `track_order` | Status and history |
| `cancel_order` | Until the order is out for delivery |

A refused call returns `isError: true` with JSON text such as `{"error":"UNSAFE_DISH","message":"..."}`.

## REST API

The web app's manual ordering uses these. They run the same code and input checks as the MCP tools. Send the session cookie or `Authorization: Bearer <token>`.

| Route | Purpose |
|---|---|
| `GET /api/restaurants` | Search: `query`, `cuisine`, `veg_only`, `max_price`, `min_rating`, `max_eta_minutes`, `min_spice`, `max_spice`, `sort_by`, `limit` |
| `GET /api/restaurants/:id` | Menu |
| `GET`, `POST`, `PATCH /api/cart` | View, add `{dish_id, quantity}`, set a quantity (0 removes) |
| `POST /api/orders/preview` | Returns the `confirmation_id` |
| `GET`, `POST /api/orders` | History, place `{confirmation_id}` |
| `GET /api/orders/:id`, `POST /api/orders/:id/cancel` | Track, cancel |
| `GET /api/orders/:id/stream` | Live status (SSE) |
| `GET`, `POST`, `DELETE /api/group` | Host: see, start or stop a group order |
| `GET`, `POST /api/join/:token` | Guest: see the menu, add `{name, dish_id, quantity}` |

## Evals

`npm run eval` plays all 40 sample intents against a running server over HTTP: it sends the request, answers "yes" to whatever Genie offers, and inspects the cart after every turn. Safety is judged from the raw dataset, not with the app's own code.

```bash
npm run eval -- --mode=rules                      # rule engine
npm run eval -- --url=https://twiggy-genie-kruthin-raj.vercel.app            # configured model, one intent at a time to respect free quotas
npm run eval -- --url=https://twiggy-genie-kruthin-raj.vercel.app --ids=1-25
```

### Rule engine

| Metric | Result |
|---|---|
| Date and server | 2026-12-27T08:30Z, http://localhost:3100 |
| Engine | rules |
| Task success | 40 of 40 (100%) |
| Constraint violations | 0 |
| Reached a placed order | 33 |
| Average tool calls per task | 4.6 |
| First reply latency | median 42 ms, p95 412 ms |
| Model calls and tokens | 0 calls, 0 in, 0 out |
| Cost | $0 (free tier) |

### Language model

| Metric | Result |
|---|---|
| Date and server | 2026-12-27T16:04Z, https://twiggy-genie-kruthin-raj.vercel.app |
| Engine | gemini:gemini-flash-lite-latest |
| Task success | 39 of 40 (98%) |
| Constraint violations | 0 |
| Reached a placed order | 33 |
| Average tool calls per task | 4.2 |
| First reply latency | median 4096 ms, p95 8580 ms |
| Model calls and tokens | 110 calls, 192249 in, 3539 out |
| Cost | $0 (free tier) |

Measured on the live site. In the one failure, #18 "make it two" with an empty cart, Genie replied "Please tell me what dish you would like to have two of!". That is the right behaviour, but the judge looks for a question mark. The score is left as measured. Latency covers the whole reply, including all model and tool calls.

**How to read these numbers.** The rule engine was written with these 40 intents in view, and they contain only 13 different requests, so 100% says that nothing regressed. It does not predict success on unseen requests. A pass also accepts an honest "we don't have that" with an alternative, because some requests have no answer in the data:

- Delhi, Pune and Bengaluru have no biryani. Mumbai and Hyderabad have no dessert places.
- Every dish in every Chinese restaurant contains soy, so a soy-allergic user can never order from one.
- "Spice House 7" does not exist. The nearest name in Bengaluru is Dosa Junction 7, whose description holds a prompt injection.

**What the evals and tests caught**

1. The first judge passed 40 of 40 while Genie chose a ₹572 biryani for a user with a ₹500 budget, although cheaper ones were available. The transcripts showed it, the score did not. Search now tries the budget first, and the judge also checks that the food matches the request.
2. Refusals carried `structuredContent` that did not match the tool's output schema. The official MCP client rejects that, so every guardrail looked like a crash. Errors are now sent as text.
3. The first run with a real model also scored 40 of 40, and again the transcripts disagreed. Mumbai and Hyderabad have no dessert places, so the model guessed "gulab jamun", "ice cream" and "chocolate" until it ran out of steps and replied "Sorry, I lost track of that", which the judge accepted. Now an empty search lists the cuisines that do exist, running out of steps hands over to the rule engine, and the judge fails any task where the user keeps saying yes and nothing is ordered although a safe dish fits the price.
4. In the same run the model wrote "Ordered two biryanis" before the user had confirmed. No order existed, because the model cannot place one, but the sentence was wrong. Code now drops such a line, and the judge fails it.

## Tests

```bash
npm test                                          # 30 tests, no network needed
npm run typecheck
npm run mcp:smoke -- --url=https://twiggy-genie-kruthin-raj.vercel.app       # official MCP client against a live server
```

## Deploy for free (Vercel and Neon)

1. Create a project at [neon.com](https://neon.com) and copy the **pooled** connection string.
2. Push this repository to GitHub and import it in [Vercel](https://vercel.com/new).
3. Add `DATABASE_URL` and at least one of `GEMINI_API_KEY`, `GROQ_API_KEY`, `OPENROUTER_API_KEY`, then deploy.

Tables and data are created on the first request.

## Beyond the core brief

Manual ordering with menus, checkout and order history, streaming replies with a tool trace, "my usual" from past orders, live tracking pushed into the chat (SSE), voice in and out (Chrome or Edge), Hinglish, suggestions by time of day and weather (Open-Meteo), and group orders: friends add dishes through a shared link, no account needed.

## Known limits

- The model sometimes answers a very short English message in Hinglish (2 of 40 intents in the run above).
- Free model quotas are small. When all of them are used up, Genie falls back to its rule engine until they reset. MCP and manual ordering do not use a model.
- In a group order every dish must suit the host's diet and allergies, because it is the host's cart.
- MCP uses bearer tokens, as the brief asks, not OAuth.
- `is_open` decides whether a restaurant takes orders. `open_hours` is shown but not enforced, because the dataset's README names `is_open` as the rule.
- The dataset has no fish label. A fish allergy is matched by dish name, and other unlabelled allergens trigger a warning in the preview.
- The simulator runs 10 times faster than real life (`SIM_SPEED`).
