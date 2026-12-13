// Admin undo / redo of master-data changes: what comes back, what refuses, who may use it.
// Run on a FRESH data folder (npm test does this for you).
//   BASE=http://127.0.0.1:4397 node tests/api-undo.mjs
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

const PNG = "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";

const admin = client();
const manager = client();
const S = {};

const productBody = (p, over = {}) => ({
  categoryId: p.categoryId, code: p.code, nameAr: p.nameAr, nameEn: p.nameEn, price: p.price, currency: p.currency, shelfLifeHours: p.shelfLifeHours, allergens: p.allergens,
  photo: p.photo, sort: p.sort, active: p.active, optionGroupIds: p.ownGroupIds, weightG: p.weightG, extraCost: p.extraCost, menuDescAr: p.menuDescAr, menuDescEn: p.menuDescEn,
  recipe: p.recipe.map((r) => ({ itemId: r.itemId, qty: r.qty, wastePct: r.wastePct })),
  ...over,
});
const itemBody = (i, over = {}) => ({ kind: i.kind, nameAr: i.nameAr, nameEn: i.nameEn, unitCode: i.unitCode, minLevel: i.minLevel, packUnit: i.packUnit, packSize: i.packSize, supplierId: i.supplierId, avgCostUsd: i.avgCostUsd, active: i.active, ...over });
const categories = async () => ok(await admin("GET", "/menu/categories")).rows;
const suppliers = async () => ok(await admin("GET", "/purchases/suppliers")).rows;
const product = async (id) => ok(await admin("GET", "/menu/products")).rows.find((p) => p.id === id);
const item = async (id) => ok(await admin("GET", "/stock/items")).rows.find((i) => i.id === id);

console.log("Undo / redo API test →", BASE);

await step("setup and sample data", async () => {
  ok(await admin("POST", "/auth/setup", { businessNameAr: "جي جيز", businessNameEn: "JJ's", name: "Owner", username: "jj", password: "secret123", language: "en" }), 201);
  ok(await admin("POST", "/system/demo-data"));
  const roles = ok(await admin("GET", "/roles")).roles;
  ok(await admin("POST", "/users", { name: "Rami", username: "rami", password: "pass1234", roleId: roles.find((r) => r.systemKey === "manager").id }), 201);
  ok(await manager("POST", "/auth/login", { username: "rami", password: "pass1234" }));
  const st = ok(await admin("GET", "/undo/state"));
  assert.equal(st.canUndo, false, "setting up, demo data and adding a user are not undo steps");
  assert.equal(st.canRedo, false);
});

await step("only the admin may undo: the manager gets 403", async () => {
  assert.equal((await manager("GET", "/undo/state")).status, 403);
  assert.equal((await manager("POST", "/undo/undo")).status, 403);
  assert.equal((await manager("POST", "/undo/redo")).status, 403);
});

await step("add a category → undo hides it → redo brings it back", async () => {
  const c = ok(await admin("POST", "/menu/categories", { nameAr: "تجربة", nameEn: "Undo test", sort: 9 }), 201).row;
  const st = ok(await admin("GET", "/undo/state"));
  assert.equal(st.canUndo, true);
  assert.match(st.undoLabel.en, /Add category: Undo test/);
  assert.match(st.undoLabel.ar, /تجربة/);
  const u = ok(await admin("POST", "/undo/undo"));
  assert.equal(u.canRedo, true);
  assert.ok(!(await categories()).some((x) => x.id === c.id), "gone from the list");
  ok(await admin("POST", "/undo/redo"));
  const back = (await categories()).find((x) => x.id === c.id);
  assert.ok(back, "back in the list");
  assert.equal(back.nameEn, "Undo test");
  // and again, to be sure the stored states keep up with each move
  ok(await admin("POST", "/undo/undo"));
  assert.ok(!(await categories()).some((x) => x.id === c.id));
  ok(await admin("POST", "/undo/redo"));
  assert.ok((await categories()).some((x) => x.id === c.id));
  S.cat = c;
});

await step("edit a product's price → undo restores the old price, redo the new one", async () => {
  const first = ok(await admin("GET", "/menu/products")).rows[0];
  // give it a photo first: the audit log stores photos blanked, the undo must not
  ok(await admin("PUT", `/menu/products/${first.id}`, productBody(first, { photo: PNG })));
  const p = await product(first.id);
  assert.equal(p.photo, PNG);
  S.prod = p;
  ok(await admin("PUT", `/menu/products/${p.id}`, productBody(p, { price: p.price + 1234 })));
  assert.equal((await product(p.id)).price, p.price + 1234);
  const st = ok(await admin("GET", "/undo/state"));
  assert.match(st.undoLabel.en, new RegExp(`Edit product: ${p.nameEn}`));
  ok(await admin("POST", "/undo/undo"));
  const back = await product(p.id);
  assert.equal(back.price, p.price);
  assert.equal(back.nameEn, p.nameEn);
  assert.equal(back.photo, PNG, "the photo is kept");
  ok(await admin("POST", "/undo/redo"));
  assert.equal((await product(p.id)).price, p.price + 1234);
  ok(await admin("POST", "/undo/undo"));
  assert.equal((await product(p.id)).price, p.price);
});

await step("delete a supplier → undo brings it back", async () => {
  const s = ok(await admin("POST", "/purchases/suppliers", { name: "Undo Supplier", phone: "0999" }), 201).row;
  ok(await admin("DELETE", `/purchases/suppliers/${s.id}`));
  assert.ok(!(await suppliers()).some((x) => x.id === s.id));
  const st = ok(await admin("GET", "/undo/state"));
  assert.match(st.undoLabel.en, /Delete supplier: Undo Supplier/);
  ok(await admin("POST", "/undo/undo"));
  const back = (await suppliers()).find((x) => x.id === s.id);
  assert.ok(back, "supplier is back");
  assert.equal(back.phone, "0999");
  S.sup = s;
});

await step("a new change clears what could be redone", async () => {
  // the supplier delete was undone: it can be redone until something new is changed
  assert.equal(ok(await admin("GET", "/undo/state")).canRedo, true);
  ok(await admin("PUT", `/menu/categories/${S.cat.id}`, { nameAr: "تجربة ٢", nameEn: "Undo test 2", sort: 9, active: true }));
  const st = ok(await admin("GET", "/undo/state"));
  assert.equal(st.canRedo, false);
  assert.equal((await admin("POST", "/undo/redo")).status, 409);
  assert.ok((await suppliers()).some((x) => x.id === S.sup.id), "the supplier stays");
  ok(await admin("POST", "/undo/undo"));
  assert.equal((await categories()).find((x) => x.id === S.cat.id).nameEn, "Undo test");
});

await step("someone else's later edit blocks undoing the older step (409) and nothing is overwritten", async () => {
  const it = ok(await admin("GET", "/stock/items")).rows.find((i) => i.kind === "ingredient");
  ok(await admin("PUT", `/stock/items/${it.id}`, itemBody(it, { minLevel: 7 })));
  const before = ok(await admin("GET", "/undo/state"));
  assert.match(before.undoLabel.en, /Edit item/);
  // the manager changes the same item afterwards (not an undo step: only the admin's changes are)
  const mine = await item(it.id);
  ok(await manager("PUT", `/stock/items/${it.id}`, itemBody(mine, { nameEn: mine.nameEn + " (mgr)" })));
  const r = await admin("POST", "/undo/undo");
  assert.equal(r.status, 409);
  assert.equal(r.json.error, "changed_since");
  const now = await item(it.id);
  assert.equal(now.minLevel, 7, "the admin's value stays");
  assert.equal(now.nameEn, mine.nameEn + " (mgr)", "the manager's edit stays");
  // the blocked step is dropped, so the next undo goes on to the one before it
  const st = ok(await admin("GET", "/undo/state"));
  assert.ok(!st.undoLabel || !/Edit item/.test(st.undoLabel.en), "the blocked step is gone");
});

await step("undoing the add of a category that now has products is refused", async () => {
  const c = ok(await admin("POST", "/menu/categories", { nameAr: "فيها منتج", nameEn: "With product", sort: 10 }), 201).row;
  // the admin moves a product into it
  const p = await product(S.prod.id);
  ok(await admin("PUT", `/menu/products/${p.id}`, productBody(p, { categoryId: c.id })));
  // the public-menu switch is not an undo step but still changes the product, so its move can't be undone…
  ok(await admin("PUT", `/menu/products/${p.id}/public`, { show: true }));
  assert.equal((await admin("POST", "/undo/undo")).status, 409, "product changed since its step");
  // …and so the category's add can't be undone either: it holds a product now
  const r = await admin("POST", "/undo/undo");
  assert.equal(r.status, 409);
  assert.equal(r.json.error, "in_use");
  assert.ok((await categories()).some((x) => x.id === c.id), "the category stays");
  assert.equal((await product(p.id)).categoryId, c.id);
});

console.log(failed ? `\n${failed} step(s) failed` : "\nAll undo steps passed");
process.exit(failed ? 1 : 0);
