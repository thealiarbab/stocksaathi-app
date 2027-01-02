// =============================================================================
// SUPABASE — client initialization + helpers.
// Loads config from /api/config (safe: URL + anon key are PUBLIC by design —
// Row Level Security on the server is what enforces access).
// Falls back to local-only mode if Supabase isn't configured yet, so the app
// never breaks mid-pitch.
// =============================================================================

// Lazy SDK import from CDN — only loaded when actually needed.
let _sbPromise = null;
let _client = null;
let _config = null;
let _configPromise = null;

// Our own pinned copy first (C18): loading the SDK from esm.sh meant an
// outside rebuild or outage could break sign-in, trades and chats with no
// change on our side. The two CDNs stay as fallbacks (esm.sh is also blocked
// or flaky on some Indian mobile networks and in Instagram's webview). A
// failed load is never cached, so the next sb() call retries instead of
// staying in local-only mode for the tab.
const SDK_URLS = [
  "/js/vendor/supabase-js-2.45.4.js",
  "https://esm.sh/@supabase/supabase-js@2.45.4?bundle",
  "https://cdn.jsdelivr.net/npm/@supabase/supabase-js@2.45.4/+esm",
];
async function loadSdk() {
  if (_sbPromise) return _sbPromise;
  _sbPromise = (async () => {
    let lastErr;
    for (const url of SDK_URLS) {
      try { return await import(url); } catch (e) { lastErr = e; }
    }
    throw lastErr || new Error("supabase_sdk_load_failed");
  })();
  _sbPromise.catch(() => { _sbPromise = null; });
  return _sbPromise;
}

// Every database call waits on this config, and /api/config is a Python
// function: cold starts on phone networks averaged 10 s (18 Oct 2026). The
// values are public and rarely change, so after the first visit the stored
// copy is used at once and refreshed in the background.
const CONFIG_KEY = "ss_public_config";
// Written into every page at build time (build/bundle.mjs), so even a first
// visit has it with no request.
function pageConfig() {
  try {
    const m = document.querySelector('meta[name="ss-config"]');
    const supabaseUrl = m?.dataset.url, supabaseAnonKey = m?.dataset.key;
    if (!supabaseUrl || !supabaseAnonKey) return null;
    return { supabaseUrl, supabaseAnonKey, appName: "StockSaathi", supportEmail: m.dataset.support || "accounts@stocksaathi.co.in" };
  } catch { return null; }
}
function storedConfig() {
  try {
    const c = JSON.parse(localStorage.getItem(CONFIG_KEY) || "null");
    return c?.supabaseUrl && c?.supabaseAnonKey ? c : null;
  } catch { return null; }
}
/** Is there a server at all? sb() also gives null when its code did not load. */
export const hasServer = () => !!(_config || pageConfig() || storedConfig());
function fetchConfig() {
  return fetch("/api/config", { cache: "no-store" })
    .then(r => r.ok ? r.json() : {})
    .catch(() => ({}))
    .then(cfg => {
      if (cfg?.supabaseUrl && cfg?.supabaseAnonKey) {
        try { localStorage.setItem(CONFIG_KEY, JSON.stringify(cfg)); } catch {}
      }
      return cfg;
    });
}

async function loadConfig() {
  if (_config) return _config;
  const inPage = pageConfig();
  if (inPage) { _config = inPage; return inPage; }
  const stored = storedConfig();
  if (stored) { _config = stored; fetchConfig(); return stored; }
  if (_configPromise) return _configPromise;
  // Only a config that actually has the keys is cached. A failed fetch used
  // to cache {} for the life of the tab, pinning the app in local-only mode.
  _configPromise = fetchConfig();
  const cfg = await _configPromise;
  _configPromise = null;
  if (cfg?.supabaseUrl && cfg?.supabaseAnonKey) _config = cfg;
  return cfg;
}

/**
 * Returns the Supabase client if configured + SDK loaded, else null.
 * On first call: fetches /api/config, loads SDK, creates client.
 */
let _clientPromise = null;
export function sb() {
  if (_client) return Promise.resolve(_client);
  // Share one in-flight setup. Concurrent first calls used to each await the
  // config and then each call createClient, leaving two GoTrueClient
  // instances on the same storage key ("Multiple GoTrueClient instances");
  // they fought over its session lock, which Firefox reports as an uncaught
  // "Navigator LockManager lock ... immediately failed" on every page.
  if (!_clientPromise) {
    _clientPromise = createSb().then((c) => {
      if (!c) _clientPromise = null;          // not configured yet: allow a retry
      return c;
    });
  }
  return _clientPromise;
}

// In-tab lock for the auth client, replacing the browser's cross-tab
// Navigator LockManager. With it, supabase-js 2.45's token-refresh tick asks
// for the lock with "fail immediately if busy", and Firefox surfaces that
// failure as an uncaught error on every page load. This keeps calls in one
// tab strictly one-at-a-time, which is what the auth client needs.
//
// acquireTimeout is honoured for the one value auth-js actually uses besides
// -1: the background refresh tick asks with 0 ("skip this tick if busy") and
// catches an error carrying isAcquireTimeout. Queueing that tick instead used
// to stack refreshes behind whatever held the lock, and every DB query waits
// on this lock (each one reads the session first) — console showed
// refreshCurrentUser_timeout and listPendingOrders timing out at 10 s.
const _authLocks = new Map();
const _authLockDepth = new Map();
async function inTabLock(name, acquireTimeout, fn) {
  if (acquireTimeout === 0 && (_authLockDepth.get(name) || 0) > 0) {
    const err = new Error(`Lock "${name}" is busy`);
    err.isAcquireTimeout = true;
    throw err;
  }
  _authLockDepth.set(name, (_authLockDepth.get(name) || 0) + 1);
  const prev = _authLocks.get(name) || Promise.resolve();
  let release;
  const mine = new Promise((r) => { release = r; });
  _authLocks.set(name, prev.then(() => mine));
  try {
    await prev.catch(() => {});
    return await fn();
  } finally {
    _authLockDepth.set(name, (_authLockDepth.get(name) || 1) - 1);
    release();
  }
}

// Auth and REST requests get a ceiling. supabase-js sets none, so a single
// request that never answers (flaky mobile data) held the auth lock above
// forever and every later query queued behind it until reload. A timed-out
// token refresh is a retryable fetch error to auth-js: it backs off and
// retries, it does not sign the user out. Storage uploads and realtime are
// left alone.
const SB_FETCH_TIMEOUT_MS = 20_000;
// Renewing the sign-in: auth-js deletes the session on every refusal except
// 502, 503 and 504. A busy service (429, 500) or a web page in place of an
// answer says nothing about the student's sign-in, so it is passed on as 503:
// auth-js keeps the session and tries again.
function keepSessionWhenBusy(url, res) {
  if (!/\/auth\/v1\/token\?.*grant_type=refresh_token/.test(url)) return res;
  const json = /json/i.test(res.headers.get("content-type") || "");
  if (json && res.status < 500 && res.status !== 429) return res;
  return new Response("", { status: 503, statusText: "Sign-in service busy" });
}
export function sbFetch(input, init = {}) {
  const url = typeof input === "string" ? input : (input?.url || "");
  if (!/\/(auth|rest)\/v1\//.test(url)) return fetch(input, init);
  const ctrl = new AbortController();
  const outer = init.signal;
  if (outer) {
    if (outer.aborted) ctrl.abort(outer.reason);
    else outer.addEventListener("abort", () => ctrl.abort(outer.reason), { once: true });
  }
  const timer = setTimeout(() => ctrl.abort(), SB_FETCH_TIMEOUT_MS);
  const go = (u) => fetch(u === url ? input : u, { ...init, signal: ctrl.signal }).then((r) => keepSessionWhenBusy(url, r));
  const proxied = viaOwnDomain(url);
  if (proxied && useProxy()) return go(proxied).finally(() => clearTimeout(timer));
  return go(url).catch((err) => {
    // "Failed to fetch": the phone cannot reach *.supabase.co at all. Indian
    // ISPs DNS-blocked it in Feb 2026 and some school and mobile networks
    // still do (57 failed logins, a student unable to sign up, 17-18 Oct).
    // Retry through /sb on our own domain (a Vercel rewrite to the same
    // project) and stay on that route for the rest of the visit.
    if (!proxied || err?.name === "AbortError" || ctrl.signal.aborted) throw err;
    rememberProxy();
    return go(proxied);
  }).finally(() => clearTimeout(timer));
}

const PROXY_KEY = "ss.sb.viaOwnDomain";
function useProxy() { try { return sessionStorage.getItem(PROXY_KEY) === "1"; } catch { return false; } }
function rememberProxy() { try { sessionStorage.setItem(PROXY_KEY, "1"); } catch {} }
function viaOwnDomain(url) {
  const base = _config?.supabaseUrl;
  if (!base || !url.startsWith(base) || typeof location === "undefined") return null;
  return location.origin + "/sb" + url.slice(base.replace(/\/$/, "").length);
}

async function createSb() {
  const cfg = await loadConfig();
  if (!cfg?.supabaseUrl || !cfg?.supabaseAnonKey) return null;
  const mod = await loadSdk().catch(() => null);
  if (!mod?.createClient) return null;
  _client = mod.createClient(cfg.supabaseUrl, cfg.supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      storage: window.localStorage,
      storageKey: "ss.sb.session.v1",
      lock: inTabLock,
    },
    global: { headers: { "x-application-name": "stocksaathi" }, fetch: sbFetch },
  });
  syncApiAuthCookie(_client);
  return _client;
}

// The AI endpoints (/api/chat, /api/ai) tell a signed-in student from an
// anonymous caller by this cookie: the access token, sent only to /api/*.
// A signed-in student keeps AI answers during an abuse lockdown (which then
// covers logged-out traffic only) and is limited per account instead. The
// token already sits in localStorage, so this adds no new exposure.
export function setApiAuthCookie(token) {
  try {
    document.cookie = token
      ? `ss_at=${token}; Path=/api; Max-Age=3600; Secure; SameSite=Strict`
      : "ss_at=; Path=/api; Max-Age=0; Secure; SameSite=Strict";
  } catch { /* cookies off: the student is treated as logged out */ }
}
function syncApiAuthCookie(client) {
  try {
    client.auth.onAuthStateChange((event, session) => {
      setApiAuthCookie(event === "SIGNED_OUT" ? null : session?.access_token || null);
    });
  } catch { /* never block the app on this */ }
}

/**
 * Quick check — is Supabase configured for this app?
 */
export async function isSupabaseEnabled() {
  const client = await sb();
  return !!client;
}

/**
 * The client only when someone is signed in, else null. Reads the stored
 * session (no network call; an expired token is refreshed first). Tables
 * granted to `authenticated` only (chat_threads, chat_projects) answered
 * signed-out visitors with "permission denied" — 248 errors on 25 Oct 2026.
 */
export async function sbSignedIn() {
  const client = await sb();
  if (!client) return null;
  try {
    const { data } = await client.auth.getSession();
    return data?.session ? client : null;
  } catch { return null; }
}

/**
 * Whether an order can go out with this sign-in: "ok", "gone", or no clear
 * answer ("offline", "busy"). Without a clear answer the library keeps the
 * saved sign-in, so nobody may be logged out for it. `renew` asks the sign-in
 * service itself: for a request the server refused because of its sign-in
 * (a phone clock that is behind sends one that has run out).
 */
export async function signInState(client, { renew = false } = {}) {
  if (navigator.onLine === false) return "offline";     // the stored sign-in would say "ok", and the order then hangs
  let timer;
  try {
    const { data, error } = renew
      ? await Promise.race([
          client.auth.refreshSession(),
          new Promise((_, no) => { timer = setTimeout(() => no(new Error("renew_timeout")), 10_000); }),
        ])
      : await client.auth.getSession();
    if (data?.session?.access_token) return "ok";
    if (error?.name === "AuthRetryableFetchError") return error.status ? "busy" : "offline";
    return "gone";
  } catch { return "busy"; }
  finally { clearTimeout(timer); }
}

/**
 * The words supabase.js passes on when no answer came: it gave up after 20 s,
 * or the connection broke. What was asked may still have been done.
 */
export const NO_ANSWER = /^(AbortError|TypeError)\b|failed to fetch|networkerror|load failed/i;

/** For an order that did nothing because its sign-in could not be checked. */
export function notDone(state, done = "placed") {
  return state === "offline" ? `No internet. Your order was not ${done}.` : `Your order was not ${done}. Try again.`;
}

/**
 * The client with Realtime carrying the signed-in user's token, else null.
 * A channel that joins before supabase-js hands Realtime the session token
 * joins as `anon`; Realtime then checks the filter column against anon's
 * grants and refuses ("invalid column for filter user_id", 15 on 25 Oct
 * 2026), and the bell got no live notifications until a reload.
 */
export async function sbRealtime() {
  const client = await sb();
  if (!client) return null;
  try {
    const { data } = await client.auth.getSession();
    const token = data?.session?.access_token;
    if (!token) return null;
    client.realtime.setAuth(token);
    return client;
  } catch { return null; }
}

/**
 * Get the current Supabase user (if logged in), or null.
 */
export async function sbUser() {
  const client = await sb();
  if (!client) return null;
  const { data } = await client.auth.getUser();
  return data?.user || null;
}

/**
 * Fetch the current user's profile row (or null).
 */
export async function sbProfile() {
  const client = await sb();
  const user = await sbUser();
  if (!client || !user) return null;
  const { data } = await client.from("profiles").select("*").eq("id", user.id).single();
  return data || null;
}

/**
 * Utility: money conversion. Keep paise as the transport unit.
 */
export function rupeesToPaise(r) { return Math.round(Number(r) * 100); }
