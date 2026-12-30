// The one-time data reset: admin only, backup first, empties the right tables, never runs twice, late or after a cancel.
// Run on a FRESH data folder with JJS_DATA_DIR set to the server's (npm test does this for you).
import fs from "node:fs";
import path from "node:path";
import Database from "better-sqlite3";
import { RESET_KEEP, RESET_WIPE } from "../dist/server/shared/resetTables.js";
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


const DIR = process.env.JJS_DATA_DIR;
const FILE = path.join(DIR, "reset.json");
const admin = client();
const manager = client();
const S = {};
const read = (fn, file = path.join(DIR, "jjs.db")) => { const d = new Database(file, { readonly: true }); try { return fn(d); } finally { d.close(); } };
const count = (t, file) => read((d) => d.prepare(`select count(*) n from "${t}"`).get().n, file);
const day = (n) => { const d = new Date(); d.setDate(d.getDate() + n); const p = (x) => String(x).padStart(2, "0"); return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`; };
const arm = (msAgo) => fs.writeFileSync(FILE, JSON.stringify({ status: "scheduled", date: day(0), at: new Date(Date.now() - msAgo).toISOString(), userId: S.uid }));
const until = async (status) => { for (let i = 0; i < 60; i++) { const s = ok(await admin("GET", "/reset")); if (s.status === status) return s; await new Promise((r) => setTimeout(r, 250)); } throw new Error(`never became ${status}: ${fs.readFileSync(FILE, "utf8")}`); };

console.log("Data reset API test →", BASE);

await step("every table is either emptied or kept, never forgotten", () => {
  const all = read((d) => d.prepare("select name from sqlite_master where type='table' and name not like 'sqlite_%' and name not like '\\_\\_%' escape '\\'").all().map((r) => r.name)).sort();
  assert.deepEqual([...RESET_KEEP, ...RESET_WIPE].sort(), all);
});

await step("setup: a shop with records in it", async () => {
  ok(await admin("POST", "/auth/setup", { businessNameAr: "جي جيز", businessNameEn: "JJ's", name: "Owner", username: "jj", password: "secret123", language: "en" }), 201);
  S.uid = ok(await admin("GET", "/auth/me")).user.id;
  ok(await admin("POST", "/system/demo-data"));
  ok(await admin("PUT", "/fx/manual", { rate: 10000 }));
  const roles = ok(await admin("GET", "/roles")).roles;
  ok(await admin("POST", "/users", { name: "Rami", username: "rami", password: "pass1234", roleId: roles.find((r) => r.systemKey === "manager").id }), 201);
  ok(await manager("POST", "/auth/login", { username: "rami", password: "pass1234" }));
  const p = ok(await admin("GET", "/menu/catalog")).products[0];
  const m = ok(await admin("GET", "/money/methods")).rows.find((x) => x.systemKey === "cash");
  S.order = () => admin("POST", "/orders", { lines: [{ productId: p.id, qty: 1, optionIds: [] }], methodId: m.id });
  ok(await S.order(), 201);
  ok(await admin("POST", "/purchases", { currency: "USD", extras: [{ name: "Lettuce", amount: 5 }] }), 201);
  S.kept = Object.fromEntries(RESET_KEEP.filter((t) => t !== "settings" && t !== "push_subscriptions").map((t) => [t, count(t)]));
  assert.ok(count("orders") > 0 && count("clients") > 0 && count("stock_moves") > 0);
});

await step("only the admin; only a real future day; only with the confirm word", async () => {
  assert.equal((await manager("GET", "/reset")).status, 403);
  assert.equal((await manager("POST", "/reset", { date: day(2), confirm: "RESET" })).status, 403);
  assert.equal((await client()("GET", "/reset")).status, 401);
  for (const b of [{ date: day(0), confirm: "RESET" }, { date: day(800), confirm: "RESET" }, { date: "2027-02-31", confirm: "RESET" }, { date: day(2) }]) assert.equal((await admin("POST", "/reset", b)).status, 400);
});

await step("scheduled for midnight, then cancelled", async () => {
  const s = ok(await admin("POST", "/reset", { date: day(2), confirm: "RESET" }), 201);
  assert.equal(s.status, "scheduled");
  const at = new Date(JSON.parse(fs.readFileSync(FILE, "utf8")).at);
  assert.equal(at.getTime(), new Date(`${day(2)}T00:00:00`).getTime());
  assert.equal(ok(await admin("POST", "/reset/cancel")).status, "none");
  assert.equal((await admin("POST", "/reset/cancel")).status, 409);
});

await step("more than 12 hours late: nothing is deleted", async () => {
  const n = count("orders");
  arm(13 * 3600e3);
  await until("missed");
  assert.equal(count("orders"), n);
});

await step("on time: backup first, then records and clients are gone, the setup stays", async () => {
  const before = Object.fromEntries(RESET_WIPE.map((t) => [t, count(t)]));
  arm(1000);
  const s = await until("done");
  for (const t of RESET_WIPE) assert.equal(count(t), t === "audit_log" ? 1 : 0, t);
  for (const [t, n] of Object.entries(S.kept)) assert.equal(count(t), n, t);
  S.backup = path.join(DIR, "backups", s.backup);
  assert.match(s.backup, /-before-reset\.db$/);
  for (const t of RESET_WIPE) assert.equal(count(t, S.backup), before[t], `backup ${t}`);
  assert.deepEqual(read((d) => d.pragma("foreign_key_check")), []);
});

await step("the shop works straight after: still signed in, next order is number 1, money and stock from zero", async () => {
  assert.equal(ok(await admin("GET", "/clients")).rows.length, 0);
  assert.ok(ok(await admin("GET", "/stock/items")).rows.every((i) => i.qty === 0));
  const o = ok(await S.order(), 201);
  assert.equal((o.order ?? o).number, 1);
  for (const u of ["/reports/dashboard", "/reports/my-money", `/days/${day(0)}`, "/orders", "/purchases", "/purchases/debts", "/audit"]) ok(await admin("GET", u));
});

await step("it never runs a second time, even if the schedule file was not updated", async () => {
  arm(60e3);
  await until("done");
  assert.equal(count("orders"), 1);
});

await step("daily backups never push out the one made before the reset", async () => {
  fs.utimesSync(S.backup, new Date("2020-01-01"), new Date("2020-01-01"));
  for (let i = 0; i < 31; i++) fs.writeFileSync(path.join(DIR, "backups", `jjs-fill-${i}.db`), "");
  ok(await admin("POST", "/backups"), 201);
  assert.ok(fs.existsSync(S.backup));
  assert.equal(fs.readdirSync(path.join(DIR, "backups")).filter((f) => f.endsWith(".db") && !f.includes("before-reset")).length, 30);
});

console.log(failed ? `\n${failed} step(s) failed` : "\nAll data reset checks passed");
process.exit(failed ? 1 : 0);
