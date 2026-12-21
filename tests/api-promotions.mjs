// Automatic offers: gift pieces (client picks / shop picks / fixed), "for every" repeats, money off the order,
// which offers combine, products and categories, dates / days / hours, first order, per-client limits,
// total uses, the portal flow, staff picking gifts on accept, and the offers report.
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
    return { status: res.status, json };
  };
}
let failed = 0;
const step = async (name, fn) => {
  try { await fn(); console.log("  ✓", name); } catch (e) { failed++; console.error("  ✗", name, "\n   ", e.message); }
};
const ok = (r, code = 200) => { if (r.status !== code) throw new Error(`expected ${code}, got ${r.status}: ${JSON.stringify(r.json).slice(0, 400)}`); return r.json; };

const admin = client();
const sara = client();
const S = {};
const rules = [];

console.log("Automatic offers API test →", BASE);

await step("setup: demo data, a client with a portal login", async () => {
  ok(await admin("POST", "/auth/setup", { businessNameAr: "جي جيز", businessNameEn: "JJ's", name: "Owner", username: "jj", password: "secret123", language: "en" }), 201);
  ok(await admin("POST", "/system/demo-data"));
  S.products = ok(await admin("GET", "/menu/catalog")).products.filter((p) => p.active !== false);
  S.a = S.products[0];
  S.b = S.products[1];
  // a product from another category that sells without add-ons
  for (const p of S.products.filter((p) => p.categoryId && p.categoryId !== S.a.categoryId && p.id !== S.b.id)) {
    if ((await admin("POST", "/orders/quote", { lines: [{ productId: p.id, qty: 1, optionIds: [] }] })).status === 200) {
      S.other = p;
      break;
    }
  }
  assert.ok(S.other, "a second category to test with");
  S.cash = ok(await admin("GET", "/money/methods")).rows.find((m) => m.systemKey === "cash");
  const r = ok(await admin("POST", "/clients", { type: "individual", name: "سارة", phone: "0944 111 222", creditLimitUsd: 1000, portalAccess: true, portalUsername: "sara", portalPassword: "sarapass1" }), 201);
  S.sara = r.row.id;
  ok(await sara("POST", "/portal/login", { username: "sara", password: "sarapass1" }));
  S.currency = ok(await admin("POST", "/orders/quote", { lines: [{ productId: S.a.id, qty: 1, optionIds: [] }] })).currency;
});

const lines = (n, p = S.a) => [{ productId: p.id, qty: n, optionIds: [] }];
const quote = (body) => admin("POST", "/orders/quote", body).then(ok);
const rule = async (body) => {
  const r = ok(await admin("POST", "/clients/discount-rules", { currency: S.currency, ...body }), 201).row;
  rules.push(r.id);
  return r;
};
const offAll = async () => {
  for (const id of rules.splice(0)) ok(await admin("DELETE", `/clients/discount-rules/${id}`));
};

await step("the settings refuse an offer that makes no sense", async () => {
  const bad = (b) => admin("POST", "/clients/discount-rules", { nameAr: "x", nameEn: "x", currency: S.currency, ...b });
  assert.equal((await bad({ kind: "gift", minQty: 10, giftQty: 0, giftProductIds: [S.a.id] })).status, 400, "no gift pieces");
  assert.equal((await bad({ kind: "gift", minQty: 10, giftQty: 2, giftProductIds: [] })).status, 400, "no gift products");
  assert.equal((await bad({ kind: "gift", minQty: 10, giftQty: 2, giftMode: "fixed", giftProductIds: [S.a.id, S.b.id] })).status, 400, "fixed = one product");
  assert.equal((await bad({ kind: "order_off", trigger: "amount", minAmount: 0, pct: 10 })).status, 400, "no amount to reach");
  assert.equal((await bad({ kind: "order_off", minQty: 5 })).status, 400, "nothing off");
  assert.equal((await bad({ kind: "order_off", minQty: 5, pct: 10, startDate: "2026-12-10", endDate: "2026-12-01" })).status, 400, "ends before it starts");
  assert.equal((await bad({ kind: "order_off", minQty: 5, pct: 10, audience: "tags" })).status, 400, "tags but none chosen");
  assert.equal((await bad({ kind: "order_off", minQty: 5, pct: 10, fromTime: "25:00" })).status, 400, "bad hour");
});

await step("gift offer: 9 pieces get the hint, 10 get 2 free pieces to pick; picks become free lines", async () => {
  S.gift = await rule({ nameAr: "هدية 10", nameEn: "Gift 10", kind: "gift", minQty: 10, giftQty: 2, giftMode: "client", giftProductIds: [S.a.id, S.b.id] });
  assert.deepEqual(S.gift.giftProductIds, [S.a.id, S.b.id], "lists come back as lists");
  const q9 = await quote({ lines: lines(9) });
  const hint = q9.promos.next.find((n) => n.id === S.gift.id);
  assert.equal(hint.missingQty, 1);
  assert.equal(hint.giftQty, 2);
  const q10 = await quote({ lines: lines(10) });
  const g = q10.promos.applied.find((p) => p.id === S.gift.id);
  assert.equal(g.giftQty, 2);
  assert.equal(g.giftMissing, 2, "nothing picked yet ");
  assert.equal(g.giftChoices.length, 2);
  const picked = await quote({ lines: lines(10), gifts: [{ ruleId: S.gift.id, productId: S.b.id, qty: 5 }] });
  const giftLine = picked.lines.find((l) => l.discountRule === `gift:${S.gift.id}`);
  assert.equal(giftLine.qty, 2, "never more than the offer gives");
  assert.equal(giftLine.freeQty, 2);
  assert.equal(picked.total, q10.total, "gifts cost the client nothing");
  assert.equal(picked.giftFree, 2, "giftFree");
  assert.equal(picked.freeItems, q10.freeItems + 2);
  // a product that isn't one of the choices is ignored
  const wrong = await quote({ lines: lines(10), gifts: [{ ruleId: S.gift.id, productId: S.other.id, qty: 2 }] });
  assert.equal(wrong.promos.applied.find((p) => p.id === S.gift.id).giftMissing, 2, "wrong pick");
});

await step("the order keeps the gift lines and the offer is logged; gifts are counted as free pieces", async () => {
  const o = ok(await admin("POST", "/orders", { clientId: S.sara, methodId: S.cash.id, lines: lines(10), gifts: [{ ruleId: S.gift.id, productId: S.a.id, qty: 2 }] }), 201);
  const d = ok(await admin("GET", `/orders/${o.id}`)).order;
  const gl = d.lines.find((l) => l.discountRule === `gift:${S.gift.id}`);
  assert.equal(gl.qty, 2);
  assert.equal(gl.freeQty, 2);
  assert.equal(d.itemsCount - d.freeItems, 10, "gift pieces are counted as free");
  S.firstOrder = o.id;
});

await step("'for every': every 10 pieces → 2 gifts, 25 pieces → 4", async () => {
  ok(await admin("PUT", `/clients/discount-rules/${S.gift.id}`, { nameAr: "هدية 10", nameEn: "Gift 10", currency: S.currency, kind: "gift", minQty: 10, giftQty: 2, giftMode: "client", giftProductIds: [S.a.id, S.b.id], repeat: true }));
  const q = await quote({ lines: lines(25) });
  assert.equal(q.promos.applied.find((p) => p.id === S.gift.id).giftQty, 4);
});

await step("fixed gift is added by itself; staff-picked gifts aren't the client's to choose", async () => {
  await offAll();
  S.fixed = await rule({ nameAr: "ثابتة", nameEn: "Fixed", kind: "gift", minQty: 5, giftQty: 1, giftMode: "fixed", giftProductIds: [S.b.id] });
  const q = await quote({ lines: lines(5) });
  const gl = q.lines.find((l) => l.discountRule === `gift:${S.fixed.id}`);
  assert.equal(gl.productId, S.b.id);
  assert.equal(gl.qty, 1);
  await offAll();
  S.staffGift = await rule({ nameAr: "المحل بيختار", nameEn: "Shop picks", kind: "gift", minQty: 5, giftQty: 3, giftMode: "staff", giftProductIds: [S.a.id, S.b.id] });
  const pq = ok(await sara("POST", "/portal/quote", { lines: lines(5), gifts: [{ ruleId: S.staffGift.id, productId: S.a.id, qty: 3 }] }));
  const sg = pq.promos.applied.find((p) => p.id === S.staffGift.id);
  assert.equal(sg.giftMissing, 3, "the client's pick is ignored for a shop-picked gift");
  // staff at the counter can pick it
  const sq = await quote({ lines: lines(5), gifts: [{ ruleId: S.staffGift.id, productId: S.a.id, qty: 3 }] });
  assert.equal(sq.promos.applied.find((p) => p.id === S.staffGift.id).giftMissing, 0);
});

await step("portal request: staff see the gift to pick and choose it on accept", async () => {
  const r = ok(await sara("POST", "/portal/order-requests", { fulfilment: "pickup", paymentChoice: "on_account", note: "", lines: lines(6) }), 201);
  const list = ok(await admin("GET", "/requests/orders")).rows;
  const row = list.find((x) => x.id === r.id);
  const offer = row.giftOffers.find((g) => g.id === S.staffGift.id);
  assert.equal(offer.giftMissing, 3);
  const acc = ok(await admin("POST", `/requests/orders/${r.id}/accept`, { gifts: [{ ruleId: S.staffGift.id, productId: S.b.id, qty: 3 }] }));
  const d = ok(await admin("GET", `/orders/${acc.orderId}`)).order;
  const gl = d.lines.find((l) => l.discountRule === `gift:${S.staffGift.id}`);
  assert.equal(gl.productId, S.b.id);
  assert.equal(gl.qty, 3);
});

await step("the portal lists today's offers for the client, with the gift names", async () => {
  const rows = ok(await sara("GET", "/portal/offers")).rows;
  const o = rows.find((r) => r.id === S.staffGift.id);
  assert.equal(o.giftQty, 3);
  assert.deepEqual(o.gifts.map((g) => g.id), [S.a.id, S.b.id]);
  assert.equal(o.audienceIds, undefined, "no settings the client shouldn't see");
});

await step("portal request: the client's own gift pick is kept and becomes the gift line", async () => {
  await offAll();
  S.clientGift = await rule({ nameAr: "إنت بتختار", nameEn: "You pick", kind: "gift", minQty: 4, giftQty: 2, giftMode: "client", giftProductIds: [S.a.id, S.b.id] });
  const r = ok(await sara("POST", "/portal/order-requests", { fulfilment: "pickup", paymentChoice: "on_account", note: "", lines: lines(4), gifts: [{ ruleId: S.clientGift.id, productId: S.b.id, qty: 2 }] }), 201);
  const mine = ok(await sara("GET", `/portal/order-requests/${r.id}`)).request;
  assert.ok(mine.lines.some((l) => l.freeQty === 2 && l.qty === 2), "the client sees the gift line");
  const acc = ok(await admin("POST", `/requests/orders/${r.id}/accept`, {}));
  const d = ok(await admin("GET", `/orders/${acc.orderId}`)).order;
  assert.equal(d.lines.find((l) => l.discountRule === `gift:${S.clientGift.id}`).productId, S.b.id);
  // changing the invoice starts from the same cart and the same gift pick
  const draft = ok(await sara("GET", `/portal/order-requests/${r.id}/edit-draft`));
  assert.equal(draft.lines.reduce((s, l) => s + l.qty, 0), 4, "gift lines are not in the cart");
  assert.deepEqual(draft.gifts, [{ ruleId: S.clientGift.id, productId: S.b.id, qty: 2 }]);
});

await step("money off the order: by amount, percentage, and which offers combine", async () => {
  await offAll();
  const base = await quote({ lines: lines(10) });
  const paid = base.subtotal - base.discount;
  const per = S.currency === "SYP" ? 100 : 0.05;
  S.piece = await rule({ nameAr: "عالقطعة", nameEn: "Per piece", kind: "per_piece", minQty: 10, amountPerPiece: per });
  S.pct = await rule({ nameAr: "10٪", nameEn: "10%", kind: "order_off", trigger: "amount", minAmount: Math.floor(paid / 2), pct: 10, stacks: true });
  const both = await quote({ lines: lines(10) });
  assert.equal(both.promos.applied.length, 2, "both combine");
  assert.equal(both.volume.applied.id, S.piece.id, "the old per-piece field still says it");
  // the percentage stops combining: the order gets the one worth more alone (10% > 10 × small amount)
  ok(await admin("PUT", `/clients/discount-rules/${S.pct.id}`, { nameAr: "10٪", nameEn: "10%", currency: S.currency, kind: "order_off", trigger: "amount", minAmount: Math.floor(paid / 2), pct: 10, stacks: false }));
  const alone = await quote({ lines: lines(10) });
  assert.deepEqual(alone.promos.applied.map((p) => p.id), [S.pct.id]);
  assert.ok(Math.abs(alone.promos.applied[0].amount - paid * 0.1) <= 1, "10% of what is paid");
  // under the amount: a hint with what is missing
  const small = await quote({ lines: lines(1) });
  const hint = small.promos.next.find((n) => n.id === S.pct.id);
  assert.ok(hint.missingAmount > 0);
});

await step("products and categories: only those count", async () => {
  await offAll();
  S.only = await rule({ nameAr: "صنف", nameEn: "One product", kind: "order_off", minQty: 3, amountOff: S.currency === "SYP" ? 1000 : 1, productIds: [S.b.id] });
  assert.equal((await quote({ lines: lines(5, S.a) })).promos.applied.length, 0, "other products don't count");
  assert.equal((await quote({ lines: [...lines(5, S.a), ...lines(3, S.b)] })).promos.applied.length, 1);
  await offAll();
  S.cat = await rule({ nameAr: "تصنيف", nameEn: "Category", kind: "order_off", minQty: 3, amountOff: S.currency === "SYP" ? 1000 : 1, categoryIds: [S.other.categoryId] });
  assert.equal((await quote({ lines: lines(3, S.other) })).promos.applied.length, 1);
});

await step("dates, week days and hours", async () => {
  await offAll();
  const now = new Date();
  const p = (n) => String(n).padStart(2, "0");
  const today = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
  const base = { nameAr: "وقت", nameEn: "Time", kind: "order_off", minQty: 1, pct: 5 };
  const r1 = await rule({ ...base, days: [(now.getDay() + 1) % 7] });
  assert.equal((await quote({ lines: lines(2) })).promos.applied.length, 0, "not today");
  await offAll();
  await rule({ ...base, days: [now.getDay()], startDate: today, endDate: today });
  assert.equal((await quote({ lines: lines(2) })).promos.applied.length, 1, "today");
  await offAll();
  await rule({ ...base, startDate: "2020-01-01", endDate: "2020-01-31" });
  assert.equal((await quote({ lines: lines(2) })).promos.applied.length, 0, "ended");
  await offAll();
  const h = now.getHours();
  await rule({ ...base, fromTime: `${p((h + 2) % 24)}:00`, toTime: `${p((h + 3) % 24)}:00` });
  assert.equal((await quote({ lines: lines(2) })).promos.applied.length, 0, "outside the hours");
  await offAll();
  await rule({ ...base, fromTime: `${p((h + 23) % 24)}:00`, toTime: `${p((h + 1) % 24)}:59` });
  assert.equal((await quote({ lines: lines(2) })).promos.applied.length, 1, "inside the hours (also across midnight)");
  void r1;
});

await step("first order only, once per client, and a total number of uses", async () => {
  await offAll();
  const fresh = ok(await admin("POST", "/clients", { type: "individual", name: "Nour", creditLimitUsd: 1000, portalAccess: false }), 201).row.id;
  S.first = await rule({ nameAr: "أول طلب", nameEn: "First order", kind: "order_off", minQty: 1, pct: 20, audience: "first_order" });
  assert.equal((await quote({ clientId: fresh, lines: lines(2) })).promos.applied.length, 1, "new client");
  assert.equal((await quote({ clientId: S.sara, lines: lines(2) })).promos.applied.length, 0, "has ordered before");
  assert.equal((await quote({ lines: lines(2) })).promos.applied.length, 0, "walk-in: no client to check");
  await offAll();
  S.once = await rule({ nameAr: "مرة", nameEn: "Once", kind: "order_off", minQty: 1, pct: 5, limitPer: "once" });
  ok(await admin("POST", "/orders", { clientId: fresh, methodId: S.cash.id, lines: lines(2) }), 201);
  assert.equal((await quote({ clientId: fresh, lines: lines(2) })).promos.applied.length, 0, "already used it");
  assert.equal((await quote({ clientId: S.sara, lines: lines(2) })).promos.applied.length, 1, "another client still can");
  await offAll();
  S.max = await rule({ nameAr: "أول واحد", nameEn: "First one", kind: "order_off", minQty: 1, pct: 5, maxUses: 1 });
  const o = ok(await admin("POST", "/orders", { methodId: S.cash.id, lines: lines(2) }), 201);
  assert.equal((await quote({ lines: lines(2) })).promos.applied.length, 0, "used up");
  // a cancelled order gives the use back
  ok(await admin("POST", `/orders/${o.id}/cancel`, { reason: "test" }));
  assert.equal((await quote({ lines: lines(2) })).promos.applied.length, 1, "back after the cancel");
});

await step("the offers report: orders, money off and gift pieces per offer", async () => {
  const now = new Date();
  const p = (n) => String(n).padStart(2, "0");
  const today = `${now.getFullYear()}-${p(now.getMonth() + 1)}-${p(now.getDate())}`;
  const rep = ok(await admin("GET", `/clients/discount-rules/report?from=${today}&to=${today}`)).rows;
  const g = rep.find((r) => r.ruleId === S.gift.id);
  assert.equal(g.orders, 1);
  assert.equal(g.giftQty, 2);
  assert.ok(rep.find((r) => r.ruleId === S.staffGift.id).giftQty === 3);
  assert.ok(rep.find((r) => r.ruleId === S.once.id).amountUsd > 0);
});

console.log(failed ? `\n${failed} offer step(s) failed` : "\nAll automatic offer steps passed");
process.exit(failed ? 1 : 0);
