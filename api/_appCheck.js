// =============================================================================
// App check: does a call come from our app, on a real phone? Google's Play
// Integrity answers that.
//
//   op=app-check-start  POST {}                          -> {mode, challenge, project}
//   op=app-check        POST {challenge, install, token} -> {ok:true, pass, expires_at}
//                       POST {challenge, install, no_google:true}   a phone without
//                       Google's services: counted, and the short pass
//
// The phone asks Google for a token over a hash of our random text and its own
// install number; Google decodes the token for us. The phone then gets a PASS
// for a day and sends it with its calls: "X-SS-App-Pass: <pass>". Google is asked
// once a day per phone, not once per call.
//
// A PASS ONLY EVER GIVES SOMETHING EXTRA. Nobody is refused for having none:
// a phone without Google's services, an old phone and a copy that did not come
// from Google Play use Saathi like every visitor.
//
// Settings in Vercel:
//   APP_CHECK_MODE   off      (or not set) nothing happens
//                    watch    phones get passes, answers are counted, nothing changes
//                    trust    a pass keeps Saathi open during an AI lockdown
//   ANDROID_PACKAGE  the app's name on Google Play
//   ANDROID_CERTS    SHA-256 fingerprints of the keys that sign the app, as Play
//                    Console shows them (AA:BB:...), comma between them
//   PLAY_PROJECT     number of the Google Cloud project linked in Play Console
//   PLAY_SA_KEY      key file of a service account in that project
// One missing setting counts as "off".
//
// If Google does not answer, the phone gets a pass for an hour that opens
// nothing extra. Google's pages, read on 25 December 2026:
// https://developer.android.com/google/play/integrity/standard and /verdicts
//
// Needs no other new file, so it goes in and out by itself.
// =============================================================================

const env = () => globalThis.process?.env || {};
const enc = new TextEncoder();
const PASS_S = 24 * 3600, SOFT_S = 3600, TEXT_MS = 5 * 60_000;
// Google allows 10,000 a day per project; stay below it.
const GOOGLE_PER_DAY = 9000;

function b64u(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
/** The app's signing fingerprints as base64url. */
function certs() {
  return String(env().ANDROID_CERTS || "").split(",").flatMap((s) => {
    const hex = s.trim().replace(/:/g, "");
    return /^[0-9a-f]{64}$/i.test(hex) ? [b64u(Uint8Array.from(hex.match(/../g), (h) => parseInt(h, 16)))] : [];
  });
}

export function appCheckMode() {
  const m = env().APP_CHECK_MODE;
  if (m !== "watch" && m !== "trust") return "off";
  return env().ANDROID_PACKAGE && env().PLAY_SA_KEY && /^\d{5,20}$/.test(env().PLAY_PROJECT || "") && certs().length ? m : "off";
}

// ---- the pass ----------------------------------------------------------------

let _k = null, _kOf = "";
async function sign(text) {
  const secret = env().SUPABASE_SERVICE_ROLE_KEY || "";
  if (!secret) throw new Error("no_secret");
  if (!_k || _kOf !== secret) {
    _k = await crypto.subtle.importKey("raw", enc.encode(`app-pass|${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
    _kOf = secret;
  }
  return b64u(new Uint8Array(await crypto.subtle.sign("HMAC", _k, enc.encode(text))).slice(0, 16));
}
const digest = async (s) => b64u(new Uint8Array(await crypto.subtle.digest("SHA-256", enc.encode(s))));

/** "1.<good|soft>.<end>.<install>.<seal>". Holds no account and no phone number, only a hash of the install number. */
export async function makePass(install, level, now = Date.now()) {
  const exp = Math.floor(now / 1000) + (level === "good" ? PASS_S : SOFT_S);
  const body = `1.${level}.${exp}.${(await digest(`install|${install}`)).slice(0, 16)}`;
  return { pass: `${body}.${await sign(body)}`, exp };
}
/** { level, install } of a valid pass, else null. Never throws. */
export async function readPass(req, now = Date.now()) {
  try {
    const m = /^(1\.(good|soft)\.(\d{9,11})\.([A-Za-z0-9_-]{16}))\.([A-Za-z0-9_-]{22})$/.exec(req.headers.get("X-SS-App-Pass") || "");
    if (!m || Number(m[3]) * 1000 <= now || (await sign(m[1])) !== m[5]) return null;
    return { level: m[2], install: m[4] };
  } catch { return null; }
}

// ---- the random text: "<time>.<random>.<seal>", good for five minutes ----------------

export async function newChallenge(now = Date.now()) {
  const body = `${now}.${b64u(crypto.getRandomValues(new Uint8Array(16)))}`;
  return `${body}.${await sign(`text|${body}`)}`;
}
async function goodChallenge(text, now = Date.now()) {
  const m = /^((\d{13})\.[A-Za-z0-9_-]{22})\.([A-Za-z0-9_-]{22})$/.exec(typeof text === "string" ? text : "");
  return !!m && Number(m[2]) <= now + 1000 && now - Number(m[2]) <= TEXT_MS && (await sign(`text|${m[1]}`)) === m[3];
}

// ---- what the rest of the server asks --------------------------------------------

/** The phone's own count for the abuse guard, or "". Only once passes are trusted. */
export async function passInstall(req) {
  if (appCheckMode() !== "trust") return "";
  const p = await readPass(req);
  return p?.level === "good" ? p.install : "";
}
/** True: this visitor keeps Saathi during a lockdown. */
export async function hasAppPass(req) { return !!(await passInstall(req)); }

// ---- Google ------------------------------------------------------------------------

let _token = null;
async function googleToken() {
  const now = Math.floor(Date.now() / 1000);
  if (_token && _token.exp - 300 > now) return _token.value;
  const raw = String(env().PLAY_SA_KEY || "").trim();
  let sa; try { sa = JSON.parse(raw); } catch { sa = JSON.parse(atob(raw)); }
  const der = Uint8Array.from(atob(String(sa.private_key).replace(/-----[^-]+-----/g, "").replace(/\s+/g, "")), (c) => c.charCodeAt(0));
  const key = await crypto.subtle.importKey("pkcs8", der, { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" }, false, ["sign"]);
  const part = (o) => b64u(enc.encode(JSON.stringify(o)));
  const text = `${part({ alg: "RS256", typ: "JWT" })}.${part({ iss: sa.client_email, scope: "https://www.googleapis.com/auth/playintegrity", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 })}`;
  const sig = b64u(new Uint8Array(await crypto.subtle.sign("RSASSA-PKCS1-v1_5", key, enc.encode(text))));
  const r = await fetch("https://oauth2.googleapis.com/token", {
    method: "POST", signal: AbortSignal.timeout(5000), headers: { "Content-Type": "application/x-www-form-urlencoded" },
    body: `grant_type=${encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer")}&assertion=${text}.${sig}`,
  });
  if (!r.ok) throw new Error(`token ${r.status}`);
  const d = await r.json();
  _token = { value: d.access_token, exp: now + (Number(d.expires_in) || 3600) };
  return _token.value;
}

/** good | not_play | weak_phone | wrong, from Google's decoded answer. */
export function verdictOf(p, { hash, now = Date.now() }) {
  const ask = p?.requestDetails || {}, app = p?.appIntegrity || {}, phone = p?.deviceIntegrity?.deviceRecognitionVerdict || [];
  if (ask.requestPackageName !== env().ANDROID_PACKAGE || ask.requestHash !== hash) return "wrong";
  if (!(Math.abs(now - Number(ask.timestampMillis)) < 10 * 60_000)) return "wrong";
  // Google did not look at the app because it does not trust the phone.
  if (app.appRecognitionVerdict === "UNEVALUATED") return "weak_phone";
  // A copy that did not come from Google Play: a test file, or a changed app.
  if (app.appRecognitionVerdict !== "PLAY_RECOGNIZED") return "not_play";
  if (app.packageName !== env().ANDROID_PACKAGE || !(app.certificateSha256Digest || []).some((c) => certs().includes(String(c).replace(/=+$/, "")))) return "wrong";
  // The mildest of Google's levels: old and cheap phones must pass. Google
  // sends BASIC only when it is switched on in Play Console, "Change responses".
  return phone.includes("MEETS_DEVICE_INTEGRITY") || phone.includes("MEETS_BASIC_INTEGRITY") ? "good" : "weak_phone";
}

// ---- the two ops ----------------------------------------------------------------------

/** h: { j, sbAdminFetch } from api/ai.js. */
export async function opAppCheck(op, req, origin, h) {
  const { j } = h, mode = appCheckMode();
  if (mode === "off") return j(200, { mode: "off" }, origin);
  if (op === "app-check-start") return j(200, { mode, challenge: await newChallenge(), project: env().PLAY_PROJECT }, origin);

  let b; try { b = await req.json(); } catch { return j(400, { error: "bad_body" }, origin); }
  const install = String(b?.install || ""), token = typeof b?.token === "string" ? b.token : "";
  const none = b?.no_google === true;
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(install) || (!none && !/^[A-Za-z0-9_.+/=-]{100,20000}$/.test(token))) return j(400, { error: "bad_request" }, origin);
  if (!(await goodChallenge(b.challenge))) return j(409, { error: "old_challenge" }, origin);

  const count = async (verdict) => {
    try {
      const r = await h.sbAdminFetch(`/rest/v1/rpc/app_check_count`, { method: "POST", signal: AbortSignal.timeout(3000),
        body: JSON.stringify({ p_verdict: verdict, p_app: (req.headers.get("X-SS-App") || "").slice(0, 40) }) });
      return r.ok ? Number(await r.json()) : null;
    } catch { return null; }
  };
  const give = async (level) => { const { pass, exp } = await makePass(install, level); return j(200, { ok: true, pass, expires_at: exp }, origin); };

  if (none) { await count("no_google"); return give("soft"); }
  // The count is what keeps us under Google's limit, so without it Google is
  // not asked and the phone gets the short pass.
  const asked = await count("asked");
  if (asked == null || asked > GOOGLE_PER_DAY) { await count("no_answer"); return give("soft"); }
  let seen;
  try {
    const r = await fetch(`https://playintegrity.googleapis.com/v1/${encodeURIComponent(env().ANDROID_PACKAGE)}:decodeIntegrityToken`, {
      method: "POST", signal: AbortSignal.timeout(8000),
      headers: { Authorization: `Bearer ${await googleToken()}`, "Content-Type": "application/json" }, body: JSON.stringify({ integrity_token: token }),
    });
    // 400: Google read the token and it is no good. Anything else is Google's or our own trouble.
    if (r.status === 400) seen = "wrong";
    else if (!r.ok) throw new Error(`google ${r.status}`);
    else seen = verdictOf((await r.json())?.tokenPayloadExternal, { hash: await requestHash(b.challenge, install) });
  } catch { await count("no_answer"); return give("soft"); }
  await count(seen);
  if (seen === "good") return give("good");
  return j(200, { ok: false, reason: seen }, origin);
}
/** What the phone must hand to Google as requestHash. */
export function requestHash(challenge, install) { return digest(`stocksaathi|${challenge}|${install}`); }
