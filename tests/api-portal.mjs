// Client portal — run on a FRESH data folder (npm test does this for you).
//   BASE=http://127.0.0.1:4396 node tests/api-portal.mjs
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

console.log("Client portal API test →", BASE);

await step("setup, demo data, a manager and a member", async () => {
  ok(await admin("POST", "/auth/setup", { businessNameAr: "جي جيز", businessNameEn: "JJ's Kitchen", name: "Owner", username: "jj", password: "secret123", language: "en" }), 201);
  ok(await admin("POST", "/system/demo-data"));
  const roles = ok(await admin("GET", "/roles")).roles;
  ok(await admin("POST", "/users", { name: "Rami", username: "rami", password: "pass1234", roleId: roles.find((r) => r.systemKey === "manager").id }), 201);
  ok(await admin("POST", "/users", { name: "Lina", username: "lina", password: "pass1234", roleId: roles.find((r) => r.systemKey === "member").id }), 201);
  ok(await manager("POST", "/auth/login", { username: "rami", password: "pass1234" }));
  ok(await member("POST", "/auth/login", { username: "lina", password: "pass1234" }));
  const c = ok(await admin("GET", "/menu/catalog"));
  S.p = Object.fromEntries(c.products.map((p) => [p.code, p]));
});

await step("admin creates a client with the username and password they typed", async () => {
  assert.equal((await admin("POST", "/clients", { type: "individual", name: "No Pass", portalAccess: true })).status, 400, "a login needs a typed password");
  const r = ok(await admin("POST", "/clients", { type: "individual", name: "سارة أحمد", phone: "0944 123 456", creditLimitUsd: 100, portalAccess: true, portalUsername: "Sara.Ahmad", portalPassword: "sarapass1" }), 201);
  assert.deepEqual(r.portal, { username: "sara.ahmad", password: "sarapass1" });
  S.sara = { id: r.row.id, ...r.portal };
  const acc = ok(await admin("GET", `/clients/${S.sara.id}/portal`)).account;
  assert.equal(acc.username, S.sara.username);
  assert.equal(acc.mustChangePassword, false);
  assert.equal(acc.password, undefined);
  // a client created without access has no login until the admin makes one, and never a made-up password
  const o = ok(await admin("POST", "/clients", { type: "business", name: "Other Shop", portalAccess: false }), 201);
  assert.equal(o.portal, null);
  assert.equal((await admin("POST", `/clients/${o.row.id}/portal`)).status, 400);
  const made = ok(await admin("POST", `/clients/${o.row.id}/portal`, { username: "othershop", password: "otherpass1" }), 201);
  S.other = { id: o.row.id, ...made.credentials };
  assert.equal((await admin("POST", `/clients/${o.row.id}/portal`, { username: "othershop2", password: "otherpass2" })).status, 409, "one login per client");
});

await step("member cannot create client logins", async () => {
  assert.equal((await member("POST", `/clients/${S.sara.id}/portal/reset`)).status, 403);
});

await step("client logs in; wrong password refused", async () => {
  assert.equal((await sara("POST", "/portal/login", { username: S.sara.username, password: "nope" })).status, 401);
  const r = ok(await sara("POST", "/portal/login", { username: S.sara.username.toUpperCase(), password: S.sara.password }));
  assert.equal(r.client.clientId, S.sara.id);
  assert.equal(r.client.mustChangePassword, false);
  ok(await other("POST", "/portal/login", { username: S.other.username, password: S.other.password }));
});

await step("a client session cannot reach staff routes, staff cannot reach the portal", async () => {
  assert.equal((await sara("GET", "/orders")).status, 401);
  assert.equal((await sara("GET", "/clients")).status, 401);
  assert.equal((await sara("GET", "/auth/me")).status, 401);
  assert.equal((await sara("GET", "/notifications")).status, 401);
  assert.equal((await admin("GET", "/portal/home")).status, 401);
});

await step("the client can't change the password the shop set", async () => {
  const r = await sara("PUT", "/portal/me/password", { current: S.sara.password, next: "mynewpass" });
  assert.equal(r.status, 403);
  assert.equal(r.json.error, "password_by_shop");
  ok(await sara("GET", "/portal/me"));
});

await step("home and menu show the client's data, never costs", async () => {
  const h = ok(await sara("GET", "/portal/home"));
  assert.ok(near(h.balanceUsd, 0));
  assert.equal(h.requests.length, 0);
  const m = ok(await sara("GET", "/portal/menu"));
  assert.ok(m.products.length > 0);
  const tc = m.products.find((p) => p.id === S.p.TC.id);
  assert.ok(tc && tc.price > 0);
  assert.equal(tc.extraCostUsd, undefined);
  assert.equal(tc.code, undefined);
});

await step("quote, then send a request: staff are notified, no stock or money moves", async () => {
  S.balanceBefore = ok(await admin("GET", `/clients/${S.sara.id}`)).client.balanceUsd;
  const q = ok(await sara("POST", "/portal/quote", { fulfilment: "pickup", lines: [{ productId: S.p.TC.id, qty: 5, optionIds: [] }] }));
  assert.ok(q.total > 0);
  assert.equal(q.costUsd, undefined);
  const before = ok(await admin("GET", "/notifications/unread-count")).unread;
  const r = ok(await sara("POST", "/portal/order-requests", { fulfilment: "pickup", paymentChoice: "on_account", note: "بدون بصل", lines: [{ productId: S.p.TC.id, qty: 5, optionIds: [] }] }), 201);
  S.req1 = r;
  assert.equal(r.number, 1);
  assert.equal(ok(await admin("GET", "/notifications/unread-count")).unread, before + 1);
  assert.ok(ok(await manager("GET", "/notifications")).rows.some((n) => n.kind === "order_request" && n.refId === r.id));
  // the member role cannot answer requests → not notified
  assert.equal(ok(await member("GET", "/notifications")).rows.length, 0);
  assert.equal(ok(await admin("GET", "/requests/counts")).orders, 1);
  const c = ok(await admin("GET", `/clients/${S.sara.id}`)).client;
  assert.ok(near(c.balanceUsd, S.balanceBefore));
  assert.equal(ok(await admin("GET", `/orders?clientId=${S.sara.id}`)).rows.length, 0);
});

await step("any whole quantity from 1 to 1000: 0, 1.5 and 1005 are refused for clients and staff, standing orders too", async () => {
  const line = (qty) => [{ productId: S.p.TC.id, qty, optionIds: [] }];
  const requests = ok(await admin("GET", "/requests/counts")).orders;
  for (const qty of [0, -2, 1.5, 1005]) {
    for (const r of [
      await sara("POST", "/portal/quote", { fulfilment: "pickup", lines: line(qty) }),
      await sara("POST", "/portal/order-requests", { fulfilment: "pickup", paymentChoice: "on_account", lines: line(qty) }),
      await admin("POST", "/orders/quote", { lines: line(qty) }),
      await admin("POST", "/orders", { lines: line(qty) }),
      await admin("POST", `/clients/${S.sara.id}/recurring`, { days: [1], lines: line(qty) }),
    ]) {
      assert.equal(r.status, 400, `qty ${qty}`);
      assert.ok(["invalid_qty", "invalid_input"].includes(r.json.error), `qty ${qty}: ${r.json.error}`);
    }
  }
  assert.equal(ok(await admin("GET", "/requests/counts")).orders, requests, "nothing was sent");
  for (const qty of [1, 6, 18, 1000]) ok(await sara("POST", "/portal/quote", { fulfilment: "pickup", lines: line(qty) }));
});

await step("another client cannot read or cancel Sara's request", async () => {
  assert.equal((await other("GET", `/portal/order-requests/${S.req1.id}`)).status, 404);
  assert.equal((await other("POST", `/portal/order-requests/${S.req1.id}/cancel`)).status, 404);
  assert.equal(ok(await other("GET", "/portal/order-requests")).rows.length, 0);
});

await step("manager accepts: a real portal order on the client's account, client notified", async () => {
  const list = ok(await manager("GET", "/requests/orders?status=pending")).rows;
  assert.equal(list.length, 1);
  assert.equal(list[0].lines[0].qty, 5);
  const r = ok(await manager("POST", `/requests/orders/${S.req1.id}/accept`));
  S.order1 = r.orderId;
  const o = ok(await admin("GET", `/orders/${r.orderId}`)).order;
  assert.equal(o.source, "portal");
  assert.equal(o.paymentStatus, "credit");
  assert.equal(o.clientId, S.sara.id);
  const c = ok(await admin("GET", `/clients/${S.sara.id}`)).client;
  assert.ok(near(c.balanceUsd, S.balanceBefore - o.totalUsd));
  const n = ok(await sara("GET", "/portal/notifications"));
  assert.ok(n.rows.some((x) => x.kind === "order_accepted"));
  assert.equal(n.unread, 1);
  const d = ok(await sara("GET", `/portal/order-requests/${S.req1.id}`)).request;
  assert.equal(d.status, "accepted");
  assert.equal(d.order.number, o.number);
  assert.ok(d.lines.length === 1 && d.totals.total === o.total);
  // a request can only be answered once
  assert.equal((await admin("POST", `/requests/orders/${S.req1.id}/accept`)).status, 409);
  assert.equal((await sara("POST", `/portal/order-requests/${S.req1.id}/cancel`)).status, 409);
});

await step("client sees their own receipt only", async () => {
  const r = ok(await sara("GET", `/portal/orders/${S.order1}/receipt`)).receipt;
  assert.equal(r.order.costUsd, undefined);
  assert.equal((await other("GET", `/portal/orders/${S.order1}/receipt`)).status, 404);
});

await step("delivered → client notified", async () => {
  ok(await manager("POST", `/orders/${S.order1}/deliver`, {}));
  assert.ok(ok(await sara("GET", "/portal/notifications")).rows.some((x) => x.kind === "order_delivered"));
  ok(await sara("POST", "/portal/notifications/read", {}));
  assert.equal(ok(await sara("GET", "/portal/notifications/unread-count")).unread, 0);
});

await step("pay on delivery: noted on the order; decline with a reason; client cancels a waiting one", async () => {
  const a = ok(await sara("POST", "/portal/order-requests", { fulfilment: "delivery", paymentChoice: "on_delivery", lines: [{ productId: S.p.TC.id, qty: 5, optionIds: [] }] }), 201);
  const r = ok(await admin("POST", `/requests/orders/${a.id}/accept`));
  const o = ok(await admin("GET", `/orders/${r.orderId}`)).order;
  assert.match(o.note, /Pay on delivery/);
  assert.equal(o.fulfilment, "delivery");

  const b = ok(await sara("POST", "/portal/order-requests", { fulfilment: "pickup", paymentChoice: "on_account", lines: [{ productId: S.p.TC.id, qty: 5, optionIds: [] }] }), 201);
  assert.equal((await manager("POST", `/requests/orders/${b.id}/decline`, { reason: "x" })).status, 400);
  ok(await manager("POST", `/requests/orders/${b.id}/decline`, { reason: "Sold out today" }));
  const n = ok(await sara("GET", "/portal/notifications")).rows.find((x) => x.kind === "order_declined");
  assert.equal(n.bodyEn, "Sold out today");
  assert.equal(ok(await sara("GET", `/portal/order-requests/${b.id}`)).request.declineReason, "Sold out today");

  const c = ok(await sara("POST", "/portal/order-requests", { fulfilment: "pickup", paymentChoice: "on_account", lines: [{ productId: S.p.TC.id, qty: 5, optionIds: [] }] }), 201);
  ok(await sara("POST", `/portal/order-requests/${c.id}/cancel`));
  assert.equal((await admin("POST", `/requests/orders/${c.id}/accept`)).status, 409);
});

await step("member cannot accept or decline", async () => {
  const a = ok(await sara("POST", "/portal/order-requests", { fulfilment: "pickup", paymentChoice: "on_account", lines: [{ productId: S.p.TC.id, qty: 5, optionIds: [] }] }), 201);
  assert.equal((await member("POST", `/requests/orders/${a.id}/accept`)).status, 403);
  assert.equal((await member("POST", `/requests/orders/${a.id}/decline`, { reason: "nope" })).status, 403);
  ok(await admin("POST", `/requests/orders/${a.id}/decline`, { reason: "Test cleanup" }));
});

await step("staff cancel of a portal order → client notified", async () => {
  const a = ok(await sara("POST", "/portal/order-requests", { fulfilment: "pickup", paymentChoice: "on_account", lines: [{ productId: S.p.TC.id, qty: 5, optionIds: [] }] }), 201);
  const r = ok(await admin("POST", `/requests/orders/${a.id}/accept`));
  ok(await admin("POST", `/orders/${r.orderId}/cancel`, { reason: "Kitchen closed" }));
  assert.ok(ok(await sara("GET", "/portal/notifications")).rows.some((x) => x.kind === "order_cancelled" && x.bodyEn === "Kitchen closed"));
});

await step("subscription: request → accept → active and charged", async () => {
  const plan = ok(await admin("POST", "/clients/plans", { nameAr: "باقة الشهر", nameEn: "Monthly", monthlyFee: 30, currency: "USD", discountPct: 10, includedItems: 4 }), 201);
  S.plan = plan.row ?? plan;
  const s = ok(await sara("GET", "/portal/subscription"));
  assert.equal(s.current, null);
  assert.ok(s.plans.some((p) => p.id === S.plan.id));
  const before = ok(await admin("GET", `/clients/${S.sara.id}`)).client.balanceUsd;
  const r = ok(await sara("POST", "/portal/subscription-requests", { planId: S.plan.id }), 201);
  assert.equal((await sara("POST", "/portal/subscription-requests", { planId: S.plan.id })).status, 409);
  assert.ok(ok(await admin("GET", "/notifications")).rows.some((n) => n.kind === "sub_request"));
  assert.equal(ok(await admin("GET", "/requests/subscriptions")).rows.length, 1);
  assert.equal((await member("POST", `/requests/subscriptions/${r.id}/accept`)).status, 403);
  ok(await manager("POST", `/requests/subscriptions/${r.id}/accept`));
  const after = ok(await admin("GET", `/clients/${S.sara.id}`)).client;
  assert.ok(near(after.balanceUsd, before - 30));
  const s2 = ok(await sara("GET", "/portal/subscription"));
  assert.equal(s2.current.nameEn, "Monthly");
  assert.equal(s2.current.availableIncluded, 4);
  assert.ok(ok(await sara("GET", "/portal/notifications")).rows.some((x) => x.kind === "sub_accepted"));
  assert.equal(ok(await sara("GET", "/portal/home")).subscription.includedItems, 4);
});

await step("reset password signs the client out; disabled account cannot log in", async () => {
  assert.equal((await admin("POST", `/clients/${S.sara.id}/portal/reset`)).status, 400, "the admin types the new password");
  const r = ok(await admin("POST", `/clients/${S.sara.id}/portal/reset`, { password: "sarapass2" }));
  assert.equal(r.credentials.password, "sarapass2");
  assert.equal((await sara("GET", "/portal/me")).status, 401);
  assert.equal((await sara("POST", "/portal/login", { username: S.sara.username, password: S.sara.password })).status, 401);
  ok(await sara("POST", "/portal/login", { username: r.credentials.username, password: r.credentials.password }));
  ok(await admin("PUT", `/clients/${S.sara.id}/portal`, { active: false }));
  assert.equal((await sara("GET", "/portal/me")).status, 401);
  assert.equal((await sara("POST", "/portal/login", { username: r.credentials.username, password: r.credentials.password })).status, 403);
  ok(await admin("PUT", `/clients/${S.sara.id}/portal`, { active: true }));
  ok(await sara("POST", "/portal/login", { username: r.credentials.username, password: r.credentials.password }));
});

await step("admin can choose the username and password (no forced change)", async () => {
  const c = ok(await admin("POST", "/clients", { type: "business", name: "Study Zone", portalAccess: false }), 201);
  assert.equal((await admin("POST", `/clients/${c.row.id}/portal`, { username: S.sara.username, password: "whatever1" })).status, 409);
  const made = ok(await admin("POST", `/clients/${c.row.id}/portal`, { username: "StudyZone", password: "studyzone123" }), 201);
  assert.equal(made.credentials.username, "studyzone");
  assert.equal(made.account.mustChangePassword, false);
  const sz = client();
  const me = ok(await sz("POST", "/portal/login", { username: "studyzone", password: "studyzone123" }));
  assert.equal(me.client.mustChangePassword, false);
  const r = ok(await admin("POST", `/clients/${c.row.id}/portal/reset`, { username: "study.zone", password: "newpass99" }));
  assert.equal(r.credentials.username, "study.zone");
  assert.equal((await sz("GET", "/portal/me")).status, 401);
  ok(await sz("POST", "/portal/login", { username: "study.zone", password: "newpass99" }));
});

/* ---------- price requests: hidden prices, the shop prices, the client approves ---------- */
await step("a client with hidden prices sees no price anywhere and sends a price request", async () => {
  const c = ok(await admin("POST", "/clients", { type: "business", name: "Price Ask Café", portalAccess: true, portalUsername: "cafe", portalPassword: "cafepass1" }), 201);
  S.pa = { id: c.row.id, ...c.portal, call: client() };
  ok(await S.pa.call("POST", "/portal/login", { username: S.pa.username, password: S.pa.password }));
  assert.equal((await member("PUT", `/clients/${S.pa.id}/portal`, { showPrices: false })).status, 403);
  const acc = ok(await admin("PUT", `/clients/${S.pa.id}/portal`, { showPrices: false })).account;
  assert.equal(acc.showPrices, false);
  assert.equal(acc.active, true, "turning prices off keeps the login active");
  const menu = ok(await S.pa.call("GET", "/portal/menu"));
  assert.equal(menu.showPrices, false);
  assert.ok(menu.products.every((p) => p.price === null), "no product price");
  assert.ok(menu.groups.every((g) => g.options.every((o) => o.priceDelta === 0)), "no add-on price");
  assert.equal(ok(await S.pa.call("POST", "/portal/quote", { fulfilment: "pickup", lines: [{ productId: S.p.TC.id, qty: 5, optionIds: [] }] })).hidden, true);
  const r = ok(await S.pa.call("POST", "/portal/order-requests", { fulfilment: "delivery", paymentChoice: "on_account", note: "", lines: [{ productId: S.p.TC.id, qty: 10, optionIds: [] }] }), 201);
  assert.equal(r.needsPrice, true);
  assert.equal(r.quote, null, "no price in the answer either");
  S.pa.req = r;
  const d = ok(await S.pa.call("GET", `/portal/order-requests/${r.id}`)).request;
  assert.equal(d.totals, null);
  assert.ok(d.lines.every((l) => l.lineTotal === 0 && l.unitPrice === 0));
  assert.ok(ok(await admin("GET", "/notifications")).rows.some((n) => n.kind === "price_request" && n.refId === r.id), "staff bell rings");
});

await step("staff can't accept it unpriced; they set prices with a live preview and send them", async () => {
  assert.equal((await admin("POST", `/requests/orders/${S.pa.req.id}/accept`)).status, 409);
  const row = ok(await admin("GET", "/requests/orders")).rows.find((x) => x.id === S.pa.req.id);
  assert.equal(row.needsPrice, true);
  assert.equal(row.quote, null);
  const sug = ok(await admin("GET", `/requests/orders/${S.pa.req.id}/suggested-prices`));
  assert.equal(sug.lines.length, 1);
  assert.ok(sug.lines[0].basePrice > 0, "starts at the client's current price");
  assert.equal((await admin("POST", `/requests/orders/${S.pa.req.id}/quote`, { prices: [] })).status, 400, "a price for every item");
  assert.equal((await admin("POST", `/requests/orders/${S.pa.req.id}/quote`, { prices: [-1], deliveryFee: 0 })).status, 400);
  const pv = ok(await admin("POST", `/requests/orders/${S.pa.req.id}/quote-preview`, { prices: [2], deliveryFee: 3 }));
  assert.ok(near(pv.subtotal, 20));
  assert.ok(near(pv.deliveryFee, 3));
  assert.equal(ok(await admin("GET", "/requests/orders")).rows.find((x) => x.id === S.pa.req.id).status, "pending", "a preview saves nothing");
  assert.equal((await member("POST", `/requests/orders/${S.pa.req.id}/quote`, { prices: [2], deliveryFee: 3 })).status, 403);
  const sent = ok(await manager("POST", `/requests/orders/${S.pa.req.id}/quote`, { prices: [2], deliveryFee: 3 })).quote;
  S.pa.total = sent.total;
  assert.ok(near(sent.total, pv.total));
  const n = ok(await S.pa.call("GET", "/portal/notifications")).rows.find((x) => x.kind === "order_quoted");
  assert.ok(n && n.link === `/portal/orders/${S.pa.req.id}` && !n.readAt, "the client is notified with a link");
  const home = ok(await S.pa.call("GET", "/portal/home"));
  assert.equal(home.showPrices, false);
  assert.equal(home.quotesWaiting.length, 1);
  assert.ok(near(home.quotesWaiting[0].total, sent.total));
  const d = ok(await S.pa.call("GET", `/portal/order-requests/${S.pa.req.id}`)).request;
  assert.equal(d.status, "quoted");
  assert.ok(near(d.lines[0].unitPrice, 2));
  assert.ok(near(d.totals.total, sent.total));
  assert.equal(ok(await S.pa.call("GET", "/portal/notifications")).rows.find((x) => x.id === n.id).readAt !== null, true, "opening the order reads its notification");
  // prices can change until the client answers
  const again = ok(await admin("POST", `/requests/orders/${S.pa.req.id}/quote`, { prices: [2.5], deliveryFee: 3 })).quote;
  assert.ok(again.total > sent.total);
  S.pa.total = again.total;
  assert.equal(ok(await S.pa.call("GET", "/portal/notifications")).rows.filter((x) => x.kind === "order_quoted").length, 2);
  // the counts badge only counts what needs staff
  const counts = ok(await admin("GET", "/requests/counts"));
  assert.ok(!ok(await admin("GET", "/requests/orders")).rows.some((x) => x.id === S.pa.req.id && x.status === "pending"));
  assert.equal(typeof counts.orders, "number");
});

await step("another client can't answer these prices; approving makes the order at exactly those prices", async () => {
  assert.equal((await sara("POST", `/portal/order-requests/${S.pa.req.id}/approve`)).status, 404);
  const before = ok(await admin("GET", `/clients/${S.pa.id}`)).client.balanceUsd;
  const out = ok(await S.pa.call("POST", `/portal/order-requests/${S.pa.req.id}/approve`));
  assert.equal(out.placed, true);
  assert.ok(out.orderNumber > 0);
  const d = ok(await S.pa.call("GET", `/portal/order-requests/${S.pa.req.id}`)).request;
  assert.equal(d.status, "accepted");
  assert.ok(near(d.order.total, S.pa.total), "the invoice matches the approved prices");
  assert.ok(near(d.lines[0].unitPrice, 2.5));
  const after = ok(await admin("GET", `/clients/${S.pa.id}`)).client.balanceUsd;
  assert.ok(after < before, "charged to the client's account");
  assert.ok(ok(await admin("GET", "/notifications")).rows.some((n) => n.kind === "quote_approved" && n.refId === S.pa.req.id), "staff are told");
  assert.equal((await S.pa.call("POST", `/portal/order-requests/${S.pa.req.id}/approve`)).status, 409, "only once");
  assert.equal((await admin("POST", `/requests/orders/${S.pa.req.id}/quote`, { prices: [1], deliveryFee: 0 })).status, 409, "no re-pricing after approval");
});

await step("the client can turn prices down, with a reason staff see", async () => {
  const r = ok(await S.pa.call("POST", "/portal/order-requests", { fulfilment: "pickup", paymentChoice: "on_account", note: "", lines: [{ productId: S.p.TC.id, qty: 5, optionIds: [] }] }), 201);
  assert.equal((await S.pa.call("POST", `/portal/order-requests/${r.id}/reject-prices`, {})).status, 409, "nothing to turn down yet");
  ok(await admin("POST", `/requests/orders/${r.id}/quote`, { prices: [9] }));
  ok(await S.pa.call("POST", `/portal/order-requests/${r.id}/reject-prices`, { reason: "Too expensive" }));
  const row = ok(await admin("GET", "/requests/orders?status=all")).rows.find((x) => x.id === r.id);
  assert.equal(row.status, "cancelled");
  assert.equal(row.clientReply, "Too expensive");
  assert.ok(ok(await admin("GET", "/notifications")).rows.some((n) => n.kind === "quote_rejected" && n.refId === r.id));
  // a priced request the shop declines tells the client
  const r2 = ok(await S.pa.call("POST", "/portal/order-requests", { fulfilment: "pickup", paymentChoice: "on_account", note: "", lines: [{ productId: S.p.TC.id, qty: 5, optionIds: [] }] }), 201);
  ok(await admin("POST", `/requests/orders/${r2.id}/quote`, { prices: [3] }));
  ok(await admin("POST", `/requests/orders/${r2.id}/decline`, { reason: "Sold out today" }));
  assert.equal((await S.pa.call("POST", `/portal/order-requests/${r2.id}/approve`)).status, 409);
});

await step("turning prices back on: the client orders the usual way again", async () => {
  ok(await admin("PUT", `/clients/${S.pa.id}/portal`, { showPrices: true }));
  const menu = ok(await S.pa.call("GET", "/portal/menu"));
  assert.ok(menu.products.every((p) => typeof p.price === "number"));
  const r = ok(await S.pa.call("POST", "/portal/order-requests", { fulfilment: "pickup", paymentChoice: "on_account", note: "", lines: [{ productId: S.p.TC.id, qty: 5, optionIds: [] }] }), 201);
  assert.equal(r.needsPrice, false);
  assert.equal((await admin("POST", `/requests/orders/${r.id}/quote`, { prices: [1] })).status, 409, "priced requests only");
  ok(await admin("POST", `/requests/orders/${r.id}/accept`));
});

await step("approved but the order can't be made (credit limit): the OK is kept and staff finish it", async () => {
  const c = ok(await admin("POST", "/clients", { type: "business", name: "Tight Credit", creditLimitUsd: 1, creditBlock: true, portalAccess: true, portalUsername: "tight", portalPassword: "tightpass1" }), 201);
  const call = client();
  ok(await call("POST", "/portal/login", { username: c.portal.username, password: c.portal.password }));
  ok(await admin("PUT", `/clients/${c.row.id}/portal`, { showPrices: false }));
  const r = ok(await call("POST", "/portal/order-requests", { fulfilment: "pickup", paymentChoice: "on_account", note: "", lines: [{ productId: S.p.TC.id, qty: 5, optionIds: [] }] }), 201);
  ok(await admin("POST", `/requests/orders/${r.id}/quote`, { prices: [4] }));
  const out = ok(await call("POST", `/portal/order-requests/${r.id}/approve`));
  assert.equal(out.placed, false);
  const row = ok(await admin("GET", "/requests/orders")).rows.find((x) => x.id === r.id);
  assert.equal(row.status, "approved", "the client's approval survived the failed order");
  assert.equal(row.order, null);
  assert.ok(ok(await admin("GET", "/notifications")).rows.some((n) => n.kind === "quote_approved" && n.refId === r.id && n.titleEn.includes("finish")));
  assert.equal(ok(await call("GET", `/portal/order-requests/${r.id}`)).request.status, "approved");
  // staff raise the limit and place it at the approved prices
  ok(await admin("PUT", `/clients/${c.row.id}`, { type: "business", name: "Tight Credit", creditLimitUsd: 1000, creditBlock: true }));
  const placed = ok(await admin("POST", `/requests/orders/${r.id}/accept`));
  assert.ok(placed.number > 0);
  const d = ok(await call("GET", `/portal/order-requests/${r.id}`)).request;
  assert.equal(d.status, "accepted");
  assert.ok(near(d.lines[0].unitPrice, 4));
  assert.ok(ok(await call("GET", "/portal/notifications")).rows.some((n) => n.kind === "order_accepted" && n.refId === r.id), "client told it's confirmed");
});

console.log(failed ? `\n${failed} step(s) failed` : "\nAll portal steps passed");
process.exit(failed ? 1 : 0);
