// Purchases written by value only: a typed name (or a listed material) and an amount, no quantity, no stock.
// Run on a FRESH data folder (npm test does this for you).
import assert from "node:assert/strict";

const BASE = process.env.BASE ?? "http://127.0.0.1:4397";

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
const S = {};
const p2 = (n) => String(n).padStart(2, "0");
const d = new Date();
const TODAY = `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const report = async () => ok(await admin("GET", `/reports/range?from=${TODAY}&to=${TODAY}`));
const stock = async (id) => ok(await admin("GET", "/stock/items")).rows.find((i) => i.id === id);
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 0.01, `${m}: ${a} ≠ ${b}`);

console.log("Purchase extras API test →", BASE);

await step("setup", async () => {
  ok(await admin("POST", "/auth/setup", { businessNameAr: "جي جيز", businessNameEn: "JJ's", name: "Owner", username: "jj", password: "secret123", language: "en" }), 201);
  ok(await admin("POST", "/system/demo-data"));
  ok(await admin("PUT", "/fx/manual", { rate: 10000 }));
  S.box = ok(await admin("GET", "/money/boxes")).rows.find((b) => b.systemKey === "main_cash");
  S.sup = ok(await admin("POST", "/purchases/suppliers", { name: "Souk" }), 201);
  S.sup = S.sup.row ?? S.sup.supplier ?? S.sup;
  S.known = ok(await admin("GET", "/stock/items")).rows.find((i) => i.kind !== "product" && i.avgCostUsd > 0);
  assert.ok(S.known, "a demo material with a cost");
  S.before = await report();
});

await step("lettuce by name and amount only: on the invoice, owed to the supplier, a cost of the day", async () => {
  const moves = ok(await admin("GET", "/stock/items")).rows.length;
  const p = ok(await admin("POST", "/purchases", { supplierId: S.sup.id, currency: "SYP", extras: [{ name: "خس", amount: 50000 }] }), 201).purchase;
  assert.equal(p.total, 50000);
  assert.equal(p.due, 50000);
  assert.deepEqual(p.extras, [{ itemId: null, name: "خس", qtyNote: "", amount: 50000 }]);
  assert.equal(p.lines.length, 0);
  assert.equal(ok(await admin("GET", "/stock/items")).rows.length, moves, "no material was created");
  const r = await report();
  near(r.expensesUsd - S.before.expensesUsd, 5, "expenses");
  near(r.netUsd - S.before.netUsd, -5, "net");
  near(ok(await admin("GET", "/purchases/debts")).rows.find((x) => x.id === S.sup.id).totalDueUsd, 5, "debt");
  const row = ok(await admin("GET", "/purchases")).rows.find((x) => x.id === p.id);
  assert.deepEqual(row.extraNames, ["خس"]);
});

await step("mixed with a normal line: transport is shared, only the normal line enters stock", async () => {
  const before = await stock(S.known.id);
  const r0 = await report();
  const p = ok(await admin("POST", "/purchases", { currency: "USD", transport: 2, lines: [{ itemId: S.known.id, qty: 10, unitPrice: 1 }], extras: [{ name: "Bags", qtyNote: "13 bags", amount: 10 }] }), 201).purchase;
  assert.equal(p.total, 22);
  assert.equal(p.extras[0].qtyNote, "13 bags");
  near((await stock(S.known.id)).qty - before.qty, 10, "stock");
  near((await report()).expensesUsd - r0.expensesUsd, 11, "its amount plus half the transport");
});

await step("a listed material without a quantity: no stock, and no double cost when recipes already charge it", async () => {
  const before = await stock(S.known.id);
  const r0 = await report();
  const p = ok(await admin("POST", "/purchases", { currency: "USD", extras: [{ itemId: S.known.id, amount: 7 }] }), 201).purchase;
  assert.equal(p.extras[0].name, S.known.nameAr);
  const after = await stock(S.known.id);
  assert.equal(after.qty, before.qty);
  assert.equal(after.avgCostUsd, before.avgCostUsd);
  near((await report()).expensesUsd, r0.expensesUsd, "expenses unchanged");
});

await step("nameless, zero or empty invoices are refused", async () => {
  for (const body of [{ extras: [{ amount: 5 }] }, { extras: [{ name: "خس", amount: 0 }] }, { extras: [] }, { extras: [{ itemId: "nope", amount: 5 }] }]) assert.equal((await admin("POST", "/purchases", { currency: "USD", ...body })).status, 400);
});

await step("the purchases CSV names what was bought", async () => {
  const r = await admin("GET", `/reports/export/purchases.csv?from=${TODAY}&to=${TODAY}`);
  assert.equal(r.status, 200);
  assert.ok(String(r.json).includes("خس"));
});

console.log(failed ? `\n${failed} step(s) failed` : "\nAll purchase extras checks passed");
process.exit(failed ? 1 : 0);
