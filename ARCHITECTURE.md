# Architecture

```
 Claude, Cursor, Inspector            Browser
          | HTTPS + bearer token         | HTTPS + cookie, replies as SSE
          v                              v
      /mcp route          /api/chat, and REST for manual orders
          |                              |
          |                       Genie (src/agent)
          |                       yes/no gate -> LLM -> rule engine
          |                              | MCP client, in memory
          +-------------+----------------+
                        v
              MCP server (src/mcp/server.ts)
              one instance per request, bound to one user
                        v
              Commerce core (src/lib)
              safety, catalogue, cart, orders
                        v
              Postgres (Neon, or PGlite locally)
```

One Next.js app holds all three pieces. That means one free deployment that does not sleep, and no network hop between Genie and the tools. The boundary is still real: Genie reaches the shop only through the MCP protocol.

## Main decisions

### The confirmation id lives in code

A prompt can be argued with, a database row cannot. `preview_order` stores a random id with the user, a hash of what they saw (dishes, quantities, prices, address, diet, allergies) and an expiry. `place_order` claims it with a single `UPDATE ... WHERE used_at IS NULL AND expires_at > now()`. So an id that is invented, expired, reused, replaced by a newer preview or taken from another user matches no row. If the cart or profile changed, the hash differs. The cart row is locked, so two simultaneous calls create one order.

Above ₹2,000 or the user's budget, the first id only buys a second id. Asking twice is therefore a property of the server, not a request to the model.

An external assistant could still call preview and place without asking its user. No server can see that. Genie closes the gap on its own side, as described next.

### The model never holds `place_order`

Genie removes that tool before calling the LLM. An order is placed only when the whole message is agreement ("yes", "haan ji", "go ahead"), and that check is ordinary code. "Yes but make it two" is an edit, so it leads to a new preview. An injected or confused model has nothing to call.

### Ordering by hand obeys the same rules

The REST routes call the MCP tools' own functions and input schemas (`src/lib/commerce.ts`). Browsing and tapping therefore cannot skip an allergy check, the preview or the second confirmation, and there is one implementation to test.

### Group orders

The link holds 128 random bits and allows one thing: adding dishes from one restaurant to the host's cart, for two hours or until the order is placed. Guests cannot preview or order. Because the confirmation id is tied to the exact cart, a friend's late addition voids the host's preview, so nobody pays for something they did not see. Guests are not told why dishes are missing, since that would reveal the host's allergies. Guest names are never sent to the model.

### Asking versus acting

- **Act** when there is anything to search with: a dish, cuisine, taste, price or place. A wrong guess is cheap, because nothing is bought before the preview.
- **Ask** one question when there is nothing to go on ("something nice", or "make it two" with an empty cart), when a restaurant name is not found, or when the only option is something the user did not ask for.
- **Always ask** before spending, and twice above the limits.

### Guardrails

| Risk | Where it is stopped |
|---|---|
| Allergen or diet | `violations()` in `safety.ts`, run at search, add, preview and place. Labels are backed up by dish names |
| Limits stated only in chat | `limitsFromConversation()` reads them in code. They can tighten the profile, never loosen it |
| Injected descriptions | Allow-list: text that is not the known harmless sentence is rebuilt from typed fields |
| Hijacked address | No tool accepts an address. It comes from the profile |
| Another user's data | No tool accepts a user id. Every query filters by the token's user |
| Closed restaurant | Checked against live rows at add, preview and place |

### Order simulator

The status is a function of the time since the order was placed, so there is no worker or cron job, stages cannot be skipped, and it works on serverless hosting. The SSE route sleeps until the next change and pushes it.

### Model failover

Gemini, Groq and OpenRouter all accept the OpenAI chat format, so one small client covers them. If one fails or hits its quota, the next takes over, and the rule engine is last. If the cart was already changed in that turn, the turn ends with a preview instead of starting again, which avoids double adds.

## Data model

`users` · `tokens` (SHA-256 hashes only) · `restaurants` · `dishes` · `carts` · `cart_items` · `confirmations` · `orders` · `order_items` (name and price copied at purchase) · `group_orders` · `group_items` · `messages`

Passwords use scrypt with a random salt. Eight wrong attempts lock the account for 15 minutes.

## Delivery time

`preparation + distance x 1.3 / 30 km/h`. Distance is a straight line from the restaurant to the user, and 1.3 allows for roads. For several dishes the slowest one counts. Prices are final: no fees are added, so "under ₹300" means the total.

## What would come next

OAuth for MCP, rate limits on the public test-token endpoint, split bills for group orders, and a larger eval set written by someone who has not seen the code.
