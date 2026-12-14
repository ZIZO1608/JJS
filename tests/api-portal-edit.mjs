// Client portal: the client changes a request or an order; staff accept or decline the change.
//   BASE=http://127.0.0.1:4396 node tests/api-portal-edit.mjs   (on a FRESH data folder; npm test does this)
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
const manager = client();
const member = client();
const sara = client();
const other = client();
const S = {};
const line = (p, qty, optionIds = []) => ({ productId: p.id, qty, optionIds });
const send = (call, lines, extra = {}) => call("POST", "/portal/order-requests", { fulfilment: "pickup", paymentChoice: "on_account", note: "", lines, ...extra });
const edit = (call, id, lines, extra = {}) => call("PUT", `/portal/order-requests/${id}`, { fulfilment: "pickup", paymentChoice: "on_account", note: "", lines, ...extra });
const balance = async (id) => ok(await admin("GET", `/clients/${id}`)).client.balanceUsd;
/** The shop sets the password when it makes the login; the client just signs in with it. */
const login = async (call, made) => {
  ok(await call("POST", "/portal/login", { username: made.username, password: made.password }));
};
const withLogin = (username, password) => ({ portalAccess: true, portalUsername: username, portalPassword: password });

console.log("Portal order edits API test →", BASE);

await step("setup: demo data, a manager, a member and two clients", async () => {
  ok(await admin("POST", "/auth/setup", { businessNameAr: "جي جيز", businessNameEn: "JJ's Kitchen", name: "Owner", username: "jj", password: "secret123", language: "en" }), 201);
  ok(await admin("POST", "/system/demo-data"));
  const roles = ok(await admin("GET", "/roles")).roles;
  ok(await admin("POST", "/users", { name: "Rami", username: "rami", password: "pass1234", roleId: roles.find((r) => r.systemKey === "manager").id }), 201);
  ok(await admin("POST", "/users", { name: "Lina", username: "lina", password: "pass1234", roleId: roles.find((r) => r.systemKey === "member").id }), 201);
  ok(await manager("POST", "/auth/login", { username: "rami", password: "pass1234" }));
  ok(await member("POST", "/auth/login", { username: "lina", password: "pass1234" }));
  const c = ok(await admin("GET", "/menu/catalog"));
  S.p = Object.fromEntries(c.products.map((p) => [p.code, p]));
  const a = ok(await admin("POST", "/clients", { type: "individual", name: "Sara", creditLimitUsd: 500, ...withLogin("sara", "sarapass1") }), 201);
  S.sara = a.row.id;
  await login(sara, a.portal, "sarapass1");
  const b = ok(await admin("POST", "/clients", { type: "business", name: "Other Shop", ...withLogin("othershop", "otherpass1") }), 201);
  await login(other, b.portal, "otherpass1");
});

await step("editing a waiting request: same number, back to pending, edited, staff told and see the old lines", async () => {
  const r = ok(await send(sara, [line(S.p.TC, 5)], { note: "first" }), 201);
  S.req = r;
  const list = ok(await sara("GET", "/portal/order-requests")).rows;
  assert.equal(list.find((x) => x.id === r.id).editable, "request");
  const draft = ok(await sara("GET", `/portal/order-requests/${r.id}/edit-draft`));
  assert.equal(draft.mode, "request");
  assert.deepEqual(draft.lines, [line(S.p.TC, 5)]);
  const out = ok(await edit(sara, r.id, [line(S.p.TC, 3), line(S.p.CLUB, 2)], { fulfilment: "delivery", note: "changed" }));
  assert.equal(out.number, r.number, "keeps its number");
  assert.equal(out.id, r.id);
  const d = ok(await sara("GET", `/portal/order-requests/${r.id}`)).request;
  assert.equal(d.status, "pending");
  assert.ok(d.editedAt, "editedAt is set");
  assert.equal(d.fulfilment, "delivery");
  assert.equal(d.note, "changed");
  assert.equal(d.itemsCount, 5);
  assert.ok(ok(await admin("GET", "/notifications")).rows.some((n) => n.kind === "request_edited" && n.refId === r.id && n.titleEn.includes(`#${r.number}`)), "staff bell");
  const row = ok(await manager("GET", "/requests/orders")).rows.find((x) => x.id === r.id);
  assert.ok(row.editedAt);
  assert.deepEqual(row.lines.map((l) => [l.productId, l.qty]), [[S.p.TC.id, 3], [S.p.CLUB.id, 2]]);
  assert.deepEqual(row.previous.lines.map((l) => [l.productId, l.qty]), [[S.p.TC.id, 5]], "the old lines are shown");
  assert.equal(row.previous.fulfilment, "pickup");
  assert.equal(row.previous.lines[0].nameEn, S.p.TC.nameEn);
  // bad edits are refused and change nothing
  assert.equal((await edit(sara, r.id, [])).status, 400);
  assert.equal((await edit(sara, r.id, [line(S.p.TC, 1.5)])).status, 400);
  assert.equal((await edit(sara, r.id, [line(S.p.TC, 1005)])).status, 400);
  assert.equal(ok(await sara("GET", `/portal/order-requests/${r.id}`)).request.itemsCount, 5);
});

await step("another client can't see or change Sara's request", async () => {
  assert.equal((await edit(other, S.req.id, [line(S.p.TC, 9)])).status, 404);
  assert.equal((await other("GET", `/portal/order-requests/${S.req.id}/edit-draft`)).status, 404);
  assert.equal(ok(await sara("GET", `/portal/order-requests/${S.req.id}`)).request.itemsCount, 5);
});

await step("staff accept the edited request: the order has the new lines", async () => {
  const before = await balance(S.sara);
  const r = ok(await manager("POST", `/requests/orders/${S.req.id}/accept`));
  S.order = { id: r.orderId, number: r.number };
  const o = ok(await admin("GET", `/orders/${r.orderId}`));
  assert.equal(o.order.itemsCount, 5);
  assert.equal(o.order.fulfilment, "delivery");
  assert.ok(near(await balance(S.sara), before - o.order.totalUsd));
  S.order.totalUsd = o.order.totalUsd;
});

await step("changing an accepted order: a new change request, waiting; the order is untouched", async () => {
  const list = ok(await sara("GET", "/portal/order-requests")).rows;
  assert.equal(list.find((x) => x.id === S.req.id).editable, "order");
  const draft = ok(await sara("GET", `/portal/order-requests/${S.req.id}/edit-draft`));
  assert.equal(draft.mode, "order");
  assert.equal(draft.orderNumber, S.order.number);
  assert.equal(draft.lines.reduce((s, l) => s + l.qty, 0), 5);
  const before = await balance(S.sara);
  const out = ok(await edit(sara, S.req.id, [line(S.p.TC, 10)], { fulfilment: "delivery", note: "make it 10" }));
  assert.notEqual(out.id, S.req.id);
  assert.equal(out.editOf, S.order.number);
  S.edit1 = out;
  assert.ok(near(await balance(S.sara), before), "no money moves yet");
  assert.equal(ok(await admin("GET", `/orders/${S.order.id}`)).order.status, "confirmed");
  const row = ok(await manager("GET", "/requests/orders")).rows.find((x) => x.id === out.id);
  assert.equal(row.status, "pending");
  assert.equal(row.editOf.id, S.order.id);
  assert.equal(row.editOf.number, S.order.number);
  assert.deepEqual(row.editOf.lines.map((l) => [l.productId, l.qty]).sort(), [[S.p.CLUB.id, 2], [S.p.TC.id, 3]].sort());
  assert.deepEqual(row.lines.map((l) => [l.productId, l.qty]), [[S.p.TC.id, 10]]);
  assert.ok(ok(await admin("GET", "/notifications")).rows.some((n) => n.kind === "order_edit" && n.refId === out.id && n.titleEn.includes(`#${S.order.number}`)));
  const mine = ok(await sara("GET", `/portal/order-requests/${S.req.id}`)).request;
  assert.equal(mine.orderEdit.status, "pending", "the client sees the change waiting");
  assert.equal(mine.editable, null, "one change at a time");
  const e = ok(await sara("GET", `/portal/order-requests/${out.id}`)).request;
  assert.equal(e.editOf.number, S.order.number);
});

await step("a second change while one is open → 409; another client can't change it", async () => {
  const r = await edit(sara, S.req.id, [line(S.p.TC, 12)]);
  assert.equal(r.status, 409);
  assert.equal(r.json.error, "edit_pending");
  assert.equal((await edit(other, S.req.id, [line(S.p.TC, 12)])).status, 404);
  // the waiting change itself can still be adjusted
  ok(await edit(sara, S.edit1.id, [line(S.p.TC, 8)], { fulfilment: "delivery" }));
  const row = ok(await manager("GET", "/requests/orders")).rows.find((x) => x.id === S.edit1.id);
  assert.equal(row.lines[0].qty, 8);
  assert.equal(row.editOfOrderId, S.order.id);
});

await step("member can't accept or decline a change", async () => {
  assert.equal((await member("POST", `/requests/orders/${S.edit1.id}/accept`)).status, 403);
  assert.equal((await member("POST", `/requests/orders/${S.edit1.id}/decline`, {})).status, 403);
});

await step("decline (no reason needed) → the old order stays exactly as it was; client told", async () => {
  const before = await balance(S.sara);
  ok(await manager("POST", `/requests/orders/${S.edit1.id}/decline`, {}));
  const o = ok(await admin("GET", `/orders/${S.order.id}`)).order;
  assert.equal(o.status, "confirmed");
  assert.equal(o.itemsCount, 5);
  assert.ok(near(await balance(S.sara), before));
  const n = ok(await sara("GET", "/portal/notifications")).rows.find((x) => x.kind === "order_edit_declined" && x.refId === S.edit1.id);
  assert.ok(n, "client notified");
  assert.match(n.bodyEn, /original order stays/);
  const mine = ok(await sara("GET", `/portal/order-requests/${S.req.id}`)).request;
  assert.equal(mine.orderEdit.status, "declined");
  assert.equal(mine.editable, "order", "can ask again");
  assert.equal((await edit(sara, S.edit1.id, [line(S.p.TC, 1)])).status, 409, "a declined change can't be edited");
  // a new order still needs a reason
  const plain = ok(await send(sara, [line(S.p.TC, 1)]), 201);
  assert.equal((await manager("POST", `/requests/orders/${plain.id}/decline`, {})).status, 400);
  ok(await manager("POST", `/requests/orders/${plain.id}/decline`, { reason: "Test cleanup" }));
});

await step("accept a change → old order cancelled, new order with the new lines, balance counts only the new one", async () => {
  const start = await balance(S.sara);
  const e = ok(await edit(sara, S.req.id, [line(S.p.TC, 2), line(S.p.CLUB, 6)], { fulfilment: "delivery", note: "final" }));
  const r = ok(await admin("POST", `/requests/orders/${e.id}/accept`));
  assert.equal(r.replacedNumber, S.order.number);
  const old = ok(await admin("GET", `/orders/${S.order.id}`)).order;
  assert.equal(old.status, "cancelled");
  const neu = ok(await admin("GET", `/orders/${r.orderId}`));
  assert.equal(neu.order.status, "confirmed");
  assert.equal(neu.order.source, "portal");
  assert.equal(neu.order.clientId, S.sara);
  assert.equal(neu.order.paymentStatus, "credit");
  assert.equal(neu.order.fulfilment, "delivery");
  assert.match(neu.order.note, new RegExp(`#${S.order.number}`), "the note names the old invoice");
  assert.deepEqual(neu.order.lines.map((l) => [l.productId, l.qty]).sort(), [[S.p.CLUB.id, 6], [S.p.TC.id, 2]].sort());
  assert.ok(near(await balance(S.sara), start + S.order.totalUsd - neu.order.totalUsd), "old charge back, new charge on");
  // both the original request and the change now follow the new invoice
  const orig = ok(await sara("GET", `/portal/order-requests/${S.req.id}`)).request;
  assert.equal(orig.order.id, r.orderId);
  assert.equal(orig.order.status, "confirmed");
  const ch = ok(await sara("GET", `/portal/order-requests/${e.id}`)).request;
  assert.equal(ch.status, "accepted");
  assert.equal(ch.order.id, r.orderId);
  assert.ok(ok(await sara("GET", "/portal/notifications")).rows.some((x) => x.kind === "order_edit_accepted" && x.refId === e.id));
  S.order = { id: r.orderId, number: r.number };
});

await step("closed day → the change is refused with a clear error", async () => {
  const today = ok(await admin("GET", `/orders/${S.order.id}`)).order.businessDate;
  const v = ok(await admin("GET", `/days/${today}`));
  ok(await admin("POST", `/days/${today}/close`, { counted: v.mainBox.expected }));
  const r = await edit(sara, S.req.id, [line(S.p.TC, 4)]);
  assert.equal(r.status, 409);
  assert.equal(r.json.error, "shop_day_closed");
  ok(await admin("POST", `/days/${today}/reopen`));
});

await step("after delivery the order can't be changed", async () => {
  ok(await manager("POST", `/orders/${S.order.id}/deliver`, {}));
  const list = ok(await sara("GET", "/portal/order-requests")).rows;
  assert.equal(list.find((x) => x.id === S.req.id).editable, null);
  const r = await edit(sara, S.req.id, [line(S.p.TC, 4)]);
  assert.equal(r.status, 409);
  assert.equal(r.json.error, "order_delivered");
  assert.equal((await sara("GET", `/portal/order-requests/${S.req.id}/edit-draft`)).status, 409);
});

await step("a change waiting when staff deliver the old order can't be accepted any more", async () => {
  const r = ok(await send(sara, [line(S.p.TC, 3)]), 201);
  const acc = ok(await admin("POST", `/requests/orders/${r.id}/accept`));
  const e = ok(await edit(sara, r.id, [line(S.p.TC, 4)]));
  ok(await admin("POST", `/orders/${acc.orderId}/deliver`, {}));
  const res = await admin("POST", `/requests/orders/${e.id}/accept`);
  assert.equal(res.status, 409);
  assert.equal(ok(await admin("GET", `/orders/${acc.orderId}`)).order.status, "delivered", "nothing changed");
  ok(await admin("POST", `/requests/orders/${e.id}/decline`, {}));
});

await step("hidden-price client: editing a priced request asks for prices again; a priced change replaces the order on approval", async () => {
  const c = ok(await admin("POST", "/clients", { type: "business", name: "Price Ask", creditLimitUsd: 0, ...withLogin("priceask", "askpass12") }), 201);
  const pa = client();
  await login(pa, c.portal, "askpass12");
  ok(await admin("PUT", `/clients/${c.row.id}/portal`, { showPrices: false }));
  const r = ok(await send(pa, [line(S.p.TC, 5)]), 201);
  ok(await admin("POST", `/requests/orders/${r.id}/quote`, { prices: [2] }));
  ok(await edit(pa, r.id, [line(S.p.TC, 7)]));
  const row = ok(await admin("GET", "/requests/orders")).rows.find((x) => x.id === r.id);
  assert.equal(row.status, "pending");
  assert.equal(row.needsPrice, true);
  assert.equal(row.quote, null, "the old prices are gone");
  assert.equal((await admin("POST", `/requests/orders/${r.id}/accept`)).status, 409, "needs prices first");
  ok(await admin("POST", `/requests/orders/${r.id}/quote`, { prices: [2] }));
  assert.equal(ok(await pa("POST", `/portal/order-requests/${r.id}/approve`)).placed, true);
  const first = ok(await pa("GET", `/portal/order-requests/${r.id}`)).request.order;
  assert.equal(first.status, "confirmed");
  // change the order: priced again, then approved → the old invoice is cancelled
  const e = ok(await edit(pa, r.id, [line(S.p.TC, 3)]));
  assert.equal(e.needsPrice, true);
  const q = ok(await admin("POST", `/requests/orders/${e.id}/quote`, { prices: [2] })).quote;
  assert.equal(ok(await pa("POST", `/portal/order-requests/${e.id}/approve`)).placed, true);
  assert.equal(ok(await admin("GET", `/orders/${first.id}`)).order.status, "cancelled");
  const now = ok(await pa("GET", `/portal/order-requests/${r.id}`)).request.order;
  assert.notEqual(now.id, first.id);
  assert.ok(near(now.total, q.total), "the new invoice is at the approved prices");
});

console.log(failed ? `\n${failed} step(s) failed` : "\nAll portal edit steps passed");
process.exit(failed ? 1 : 0);
