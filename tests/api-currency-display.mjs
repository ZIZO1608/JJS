// "No dollar anywhere": the hideUsd switch and today's rate reach every screen (staff app, portal, public menu),
// and the live rate card gets the recent rates. Run on a FRESH data folder (npm test does this for you).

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

await step("setup", async () => {
  ok(await admin("POST", "/auth/setup", { businessNameAr: "جي جيز", businessNameEn: "JJ's", name: "Owner", username: "jj", password: "secret123", language: "en" }), 201);
  ok(await admin("PUT", "/fx/manual", { rate: 140 }));
});

await step("the dollar is hidden by default and every screen gets the rate", async () => {
  const app = ok(await admin("GET", "/system/app-settings"));
  assert.deepEqual(app.display, { hideUsd: true, rate: 140 });
  assert.deepEqual(ok(await anyone("GET", "/portal/info")).display, { hideUsd: true, rate: 140 });
  const cfg = ok(await admin("GET", "/system/public-menu"));
  ok(await admin("PUT", "/system/public-menu", { ...cfg, enabled: true }));
  assert.deepEqual(ok(await anyone("GET", "/public/menu")).display, { hideUsd: true, rate: 140 });
});

await step("the rate card gets today's rate and the recent ones", async () => {
  ok(await admin("PUT", "/fx/manual", { rate: 141.5 }));
  const c = ok(await admin("GET", "/fx/current"));
  assert.equal(c.rate, 141.5);
  assert.equal(c.hideUsd, true);
  assert.ok(Array.isArray(c.trend) && c.trend.length >= 2);
  assert.equal(c.trend[c.trend.length - 1].rate, 141.5, "oldest first, newest last");
  assert.equal((await anyone("GET", "/fx/current")).status, 401);
});

await step("showing the dollar again, and hiding it sets new entries to Syrian pounds", async () => {
  ok(await admin("PUT", "/settings/currency", { defaultCurrency: "USD", hideUsd: false }));
  let app = ok(await admin("GET", "/system/app-settings"));
  assert.equal(app.display.hideUsd, false);
  assert.equal(app.defaultCurrency, "USD");
  ok(await admin("PUT", "/settings/currency", { defaultCurrency: "USD", hideUsd: true }));
  app = ok(await admin("GET", "/system/app-settings"));
  assert.equal(app.display.hideUsd, true);
  assert.equal(app.defaultCurrency, "SYP");
});

await step("with the dollar hidden a pounds price stays exact in the basket (160 never becomes 161)", async () => {
  ok(await admin("PUT", "/fx/manual", { rate: 11500 }));
  const cat = ok(await admin("POST", "/menu/categories", { nameAr: "سندويشات", nameEn: "Sandwiches", sort: 1 }), 201).row;
  const body = (nameEn, price, currency) => ({ categoryId: cat.id, nameAr: nameEn, nameEn, price, currency, shelfLifeHours: 24 });
  ok(await admin("POST", "/menu/products", body("Mortadella", 160, "SYP")), 201);
  ok(await admin("POST", "/menu/products", body("Turkey", 2.5, "USD")), 201);
  const p = Object.fromEntries(ok(await admin("GET", "/menu/catalog")).products.map((x) => [x.nameEn, x]));
  const q = ok(await admin("POST", "/orders/quote", { lines: [{ productId: p.Mortadella.id, qty: 7 }, { productId: p.Turkey.id, qty: 1 }] }));
  assert.equal(q.currency, "SYP");
  assert.equal(q.lines[0].unitPrice, 160);
  assert.equal(q.lines[0].lineTotal, 1120);
  assert.equal(q.lines[1].unitPrice, 28750); // 2.50 × 11,500
  assert.equal(q.total, 1120 + 28750);
});

if (failed) { console.error(`\n${failed} step(s) failed`); process.exit(1); }
console.log("\nAll currency display steps passed");
