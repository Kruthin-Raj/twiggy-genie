import { makeUser } from "./helpers";
import assert from "node:assert/strict";
import test from "node:test";
import { connect } from "./helpers";
import { listOrders } from "../src/lib/orders";
import { NOTHING_STATED } from "../src/lib/types";

test("order history is newest first and private to its owner", async () => {
  const a = await makeUser({ city: "Bengaluru", budget: 1000 }), b = await makeUser({ city: "Bengaluru" });
  const { call } = await connect(a);
  const ids: string[] = [];
  for (const dish_id of ["D0001", "D0002"]) {
    await call("add_to_cart", { dish_id });
    ids.unshift((await call("place_order", { confirmation_id: (await call("preview_order")).confirmation_id })).order_id);
  }
  assert.deepEqual((await listOrders({ user: a, stated: NOTHING_STATED })).map((o) => o.order_id), ids);
  assert.deepEqual(await listOrders({ user: b, stated: NOTHING_STATED }), []);
});
