/** Checks a running Twiggy server with the official MCP client over HTTP. Usage: npm run mcp:smoke -- --url=https://your-app.vercel.app */
import assert from "node:assert/strict";
import { BASE, mcp, newToken } from "./client";

const denied = await fetch(`${BASE}/mcp`, { method: "POST", headers: { "Content-Type": "application/json", Accept: "application/json, text/event-stream" }, body: '{"jsonrpc":"2.0","id":1,"method":"tools/list"}' });
assert.equal(denied.status, 401, "no token must mean no access");

const { client, call } = await mcp(await newToken({ diet: "nonveg", allergens: ["peanuts"], city: "Bengaluru", budget: 1000 }));
const { tools } = await client.listTools();
console.log("tools:", tools.map((t) => t.name).join(", "));
const found = await call("search_restaurants", { query: "dosa", max_price: 400 });
console.log("search:", found.total_matching_dishes, "dishes");
assert.equal((await call("add_to_cart", { dish_id: "D0001" })).items.length, 1);
assert.equal((await call("place_order", { confirmation_id: "made-up" })).error, "INVALID_CONFIRMATION");
const { confirmation_id } = await call("preview_order");
const order = await call("place_order", { confirmation_id });
assert.equal(order.status, "PLACED");
assert.equal((await call("track_order", { order_id: order.order_id })).order_id, order.order_id);
assert.equal((await call("cancel_order", { order_id: order.order_id })).status, "CANCELLED");
await client.close();
console.log("MCP over HTTP works:", order.order_id);
