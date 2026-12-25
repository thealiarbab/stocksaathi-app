// -----------------------------------------------------------------------------
// Abuse guard for the paid AI endpoints (/api/chat, /api/ai LLM ops).
//
// Both endpoints are open to logged-out visitors on purpose (many people use
// the coach before they sign up), so nothing here asks for an account. It
// does two things:
//
//  1. Tags every model call with WHO, without storing who: a 16-hex HMAC of
//     the caller's IP and of their browser id (cookie ss_vid, set by
//     telemetry.js). The HMAC key changes every IST day, so a hash cannot be
//     followed across days or reversed to an IP. Written to llm_usage
//     (ip_hash, dev_hash) and wiped after 48 h by ai_watch_cleanup().
//  2. Refuses callers on the blocklist (public.ai_blocks), which the database
//     watcher ops_ai_watch() fills when one IP or browser spends far beyond
//     anything a real user has. Loaded once per 30 s per edge instance.
//  3. AI lockdown (public.ai_guard_state.lockdown_until): when the watcher
//     calls a spend spike an ATTACK it sets this for 30 min. Answers already
//     saved (market mood, why-is-it-moving, news takes) keep being served;
//     no new paid model call is made for anyone until it lapses.
//
// Everything fails OPEN: if Supabase is slow or down, requests go through.
// A broken guard must never take the coach down for real users.
// -----------------------------------------------------------------------------

import { passInstall } from "./_appCheck.js";

const env = () => globalThis.process?.env || {};
const enc = new TextEncoder();

let _key = { day: "", key: null };
function istDay() {
  return new Date(Date.now() + 5.5 * 3_600_000).toISOString().slice(0, 10);
}
async function dayKey() {
  const day = istDay();
  if (_key.day === day && _key.key) return _key.key;
  const secret = env().SUPABASE_SERVICE_ROLE_KEY || env().CRON_SECRET || "";
  if (!secret) return null;
  const key = await crypto.subtle.importKey(
    "raw", enc.encode(`ai-guard|${day}|${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  _key = { day, key };
  return key;
}
async function h16(key, s) {
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", key, enc.encode(s)));
  let out = "";
  for (let i = 0; i < 8; i++) out += sig[i].toString(16).padStart(2, "0");
  return out;
}

function clientIp(req) {
  const h = req.headers;
  return (h.get("x-real-ip") || h.get("x-forwarded-for") || "").split(",")[0].trim();
}
function browserId(req) {
  const m = /(?:^|;\s*)ss_vid=([A-Za-z0-9_-]{8,40})/.exec(req.headers.get("cookie") || "");
  return m ? m[1] : "";
}

// ---- Signed-in account ---------------------------------------------------------
// The app sets cookie ss_at (Path=/api) to the student's access token
// (js/db/supabase.js). A valid token makes the caller "signed in":
//   - acct_hash: HMAC of the user id with a FIXED key (not day-keyed), so an
//     abusing account's block follows it across days, browsers and networks.
//     Never the id itself; llm_usage drops it after 48 h with the others.
//   - an AI lockdown covers logged-out callers only (see inLockdown callers).
//   - the watcher counts a shared network (school) as real only with 3+
//     signed-in accounts on it.
let _acctKey = null;
async function acctKey() {
  if (_acctKey) return _acctKey;
  const secret = env().SUPABASE_SERVICE_ROLE_KEY || env().CRON_SECRET || "";
  if (!secret) return null;
  _acctKey = await crypto.subtle.importKey(
    "raw", enc.encode(`ai-guard-acct|${secret}`), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return _acctKey;
}
function b64urlBytes(s) {
  const b = atob(s.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((s.length + 3) % 4));
  return Uint8Array.from(b, (c) => c.charCodeAt(0));
}
const _tokCache = new Map();
let _jwks = null, _jwksAt = 0;
/** The user id of a valid Supabase access token, else null. Never throws. */
export async function verifyAccessToken(tok) {
  try {
    if (!tok || typeof tok !== "string" || tok.length > 4096) return null;
    const hit = _tokCache.get(tok);
    if (hit) return hit.exp * 1000 > Date.now() ? hit.uid : null;
    const parts = tok.split(".");
    if (parts.length !== 3) return null;
    const header = JSON.parse(new TextDecoder().decode(b64urlBytes(parts[0])));
    const payload = JSON.parse(new TextDecoder().decode(b64urlBytes(parts[1])));
    if (!payload?.sub || !payload.exp || payload.exp * 1000 < Date.now()) return null;
    if (payload.role && payload.role !== "authenticated") return null;
    const e = env();
    const data = enc.encode(`${parts[0]}.${parts[1]}`);
    const sig = b64urlBytes(parts[2]);
    let ok = false;
    if (header.alg === "HS256" && e.SUPABASE_JWT_SECRET) {
      const key = await crypto.subtle.importKey("raw", enc.encode(e.SUPABASE_JWT_SECRET),
        { name: "HMAC", hash: "SHA-256" }, false, ["verify"]);
      ok = await crypto.subtle.verify("HMAC", key, sig, data);
    } else if ((header.alg === "ES256" || header.alg === "RS256") && e.SUPABASE_URL) {
      if (!_jwks || Date.now() - _jwksAt > 3600_000) {
        const r = await fetch(`${e.SUPABASE_URL.replace(/\/$/, "")}/auth/v1/.well-known/jwks.json`);
        if (r.ok) { _jwks = (await r.json()).keys || []; _jwksAt = Date.now(); }
      }
      const jwk = (_jwks || []).find((k) => k.kid === header.kid) || (_jwks || [])[0];
      if (jwk) {
        const algo = header.alg === "ES256" ? { name: "ECDSA", namedCurve: "P-256" } : { name: "RSASSA-PKCS1-v1_5", hash: "SHA-256" };
        const key = await crypto.subtle.importKey("jwk", jwk, algo, false, ["verify"]);
        ok = await crypto.subtle.verify(header.alg === "ES256" ? { name: "ECDSA", hash: "SHA-256" } : algo, key, sig, data);
      }
    }
    if (!ok) return null;
    if (_tokCache.size > 5000) _tokCache.clear();
    _tokCache.set(tok, { uid: payload.sub, exp: payload.exp });
    return payload.sub;
  } catch { return null; }
}
function accessToken(req) {
  const m = /(?:^|;\s*)ss_at=([A-Za-z0-9_\-.]{20,4096})/.exec(req.headers.get("cookie") || "");
  return m ? m[1] : "";
}

/** { ip_hash, dev_hash, acct_hash } for this request; any may be null. Never throws. */
export async function callerHashes(req) {
  try {
    const key = await dayKey();
    if (!key) return { ip_hash: null, dev_hash: null, acct_hash: null };
    // A phone with a trusted app pass counts as itself, not as whatever cookie it sends.
    const inst = await passInstall(req);
    const ip = clientIp(req), dev = inst ? `app:${inst}` : browserId(req);
    const uid = await verifyAccessToken(accessToken(req));
    const ak = uid ? await acctKey() : null;
    return {
      ip_hash: ip ? await h16(key, `ip:${ip}`) : null,
      dev_hash: dev ? await h16(key, `dev:${dev}`) : null,
      acct_hash: uid && ak ? await h16(ak, `acct:${uid}`) : null,
    };
  } catch {
    return { ip_hash: null, dev_hash: null, acct_hash: null };
  }
}

let _blocks = { at: 0, set: new Set(), lockUntil: 0, p: null };
const BLOCKS_TTL_MS = 30_000;
async function loadBlocks() {
  const url = env().SUPABASE_URL, key = env().SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !key) return _blocks.set;
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), 600);
  try {
    const now = new Date().toISOString();
    const base = url.replace(/\/$/, "");
    const headers = { apikey: key, Authorization: `Bearer ${key}` };
    const [r, g] = await Promise.all([
      fetch(`${base}/rest/v1/ai_blocks?select=key_hash&until=gt.${encodeURIComponent(now)}&shadow=is.false`,
        { headers, signal: ctrl.signal }),
      fetch(`${base}/rest/v1/ai_guard_state?select=lockdown_until&id=eq.1`, { headers, signal: ctrl.signal }).catch(() => null),
    ]);
    let lockUntil = _blocks.lockUntil;
    if (g?.ok) {
      const rows = await g.json().catch(() => []);
      lockUntil = rows?.[0]?.lockdown_until ? Date.parse(rows[0].lockdown_until) || 0 : 0;
    }
    if (r.ok) {
      const rows = await r.json();
      _blocks = { at: Date.now(), set: new Set(rows.map((x) => x.key_hash)), lockUntil, p: null };
    } else {
      _blocks = { ..._blocks, at: Date.now(), lockUntil, p: null };
    }
  } catch {
    _blocks = { ..._blocks, at: Date.now(), p: null };
  } finally {
    clearTimeout(t);
  }
  return _blocks.set;
}

// ---- Human pass (Cloudflare Turnstile, lockdown only) ------------------------
// During a lockdown a caller can prove it is a real browser once
// (/api/ai?op=human-check) and gets this cookie for an hour. It is bound to
// the caller's IP hash and the day key, so one solved check cannot be shared
// across a botnet. Outside a lockdown it is never asked for or read.
const HUMAN_TTL_S = 3600;
export async function humanPassCookie(caller) {
  const key = await dayKey();
  if (!key || !caller?.ip_hash) return null;
  const exp = Math.floor(Date.now() / 1000) + HUMAN_TTL_S;
  const sig = await h16(key, `human:${exp}:${caller.ip_hash}`);
  return `ss_human=${exp}.${sig}; Path=/api; Max-Age=${HUMAN_TTL_S}; HttpOnly; Secure; SameSite=Strict`;
}
export async function hasHumanPass(req, caller) {
  try {
    const m = /(?:^|;\s*)ss_human=(\d{9,11})\.([0-9a-f]{16})/.exec(req.headers.get("cookie") || "");
    if (!m || !caller?.ip_hash) return false;
    const exp = Number(m[1]);
    if (!(exp > Date.now() / 1000)) return false;
    const key = await dayKey();
    return !!key && (await h16(key, `human:${exp}:${caller.ip_hash}`)) === m[2];
  } catch { return false; }
}
export function clientIpOf(req) { return clientIp(req); }

async function fresh() {
  if (Date.now() - _blocks.at > BLOCKS_TTL_MS) {
    if (!_blocks.p) _blocks.p = loadBlocks();
    await _blocks.p;
  }
  return _blocks;
}

/** True while the watcher's AI lockdown is on (no new paid model calls). */
export async function inLockdown() {
  const b = await fresh();
  return b.lockUntil > Date.now();
}

/**
 * True while the lockdown applies to THIS caller. A lockdown covers logged-out
 * traffic only: one abuser must not be able to take the AI away from every
 * signed-in student. Signed-in callers are limited per account instead.
 */
export async function lockedOutBy(caller) {
  if (caller?.acct_hash) return false;
  return inLockdown();
}

/** True when this caller's IP, browser or account hash is on the active blocklist. */
export async function isBlocked(caller) {
  if (!caller?.ip_hash && !caller?.dev_hash && !caller?.acct_hash) return false;
  let set = _blocks.set;
  if (Date.now() - _blocks.at > BLOCKS_TTL_MS) {
    if (!_blocks.p) _blocks.p = loadBlocks();
    set = await _blocks.p;
  }
  return (!!caller.ip_hash && set.has(caller.ip_hash)) || (!!caller.dev_hash && set.has(caller.dev_hash))
    || (!!caller.acct_hash && set.has(caller.acct_hash));
}

// The real IP of a BLOCKED caller, so the owner can put it in the Vercel
// firewall (table ai_block_ips; ai_watch_daily() blanks it 7 days after it
// was last seen). Called only after isBlocked() said yes: nobody else's IP is
// written anywhere by this file. At most once per IP per 10 min per instance,
// and never more than 400 ms (a blocked caller can wait).
const _ipNoted = new Map();
export async function noteBlockedIp(req, caller) {
  try {
    const ip = clientIp(req);
    const url = env().SUPABASE_URL, key = env().SUPABASE_SERVICE_ROLE_KEY;
    if (!ip || !url || !key) return;
    const now = Date.now();
    if ((_ipNoted.get(ip) || 0) > now - 600_000) return;
    if (_ipNoted.size > 2000) _ipNoted.clear();
    _ipNoted.set(ip, now);
    const byIp = !!caller?.ip_hash && _blocks.set.has(caller.ip_hash);
    const byAcct = !byIp && !!caller?.acct_hash && _blocks.set.has(caller.acct_hash);
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 400);
    try {
      await fetch(`${url.replace(/\/$/, "")}/rest/v1/rpc/ai_block_ip_seen`, {
        method: "POST",
        headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json", Prefer: "return=minimal" },
        body: JSON.stringify({ p_ip: ip.slice(0, 64), p_key: byIp ? caller.ip_hash : byAcct ? caller.acct_hash : (caller?.dev_hash || null), p_kind: byIp ? "ip" : byAcct ? "acct" : "dev" }),
        signal: ctrl.signal,
      });
    } finally { clearTimeout(t); }
  } catch { /* never let this break the refusal */ }
}
