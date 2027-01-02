// Quick purchases with written details, and weekly pay settled on Saturdays. Run on a FRESH data folder (npm test does this for you).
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
const manager = client();
const S = {};
const p2 = (n) => String(n).padStart(2, "0");
const iso = (d) => `${d.getFullYear()}-${p2(d.getMonth() + 1)}-${p2(d.getDate())}`;
const now = new Date();
const TODAY = iso(now);
const saturday = (weeks = 0) => { const d = new Date(now); d.setDate(d.getDate() - ((d.getDay() + 1) % 7) + weeks * 7); return iso(d); };
const report = async () => ok(await admin("GET", `/reports/range?from=${TODAY}&to=${TODAY}`));
const balance = async () => ok(await admin("GET", "/money/boxes")).rows.find((b) => b.systemKey === "main_cash").balance;
const near = (a, b, m) => assert.ok(Math.abs(a - b) < 0.02, `${m}: ${a} ≠ ${b}`);

console.log("Quick purchases & weekly pay API test →", BASE);

await step("setup", async () => {
  ok(await admin("POST", "/auth/setup", { businessNameAr: "جي جيز", businessNameEn: "JJ's", name: "Owner", username: "jj", password: "secret123", language: "en" }), 201);
  ok(await admin("PUT", "/fx/manual", { rate: 100 }));
  S.box = ok(await admin("GET", "/money/boxes")).rows.find((b) => b.systemKey === "main_cash");
  ok(await admin("POST", "/money/opening", { boxId: S.box.id, amount: S.box.currency === "USD" ? 50 : 5000 }));
  S.inBox = S.box.currency === "USD" ? 0.01 : 1; // pounds → box currency
  const emp = async (name, baseSalary, payEvery) => ok(await admin("POST", "/people/employees", { name, payModel: "fixed", baseSalary, currency: "SYP", ...(payEvery ? { payEvery } : {}) }), 201).row;
  S.a = await emp("Ali", 300, "week");
  S.b = await emp("Badr", 200, "week");
  S.m = await emp("Monthly", 900);
});

await step("one amount, paid in full, details written later", async () => {
  const b0 = await balance();
  const r0 = await report();
  const p = ok(await admin("POST", "/purchases", { currency: "SYP", extras: [{ name: "مشتريات", amount: 250 }], paid: 250, boxId: S.box.id }), 201).purchase;
  assert.equal(p.due, 0);
  assert.equal(p.supplierId, null);
  near(b0 - (await balance()), 250 * S.inBox, "box");
  near((await report()).expensesUsd - r0.expensesUsd, 2.5, "a cost of the day");
  const note = "حلوم 100\nخردل 50\nقشقوان 100";
  assert.equal(ok(await admin("PUT", `/purchases/${p.id}/note`, { note })).purchase.note, note);
  const row = ok(await admin("GET", "/purchases")).rows.find((x) => x.id === p.id);
  assert.equal(row.note, note);
  assert.equal(row.total, 250);
  assert.equal((await admin("PUT", "/purchases/nope/note", { note })).status, 404);
  S.p = p;
});

await step("a role that may only record purchases: no list, no debts, no edits", async () => {
  const role = ok(await admin("GET", "/roles")).roles.find((r) => r.systemKey === "manager");
  ok(await admin("POST", "/users", { name: "Rami", username: "rami", password: "pass1234", roleId: role.id }), 201);
  ok(await manager("POST", "/auth/login", { username: "rami", password: "pass1234" }));
  const body = { currency: "SYP", extras: [{ name: "مشتريات", amount: 10 }], paid: 10, boxId: S.box.id };
  assert.equal((await manager("POST", "/purchases", body)).status, 403, "not until the owner allows it");
  ok(await admin("PUT", `/roles/${role.id}`, { nameAr: role.nameAr, nameEn: role.nameEn, permissions: [...role.permissions, "purchasing:create"] }));
  ok(await manager("POST", "/purchases", body), 201);
  for (const path of ["/purchases", "/purchases/debts", `/purchases/${S.p.id}`]) assert.equal((await manager("GET", path)).status, 403, path);
  assert.equal((await manager("PUT", `/purchases/${S.p.id}/note`, { note: "x" })).status, 403);
});

await step("weekly sheet: only weekly people, for the seven days before Saturday", async () => {
  const s = ok(await admin("GET", `/people/payroll/${saturday()}`));
  assert.deepEqual(s.rows.map((r) => [r.name, r.baseAmount]), [["Ali", 300], ["Badr", 200]]);
  assert.deepEqual(s.others.map((o) => o.name), ["Monthly"]);
  const sunday = new Date(`${saturday()}T12:00:00`);
  sunday.setDate(sunday.getDate() + 1);
  for (const bad of [iso(sunday), "2027-13", "2027-02-31", "week"]) assert.equal((await admin("GET", `/people/payroll/${bad}`)).status, 400, bad);
});

await step("pay the week with a changed amount and an advance: box, report, once only", async () => {
  ok(await admin("POST", "/people/advances", { employeeId: S.b.id, amount: 50, currency: "SYP" }), 201);
  const b0 = await balance();
  const r0 = await report();
  ok(await admin("POST", `/people/payroll/${saturday()}/pay`, { boxId: S.box.id, amounts: { [S.a.id]: 350 } }));
  near(b0 - (await balance()), (350 + 150) * S.inBox, "350 + (200 − 50 advance)");
  near((await report()).salariesUsd - r0.salariesUsd, 5.5, "salaries on the day they were paid");
  const s = ok(await admin("GET", `/people/payroll/${saturday()}`));
  assert.equal(s.status, "paid");
  near(s.rows.find((r) => r.name === "Ali").netUsd, 3.5, "slip");
  assert.equal((await admin("POST", `/people/payroll/${saturday()}/pay`, { boxId: S.box.id })).status, 409);
  // the daily screens show it too
  const d = ok(await admin("GET", "/reports/dashboard")).today;
  near(d.salariesPaidUsd, 5.5, "dashboard");
  const { profit, net } = ok(await admin("GET", `/reports/day?date=${TODAY}`));
  near(net.usd, profit.usd - net.expensesUsd - net.wasteUsd - 5.5, "my day net");
  const paid = ok(await admin("GET", `/expenses?from=${TODAY}&to=${TODAY}`)).rows.filter((e) => e.salary);
  assert.deepEqual(paid.map((e) => [e.beneficiary, Math.round(e.amountUsd * 100)]).sort(), [["Ali", 350], ["Badr", 150]]);
  assert.equal(ok(await admin("GET", "/expenses?status=due")).rows.filter((e) => e.salary).length, 0);
  // nobody without the cost permission learns the salaries
  const seen = await manager("GET", "/reports/dashboard");
  if (seen.status === 200) for (const k of ["salariesUsd", "salariesPaidUsd", "netUsd"]) assert.equal(seen.json.today[k], undefined, k);
  const mgr = await manager("GET", "/expenses");
  if (mgr.status === 200) assert.equal(mgr.json.rows.filter((e) => e.salary).length, 0);
  // the change was for that week only
  assert.equal(ok(await admin("GET", `/people/payroll/${saturday(1)}`)).rows.find((r) => r.name === "Ali").baseAmount, 300);
});

await step("someone moved from weekly to monthly is not paid twice for the same days", async () => {
  const month = (() => { const d = new Date(`${saturday()}T12:00:00`); d.setDate(d.getDate() - 1); return iso(d).slice(0, 7); })();
  const { id, ...ali } = ok(await admin("GET", "/people/employees")).rows.find((e) => e.name === "Ali");
  ok(await admin("PUT", `/people/employees/${id}`, { ...ali, payEvery: "month" }));
  assert.deepEqual(ok(await admin("GET", `/people/payroll/${month}`)).rows.map((r) => r.name), ["Monthly"]);
  ok(await admin("PUT", `/people/employees/${id}`, { ...ali, payEvery: undefined }));
  assert.equal(ok(await admin("GET", "/people/employees")).rows.find((e) => e.id === id).payEvery, "month", "left out = unchanged");
});

console.log(failed ? `\n${failed} step(s) failed` : "\nAll quick purchase & weekly pay checks passed");
process.exit(failed ? 1 : 0);
