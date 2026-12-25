// App check (api/_appCheck.js) and what api/ai.js, api/chat.js and
// api/_guard.js do with a pass. Mocked network, no real call.
//
// Run: node scripts/test-app-check.mjs

import assert from "node:assert/strict";
import { generateKeyPairSync } from "node:crypto";

const SB = "https://db.test", ORIGIN = "https://stocksaathi.co.in", PKG = "com.example.test";
const HEX = "AB".repeat(32), CERT = Buffer.from(HEX, "hex").toString("base64url");
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048, privateKeyEncoding: { type: "pkcs8", format: "pem" }, publicKeyEncoding: { type: "spki", format: "pem" } });
const ON = { ANDROID_PACKAGE: PKG, ANDROID_CERTS: HEX, PLAY_PROJECT: "123456789012", PLAY_SA_KEY: JSON.stringify({ client_email: "a@b", private_key: privateKey }) };
Object.assign(process.env, { SUPABASE_URL: SB, SUPABASE_ANON_KEY: "anon", SUPABASE_SERVICE_ROLE_KEY: "service", MESSAGES_API_KEY: "k", APP_AI_LANES: "direct", ...ON });
for (const k of ["OPS_WATCH_URL", "OPS_WATCH_SECRET", "ADMIN_TOKEN", "GEMINI_API_KEY", "OPENAI_API_KEY", "CEREBRAS_API_KEY"]) delete process.env[k];
const say = console.log.bind(console);
console.log = console.warn = () => {};

const json = (b, status = 200) => new Response(JSON.stringify(b), { status, headers: { "Content-Type": "application/json" } });
let net = [], scene = {}, counts = [];
globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === "string" ? input : input.url, b = typeof init.body === "string" && init.body.startsWith("{") ? JSON.parse(init.body) : null;
  net.push(url);
  if (url.startsWith("https://oauth2.googleapis.com/")) return json({ access_token: "t", expires_in: 3600 });
  if (url.startsWith("https://playintegrity.googleapis.com/")) {
    assert.equal(url, `https://playintegrity.googleapis.com/v1/${PKG}:decodeIntegrityToken`);
    if (scene.google === "down") throw new Error("down");
    return scene.google ? json({}, scene.google) : json({ tokenPayloadExternal: scene.answer });
  }
  if (url.startsWith("https://api.anthropic.com/")) return json({ id: "m", type: "message", role: "assistant", content: [{ type: "text", text: "Fine." }], stop_reason: "end_turn", usage: { input_tokens: 1, output_tokens: 1 } });
  if (url.startsWith(SB)) {
    if (url.includes("/rpc/app_check_count")) { counts.push(b.p_verdict); return scene.noDb ? json({}, 500) : json(scene.asked || 1); }
    if (url.includes("/ai_guard_state")) return json([{ lockdown_until: new Date(Date.now() + 3600_000).toISOString() }]);
    return json([]);
  }
  throw new Error("unexpected call: " + url);
};
const lib = await import("../api/_appCheck.js");
const { callerHashes } = await import("../api/_guard.js");
const ai = (await import("../api/ai.js")).default, chat = (await import("../api/chat.js")).default;

const INSTALL = "install-number-0001", TOKEN = "x".repeat(400);
const post = (path, body, headers = {}) => new Request(ORIGIN + path, { method: "POST", headers: { Origin: ORIGIN, "Content-Type": "application/json", ...headers }, body: JSON.stringify(body) });
const op = async (name, body, headers) => { const r = await ai(post(`/api/ai?op=${name}`, body, headers), { waitUntil() {} }); return { status: r.status, body: JSON.parse((await r.text()).trim()) }; };
const good = async (challenge, change = {}) => {
  const a = { requestDetails: { requestPackageName: PKG, requestHash: await lib.requestHash(challenge, INSTALL), timestampMillis: String(Date.now()) },
    appIntegrity: { appRecognitionVerdict: "PLAY_RECOGNIZED", packageName: PKG, certificateSha256Digest: [CERT], versionCode: "7" }, deviceIntegrity: { deviceRecognitionVerdict: ["MEETS_DEVICE_INTEGRITY"] } };
  for (const [k, v] of Object.entries(change)) Object.assign(a[k], v);
  return a;
};
async function round(change, extra = {}) {
  const s = await op("app-check-start", {});
  scene = { ...extra, answer: await good(s.body.challenge, change) }; counts = [];
  return op("app-check", { challenge: s.body.challenge, install: INSTALL, token: TOKEN }, { "X-SS-App": "android/1.0.0" });
}
const passOf = (level = "good", now) => lib.makePass(INSTALL, level, now).then((x) => x.pass);
const req = (headers) => new Request(ORIGIN, { headers });

let n = 0;
const check = async (name, mode, fn) => { process.env.APP_CHECK_MODE = mode; scene = {}; net = []; counts = []; await fn(); n += 1; say("ok   " + name); };

await check("off: nothing is asked, nothing changes", "", async () => {
  assert.deepEqual(await op("app-check-start", {}), { status: 200, body: { mode: "off" } });
  assert.deepEqual(await op("app-check", { any: 1 }), { status: 200, body: { mode: "off" } });
  assert.equal(net.length, 0);
  const h = { "X-SS-App-Pass": await passOf(), "X-SS-App": "android/1.0.0" };
  assert.equal(await lib.hasAppPass(req(h)), false);
});
await check("a mode with a missing setting is off, and there is no mode that refuses", "trust", async () => {
  for (const k of Object.keys(ON)) { const was = process.env[k]; process.env[k] = ""; assert.equal(lib.appCheckMode(), "off", k); process.env[k] = was; }
  for (const m of ["Trust", "require", "on"]) { process.env.APP_CHECK_MODE = m; assert.equal(lib.appCheckMode(), "off"); }
});
await check("a real phone gets a pass for a day", "watch", async () => {
  const r = await round();
  assert.equal(r.status, 200); assert.equal(r.body.ok, true);
  assert.ok(Math.abs(r.body.expires_at * 1000 - Date.now() - 86_400_000) < 5000);
  assert.deepEqual(counts, ["asked", "good"]);
  assert.equal((await lib.readPass(req({ "X-SS-App-Pass": r.body.pass }))).level, "good");
  assert.ok(!r.body.pass.includes(INSTALL));
  // and while we only watch, it opens nothing
  assert.equal(await lib.hasAppPass(req({ "X-SS-App-Pass": r.body.pass })), false);
});
await check("no pass: other copy, weak phone, other hash, old, other package, other key", "trust", async () => {
  for (const [change, reason] of [
    [{ appIntegrity: { appRecognitionVerdict: "UNRECOGNIZED_VERSION" } }, "not_play"], [{ appIntegrity: { appRecognitionVerdict: "UNEVALUATED", packageName: undefined, certificateSha256Digest: undefined } }, "weak_phone"], [{ deviceIntegrity: { deviceRecognitionVerdict: undefined } }, "weak_phone"],
    [{ deviceIntegrity: { deviceRecognitionVerdict: [] } }, "weak_phone"], [{ requestDetails: { requestHash: "other" } }, "wrong"],
    [{ requestDetails: { timestampMillis: String(Date.now() - 3600_000) } }, "wrong"], [{ requestDetails: { timestampMillis: undefined } }, "wrong"],
    [{ requestDetails: { requestPackageName: "a.b" } }, "wrong"], [{ appIntegrity: { certificateSha256Digest: ["AAAA"] } }, "wrong"], [{ appIntegrity: { packageName: "a.b" } }, "wrong"]]) {
    assert.deepEqual((await round(change)).body, { ok: false, reason }); assert.deepEqual(counts, ["asked", reason]);
  }
  assert.equal((await round({ deviceIntegrity: { deviceRecognitionVerdict: ["MEETS_BASIC_INTEGRITY"] } })).body.ok, true);
  assert.equal((await round({}, { google: 400 })).body.reason, "wrong");
});
await check("Google away, limit reached or no database: a short pass that is not trusted", "trust", async () => {
  for (const extra of [{ google: "down" }, { google: 503 }, { google: 429 }, { asked: 9001 }, { noDb: true }]) {
    net = [];
    const r = await round({}, extra);
    assert.equal(r.body.ok, true); assert.ok(r.body.expires_at * 1000 - Date.now() < 3_601_000);
    assert.equal(await lib.hasAppPass(req({ "X-SS-App-Pass": r.body.pass })), false);
    if (extra.asked || extra.noDb) assert.ok(!net.some((u) => u.includes("playintegrity")));
  }
});
await check("a phone without Google's services: counted, a short pass, Google is not asked", "watch", async () => {
  const s = await op("app-check-start", {});
  counts = []; net = [];
  const r = await op("app-check", { challenge: s.body.challenge, install: INSTALL, no_google: true });
  assert.equal(r.status, 200); assert.equal(r.body.ok, true); assert.deepEqual(counts, ["no_google"]);
  assert.equal((await lib.readPass(req({ "X-SS-App-Pass": r.body.pass }))).level, "soft");
  assert.ok(!net.some((u) => u.includes("google")));
});
await check("an old, changed or invented random text is refused before Google is asked", "trust", async () => {
  const now = Date.now(), t = await lib.newChallenge(now);
  const pay = (await good(t)); scene = { answer: pay };
  assert.equal((await op("app-check", { challenge: t, install: INSTALL, token: TOKEN })).body.ok, true);
  net = [];
  for (const challenge of ["", "AAAA", null, {}, t.slice(0, -1) + (t.endsWith("A") ? "B" : "A"), t.replace(/^\d+/, (d) => String(Number(d) + 1)), await lib.newChallenge(now - 301_000), await lib.newChallenge(now + 60_000)]) assert.equal((await op("app-check", { challenge, install: INSTALL, token: TOKEN })).status, 409);
  assert.equal((await op("app-check", { challenge: "x", install: "short", token: TOKEN })).status, 400);
  assert.ok(!net.some((u) => u.includes("google")));
});
await check("a changed or old pass is worth nothing", "trust", async () => {
  const p = await passOf();
  assert.ok(await lib.readPass(req({ "X-SS-App-Pass": p })));
  for (const bad of [p.replace("good", "soft"), p.replace(/\.(\d+)\./, (_, d) => `.${Number(d) + 1}.`), p.slice(0, -1), "", await passOf("good", Date.now() - 86_500_000)]) assert.equal(await lib.readPass(req({ "X-SS-App-Pass": bad })), null);
  const soft = await passOf("soft");
  assert.equal((await lib.readPass(req({ "X-SS-App-Pass": soft }))).level, "soft");
  assert.equal(await lib.hasAppPass(req({ "X-SS-App-Pass": soft })), false);
});
const ASK = { profile: "json", messages: [{ role: "system", content: "S" }, { role: "user", content: "hi" }] };
const talk = async (headers) => { const r = await chat(post("/api/chat", ASK, headers), {}); const t = await r.text(); return { status: r.status, text: t }; };
await check("lockdown: website visitors as before, the app with a pass goes on", "trust", async () => {
  assert.equal((await talk({})).status, 503);
  assert.equal((await talk({ "X-SS-App": "android/1.0.0" })).status, 503);
  assert.equal((await talk({ "X-SS-App": "android/1.0.0", "X-SS-App-Pass": await passOf("soft") })).status, 503);
  assert.notEqual((await talk({ "X-SS-App": "android/1.0.0", "X-SS-App-Pass": await passOf() })).status, 503);
});
await check("lockdown while we only watch: the pass changes nothing", "watch", async () => {
  assert.equal((await talk({ "X-SS-App": "android/1.0.0", "X-SS-App-Pass": await passOf() })).status, 503);
});
await check("no phone is ever refused: without a pass, with a soft, an old and an invented one", "trust", async () => {
  // no lockdown in this test's database for the ops that are not AI calls
  for (const mode of ["", "watch", "trust"]) {
    process.env.APP_CHECK_MODE = mode;
    for (const pass of [null, await passOf("soft"), await passOf("good", Date.now() - 86_500_000), "1.good.1.x.y"]) {
      const h = { "X-SS-App": "android/1.0.0", ...(pass ? { "X-SS-App-Pass": pass } : {}) };
      const web = await talk({}), app = await talk(h);
      assert.deepEqual([app.status, app.text], [web.status, web.text]);
      assert.equal((await op("time", {}, h)).status, 200);
    }
  }
});
await check("the abuse guard counts a trusted phone as itself", "trust", async () => {
  const cookie = "ss_vid=abcdefgh1234";
  const web = await callerHashes(req({ cookie })), pass = await passOf();
  const a = await callerHashes(req({ cookie, "X-SS-App-Pass": pass })), b = await callerHashes(req({ cookie: "ss_vid=other5678xyz", "X-SS-App-Pass": pass }));
  assert.ok(web.dev_hash && a.dev_hash && a.dev_hash === b.dev_hash && a.dev_hash !== web.dev_hash);
  assert.equal((await callerHashes(req({ cookie, "X-SS-App-Pass": await passOf("soft") }))).dev_hash, web.dev_hash);
  // The same pass from two networks: two addresses, still one phone with one limit.
  const n1 = await callerHashes(req({ "x-real-ip": "192.0.2.1", "X-SS-App-Pass": pass })), n2 = await callerHashes(req({ "x-real-ip": "198.51.100.7", "X-SS-App-Pass": pass }));
  assert.ok(n1.ip_hash !== n2.ip_hash && n1.dev_hash === n2.dev_hash && n1.dev_hash === a.dev_hash);
  process.env.APP_CHECK_MODE = "watch";
  assert.equal((await callerHashes(req({ cookie, "X-SS-App-Pass": pass }))).dev_hash, web.dev_hash);
});

say(`\nPASS: ${n} checks`);
