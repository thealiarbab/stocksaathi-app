// =============================================================================
// Restore sign-in on a new phone: Android's Restore Credentials, checked here.
// Table and rules: supabase/migrations/2026-12-28d_restore_sign_in.sql.
//
//   op=restore-start    POST {for:"save"} + sign-in   -> {options}  text for the phone to make a key
//                       POST {for:"sign-in"}          -> {options}  text for the phone to sign
//   op=restore-save     POST {credential} + sign-in   -> {ok:true}
//                       409 {error:"too_old"}: the sign-in is older than 15
//                       minutes and never made a key. Not again in this sign-in.
//   op=restore-sign-in  POST {credential}             -> {access_token, refresh_token}, as op=auth-login
//                       401 {error:"restore_failed"}: the key is no good, the
//                       phone deletes it and shows the log-in page.
//                       409 {error:"again"}: the signed text is too old or was used
//                       already (a lost answer). The key is still good: get a new
//                       text and sign once more. 429, 503 and {mode:"off"}: keep the key.
//
// "credential" is the JSON the phone gives, unchanged. The formats are those of
// passkeys (WebAuthn). ES256 only. Google's page, read on 25 December 2026:
// https://developer.android.com/identity/sign-in/restore-credentials-implementation
//
// restore-sign-in makes Supabase's one-time token and uses it up here, in the
// same call, so no token that works for an hour ever leaves the server. The
// sign-in is handed out only after restore_key_done() has looked at the key
// once more and written the note "Signed in on a new phone" to the inbox.
// If that fails, the new sign-in is ended again.
//
// The random text ("challenge") is not stored. It carries its time, what it is
// for and our own seal; restore_key_use() accepts each time only once per key.
//
// Settings in Vercel:
//   RESTORE_SIGN_IN   "on"; anything else: every op answers 200 {mode:"off"}.
//                     Not a 5xx: being switched off is no fault.
//   ANDROID_CERTS     SHA-256 fingerprints of the keys that sign the app, as
//                     Play Console shows them (AA:BB:...), comma between them
// =============================================================================

const env = () => globalThis.process?.env || {};
const enc = new TextEncoder();
const RP_ID = "stocksaathi.co.in";
const TTL_MS = 5 * 60_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// ---- bytes ------------------------------------------------------------------

export function b64u(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
export function unb64u(s) {
  if (typeof s !== "string" || !/^[A-Za-z0-9_-]*={0,2}$/.test(s)) throw new Error("not_base64url");
  const t = s.replace(/=+$/, "");
  const b = atob(t.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((t.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}
const sha256 = async (bytes) => new Uint8Array(await crypto.subtle.digest("SHA-256", bytes));
function same(a, b) {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i++) d |= a[i] ^ b[i];
  return d === 0;
}

/** The app's signing fingerprints as base64url, from the setting ANDROID_CERTS. */
export function certs() {
  return String(env().ANDROID_CERTS || "").split(",").map((s) => s.trim()).filter(Boolean).flatMap((s) => {
    const hex = s.replace(/:/g, "");
    return /^[0-9a-f]{64}$/i.test(hex) ? [b64u(Uint8Array.from(hex.match(/../g), (h) => parseInt(h, 16)))] : [];
  });
}
export function restoreIsOn() { return env().RESTORE_SIGN_IN === "on" && certs().length > 0; }

// ---- the random text --------------------------------------------------------------

let _key = null, _keyOf = "";
async function sealKey() {
  const secret = env().SUPABASE_SERVICE_ROLE_KEY || "";
  if (!secret) throw new Error("no_secret");
  if (_key && _keyOf === secret) return _key;
  _key = await crypto.subtle.importKey("raw", enc.encode(`app-restore|${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  _keyOf = secret;
  return _key;
}
async function seal(kind, who, body) {
  const m = await crypto.subtle.sign("HMAC", await sealKey(), enc.encode(`${kind}|${who}|${b64u(body)}`));
  return new Uint8Array(m).slice(0, 16);
}
/** 16 random bytes, 6 bytes of time, 16 bytes of seal. */
export async function newChallenge(kind, who = "", now = Date.now()) {
  const body = new Uint8Array(22);
  crypto.getRandomValues(body.subarray(0, 16));
  for (let i = 0, t = now; i < 6; i++, t = Math.floor(t / 256)) body[21 - i] = t % 256;
  const out = new Uint8Array(38);
  out.set(body); out.set(await seal(kind, who, body), 22);
  return b64u(out);
}
/** The time inside a text that we handed out for this purpose in the last five minutes, else 0. */
export async function challengeTime(text, kind, who = "", now = Date.now()) {
  let raw;
  try { raw = unb64u(text); } catch { return 0; }
  if (raw.length !== 38) return 0;
  const body = raw.slice(0, 22);
  if (!same(raw.slice(22), await seal(kind, who, body))) return 0;
  let t = 0;
  for (let i = 16; i < 22; i++) t = t * 256 + body[i];
  return t <= now + 1000 && now - t <= TTL_MS ? t : 0;
}

// ---- CBOR, the part of it a key needs -------------------------------------------------

/** One value and where it ends. Maps become Map, bytes Uint8Array. Throws on anything odd. */
export function cbor(buf, at = 0, depth = 0) {
  if (depth > 6) throw new Error("cbor_depth");
  const byte = () => { if (at >= buf.length) throw new Error("cbor_end"); return buf[at++]; };
  const head = byte(), major = head >> 5, info = head & 31;
  let n = info;
  if (info >= 24) {
    if (info > 26) throw new Error("cbor_length");
    n = 0;
    for (let i = 0; i < 1 << (info - 24); i++) n = n * 256 + byte();
  }
  const cut = () => { if (at + n > buf.length) throw new Error("cbor_end"); at += n; return buf.slice(at - n, at); };
  if (major === 0) return [n, at];
  if (major === 1) return [-1 - n, at];
  if (major === 2) return [cut(), at];
  if (major === 3) return [new TextDecoder().decode(cut()), at];
  if (major === 4 || major === 5) {
    if (n > 64) throw new Error("cbor_size");
    const list = [], map = new Map();
    for (let i = 0; i < n; i++) {
      let k, v;
      if (major === 5) [k, at] = cbor(buf, at, depth + 1);
      [v, at] = cbor(buf, at, depth + 1);
      if (major === 5) { if (map.has(k)) throw new Error("cbor_twice"); map.set(k, v); } else list.push(v);
    }
    return [major === 5 ? map : list, at];
  }
  if (major === 7 && info >= 20 && info <= 22) return [info === 21 ? true : info === 20 ? false : null, at];
  throw new Error("cbor_kind");
}

// ---- what the phone sends ---------------------------------------------------------------

async function clientData(credential, type, kind, who, now) {
  const raw = unb64u(credential?.response?.clientDataJSON);
  if (raw.length > 4096) throw new Error("too_big");
  const c = JSON.parse(new TextDecoder().decode(raw));
  if (c?.type !== type) throw new Error("wrong_type");
  const ms = await challengeTime(c.challenge, kind, who, now);
  if (!ms) throw new Error("old_challenge");
  if (!certs().some((x) => c.origin === `android:apk-key-hash:${x}`)) throw new Error("wrong_app");
  return { raw, ms };
}
async function authData(bytes) {
  if (bytes.length < 37 || bytes.length > 4096) throw new Error("auth_data_size");
  if (!same(bytes.slice(0, 32), await sha256(enc.encode(RP_ID)))) throw new Error("wrong_site");
  // The flag "a person was checked" (bit 2) is never set on a restore key:
  // nobody taps. So the flags are not asked for.
  return bytes[32];
}

/** Checks a new key. {cred, x, y} or throws. The maker's certificate is not checked ("attestation" is none). */
export async function readNewKey(credential, userId, now = Date.now()) {
  await clientData(credential, "webauthn.create", "save", userId, now);
  const [att] = cbor(unb64u(credential.response.attestationObject));
  const data = att instanceof Map ? att.get("authData") : null;
  if (!(data instanceof Uint8Array)) throw new Error("no_auth_data");
  const flags = await authData(data);
  if (!(flags & 0x40)) throw new Error("no_key");
  const len = data[53] * 256 + data[54], id = data.slice(55, 55 + len);
  if (len < 12 || len > 300 || id.length !== len) throw new Error("bad_id");
  const [cose] = cbor(data, 55 + len);
  const x = cose instanceof Map ? cose.get(-2) : null, y = cose instanceof Map ? cose.get(-3) : null;
  if (cose?.get(1) !== 2 || cose.get(3) !== -7 || cose.get(-1) !== 1 || x?.length !== 32 || y?.length !== 32) throw new Error("not_es256");
  const cred = b64u(id);
  if (credential.id !== cred || (credential.rawId && b64u(unb64u(credential.rawId)) !== cred)) throw new Error("id_differs");
  await publicKey(b64u(x), b64u(y));   // throws when it is no point on the curve
  return { cred, x: b64u(x), y: b64u(y) };
}
const publicKey = (x, y) => crypto.subtle.importKey("jwk", { kty: "EC", crv: "P-256", x, y, ext: true }, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"]);

/** A signature as phones write it (DER) in the form the server's crypto takes. */
export function derToRaw(der) {
  let at = 0;
  const need = (v) => { if (der[at++] !== v) throw new Error("bad_signature"); };
  const int = () => {
    need(2);
    const n = der[at++];
    let v = der.slice(at, at + n);
    if (!n || n > 33 || v.length !== n) throw new Error("bad_signature");
    at += n;
    while (v.length > 1 && v[0] === 0) v = v.slice(1);
    if (v.length > 32) throw new Error("bad_signature");
    const out = new Uint8Array(32);
    out.set(v, 32 - v.length);
    return out;
  };
  need(0x30);
  if (der[at++] !== der.length - 2) throw new Error("bad_signature");
  const r = int(), s = int();
  if (at !== der.length) throw new Error("bad_signature");
  const out = new Uint8Array(64);
  out.set(r); out.set(s, 32);
  return out;
}

/** Checks a signed text against the saved key. The time inside it, or throws. */
export async function checkSigned(credential, saved, now = Date.now()) {
  const { raw, ms } = await clientData(credential, "webauthn.get", "sign-in", "", now);
  const data = unb64u(credential.response.authenticatorData);
  await authData(data);
  const signed = new Uint8Array(data.length + 32);
  signed.set(data); signed.set(await sha256(raw), data.length);
  const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, await publicKey(saved.x, saved.y),
    derToRaw(unb64u(credential.response.signature)), signed);
  if (!ok) throw new Error("bad_signature");
  // The phone may name the account inside the key; if it does, it must fit.
  const h = credential.response.userHandle;
  if (h && b64u(unb64u(h)) !== userHandle(saved.user_id)) throw new Error("wrong_account");
  return ms;
}
const userHandle = (uuid) => b64u(Uint8Array.from(String(uuid).replace(/-/g, "").match(/../g) || [], (h) => parseInt(h, 16)));

// ---- the three ops ------------------------------------------------------------------------

// The sign-in's own number. The token was checked with Supabase just before
// (supabaseUserId), so its middle part may be read as it is.
const sessionOf = (req) => sessionIn((req.headers.get("Authorization") || "").slice(7).trim());
function sessionIn(token) {
  try {
    const id = JSON.parse(new TextDecoder().decode(unb64u(token.split(".")[1])))?.session_id;
    return UUID.test(id || "") ? id : null;
  } catch { return null; }
}
async function rpc(h, name, args) {
  const r = await h.sbAdminFetch(`/rest/v1/rpc/${name}`, { method: "POST", signal: AbortSignal.timeout(6000), body: JSON.stringify(args) });
  if (!r.ok) throw new Error(`${name} ${r.status}`);
  return r.json();
}
/** The app's own name in User-Agent, or "". Supabase keeps it with a sign-in. It proves nothing alone; see restore_key_save(). */
export const appAgentOf = (req) => (/^StockSaathi-Android\/[0-9A-Za-z.+_-]{1,30}(?= |$)/.exec(req.headers.get("User-Agent") || "") || [""])[0];
const appVersionOf = (req) => (/^android\/[0-9A-Za-z.+_-]{1,30}$/.exec(req.headers.get("X-SS-App") || "") || [null])[0];

/** h: { j, sbAdminFetch, supabaseAuthAdmin, supabaseUserId, goTrue } from api/ai.js. */
export async function opRestore(op, req, origin, h) {
  const { j } = h;
  if (!restoreIsOn()) return j(200, { mode: "off" }, origin);
  let body;
  try { body = await req.json(); } catch { return j(400, { error: "bad_body" }, origin); }
  if (JSON.stringify(body ?? null).length > 16_384) return j(413, { error: "payload_too_large" }, origin);

  if (op === "restore-start" && body?.for === "sign-in") {
    return j(200, { options: { challenge: await newChallenge("sign-in"), rpId: RP_ID, userVerification: "discouraged", allowCredentials: [] } }, origin);
  }

  if (op === "restore-start" || op === "restore-save") {
    const userId = await h.supabaseUserId(req);
    if (!userId) return j(401, { error: "unauthorized" }, origin);
    if (op === "restore-start") {
      if (body?.for !== "save") return j(400, { error: "bad_for" }, origin);
      // No name and no email in it: what is written here lands in the phone's backup.
      return j(200, { options: {
        challenge: await newChallenge("save", userId),
        rp: { id: RP_ID, name: "StockSaathi" },
        user: { id: userHandle(userId), name: "StockSaathi account", displayName: "StockSaathi account" },
        pubKeyCredParams: [{ type: "public-key", alg: -7 }],
        attestation: "none",
        authenticatorSelection: { residentKey: "required", requireResidentKey: true, userVerification: "discouraged" },
      } }, origin);
    }
    const session = sessionOf(req);
    if (!session) return j(401, { error: "unauthorized" }, origin);
    let key;
    try { key = await readNewKey(body?.credential, userId); }
    catch (e) { return j(400, { error: "bad_key", detail: short(e) }, origin); }
    let out;
    try { out = await rpc(h, "restore_key_save", { p_user: userId, p_session: session, p_cred: key.cred, p_x: key.x, p_y: key.y, p_app: appVersionOf(req) }); }
    catch { return j(503, { error: "restore_unavailable" }, origin); }
    if (out?.ok) return j(200, { ok: true }, origin);
    return j(out?.error === "too_many" ? 429 : out?.error === "signed_out" ? 401 : 409, { error: out?.error || "not_saved" }, origin);
  }

  // restore-sign-in. One answer for "no such key", "ended" and "bad signature",
  // so nobody can find out which keys exist. The app then shows the log-in page
  // and throws its key away. After a 409, 429, 503 or {mode:"off"} it keeps the key.
  const no = () => j(401, { error: "restore_failed" }, origin);
  const again = () => j(409, { error: "again" }, origin);
  const cred = body?.credential?.id;
  if (typeof cred !== "string" || !/^[A-Za-z0-9_-]{16,400}$/.test(cred)) return no();
  // Looked at before the key, so this answer says nothing about which keys exist.
  try { await clientData(body.credential, "webauthn.get", "sign-in", "", Date.now()); }
  catch (e) { return e?.message === "old_challenge" ? again() : no(); }
  try {
    const saved = await rpc(h, "restore_key_find", { p_cred: cred });
    if (!saved?.x) return no();
    let ms;
    try { ms = await checkSigned(body.credential, saved); } catch { return no(); }
    const used = await rpc(h, "restore_key_use", { p_cred: cred, p_ms: ms });
    if (used?.error === "used") return again();
    if (used?.error === "too_many") return j(429, { error: "too_many" }, origin);
    if (!used?.ok || !used.email) return no();
    // No email goes out: this call only makes the token. "magiclink" for an
    // address nobody has would make a NEW account, so the answer is checked.
    const r = await h.supabaseAuthAdmin(`/auth/v1/admin/generate_link`, {
      method: "POST", signal: AbortSignal.timeout(8000), body: JSON.stringify({ type: "magiclink", email: used.email }),
    });
    if (!r.ok) return j(503, { error: "restore_unavailable" }, origin);
    const g = await r.json();
    const id = g?.id || g?.user?.id;
    if (id !== used.user_id) return no();
    const hash = g.hashed_token || g.properties?.hashed_token;
    if (!hash) return j(503, { error: "restore_unavailable" }, origin);
    const t = (await h.goTrue("verify", { type: "magiclink", token_hash: hash }, appAgentOf(req))).data;
    if (!t?.access_token || !t.refresh_token) return j(503, { error: "restore_unavailable" }, origin);
    let done = null;
    if (t.user?.id === used.user_id) {
      try { done = await rpc(h, "restore_key_done", { p_cred: cred, p_session: sessionIn(t.access_token) }); } catch { /* below */ }
    }
    if (done?.ok) return j(200, { access_token: t.access_token, refresh_token: t.refresh_token }, origin);
    // No note, no sign-in: end it again. Nobody was given its tokens.
    try { await h.supabaseAuthAdmin(`/auth/v1/logout?scope=local`, { method: "POST", signal: AbortSignal.timeout(5000), headers: { Authorization: `Bearer ${t.access_token}` } }); } catch { /* nobody has it */ }
    return done?.error === "ended" ? no() : j(503, { error: "restore_unavailable" }, origin);
  } catch { return j(503, { error: "restore_unavailable" }, origin); }
}
const short = (e) => String(e?.message || "bad").replace(/[^a-z0-9_ ]/gi, "").slice(0, 40);
