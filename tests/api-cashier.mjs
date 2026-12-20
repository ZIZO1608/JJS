// Cashier screen — run on a FRESH data folder (npm test does this for you).
//   BASE=http://127.0.0.1:4396 node tests/api-cashier.mjs
import assert from "node:assert/strict";

const BASE = process.env.BASE ?? "http://127.0.0.1:4396";
const near = (a, b, eps = 0.011) => Math.abs(a - b) <= eps;

function client() {
  let cookie = "";
  return async (method, path, body) => {
    const res = await fetch(BASE + "/api" + path, { method, headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, json };
  };
}
let failed = 0;
const step = async (name, fn) => {
  try { await fn(); console.log("  ✓", name); } catch (e) { failed++; console.error("  ✗", name, "\n   ", e.message); }
};
const ok = (r, code = 200) => { if (r.status !== code) throw new Error(`expected ${code}, got ${r.status}: ${JSON.stringify(r.json).slice(0, 300)}`); return r.json; };

const admin = client();
const member = client();
const sara = client();
const S = {};

console.log("Cashier API test →", BASE);

const basket = (over = {}) => ({
  clientId: null,
  fulfilment: "pickup",
  methodId: S.cash.id,
  discountMode: "pct",
  discountValue: "",
  paidNow: "",
  note: "",
  lines: [{ productId: S.p.TC.id, qty: 2, optionIds: [] }],
  ...over,
});
const held = (b, rest = {}) => ({ basket: b, order: order({ clientId: b.clientId, lines: b.lines }), ...rest });
const order = (over = {}) => ({ clientId: null, type: "normal", fulfilment: "pickup", deliveryFee: null, methodId: S.cash.id, useLoyalty: true, lines: [{ productId: S.p.TC.id, qty: 2, optionIds: [] }], ...over });
const orderCount = async () => ok(await admin("GET", "/orders")).rows.length;

await step("setup, demo data, a member, a client with a portal login", async () => {
  ok(await admin("POST", "/auth/setup", { businessNameAr: "جي جيز", businessNameEn: "JJ's Kitchen", name: "Owner", username: "jj", password: "secret123", language: "en" }), 201);
  ok(await admin("POST", "/system/demo-data"));
  const roles = ok(await admin("GET", "/roles")).roles;
  ok(await admin("POST", "/users", { name: "Lina", username: "lina", password: "pass1234", roleId: roles.find((r) => r.systemKey === "member").id }), 201);
  ok(await member("POST", "/auth/login", { username: "lina", password: "pass1234" }));
  const c = ok(await admin("GET", "/menu/catalog"));
  S.p = Object.fromEntries(c.products.map((p) => [p.code, p]));
  const methods = ok(await admin("GET", "/money/methods")).rows;
  S.cash = methods.find((m) => m.systemKey === "cash");
  S.sham = methods.find((m) => m.systemKey === "sham");
  S.credit = methods.find((m) => m.kind === "credit");
  assert.ok(S.cash && S.sham && S.credit, "cash, Sham Cash and credit methods exist");
  const r = ok(await admin("POST", "/clients", { type: "individual", name: "Sara", creditLimitUsd: 1000, portalAccess: true, portalUsername: "sara", portalPassword: "sarapass1" }), 201);
  S.sara = r.row.id;
  ok(await sara("POST", "/portal/login", { username: "sara", password: "sarapass1" }));
});

await step("walk-in sale with Sham Cash: paid in full, priced like any order", async () => {
  const q = ok(await admin("POST", "/orders/quote", order({ methodId: S.sham.id })));
  const r = ok(await admin("POST", "/cashier/sell", { order: order({ methodId: S.sham.id }) }), 201);
  assert.ok(near(r.total, q.total));
  const o = ok(await admin("GET", `/orders/${r.id}`)).order;
  assert.equal(o.paymentStatus, "paid");
  assert.equal(o.clientId, null);
  assert.equal(o.methodId, S.sham.id);
});

await step("delivery from the cashier only marks the order: no fee, nobody assigned", async () => {
  const r = ok(await admin("POST", "/cashier/sell", { order: order({ fulfilment: "delivery", deliveryFee: 0 }) }), 201);
  const o = ok(await admin("GET", `/orders/${r.id}`)).order;
  assert.equal(o.fulfilment, "delivery");
  assert.equal(o.deliveryFee, 0);
  assert.equal(o.assignedTo, null);
});

await step("on credit needs a client; with one it goes on their account", async () => {
  assert.equal((await admin("POST", "/cashier/sell", { order: order({ methodId: S.credit.id }) })).status, 400);
  const r = ok(await admin("POST", "/cashier/sell", { order: order({ clientId: S.sara, methodId: S.credit.id }) }), 201);
  const o = ok(await admin("GET", `/orders/${r.id}`)).order;
  assert.equal(o.paymentStatus, "credit");
  assert.ok(ok(await admin("GET", `/clients/${S.sara}`)).client.balanceUsd < 0);
});

await step("part paid in cash: the rest goes on the client's account", async () => {
  const q = ok(await admin("POST", "/orders/quote", order({ clientId: S.sara })));
  const part = Math.round(q.total / 2);
  const r = ok(await admin("POST", "/cashier/sell", { order: order({ clientId: S.sara, paidAmount: part }) }), 201);
  const o = ok(await admin("GET", `/orders/${r.id}`)).order;
  assert.equal(o.paymentStatus, "partial");
  assert.ok(near(o.paidAmount, part));
});

await step("whole-bill and per-item discounts apply; a member can't give them", async () => {
  const plain = ok(await admin("POST", "/orders/quote", order()));
  const disc = order({ manualDiscountPct: 10, lines: [{ productId: S.p.TC.id, qty: 2, optionIds: [], discount: { kind: "pct", value: 50 } }] });
  const r = ok(await admin("POST", "/cashier/sell", { order: disc }), 201);
  assert.ok(r.total < plain.total, "cheaper than without discounts");
  const res = await member("POST", "/cashier/sell", { order: disc });
  assert.equal(res.status, 403);
  ok(await member("POST", "/cashier/sell", { order: order() }), 201);
});

await step("hold: nothing sold, it shows in the waiting list, and can be changed", async () => {
  const before = await orderCount();
  const h = ok(await admin("POST", "/cashier/held", held(basket({ clientId: S.sara }), { label: "Sara table 3", total: 12, currency: "SYP" })), 201);
  S.held = h;
  assert.equal(await orderCount(), before, "holding sells nothing");
  let rows = ok(await member("GET", "/cashier/held")).rows;
  const row = rows.find((x) => x.id === h.id);
  assert.ok(row);
  assert.equal(row.label, "Sara table 3");
  assert.equal(row.clientName, "Sara");
  assert.equal(row.itemsCount, 2);
  assert.equal(row.basket.lines[0].productId, S.p.TC.id);
  const priced = ok(await admin("POST", "/orders/quote", order({ clientId: S.sara })));
  assert.ok(near(row.total, priced.total), "the server prices the held basket (the screen sent 12)");
  ok(await admin("PUT", `/cashier/held/${h.id}`, held(basket({ clientId: S.sara, lines: [{ productId: S.p.TC.id, qty: 5, optionIds: [] }] }), { label: "Sara table 3" })));
  rows = ok(await admin("GET", "/cashier/held")).rows;
  assert.equal(rows.find((x) => x.id === h.id).itemsCount, 5);
  assert.equal((await admin("POST", "/cashier/held", held(basket({ lines: [] })))).status, 400, "an empty basket can't be held");
});

await step("selling a held basket closes it; it can never be sold twice", async () => {
  const before = await orderCount();
  const r = ok(await admin("POST", "/cashier/sell", { order: order({ clientId: S.sara, lines: [{ productId: S.p.TC.id, qty: 5, optionIds: [] }] }), heldId: S.held.id }), 201);
  assert.equal(await orderCount(), before + 1);
  assert.ok(!ok(await admin("GET", "/cashier/held")).rows.some((x) => x.id === S.held.id), "gone from the waiting list");
  const again = await admin("POST", "/cashier/sell", { order: order(), heldId: S.held.id });
  assert.equal(again.status, 409);
  assert.equal(again.json.error, "held_gone");
  assert.equal(await orderCount(), before + 1, "the failed second sale made nothing");
  assert.equal((await admin("PUT", `/cashier/held/${S.held.id}`, held(basket()))).status, 409);
  assert.equal((await admin("DELETE", `/cashier/held/${S.held.id}`)).status, 409);
  assert.ok(r.number > 0);
});

await step("a held basket with a discount: a member can't sell it, change it or lose the discount", async () => {
  const b = basket({ discountValue: "20" });
  const body = { basket: b, order: order({ manualDiscountPct: 20 }) };
  assert.equal((await member("POST", "/cashier/held", body)).status, 403);
  const h = ok(await admin("POST", "/cashier/held", body), 201);
  for (const r of [await member("POST", "/cashier/sell", { order: order(), heldId: h.id }), await member("PUT", `/cashier/held/${h.id}`, held(basket()))]) {
    assert.equal(r.status, 403);
    assert.equal(r.json.error, "held_discount");
  }
  const listed = ok(await admin("GET", "/cashier/held")).rows.find((x) => x.id === h.id);
  const r = ok(await admin("POST", "/cashier/sell", { order: order({ manualDiscountPct: 20 }), heldId: h.id }), 201);
  assert.ok(near(r.total, listed.total), "sold at the price the list showed");
});

await step("a discount typed in Arabic digits or with a comma still counts as a discount", async () => {
  for (const discountValue of ["١٠", "5,000"]) {
    const h = ok(await admin("POST", "/cashier/held", { basket: basket({ discountValue }), order: order() }), 201);
    const r = await member("POST", "/cashier/sell", { order: order(), heldId: h.id });
    assert.equal(r.status, 403, discountValue);
    assert.equal(r.json.error, "held_discount");
    ok(await admin("DELETE", `/cashier/held/${h.id}`));
  }
});

await step("two presses at the same moment sell a held basket once", async () => {
  const h = ok(await admin("POST", "/cashier/held", held(basket())), 201);
  const before = await orderCount();
  const rs = await Promise.all([1, 2, 3].map(() => admin("POST", "/cashier/sell", { order: order(), heldId: h.id })));
  assert.deepEqual(rs.map((r) => r.status).sort(), [201, 409, 409]);
  assert.equal(await orderCount(), before + 1);
});

await step("a removed held basket can't be sold", async () => {
  const h = ok(await admin("POST", "/cashier/held", held(basket())), 201);
  ok(await admin("DELETE", `/cashier/held/${h.id}`));
  assert.ok(!ok(await admin("GET", "/cashier/held")).rows.some((x) => x.id === h.id));
  const r = await admin("POST", "/cashier/sell", { order: order(), heldId: h.id });
  assert.equal(r.status, 409);
  assert.equal((await admin("DELETE", "/cashier/held/nope")).status, 404);
});

await step("a portal request opened in the basket and changed is accepted as the cashier sold it", async () => {
  const req = ok(await sara("POST", "/portal/order-requests", { fulfilment: "delivery", paymentChoice: "on_account", note: "no onion", lines: [{ productId: S.p.TC.id, qty: 3, optionIds: [] }] }), 201);
  assert.equal((await member("POST", "/cashier/sell", { order: order({ clientId: S.sara }), requestId: req.id })).status, 403, "only who answers requests");
  // the cashier changed the quantity, took cash, and tried to switch the client: the client stays the request's
  const r = ok(await admin("POST", "/cashier/sell", { order: order({ clientId: null, fulfilment: "delivery", deliveryFee: 0, note: "no onion", lines: [{ productId: S.p.TC.id, qty: 4, optionIds: [] }] }), requestId: req.id }), 201);
  const o = ok(await admin("GET", `/orders/${r.id}`)).order;
  assert.equal(o.clientId, S.sara);
  assert.equal(o.source, "portal");
  assert.equal(o.itemsCount, 4);
  assert.equal(o.paymentStatus, "paid");
  assert.equal(o.deliveryFee, 0);
  const rows = ok(await admin("GET", "/requests/orders?status=all")).rows;
  const back = rows.find((x) => x.id === req.id);
  assert.equal(back.status, "accepted");
  assert.equal(back.order.id, r.id);
  const again = await admin("POST", "/cashier/sell", { order: order({ clientId: S.sara }), requestId: req.id });
  assert.equal(again.status, 409, "a request is sold once");
  assert.ok(ok(await sara("GET", "/portal/notifications")).rows.some((n) => n.kind === "order_accepted"), "the client is told");
});

await step("a request and a held basket can't be sold in one go", async () => {
  const h = ok(await admin("POST", "/cashier/held", held(basket())), 201);
  const req = ok(await sara("POST", "/portal/order-requests", { fulfilment: "pickup", paymentChoice: "on_account", lines: [{ productId: S.p.TC.id, qty: 1, optionIds: [] }] }), 201);
  assert.equal((await admin("POST", "/cashier/sell", { order: order({ clientId: S.sara }), heldId: h.id, requestId: req.id })).status, 400);
  assert.ok(ok(await admin("GET", "/cashier/held")).rows.some((x) => x.id === h.id), "still waiting");
});

await step("a portal delivery order opened at the cashier keeps the default fee the client saw", async () => {
  const orders = ok(await admin("GET", "/system/app-settings")).orders;
  ok(await admin("PUT", "/system/settings/orders", { ...orders, defaultDeliveryFee: 2 }));
  const lines = [{ productId: S.p.TC.id, qty: 1, optionIds: [] }];
  const seen = ok(await sara("POST", "/portal/quote", { fulfilment: "delivery", lines }));
  assert.equal(seen.deliveryFee, 2);
  const req = ok(await sara("POST", "/portal/order-requests", { fulfilment: "delivery", paymentChoice: "on_delivery", lines }), 201);
  const r = ok(await admin("POST", "/cashier/sell", { order: order({ clientId: S.sara, fulfilment: "delivery", deliveryFee: null, lines }), requestId: req.id }), 201);
  assert.ok(near(r.total, seen.total), "the same total the client saw");
  ok(await admin("PUT", "/system/settings/orders", orders));
});

console.log(failed ? `\n${failed} step(s) failed` : "\nCashier API: all passed");
process.exit(failed ? 1 : 0);
