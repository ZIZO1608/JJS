// Discounts on single items (a %, an amount off each piece, or a new price) and on the whole order:
// how they add up, what is saved on the invoice, who may give them, and that a return credits what was really paid.
// Run on a FRESH data folder (npm test does this for you).

import assert from "node:assert/strict";

const BASE = process.env.BASE ?? "http://127.0.0.1:4399";

function client() {
  let cookie = "";
  return async (method, path, body) => {
    const res = await fetch(BASE + "/api" + path, { method, headers: { "Content-Type": "application/json", ...(cookie ? { Cookie: cookie } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
    const set = res.headers.get("set-cookie");
    if (set) cookie = set.split(";")[0];
    const text = await res.text();
    let json = null;
    try { json = JSON.parse(text); } catch { json = text; }
    return { status: res.status, json, headers: res.headers };
  };
}
let failed = 0;
const step = async (name, fn) => {
  try { await fn(); console.log("  ✓", name); } catch (e) { failed++; console.error("  ✗", name, "\n   ", e.message); }
};
const ok = (r, code = 200) => { if (r.status !== code) throw new Error(`expected ${code}, got ${r.status}: ${JSON.stringify(r.json).slice(0, 300)}`); return r.json; };

const admin = client();
const member = client();
const anyone = client();
const S = {};
const near = (a, b, msg) => assert.ok(Math.abs(a - b) <= S.tol, `${msg ?? ""} ${a} vs ${b}`);
const sumOk = (q) => near(q.total, q.subtotal - q.discount + q.taxTotal + q.deliveryFee, "total adds up");

await step("setup and sample data", async () => {
  ok(await admin("POST", "/auth/setup", { businessNameAr: "جي جيز", businessNameEn: "JJ's", name: "Owner", username: "jj", password: "secret123", language: "en" }), 201);
  ok(await admin("POST", "/system/demo-data"));
  S.products = ok(await admin("GET", "/menu/catalog")).products.filter((p) => p.active !== false);
  S.methods = ok(await admin("GET", "/money/methods")).rows;
  S.cash = S.methods.find((m) => m.systemKey === "cash");
  S.box = ok(await admin("GET", "/money/boxes")).rows.find((b) => b.systemKey === "main_cash");
  S.A = S.products[0].id;
  S.B = S.products[1].id;
  const q = ok(await admin("POST", "/orders/quote", { lines: [{ productId: S.A, qty: 5 }, { productId: S.B, qty: 5 }] }));
  S.base = q;
  S.tol = q.currency === "SYP" ? 1 : 0.011;
  S.uA = q.lines[0].unitPrice;
  S.uB = q.lines[1].unitPrice;
  assert.equal(q.lineDiscount, 0);
  assert.ok(S.uA > 0 && S.uB > 0);
});

await step("10% on one item only: that line and the total drop, the other line is untouched", async () => {
  const q = ok(await admin("POST", "/orders/quote", { lines: [{ productId: S.A, qty: 5, discount: { kind: "pct", value: 10 } }, { productId: S.B, qty: 5 }] }));
  near(q.lines[0].discount, S.uA * 5 * 0.1, "line A");
  assert.equal(q.lines[0].discountRule, "pct:10");
  assert.equal(q.lines[1].discount, 0);
  near(q.lineDiscount, q.lines[0].discount);
  near(q.discount, q.lineDiscount);
  assert.match(q.discountReason, /(^|,)items(,|$)/);
  sumOk(q);
});

await step("an amount off each piece, and a new price for each piece", async () => {
  const off = Math.round(S.uA / 4);
  const q1 = ok(await admin("POST", "/orders/quote", { lines: [{ productId: S.A, qty: 5, discount: { kind: "off", value: off } }] }));
  near(q1.lines[0].discount, off * 5, "off each");
  const price = Math.round(S.uB * 0.6);
  const q2 = ok(await admin("POST", "/orders/quote", { lines: [{ productId: S.B, qty: 5, discount: { kind: "price", value: price } }] }));
  near(q2.lines[0].discount, (S.uB - price) * 5, "new price");
  near(q2.total - q2.taxTotal - q2.deliveryFee, price * 5, "pays the new price");
  // a "new price" above the normal one gives nothing; more off than the price makes it free, not negative
  const q3 = ok(await admin("POST", "/orders/quote", { lines: [{ productId: S.B, qty: 5, discount: { kind: "price", value: S.uB * 3 } }] }));
  assert.equal(q3.lines[0].discount, 0);
  const q4 = ok(await admin("POST", "/orders/quote", { lines: [{ productId: S.B, qty: 5, discount: { kind: "off", value: S.uB * 3 } }] }));
  near(q4.lines[0].discount, S.uB * 5);
  assert.ok(q4.total >= 0);
});

await step("a percentage over 100 is refused", async () => {
  const r = await admin("POST", "/orders/quote", { lines: [{ productId: S.A, qty: 5, discount: { kind: "pct", value: 150 } }] });
  assert.equal(r.status, 400);
});

await step("item discount + whole-order discount: the order one is counted on what is left", async () => {
  const q = ok(await admin("POST", "/orders/quote", { manualDiscountPct: 10, lines: [{ productId: S.A, qty: 5, discount: { kind: "pct", value: 20 } }, { productId: S.B, qty: 5 }] }));
  const lineOff = S.uA * 5 * 0.2;
  near(q.lineDiscount, lineOff, "line part");
  near(q.orderDiscount, (q.subtotal - lineOff) * 0.1, "order part");
  near(q.discount, q.lineDiscount + q.orderDiscount, "together");
  assert.match(q.discountReason, /items/);
  assert.match(q.discountReason, /manual:10%/);
  sumOk(q);
});

await step("the confirmed order keeps every item discount, on the order and on the receipt link", async () => {
  const o = ok(await admin("POST", "/orders", { methodId: S.cash.id, lines: [{ productId: S.A, qty: 5, discount: { kind: "pct", value: 50 } }, { productId: S.B, qty: 5 }] }), 201);
  const d = ok(await admin("GET", `/orders/${o.id}`)).order;
  const la = d.lines.find((l) => l.productId === S.A);
  near(la.discount, S.uA * 5 * 0.5);
  assert.equal(la.discountRule, "pct:50");
  near(d.lineDiscount, la.discount);
  near(d.discount, la.discount);
  const pub = ok(await anyone("GET", `/public/receipts/${o.receipt.link}`)).receipt;
  assert.equal(pub.order.lineDiscount, d.lineDiscount);
  assert.equal(pub.lines.find((l) => l.discount > 0).discountRule, "pct:50");
  S.order = o;
});

await step("a return credits the discounted price of that item, not the full one", async () => {
  const r = ok(await admin("POST", "/returns", { orderId: S.order.id, settlement: "refund", boxId: S.box.id, lines: [{ productId: S.A, qty: 1, action: "restock" }] }), 201);
  near(r.total, S.uA * 0.5, "half price back");
  const r2 = ok(await admin("POST", "/returns", { orderId: S.order.id, settlement: "refund", boxId: S.box.id, lines: [{ productId: S.B, qty: 1, action: "restock" }] }), 201);
  near(r2.total, S.uB, "the other item: full price");
});

await step("a member without 'edit orders' cannot give an item discount, but can still sell", async () => {
  const roles = ok(await admin("GET", "/roles")).roles;
  ok(await admin("POST", "/users", { name: "Sami", username: "sami", password: "pass1234", roleId: roles.find((r) => r.systemKey === "member").id }), 201);
  ok(await member("POST", "/auth/login", { username: "sami", password: "pass1234" }));
  const r = await member("POST", "/orders", { methodId: S.cash.id, lines: [{ productId: S.A, qty: 5, discount: { kind: "pct", value: 10 } }] });
  assert.equal(r.status, 403);
  ok(await member("POST", "/orders", { methodId: S.cash.id, lines: [{ productId: S.A, qty: 5 }] }), 201);
});

if (failed) {
  console.error(`\n${failed} step(s) failed`);
  process.exit(1);
}
console.log("\nAll good.");
