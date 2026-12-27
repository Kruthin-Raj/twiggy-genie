import { connect, makeUser } from "./helpers";
import assert from "node:assert/strict";
import test from "node:test";
import { GuestAdd, guestAdd, guestView, hostView, startGroup } from "../src/lib/group";

const add = (token: string, dish_id: string, name = "Ravi") => guestAdd(token, GuestAdd.parse({ name, dish_id }));

test("friends add dishes, the host confirms, and the link then stops working", async () => {
  const host = await makeUser({ name: "Asha", diet: "nonveg", city: "Bengaluru", budget: 2000 });
  const { call } = await connect(host);
  const token = (await startGroup(host, "R001")).group!.token;
  await add(token, "D0001");
  const early = await call("preview_order");
  await add(token, "D0002", "मीरा");
  // A friend's late addition must void what the host already agreed to.
  assert.equal((await call("place_order", { confirmation_id: early.confirmation_id })).error, "CART_CHANGED");
  assert.deepEqual((await hostView(host)).group!.added_by, { D0001: ["Ravi"], D0002: ["मीरा"] });
  const { confirmation_id } = await call("preview_order");
  assert.equal((await call("place_order", { confirmation_id })).status, "PLACED");
  await assert.rejects(add(token, "D0001"), { code: "GROUP_CLOSED" });
});

test("a guest cannot break the host's diet, learn it, or use another restaurant", async () => {
  const host = await makeUser({ diet: "veg", allergens: ["soy"], city: "Bengaluru" });
  const token = (await startGroup(host, "R001")).group!.token;
  await assert.rejects(add(token, "D0002"), { code: "NOT_AVAILABLE", message: "That dish is not available in this group order." });
  await assert.rejects(add(token, "D0100"), { code: "NOT_AVAILABLE" });
  const seen = await guestView(token);
  assert.ok(seen.dishes.length > 0 && seen.dishes.every((d) => d.veg_type === "veg"));
  assert.doesNotMatch(JSON.stringify(seen), /blocked|can_order|email|address|budget/);
  await assert.rejects(guestView("guess"), { code: "GROUP_CLOSED" });
  assert.throws(() => GuestAdd.parse({ name: "<b>x</b>", dish_id: "D0001" }));
});
