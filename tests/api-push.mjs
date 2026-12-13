// Web Push sign-up — run on a FRESH data folder (npm test does this for you).
//   BASE=http://127.0.0.1:4396 node tests/api-push.mjs
// The endpoints are fake: sending to them fails, and that must never break the request that notified.
import assert from "node:assert/strict";
import crypto from "node:crypto";

const BASE = process.env.BASE ?? "http://127.0.0.1:4396";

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
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** Real-looking browser keys, so the server gets as far as trying to send. */
const fakeKeys = () => {
  const ecdh = crypto.createECDH("prime256v1");
  ecdh.generateKeys();
  return { p256dh: ecdh.getPublicKey().toString("base64url"), auth: crypto.randomBytes(16).toString("base64url") };
};
const sub = (name) => ({ endpoint: `https://push.example.invalid/send/${name}-${crypto.randomUUID()}`, keys: fakeKeys() });

const admin = client();
const sara = client();
const anon = client();
const S = {};

console.log("Web Push API test →", BASE);

await step("setup, demo data and a portal client", async () => {
  ok(await admin("POST", "/auth/setup", { businessNameAr: "جي جيز", businessNameEn: "JJ's Kitchen", name: "Owner", username: "jj", password: "secret123", language: "en" }), 201);
  ok(await admin("POST", "/system/demo-data"));
  const c = ok(await admin("GET", "/menu/catalog"));
  S.p = Object.fromEntries(c.products.map((p) => [p.code, p]));
  const r = ok(await admin("POST", "/clients", { type: "individual", name: "سارة", phone: "0944 555 111", creditLimitUsd: 100 }), 201);
  S.sara = { id: r.row.id, ...r.portal };
  ok(await sara("POST", "/portal/login", { username: S.sara.username, password: S.sara.password }));
  ok(await sara("PUT", "/portal/me/password", { current: S.sara.password, next: "mynewpass" }));
});

await step("the public key is there for anyone, and stays the same", async () => {
  const a = ok(await anon("GET", "/push/key")).publicKey;
  assert.match(a, /^[A-Za-z0-9_-]{80,90}$/);
  assert.equal(ok(await admin("GET", "/push/key")).publicKey, a);
});

await step("subscribing needs the matching login", async () => {
  assert.equal((await anon("POST", "/push/subscribe", { as: "staff", ...sub("anon") })).status, 401);
  assert.equal((await admin("POST", "/push/subscribe", { as: "client", ...sub("x") })).status, 401);
  assert.equal((await sara("POST", "/push/subscribe", { as: "staff", ...sub("x") })).status, 401);
  assert.equal((await admin("POST", "/push/test", { as: "staff" })).status, 409, "no devices yet");
});

await step("addresses that are not a push service are refused", async () => {
  for (const endpoint of ["http://push.example.com/x", "https://localhost/x", "https://127.0.0.1/x", "https://router.lan/x", "not a url"]) {
    assert.equal((await admin("POST", "/push/subscribe", { as: "staff", endpoint, keys: fakeKeys() })).status, 400, endpoint);
  }
});

await step("staff subscribes; the same device twice is one row", async () => {
  S.staffSub = sub("staff");
  ok(await admin("POST", "/push/subscribe", { as: "staff", ...S.staffSub }));
  ok(await admin("POST", "/push/subscribe", { as: "staff", ...S.staffSub, keys: fakeKeys() }));
  assert.equal(ok(await admin("POST", "/push/test", { as: "staff" })).devices, 1);
});

await step("client subscribes and can send themselves a test", async () => {
  S.clientSub = sub("client");
  ok(await sara("POST", "/push/subscribe", { as: "client", ...S.clientSub }));
  assert.equal(ok(await sara("POST", "/push/test", { as: "client" })).devices, 1);
});

await step("a portal order (notifies staff) and a decline (notifies the client) work with dead devices", async () => {
  const r = ok(await sara("POST", "/portal/order-requests", { fulfilment: "pickup", paymentChoice: "on_account", lines: [{ productId: S.p.TC.id, qty: 5, optionIds: [] }] }), 201);
  const bell = ok(await admin("GET", "/notifications"));
  assert.ok(bell.rows.some((n) => n.refId === r.id), "staff bell has the request");
  ok(await admin("POST", `/requests/orders/${r.id}/decline`, { reason: "Sold out today" }));
  const inbox = ok(await sara("GET", "/portal/notifications"));
  assert.ok(inbox.rows.some((n) => n.refId === r.id), "client inbox has the answer");
  // the failed sends happen after the answer; the server must still be fine afterwards
  await sleep(1500);
  ok(await anon("GET", "/health"));
  ok(await sara("GET", "/portal/me"));
});

await step("the browser renewing a subscription moves it, keyed by the old address", async () => {
  const next = sub("client-renewed");
  assert.equal((await anon("POST", "/push/renew", { oldEndpoint: "https://push.example.invalid/unknown", ...next })).status, 404);
  ok(await anon("POST", "/push/renew", { oldEndpoint: S.clientSub.endpoint, ...next }));
  S.clientSub = next;
  assert.equal(ok(await sara("POST", "/push/test", { as: "client" })).devices, 1);
});

await step("unsubscribe removes only your own device", async () => {
  // someone else's endpoint: nothing happens
  ok(await sara("POST", "/push/unsubscribe", { as: "client", endpoint: S.staffSub.endpoint }));
  assert.equal(ok(await admin("POST", "/push/test", { as: "staff" })).devices, 1);
  ok(await admin("POST", "/push/unsubscribe", { as: "staff", endpoint: S.staffSub.endpoint }));
  assert.equal((await admin("POST", "/push/test", { as: "staff" })).status, 409);
  ok(await sara("POST", "/push/unsubscribe", { as: "client", endpoint: S.clientSub.endpoint }));
  assert.equal((await sara("POST", "/push/test", { as: "client" })).status, 409);
});

console.log(failed ? `\n${failed} step(s) failed` : "\nAll push steps passed");
process.exit(failed ? 1 : 0);
