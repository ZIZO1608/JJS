// Pounds stay what was typed: totals must not move when the dollar moves. Run on a FRESH data folder (npm test does this for you).
import assert from "node:assert/strict";

const BASE = process.env.BASE ?? "http://127.0.0.1:4397";
let cookie = "";
const api = async (method, path, body) => {
  const res = await fetch(BASE + "/api" + path, { method, headers: { "Content-Type": "application/json", Cookie: cookie }, body: body === undefined ? undefined : JSON.stringify(body) });
  const set = res.headers.get("set-cookie");
  if (set) cookie = set.split(";")[0];
  const json = await res.json();
  if (!res.ok) throw new Error(`${method} ${path}: ${res.status} ${JSON.stringify(json).slice(0, 300)}`);
  return json;
};
let failed = 0;
const step = async (name, fn) => {
  try { await fn(); console.log("  ✓", name); } catch (e) { failed++; console.error("  ✗", name, "\n   ", e.message); }
};
let rate = 142.75;
const setRate = (r) => ((rate = r), api("PUT", "/fx/manual", { rate: r }));
/** What the screen shows. */
const shown = (usd) => Math.round(usd * rate);
const d = new Date();
const TODAY = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

console.log("Pounds stay the same API test →", BASE);
await step("a day's sales with a discount, an expense, a purchase and a salary", async () => {
  await api("POST", "/auth/setup", { businessNameAr: "جي جيز", businessNameEn: "JJ's", name: "Owner", username: "jj", password: "secret123", language: "en" });
  await setRate(rate);
  const cat = (await api("POST", "/menu/categories", { nameAr: "سندويش", nameEn: "Sandwiches" })).row;
  const cash = (await api("GET", "/money/methods")).rows.find((m) => m.systemKey === "cash").id;
  const box = (await api("GET", "/money/boxes")).rows.find((b) => b.systemKey === "main_cash");
  await api("POST", "/people/employees", { name: "Ali", payModel: "fixed", baseSalary: 3000, currency: "SYP", payEvery: "week" });
  let i = 0;
  for (const price of [1000, 1400, 650, 2750, 4700, 7660]) {
    if (i === 3) await setRate(142.9); // the rate also moves in the middle of the day
    const p = (await api("POST", "/menu/products", { code: `SW${++i}`, nameAr: `سندويشة ${i}`, nameEn: `Sandwich ${i}`, categoryId: cat.id, price, currency: "SYP", recipe: [], shelfLifeHours: 24 })).row;
    await api("POST", "/orders", { methodId: cash, lines: [{ productId: p.id, qty: 1, optionIds: [] }], ...(price === 7660 ? { manualDiscountAmount: 470 } : {}) });
  }
  await api("POST", "/expenses", { amount: 500, currency: "SYP", boxId: box.id, status: "paid", note: "" });
  const sat = new Date(d); sat.setDate(d.getDate() - ((d.getDay() + 1) % 7));
  await api("POST", `/people/payroll/${sat.getFullYear()}-${String(sat.getMonth() + 1).padStart(2, "0")}-${String(sat.getDate()).padStart(2, "0")}/pay`, { boxId: box.id });
});
const check = async () => {
  const t = (await api("GET", "/reports/dashboard")).today;
  assert.deepEqual([t.salesUsd, t.discountUsd, t.expensesUsd, t.salariesPaidUsd, t.grossProfitUsd, t.collectedUsd].map(shown), [17690, 470, 500, 3000, 17690, 17690]);
  const w = (await api("GET", "/reports/dashboard")).week.at(-1);
  assert.equal(shown(w.salesUsd), 17690);
  const day = await api("GET", `/reports/day?date=${TODAY}`);
  assert.equal(shown(day.net.usd), 14190);
  const exp = (await api("GET", `/expenses?from=${TODAY}&to=${TODAY}`)).rows;
  assert.equal(shown(exp.reduce((s, e) => s + e.amountUsd, 0)), 3500);
};
await step("same pounds at the rate of the moment", check);
for (const r of [143, 150, 120]) await step(`same pounds when the dollar is ${r}`, async () => { await setRate(r); await check(); });
await step("a closed day keeps its pounds", async () => {
  const before = (await api("GET", `/days/${TODAY}`)).report;
  await api("POST", `/days/${TODAY}/close`, { counted: 0 });
  await setRate(155);
  const day = (await api("GET", `/days/${TODAY}`)).day;
  assert.equal(shown(day.totals.salesUsd), 17690);
  assert.equal(shown(day.totals.discountUsd), 470);
  assert.equal(day.totals.orders, before.orders);
  assert.equal(shown((await api("GET", "/days")).rows[0].totals.salesUsd), 17690);
});
await step("with the dollar shown, the stored dollars stay", async () => {
  await api("PUT", "/settings/currency", { defaultCurrency: "USD", hideUsd: false });
  const a = (await api("GET", "/reports/dashboard")).today.salesUsd;
  await setRate(130);
  assert.equal((await api("GET", "/reports/dashboard")).today.salesUsd, a);
  assert.ok(Math.abs(a - 17690 / 142.8) < 0.5);
});
console.log(failed ? `\n${failed} failed` : "\nAll passed");
process.exit(failed ? 1 : 0);
