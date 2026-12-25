// Restore sign-in on a new phone (api/_restoreKey.js, api/ai.js).
//
// The real handler runs against a mocked database. The phone is played by this
// file: it makes real keys and real signatures. No real call is made.
//
// Run: node scripts/test-restore-key.mjs

import assert from "node:assert/strict";

const SB = "https://db.test", ORIGIN = "https://stocksaathi.co.in";
const UID = "11111111-2222-4333-8444-555555555555", OTHER = "99999999-2222-4333-8444-555555555555", SES = "aaaaaaaa-2222-4333-8444-555555555555", NEW = "bbbbbbbb-2222-4333-8444-555555555555";
const APP_UA = "StockSaathi-Android/1.0.0";
const HEX = "AB:".repeat(31) + "CD";
Object.assign(process.env, { SUPABASE_URL: SB, SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service", RESTORE_SIGN_IN: "on", ANDROID_CERTS: HEX });
for (const k of ["OPS_WATCH_URL", "OPS_WATCH_SECRET", "ADMIN_TOKEN"]) delete process.env[k];
const say = console.log.bind(console);
console.log = console.warn = () => {};

const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
let db = {}, net = [];
const fresh = (x = {}) => { db = { keys: new Map(), userOf: { [`Bearer ${tokenFor(UID)}`]: UID, [`Bearer ${tokenFor(OTHER)}`]: OTHER }, ...x }; net = []; };
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === "string" ? input : input.url, b = typeof init.body === "string" ? JSON.parse(init.body) : null;
  net.push({ url, b, h: init.headers || {} });
  if (!url.startsWith(SB)) throw new Error("unexpected call: " + url);
  if (db.down) throw new Error("network");
  if (url.endsWith("/auth/v1/user")) { const id = db.userOf[init.headers.Authorization]; return id ? json({ id }) : json({}, 401); }
  if (url.includes("/rpc/restore_key_save")) {
    if (db.save) return json(db.save);
    db.keys.set(b.p_cred, { x: b.p_x, y: b.p_y, user_id: b.p_user, last: 0 });
    return json({ ok: true, again: false });
  }
  if (url.includes("/rpc/restore_key_find")) { const k = db.keys.get(b.p_cred); return json(k ? { x: k.x, y: k.y, user_id: k.user_id } : null); }
  if (url.includes("/rpc/restore_key_use")) {
    const k = db.keys.get(b.p_cred);
    if (db.use) return json(db.use);
    if (b.p_ms <= k.last) return json({ ok: false, error: "used" });
    k.last = b.p_ms;
    return json({ ok: true, user_id: k.user_id, email: "aarav@example.com" });
  }
  if (url.includes("/rpc/restore_key_done")) return db.done === "down" ? json({}, 500) : json(db.done || { ok: true });
  if (url.endsWith("/auth/v1/verify")) return db.verify || json({ access_token: tokenFor(db.verified || UID, NEW), refresh_token: "r3fresh", user: { id: db.verified || UID } });
  if (url.includes("/auth/v1/logout")) return new Response(null, { status: 204 });
  if (url.includes("/auth/v1/token?grant_type=password")) return json({ access_token: "a", refresh_token: "r" });
  if (url.includes("/auth/v1/admin/generate_link")) return json(db.link || { id: UID, email: "aarav@example.com", action_link: "https://db.test/auth/v1/verify?token=x", email_otp: "123456", hashed_token: "h4sh" });
  return json([]);
};

const lib = await import("../api/_restoreKey.js");
const { b64u, unb64u, cbor, derToRaw, newChallenge, challengeTime } = lib;
const ai = (await import("../api/ai.js")).default;
function tokenFor(uid, session_id = SES) { return `aa.${Buffer.from(JSON.stringify({ sub: uid, session_id })).toString("base64url")}.cc`; }
const call = async (op, body, uid, headers = {}) => {
  const r = await ai(new Request(`${ORIGIN}/api/ai?op=${op}`, { method: "POST", headers: { "Content-Type": "application/json", "X-SS-App": "android/1.0.0", "User-Agent": APP_UA, ...(uid ? { Authorization: `Bearer ${tokenFor(uid)}` } : {}), ...headers }, body: JSON.stringify(body) }), { waitUntil() {} });
  return { status: r.status, body: await r.json() };
};

// ---- the phone ----
const enc = new TextEncoder(), sha = async (b) => new Uint8Array(await crypto.subtle.digest("SHA-256", b));
const cat = (...a) => Uint8Array.from(a.flatMap((x) => [...x]));
const bytes = (b) => b.length < 24 ? cat([0x40 + b.length], b) : b.length < 256 ? cat([0x58, b.length], b) : cat([0x59, b.length >> 8, b.length & 255], b);
const text = (s) => cat([0x60 + s.length], enc.encode(s));
const rawToDer = (raw) => {
  const int = (v) => { let a = [...v]; while (a.length > 1 && a[0] === 0) a.shift(); if (a[0] > 127) a.unshift(0); return [2, a.length, ...a]; };
  const body = [...int(raw.slice(0, 32)), ...int(raw.slice(32))];
  return Uint8Array.from([0x30, body.length, ...body]);
};
const APP = "android:apk-key-hash:" + Buffer.from(HEX.replace(/:/g, ""), "hex").toString("base64url");
async function phone({ site = "stocksaathi.co.in", origin = APP, flags = 0, alg = 0x26 } = {}) {
  const pair = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const jwk = await crypto.subtle.exportKey("jwk", pair.publicKey), id = crypto.getRandomValues(new Uint8Array(32));
  const client = (type, challenge) => enc.encode(JSON.stringify({ type, challenge, origin, androidPackageName: "x" }));
  return {
    id: b64u(id),
    async make(options) {
      const cose = cat([0xa5, 0x01, 0x02, 0x03, alg, 0x20, 0x01, 0x21], bytes(unb64u(jwk.x)), [0x22], bytes(unb64u(jwk.y)));
      const data = cat(await sha(enc.encode(site)), [0x40 | flags], [0, 0, 0, 0], new Uint8Array(16), [0, id.length], id, cose);
      const att = cat([0xa3], text("fmt"), text("none"), text("attStmt"), [0xa0], text("authData"), bytes(data));
      return { id: b64u(id), rawId: b64u(id), type: "public-key", response: { clientDataJSON: b64u(client("webauthn.create", options.challenge)), attestationObject: b64u(att) } };
    },
    async sign(options, { userHandle } = {}) {
      const c = client("webauthn.get", options.challenge), data = cat(await sha(enc.encode(site)), [flags], [0, 0, 0, 0]);
      const raw = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, pair.privateKey, cat(data, await sha(c))));
      return { id: b64u(id), rawId: b64u(id), type: "public-key", response: { clientDataJSON: b64u(c), authenticatorData: b64u(data), signature: b64u(rawToDer(raw)), userHandle } };
    },
  };
}
const save = async (p, uid = UID) => { const s = await call("restore-start", { for: "save" }, uid); return call("restore-save", { credential: await p.make(s.body.options) }, uid); };
const text2sign = async () => (await call("restore-start", { for: "sign-in" })).body.options;

let n = 0;
const check = async (name, fn) => { fresh(); await fn(); n += 1; say("ok   " + name); };

await check("a new key is saved and signs in on the new phone", async () => {
  const p = await phone();
  assert.deepEqual(await save(p), { status: 200, body: { ok: true } });
  const sent = net.find((x) => x.url.includes("restore_key_save")).b;
  assert.equal(sent.p_session, SES); assert.equal(sent.p_user, UID); assert.equal(sent.p_app, "android/1.0.0"); assert.equal(sent.p_cred, p.id);
  const r = await call("restore-sign-in", { credential: await p.sign(await text2sign(), { userHandle: b64u(Buffer.from(UID.replace(/-/g, ""), "hex")) }) });
  assert.deepEqual(r, { status: 200, body: { access_token: tokenFor(UID, NEW), refresh_token: "r3fresh" } });
  // The one-time token is used up here and never leaves; the new sign-in carries the app's name.
  const v = net.find((x) => x.url.endsWith("/auth/v1/verify"));
  assert.deepEqual(v.b, { type: "magiclink", token_hash: "h4sh" }); assert.equal(v.h["User-Agent"], APP_UA);
  assert.deepEqual(net.find((x) => x.url.includes("restore_key_done")).b, { p_cred: p.id, p_session: NEW });
  assert.ok(!/aarav|h4sh|123456/.test(JSON.stringify(r)));
});
await check("20 phones, so signatures of every length pass", async () => {
  for (let i = 0; i < 20; i++) {
    const p = await phone({ flags: [0x09, 0x0d, 0x19, 1][i % 4] });
    assert.equal((await save(p)).status, 200);
    assert.equal((await call("restore-sign-in", { credential: await p.sign(await text2sign()) })).status, 200);
  }
});
await check("one signed text works once", async () => {
  const p = await phone(); await save(p);
  const credential = await p.sign(await text2sign());
  assert.equal((await call("restore-sign-in", { credential })).status, 200);
  assert.deepEqual(await call("restore-sign-in", { credential }), { status: 409, body: { error: "again" } });
  // The key itself is still good: after a lost answer the phone signs a new text.
  await new Promise((r) => setTimeout(r, 5));
  assert.equal((await call("restore-sign-in", { credential: await p.sign(await text2sign()) })).status, 200);
});
await check("an old text: again, and the same answer for a key nobody knows", async () => {
  const p = await phone(), q = await phone(); await save(p);
  const old = { challenge: await newChallenge("sign-in", "", Date.now() - 301_000) };
  net = [];
  for (const x of [p, q]) assert.deepEqual(await call("restore-sign-in", { credential: await x.sign(old) }), { status: 409, body: { error: "again" } });
  assert.equal(net.filter((x) => x.url.includes("restore_key_find")).length, 0);
});
await check("refused with the same words: unknown key, other key, changed signature, other app, other site, wrong account", async () => {
  const p = await phone(), q = await phone(); await save(p); await save(q);
  const no = { status: 401, body: { error: "restore_failed" } };
  assert.deepEqual(await call("restore-sign-in", { credential: await (await phone()).sign(await text2sign()) }), no);
  assert.deepEqual(await call("restore-sign-in", { credential: { ...(await q.sign(await text2sign())), id: p.id } }), no);
  const c = await p.sign(await text2sign()), s = unb64u(c.response.signature); s[s.length - 1] ^= 1;
  assert.deepEqual(await call("restore-sign-in", { credential: { ...c, response: { ...c.response, signature: b64u(s) } } }), no);
  for (const odd of [{ origin: "android:apk-key-hash:AAAA" }, { origin: ORIGIN }, { site: "evil.example" }]) {
    const x = await phone(odd), good = await phone(); await save(good);
    db.keys.set(x.id, db.keys.get(good.id));
    assert.deepEqual(await call("restore-sign-in", { credential: await x.sign(await text2sign()) }), no);
  }
  assert.deepEqual(await call("restore-sign-in", { credential: await p.sign(await text2sign(), { userHandle: b64u(Buffer.from(OTHER.replace(/-/g, ""), "hex")) }) }), no);
  assert.equal(net.filter((x) => x.url.includes("generate_link")).length, 0);
});
await check("the random text: own purpose, own account, five minutes, not changed", async () => {
  const now = Date.now(), t = await newChallenge("save", UID, now);
  assert.equal(await challengeTime(t, "save", UID, now + 299_000), now);
  assert.equal(await challengeTime(t, "save", UID, now + 301_000), 0);
  assert.equal(await challengeTime(t, "save", OTHER, now), 0);
  assert.equal(await challengeTime(t, "sign-in", UID, now), 0);
  const raw = unb64u(t); raw[20] ^= 1;
  assert.equal(await challengeTime(b64u(raw), "save", UID, now), 0);
  for (const odd of ["", null, "!!", "a".repeat(5000)]) assert.equal(await challengeTime(odd, "save", UID, now), 0);
  // a key made for one account cannot be saved under another
  const p = await phone(), s = await call("restore-start", { for: "save" }, UID);
  assert.equal((await call("restore-save", { credential: await p.make(s.body.options) }, OTHER)).status, 400);
});
await check("saving needs a sign-in; only P-256 keys from our app count", async () => {
  assert.equal((await call("restore-start", { for: "save" })).status, 401);
  assert.equal((await call("restore-save", { credential: {} })).status, 401);
  assert.equal((await save(await phone({ alg: 0x27 }))).status, 400);
  assert.equal((await save(await phone({ origin: ORIGIN }))).status, 400);
  assert.equal((await save(await phone({ site: "evil.example" }))).status, 400);
  assert.equal(db.keys.size, 0);
});
await check("no name and no email in what goes into the phone's backup", async () => {
  const { options } = (await call("restore-start", { for: "save" }, UID)).body;
  assert.ok(!/@|aarav/i.test(JSON.stringify(options)));
  // Google's rules for these fields: 1 to 64 bytes, base64url, one domain, no excludeCredentials
  assert.equal(unb64u(options.user.id).length, 16); assert.ok(!/[+/=]/.test(options.challenge + options.user.id));
  assert.equal(options.rp.id, "stocksaathi.co.in"); assert.ok(!("excludeCredentials" in options));
  assert.equal((await text2sign()).rpId, options.rp.id);
});
await check("an answer from Supabase for another account signs nobody in", async () => {
  const p = await phone(); await save(p);
  db.link = { id: OTHER, hashed_token: "h" };
  assert.equal((await call("restore-sign-in", { credential: await p.sign(await text2sign()) })).status, 401);
  assert.equal(net.filter((x) => x.url.endsWith("/verify")).length, 0);
  // the same, one step later: the sign-in is for somebody else
  db.link = null; db.verified = OTHER;
  const r = await call("restore-sign-in", { credential: await p.sign(await text2sign()) });
  assert.equal(r.status, 503); assert.ok(!JSON.stringify(r).includes("r3fresh"));
  assert.equal(net.filter((x) => x.url.includes("/logout?scope=local")).length, 1);
});
await check("no note, no sign-in; a key that ended in that second neither", async () => {
  const p = await phone(); await save(p);
  for (const [done, status] of [["down", 503], [{ ok: false, error: "no_sign_in" }, 503], [{ ok: false, error: "ended" }, 401]]) {
    db.done = done; net = [];
    const r = await call("restore-sign-in", { credential: await p.sign(await text2sign()) });
    assert.equal(r.status, status); assert.ok(!JSON.stringify(r).includes("r3fresh"));
    const out = net.find((x) => x.url.includes("/logout?scope=local"));
    assert.equal(out.h.Authorization, `Bearer ${tokenFor(UID, NEW)}`);
    await new Promise((res) => setTimeout(res, 3));
  }
  db.done = null; db.verify = json({ error_code: "otp_expired" }, 403);
  assert.equal((await call("restore-sign-in", { credential: await p.sign(await text2sign()) })).status, 503);
});
await check("the app's name goes on to Supabase at log-in; the website's log-in is sent as before", async () => {
  const login = async (ua) => { net = []; assert.equal((await call("auth-login", { email: "a@b.co", password: "x" }, null, { "User-Agent": ua })).status, 200); return net.find((x) => x.url.includes("grant_type=password")).h; };
  assert.equal((await login(APP_UA + " (Android 15)"))["User-Agent"], APP_UA);
  for (const ua of ["Mozilla/5.0 (Linux; Android 14) Chrome/140", "Mozilla/5.0 StockSaathi-Android/1.0", "StockSaathi-Android/", ""])
    assert.deepEqual(Object.keys(await login(ua)).sort(), ["Content-Type", "apikey"], ua);
});
await check("trouble on our side is not 'log in again'", async () => {
  const p = await phone(); await save(p);
  const c = await p.sign(await text2sign());
  db.down = true;
  assert.deepEqual(await call("restore-sign-in", { credential: c }), { status: 503, body: { error: "restore_unavailable" } });
  db.down = false; db.use = { ok: false, error: "too_many" };
  assert.equal((await call("restore-sign-in", { credential: c })).status, 429);
});
await check("words from the database reach the app", async () => {
  for (const [error, status] of [["owner", 409], ["taken", 409], ["not_the_app", 409], ["too_old", 409], ["signed_out", 401], ["too_many", 429]]) {
    db.save = { ok: false, error };
    assert.deepEqual(await save(await phone()), { status, body: { error } });
  }
});
await check("off by default, and off without fingerprints", async () => {
  for (const [k, v] of [["RESTORE_SIGN_IN", ""], ["RESTORE_SIGN_IN", "true"], ["ANDROID_CERTS", ""], ["ANDROID_CERTS", "REPLACE_WITH_KEY"]]) {
    const was = process.env[k]; process.env[k] = v;
    for (const op of ["restore-start", "restore-save", "restore-sign-in"]) assert.deepEqual(await call(op, {}), { status: 200, body: { mode: "off" } });   // no 5xx: the watcher counts those as faults
    process.env[k] = was;
  }
  assert.equal(net.length, 0);
});
await check("garbage never gets a 500", async () => {
  const p = await phone(); await save(p);
  const good = await p.sign(await text2sign());
  for (const credential of [null, 5, {}, { id: p.id }, { id: p.id, response: {} }, { ...good, response: { ...good.response, signature: "MAA" } }, { ...good, response: { ...good.response, authenticatorData: "AA" } }])
    assert.equal((await call("restore-sign-in", { credential })).status, 401);
  for (const credential of [null, {}, { response: { clientDataJSON: "e30", attestationObject: "oA" } }]) assert.equal((await call("restore-save", { credential }, UID)).status, 400);
  for (const bad of [[0x9b], [0x5a, 255, 255, 255, 255], Array(40).fill(0x81), [0xa2, 1, 1, 1, 1], [0xf9, 0, 0]]) assert.throws(() => cbor(Uint8Array.from(bad)));
  for (const bad of [[], [0x30, 0], [0x30, 6, 2, 1, 1, 2, 1], [0x30, 7, 2, 1, 1, 2, 1, 1, 9]]) assert.throws(() => derToRaw(Uint8Array.from(bad)));
});

say(`\nPASS: ${n} checks`);
