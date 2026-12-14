// "Request an account" from the portal login screen: the public form, the shop's WhatsApp number,
// a repeat from the same phone, the staff bell, and the admin making the client + login from it.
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
  const cfg = ok(await admin("GET", "/system/public-menu"));
  ok(await admin("PUT", "/system/public-menu", { ...cfg, whatsapp: "+963 944 000 111" }));
});

await step("the login screen gets the shop's WhatsApp number", async () => {
  assert.equal(ok(await anyone("GET", "/portal/info")).whatsapp, "963944000111");
});

await step("bad requests are refused", async () => {
  assert.equal((await anyone("POST", "/portal/signup", { name: "A", phone: "0944123456" })).status, 400, "name too short");
  assert.equal((await anyone("POST", "/portal/signup", { name: "Sami", phone: "123" })).status, 400, "phone too short");
});

await step("a request is saved, staff are told, and WhatsApp comes back", async () => {
  const before = ok(await admin("GET", "/notifications/unread-count")).unread;
  const r = ok(await anyone("POST", "/portal/signup", { type: "business", name: "Sami", businessName: "Study Hub", phone: "0944 123 456", area: "Mazzeh", note: "20 a day", lat: 33.5, lng: 36.27 }), 201);
  assert.equal(r.whatsapp, "963944000111");
  assert.equal(ok(await admin("GET", "/notifications/unread-count")).unread, before + 1);
  const list = ok(await admin("GET", "/clients/signup-requests")).rows;
  assert.equal(list.length, 1);
  assert.equal(list[0].businessName, "Study Hub");
  assert.equal(list[0].lat, 33.5);
  S.req = list[0];
});

await step("sending again from the same number updates it, no second row", async () => {
  ok(await anyone("POST", "/portal/signup", { type: "business", name: "Sami K", businessName: "Study Hub", phone: "+963 944 123 456" }), 201);
  const list = ok(await admin("GET", "/clients/signup-requests")).rows;
  assert.equal(list.length, 1);
  assert.equal(list[0].name, "Sami K");
});

await step("a bot filling the hidden box is quietly ignored", async () => {
  ok(await anyone("POST", "/portal/signup", { name: "Bot", phone: "0999999999", website: "http://spam" }), 201);
  assert.equal(ok(await admin("GET", "/clients/signup-requests")).rows.length, 1);
});

await step("the admin makes the client and its login; the client can sign in", async () => {
  const sug = ok(await admin("GET", `/clients/signup-requests/${S.req.id}/suggest`));
  assert.ok(sug.username.length >= 3);
  assert.equal(sug.password, undefined, "the admin types the password; none is made up");
  const out = ok(await admin("POST", `/clients/signup-requests/${S.req.id}/approve`, { username: "studyhub", password: "hub12345", mustChangePassword: false, type: "business", name: "Study Hub", contactPerson: "Sami K", phone: "+963 944 123 456", address: "Mazzeh", lat: 33.5, lng: 36.27 }), 201);
  assert.deepEqual(out.credentials, { username: "studyhub", password: "hub12345" });
  const c = ok(await admin("GET", `/clients/${out.clientId}`));
  assert.equal((c.client ?? c.row ?? c).name, "Study Hub");
  assert.equal(ok(await admin("GET", "/clients/signup-requests")).rows.length, 0, "no longer waiting");
  const me = client();
  const login = ok(await me("POST", "/portal/login", { username: "studyhub", password: "hub12345" }));
  assert.equal(login.client.mustChangePassword, false);
  S.clientId = out.clientId;
  // twice is refused
  assert.equal((await admin("POST", `/clients/signup-requests/${S.req.id}/approve`, { username: "x2x", password: "abcdef", name: "X" })).status, 409);
});

await step("a new request with that number points at the existing client", async () => {
  ok(await anyone("POST", "/portal/signup", { type: "individual", name: "Sami again", phone: "944123456" }), 201);
  const r = ok(await admin("GET", "/clients/signup-requests")).rows[0];
  assert.equal(r.matches.length, 1);
  assert.equal(r.matches[0].id, S.clientId);
  assert.equal(r.matches[0].hasLogin, true);
  ok(await admin("POST", `/clients/signup-requests/${r.id}/decline`));
  assert.equal(ok(await admin("GET", "/clients/signup-requests")).rows.length, 0);
});

await step("a member can't see or approve requests", async () => {
  const roles = ok(await admin("GET", "/roles")).roles;
  ok(await admin("POST", "/users", { name: "Mo", username: "mo", password: "member123", roleId: roles.find((r) => r.systemKey === "member").id }), 201);
  const mo = client();
  ok(await mo("POST", "/auth/login", { username: "mo", password: "member123" }));
  assert.equal((await mo("GET", "/clients/signup-requests")).status, 403);
});

await step("flooding the form from one address is stopped", async () => {
  let last = 0;
  for (let i = 0; i < 6; i++) last = (await anyone("POST", "/portal/signup", { name: `Flood ${i}`, phone: `09440000${10 + i}` })).status;
  assert.equal(last, 429);
});

if (failed) { console.error(`\n${failed} step(s) failed`); process.exit(1); }
console.log("\nAll signup steps passed");
