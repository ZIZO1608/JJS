// Automatic volume discounts: "20 pieces or more in the whole order → X off every piece", the "add 2 more" hint,
// where a rule applies (portal / shop), the QR-room order lookup and the Sham Cash QR on the digital invoice.
// Run on a FRESH data folder (npm test does this for you).
// The "digital receipt" QR: each receipt carries a signed link, and /api/public/receipts/<link> shows that one
// receipt without a login, never another one, and never costs, notes or the client's phone and balance.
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
const anyone = client();
const S = {};


await step("setup and sample data", async () => {
  ok(await admin("POST", "/auth/setup", { businessNameAr: "جي جيز", businessNameEn: "JJ's", name: "Owner", username: "jj", password: "secret123", language: "en" }), 201);
  ok(await admin("POST", "/system/demo-data"));
  S.products = ok(await admin("GET", "/menu/catalog")).products.filter((p) => p.active !== false);
  S.methods = ok(await admin("GET", "/money/methods")).rows;
  S.cash = S.methods.find((m) => m.systemKey === "cash");
});
const lines = (n) => [{ productId: S.products[0].id, qty: n - 1, optionIds: [] }, { productId: S.products[1].id, qty: 1, optionIds: [] }];

await step("no rules: no volume discount, no hint", async () => {
  const q = ok(await admin("POST", "/orders/quote", { lines: lines(18) }));
  assert.equal(q.volume.applied, null);
  assert.equal(q.volume.next, null);
  S.currency = q.currency;
  S.per = q.currency === "SYP" ? 1000 : 0.25;
  S.base = q;
});

await step("admin adds a rule; 18 pieces get the 'add 2 more' hint, counted over the whole order", async () => {
  S.rule = ok(await admin("POST", "/clients/discount-rules", { nameAr: "حسم 20+", nameEn: "Bulk 20+", minQty: 20, amountPerPiece: S.per, currency: S.currency, appliesTo: "all" }), 201).row;
  const q = ok(await admin("POST", "/orders/quote", { lines: lines(18) }));
  assert.equal(q.volume.applied, null);
  assert.equal(q.volume.next.missing, 2);
  assert.equal(q.volume.next.perPiece, S.per);
  assert.equal(q.discount, S.base.discount);
});

await step("20 pieces (two products) get the discount on every piece, on top of the rest", async () => {
  const q = ok(await admin("POST", "/orders/quote", { lines: lines(20) }));
  assert.ok(q.volume.applied, "applied");
  assert.equal(q.volume.applied.amount, Math.round(S.per * 20 * 100) / 100);
  assert.match(q.discountReason, /volume:20\+/);
  assert.equal(q.volume.next, null);
  assert.ok(Math.abs(q.total - (q.subtotal - q.discount + q.taxTotal + q.deliveryFee)) < 0.02);
  const o = ok(await admin("POST", "/orders", { methodId: S.cash.id, lines: lines(20) }), 201);
  assert.ok(o.receipt.order.discount >= q.volume.applied.amount - 0.01, "order keeps it");
  assert.match(o.receipt.order.discountReason, /volume/);
  S.order = o;
});

await step("a portal-only rule does not touch shop orders; a switched-off rule does nothing", async () => {
  ok(await admin("PUT", `/clients/discount-rules/${S.rule.id}`, { nameAr: "حسم 20+", nameEn: "Bulk 20+", minQty: 20, amountPerPiece: S.per, currency: S.currency, appliesTo: "portal" }));
  assert.equal(ok(await admin("POST", "/orders/quote", { lines: lines(20) })).volume.applied, null);
  ok(await admin("PUT", `/clients/discount-rules/${S.rule.id}`, { nameAr: "حسم 20+", nameEn: "Bulk 20+", minQty: 20, amountPerPiece: S.per, currency: S.currency, appliesTo: "all", active: false }));
  assert.equal(ok(await admin("POST", "/orders/quote", { lines: lines(20) })).volume.applied, null);
});

await step("bad rules are refused", async () => {
  assert.equal((await admin("POST", "/clients/discount-rules", { nameAr: "x", nameEn: "x", minQty: 1, amountPerPiece: 5, currency: "USD" })).status, 400);
  assert.equal((await admin("POST", "/clients/discount-rules", { nameAr: "x", nameEn: "x", minQty: 10, amountPerPiece: 0, currency: "USD" })).status, 400);
});

await step("QR room: find an order by number gets its invoice link", async () => {
  const r = ok(await admin("GET", `/orders/find?number=${S.order.number}`));
  assert.equal(r.order.id, S.order.id);
  assert.ok(r.link.startsWith(S.order.id + "."));
  assert.equal((await admin("GET", "/orders/find?number=999999")).status, 404);
  S.link = r.link;
});

await step("digital invoice: list price per line, the shop's Sham Cash QR from the start, and a new upload replaces it", async () => {
  let rc = ok(await anyone("GET", `/public/receipts/${S.link}`)).receipt;
  assert.ok(rc.lines.every((l) => typeof l.listPrice === "number"));
  assert.equal(rc.payQrs.length, 1, "the shop's Sham Cash QR is filled in at start");
  assert.ok(rc.payQrs[0].qrImage.startsWith("data:image/png;base64,"));
  const sham = S.methods.find((m) => m.systemKey === "sham");
  const png = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  ok(await admin("PUT", `/money/methods/${sham.id}`, { nameAr: sham.nameAr, nameEn: sham.nameEn, kind: sham.kind, boxId: sham.boxId, sort: sham.sort, active: true, qrImage: png }));
  rc = ok(await anyone("GET", `/public/receipts/${S.link}`)).receipt;
  assert.equal(rc.payQrs.length, 1);
  assert.equal(rc.payQrs[0].qrImage, png);
  assert.equal((await admin("PUT", `/money/methods/${sham.id}`, { ...sham, qrImage: "javascript:alert(1)" })).status, 400, "only real pictures");
});

if (failed) {
  console.error(`\n${failed} step(s) failed`);
  process.exit(1);
}
console.log("\nAll good.");
