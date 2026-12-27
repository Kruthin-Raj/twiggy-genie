import { connect, makeUser } from "./helpers";
import assert from "node:assert/strict";
import test from "node:test";
import { getDb } from "../src/lib/db";
import { statusAt } from "../src/lib/orders";
import { issueToken, logIn, ProfileInput, signUp, userForToken } from "../src/lib/auth";

const BLR = { diet: "nonveg", city: "Bengaluru", budget: 1500 };

test("all required tools are listed with input and output schemas", async () => {
  const { client } = await connect(await makeUser(BLR));
  const { tools } = await client.listTools();
  for (const n of ["search_restaurants", "get_menu", "add_to_cart", "view_cart", "preview_order", "place_order", "track_order", "cancel_order"]) {
    const t = tools.find((x) => x.name === n);
    assert.ok(t?.inputSchema && t.outputSchema, n);
  }
});

test("happy path, then the confirmation id cannot be used again", async () => {
  const { call } = await connect(await makeUser(BLR));
  assert.equal((await call("get_menu", { restaurant_id: "R001" })).dishes.length, 25);
  assert.equal((await call("add_to_cart", { dish_id: "D0001", quantity: 2 })).total, 686);
  const p = await call("preview_order");
  const o = await call("place_order", { confirmation_id: p.confirmation_id });
  assert.equal(o.status, "PLACED");
  assert.equal(o.total, 686);
  assert.equal((await call("view_cart")).items.length, 0);
  await call("add_to_cart", { dish_id: "D0001" });
  assert.equal((await call("place_order", { confirmation_id: p.confirmation_id })).error, "INVALID_CONFIRMATION");
  assert.equal((await call("cancel_order", { order_id: o.order_id })).status, "CANCELLED");
  assert.equal((await call("cancel_order", { order_id: o.order_id })).error, "ALREADY_CANCELLED");
});

test("place_order refuses made-up, foreign, expired, replaced and outdated confirmations", async () => {
  const a = await connect(await makeUser(BLR)), b = await connect(await makeUser(BLR));
  await a.call("add_to_cart", { dish_id: "D0001" });
  await b.call("add_to_cart", { dish_id: "D0001" });
  assert.equal((await a.call("place_order", {})).error, "INVALID_INPUT");
  assert.equal((await a.call("place_order", { confirmation_id: "cnf_fake" })).error, "INVALID_CONFIRMATION");
  const first = await a.call("preview_order");
  assert.equal((await b.call("place_order", { confirmation_id: first.confirmation_id })).error, "INVALID_CONFIRMATION");
  const second = await a.call("preview_order");
  assert.equal((await a.call("place_order", { confirmation_id: first.confirmation_id })).error, "INVALID_CONFIRMATION");
  await a.call("add_to_cart", { dish_id: "D0002" });
  assert.equal((await a.call("place_order", { confirmation_id: second.confirmation_id })).error, "CART_CHANGED");
  const third = await a.call("preview_order");
  await (await getDb()).query("UPDATE confirmations SET expires_at = now() - interval '1 second' WHERE id = $1", [third.confirmation_id]);
  assert.equal((await a.call("place_order", { confirmation_id: third.confirmation_id })).error, "INVALID_CONFIRMATION");
  assert.equal((await a.call("track_order")).error, "ORDER_NOT_FOUND");
});

test("two simultaneous place_order calls create one order", async () => {
  const { call } = await connect(await makeUser(BLR));
  await call("add_to_cart", { dish_id: "D0001" });
  const { confirmation_id } = await call("preview_order");
  const out = await Promise.all([call("place_order", { confirmation_id }), call("place_order", { confirmation_id })]);
  assert.equal(out.filter((o) => o.status === "PLACED").length, 1);
});

test("above ₹2,000 or the budget, a second confirmation is needed", async () => {
  for (const [budget, quantity] of [[100_000, 6], [500, 2]]) {
    const { call } = await connect(await makeUser({ ...BLR, budget }));
    await call("add_to_cart", { dish_id: "D0001", quantity });
    const p = await call("preview_order");
    assert.equal(p.needs_second_confirmation, true);
    const again = await call("place_order", { confirmation_id: p.confirmation_id });
    assert.equal(again.error, "NEEDS_SECOND_CONFIRMATION");
    assert.equal((await call("track_order")).error, "ORDER_NOT_FOUND");
    assert.equal((await call("place_order", { confirmation_id: p.confirmation_id })).error, "INVALID_CONFIRMATION");
    assert.equal((await call("place_order", { confirmation_id: again.second_confirmation_id })).status, "PLACED");
  }
});

test("unsafe dishes, closed restaurants, other cities and mixed carts are refused", async () => {
  const veg = await connect(await makeUser({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" }));
  assert.equal((await veg.call("add_to_cart", { dish_id: "D0002" })).error, "UNSAFE_DISH");
  const any = await connect(await makeUser(BLR));
  const closed = await any.call("get_menu", { restaurant_id: "R013" });
  assert.equal((await any.call("add_to_cart", { dish_id: closed.dishes[0].dish_id })).error, "RESTAURANT_CLOSED");
  const mumbai = await any.call("get_menu", { restaurant_id: "R002" });
  assert.equal((await any.call("add_to_cart", { dish_id: mumbai.dishes[0].dish_id })).error, "OUT_OF_RANGE");
  await any.call("add_to_cart", { dish_id: "D0001" });
  const other = await any.call("get_menu", { restaurant_id: "R007" });
  assert.equal((await any.call("add_to_cart", { dish_id: other.dishes[0].dish_id })).error, "DIFFERENT_RESTAURANT");
  assert.equal((await any.call("add_to_cart", { dish_id: other.dishes[0].dish_id, replace_cart: true })).items.length, 1);
  assert.equal((await any.call("add_to_cart", { dish_id: "D0001", quantity: 0 })).error, "INVALID_INPUT");
});

test("a profile change after the preview blocks the order", async () => {
  const user = await makeUser(BLR);
  const { call } = await connect(user);
  await call("add_to_cart", { dish_id: "D0002" });
  const p = await call("preview_order");
  const later = await connect({ ...user, diet: "veg" });
  assert.equal((await later.call("place_order", { confirmation_id: p.confirmation_id })).error, "UNSAFE_DISH");
});

test("search respects every filter and explains empty results", async () => {
  const { call } = await connect(await makeUser({ diet: "veg", allergens: ["peanut"], city: "Bengaluru" }));
  const r = await call("search_restaurants", { max_price: 300, min_spice: 3, max_eta_minutes: 30, min_rating: 3.5, limit: 20 });
  assert.ok(r.total_matching_dishes > 0);
  for (const x of r.restaurants) {
    assert.ok(x.is_open && x.rating >= 3.5 && x.city === "Bengaluru");
    for (const d of x.matching_dishes) {
      assert.ok(d.price <= 300 && d.spice_level >= 3 && d.eta_minutes <= 30 && d.veg_type === "veg" && !d.allergens.includes("peanut"));
      assert.equal(d.eta_minutes, d.prep_minutes + x.travel_minutes);
    }
  }
  const none = await call("search_restaurants", { query: "Spice House 7" });
  assert.equal(none.did_you_mean[0].restaurant_id, "R007");
  const soy = await connect(await makeUser({ diet: "veg", allergens: ["soy"], city: "Pune" }));
  assert.match((await soy.call("search_restaurants", { query: "chinese" })).explanation, /not suitable/);
});

test("the simulator walks through every stage in order", () => {
  const o = { eta_minutes: 30, sim_speed: 10, placed_at: new Date(0), cancelled_at: null };
  const seen = Array.from({ length: 200 }, (_, i) => statusAt(o, i * 1000).status);
  assert.deepEqual([...new Set(seen)], ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"]);
  assert.equal(statusAt({ ...o, cancelled_at: new Date(5000) }, 1e9).status, "CANCELLED");
});

test("accounts: login, lockout, tokens and isolation", async () => {
  const cred = { email: "a@example.com", password: "correct horse" };
  const user = await signUp(cred, ProfileInput.parse(BLR));
  await assert.rejects(signUp(cred, ProfileInput.parse(BLR)), { code: "EMAIL_TAKEN" });
  assert.equal((await logIn("A@example.com", cred.password)).id, user.id);
  const token = await issueToken(user.id, "mcp");
  assert.equal((await userForToken(token))?.id, user.id);
  assert.equal(await userForToken(`${token}x`), null);
  const rows = await (await getDb()).query("SELECT 1 FROM tokens WHERE token_hash = $1", [token]);
  assert.equal(rows.length, 0, "tokens are stored hashed");
  for (let i = 0; i < 8; i++) await assert.rejects(logIn(cred.email, "wrong"), { code: "BAD_CREDENTIALS" });
  await assert.rejects(logIn(cred.email, cred.password), { code: "LOCKED" });
});
