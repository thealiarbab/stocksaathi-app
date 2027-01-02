// =============================================================================
// ACCOUNTS — dual-mode.
//   If Supabase is configured → real auth (email/password, cross-device).
//   Else → localStorage fallback (PBKDF2 hashed, single-device).
// Same public API so pages don't need to know which mode they're in.
// =============================================================================

import { sb, sbFetch, hasServer, setApiAuthCookie, isSupabaseEnabled } from "../db/supabase.js";
import { visitorId } from "../features/telemetry.js";
import { clearDeviceData } from "./deviceData.js";
import { giveUpAfter } from "../data/giveUp.js";

// ---------- localStorage fallback (unchanged legacy path) -----------------
const ACCOUNTS_KEY = "ss.accounts.v1";
const SESSION_KEY = "ss.session.v1";
const PBKDF2_ITER = 100_000;
const SALT_BYTES = 16;

function readLocalAccounts() {
  try { const raw = localStorage.getItem(ACCOUNTS_KEY); return raw ? JSON.parse(raw) : []; }
  catch { return []; }
}
function writeLocalAccounts(list) { localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(list)); }
function readSession() {
  try { const raw = localStorage.getItem(SESSION_KEY); return raw ? JSON.parse(raw) : null; }
  catch { return null; }
}
function writeSession(s) {
  if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
  else localStorage.removeItem(SESSION_KEY);
}

function bytesToHex(buf) { return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2,"0")).join(""); }
function hexToBytes(hex) { const a = new Uint8Array(hex.length/2); for (let i=0;i<a.length;i++) a[i]=parseInt(hex.substr(i*2,2),16); return a; }
async function hashPassword(password, saltHex = null) {
  const salt = saltHex ? hexToBytes(saltHex) : crypto.getRandomValues(new Uint8Array(SALT_BYTES));
  const keyMat = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), { name: "PBKDF2" }, false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", salt, iterations: PBKDF2_ITER, hash: "SHA-256" }, keyMat, 256);
  return { hash: bytesToHex(bits), salt: saltHex || bytesToHex(salt) };
}
async function verifyPassword(password, expectedHex, saltHex) {
  const { hash } = await hashPassword(password, saltHex);
  return hash === expectedHex;
}

// ---------- Validation (shared) ------------------------------------------
export function validateEmail(email) { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(String(email || "").trim()); }
export function validatePassword(pw) {
  // 2026-05-04: dropped the require-letter + require-number rules.
  // Real-world impact: a teacher on mobile reported failures despite
  // "using letters and numbers" — turned out swipe-input + autocorrect
  // were mangling characters and the layered error messages compounded
  // the confusion. Modern password guidance (NIST SP 800-63B 5.1.1.2)
  // explicitly recommends AGAINST composition rules — they push users
  // toward predictable patterns ("Password1") and away from longer
  // unique passwords. We keep the 8-char minimum as the floor.
  if (!pw || pw.length < 8) return "Password must be at least 8 characters.";
  return null;
}
export function validateUsername(u) {
  const s = String(u || "").trim();
  if (s.length < 3) return "Username must be at least 3 characters.";
  if (s.length > 24) return "Username must be at most 24 characters.";
  if (!/^[a-z0-9_.]+$/i.test(s)) return "Only letters, numbers, _ and . allowed.";
  return null;
}

function pickAvatarColor(username) {
  const palette = ["green", "saffron", "purple", "blue"];
  let sum = 0;
  for (let i = 0; i < username.length; i++) sum += username.charCodeAt(i);
  return palette[sum % palette.length];
}

// =========================================================================
// Public API — detects mode at call time
// =========================================================================

// One sign-up call per email at a time (U2). A double tap, or a retry
// after register.js's 15 s "taking too long" timeout while the first call
// is still running, used to send two signUp requests; the second lost the
// race on auth.users' unique email index and Supabase Auth answered 500
// "duplicate key value violates unique constraint users_email_partial_key".
const _signupInFlight = new Map();   // email -> Promise
let _lostSignup = "";   // email and username of a sign-up whose answer never came

export function registerAccount(args) {
  const key = String(args?.email || "").trim().toLowerCase();
  const pending = _signupInFlight.get(key);
  if (pending) return pending;
  const p = _registerAccount(args).finally(() => _signupInFlight.delete(key));
  _signupInFlight.set(key, p);
  return p;
}

function emailTakenError() {
  const err = new Error("An account with this email already exists. Please log in instead.");
  err.code = "email_already_registered";
  return err;
}

async function _registerAccount({ username, email, password, displayName }) {
  // Always normalize: email + username lowercase, trimmed. This is the ONLY
  // identity we ever write to the DB — keeps "Alice" and "alice" as one user.
  const emailN = String(email || "").trim().toLowerCase();
  const usernameN = String(username || "").trim().toLowerCase();
  const displayN = String(displayName || username || "").trim();

  const client = await sb();
  if (client) {
    // --- Pre-checks: fail fast before creating an auth.users row -----------
    // Use the SECURITY DEFINER RPC — under the new locked-down RLS, anon
    // clients can't SELECT from profiles directly, so the old .ilike() call
    // always returned null and never caught duplicate usernames.
    // Trying again after a lost answer: the username may be "taken" by this very sign-up.
    if (_lostSignup !== `${emailN} ${usernameN}`) try {
      const { data: match } = await client.rpc("profile_by_username",
        { p_username: usernameN });
      if (Array.isArray(match) && match.length > 0) {
        throw new Error("This username is already taken. Try another.");
      }
    } catch (e) {
      if (/already taken/i.test(e.message)) throw e;
      // Any other error (RPC not yet deployed, network glitch) falls through
      // to Supabase signUp; the server-side handle_new_user trigger auto-
      // appends a number to clashing usernames so the account still creates.
    }

    const avatar_color = pickAvatarColor(usernameN);
    // emailRedirectTo: when the user clicks the link in the confirmation
    // email, Supabase redirects here. The hash includes the access token;
    // Supabase-js's detectSessionInUrl picks it up and signs the user in.
    const redirectBase = (typeof location !== "undefined" && location.origin)
      ? location.origin : "https://stocksaathi.co.in";
    const { data, error } = await client.auth.signUp({
      email: emailN,
      password,
      options: {
        emailRedirectTo: `${redirectBase}/register?confirmed=1`,
        data: { username: usernameN, display_name: displayN, avatar_color, ...(visitorId() ? { vid: visitorId() } : {}) },
      },
    });
    if (error) {
      if (EMAIL_TAKEN_RE.test(error.message || "")) throw emailTakenError();
      // The answer was lost, not the sign-up: the account may be there already.
      if (gotNoAnswer(error) && error.status !== 429) {
        const e = new Error(NO_ANSWER);
        e.code = "no_answer";
        _lostSignup = `${emailN} ${usernameN}`;
        throw e;
      }
      throw new Error(prettifySbError(error.message));
    }
    // Supabase's email-collision obfuscation: when the email is already
    // confirmed, signUp returns success with a DECOY user object but an
    // EMPTY identities array AND sends no email. Without this check the
    // UI would show "Check your email" forever while nothing arrives.
    // See: https://supabase.com/docs/reference/javascript/auth-signup
    const identities = data?.user?.identities;
    if (Array.isArray(identities) && identities.length === 0) throw emailTakenError();
    const hasSession = !!data.session;
    return {
      id: data.user?.id,
      username: usernameN, email: emailN, displayName: displayN,
      hasSession,
      needsConfirmation: !hasSession,
    };
  }

  // Fallback: local mode
  const accs = readLocalAccounts();
  if (accs.some(a => a.email.toLowerCase() === emailN)) throw new Error("An account with this email already exists. Try logging in.");
  if (accs.some(a => a.username.toLowerCase() === usernameN)) throw new Error("This username is already taken. Try another.");
  const { hash, salt } = await hashPassword(password);
  const account = {
    id: `u_${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`,
    username: usernameN, email: emailN, displayName: displayN,
    passwordHash: hash, passwordSalt: salt, createdAt: Date.now(),
    avatarColor: pickAvatarColor(usernameN),
  };
  accs.push(account);
  writeLocalAccounts(accs);
  writeSession({ userId: account.id, startedAt: Date.now() });
  return account;
}

/**
 * Verify the 6-digit OTP code Supabase sends after signup. On success, the
 * user is signed in and we can proceed to onboarding. Throws on bad code.
 */
export async function verifySignupOtp({ email, code }) {
  const client = await sb();
  if (!client) throw new Error("Backend not configured.");
  const emailN = String(email || "").trim().toLowerCase();
  const cleanCode = String(code).trim().replace(/\s+/g, "");
  // Supabase tokens are 6 digits by default. Accept 4-10 for any custom
  // configuration. The old UI demanded exactly 8 which rejected every real
  // code Supabase ever sent.
  if (!/^\d{4,10}$/.test(cleanCode)) {
    throw new Error("Code should be 6 digits (check the latest email from us).");
  }
  // The code is checked straight against Supabase from this browser (its
  // per-IP limit then applies per student). Our server keeps the count of
  // wrong codes for this email: 10 in a row pause code entry for 15 min.
  const pre = await codeAttempt(emailN, "check");
  if (pre?.locked) throw triesError("Too many wrong codes.", { error_code: "locked", ...pre });
  let lastErr = null;
  for (const type of ["email", "signup"]) {
    const r = await client.auth.verifyOtp({ email: emailN, token: cleanCode, type });
    if (!r.error) {
      if (pre && pre.left !== null && pre.left < (pre.max || 10)) codeAttempt(emailN, "clear");
      return { ok: true, user: r.data?.user, session: r.data?.session };
    }
    lastErr = r.error;
    if (r.error?.status === 429) throw new Error("Too many tries from this connection. Wait a few minutes, then try again.");
    // No answer is not a wrong code: it must not use up one of the 10 tries.
    // The code may have worked with only the answer lost.
    if (gotNoAnswer(r.error)) throw new Error("No answer came back, so this try was not counted. Check your internet and enter the code again. If it no longer works, log in with your password.");
  }
  const after = await codeAttempt(emailN, "fail");
  if (after?.locked) throw triesError("Too many wrong codes.", { error_code: "locked", ...after });
  throw triesError(prettifySbError(lastErr?.message || "Invalid or expired code."), { error_code: "invalid_code", ...(after || {}) });
}

// True when an auth call got no usable answer: no internet, a timeout, or a
// busy or broken sign-in service. Nothing the student typed was judged then.
const NO_ANSWER = "No connection to StockSaathi. Check your internet and try again.";
export function gotNoAnswer(error) {
  if (!error) return false;
  return error.name === "AuthRetryableFetchError" || error.name === "AuthUnknownError"
    || error.status === 429 || error.status >= 500
    || /failed to fetch|networkerror|load failed|aborted|timed? ?out/i.test(error.message || "");
}

// Wrong-code counter on our server; null when it can't be reached (the
// code check itself never depends on it).
async function codeAttempt(email, event) {
  try {
    const r = await fetch("/api/ai?op=auth-code-attempt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, event }),
      signal: AbortSignal.timeout(4000),
    });
    return r.ok ? await r.json() : null;
  } catch { return null; }
}

// An error that carries the try counter for the tries-left bar.
function triesError(message, body) {
  const err = new Error(message);
  err.code = body?.error_code || "invalid";
  err.left = typeof body?.left === "number" ? body.left : null;
  err.max = body?.max || 10;
  err.lockedUntil = body?.locked_until ? Date.parse(body.locked_until) : null;
  return err;
}

/**
 * Is "Continue with Google" switched on for this project? Read from the
 * public auth settings, so the button appears the moment the provider is
 * enabled in Supabase and never shows while it would fail.
 */
let _googleEnabled = null;
// Last known answer, kept in the browser so pages can draw the Google button
// at once instead of after a network round trip (default: on, as it is in
// production). googleSignInEnabled() still checks and corrects it.
const GOOGLE_ON_KEY = "ss.googleOn";
export function googleSignInLikely() {
  if (_googleEnabled !== null) return _googleEnabled;
  try { return localStorage.getItem(GOOGLE_ON_KEY) !== "0"; } catch { return true; }
}
export async function googleSignInEnabled() {
  if (_googleEnabled !== null) return _googleEnabled;
  try {
    const client = await sb();
    if (!client && !hasServer()) return (_googleEnabled = false);
    // sbFetch: over our own address where a network blocks the database.
    const r = await sbFetch(`${client.supabaseUrl}/auth/v1/settings`, { headers: { apikey: client.supabaseKey } });
    const on = (await r.json()).external.google;
    if (!r.ok || typeof on !== "boolean") return googleSignInLikely();
    _googleEnabled = on;
  } catch { return googleSignInLikely(); }      // no answer is no "no": it is asked again next time
  try { localStorage.setItem(GOOGLE_ON_KEY, _googleEnabled ? "1" : "0"); } catch {}
  return _googleEnabled;
}

/**
 * Sign in or sign up with Google through Supabase's redirect flow. Used only
 * when Google's own button can't load (see googleButton.js). Google returns
 * to /login, where the session in the URL fragment is picked up (the
 * fragment never reaches analytics).
 */
export async function signInWithGoogle() {
  const client = await sb();
  if (!client) throw new Error("Couldn't reach StockSaathi's servers. Check your connection and try again.");
  // This way leads over the database's own address. Without internet, or where
  // a network blocks it, he would end on the browser's error page.
  try { await fetch(`${client.supabaseUrl}/auth/v1/settings`, { headers: { apikey: client.supabaseKey }, signal: giveUpAfter(8000) }); }
  catch { throw new Error(navigator.onLine === false ? NO_ANSWER : "Google sign-in does not open on this network. Try another one, for example mobile data."); }
  const { error } = await client.auth.signInWithOAuth({
    provider: "google",
    options: { redirectTo: `${location.origin}/login`, queryParams: { prompt: "select_account" } },
  });
  if (error) throw new Error(prettifySbError(error.message));
}

// The web OAuth client in the StockSaathi Google Cloud project. Public by
// design: it names the app to Google, and only https://stocksaathi.co.in may
// use it. The same ID is listed under Supabase's Google provider.
export const GOOGLE_CLIENT_ID = "84599335055-ihl81mub9uiak46o0obppt2ao9l8ihvo.apps.googleusercontent.com";

/**
 * Finish a Google Identity Services sign-in: Supabase checks the signed ID
 * token (and the nonce inside it) and creates or signs in the account.
 */
export async function signInWithGoogleIdToken(idToken, rawNonce) {
  const client = await sb();
  if (!client) throw new Error("Couldn't reach StockSaathi's servers. Check your connection and try again.");
  const { data, error } = await client.auth.signInWithIdToken({ provider: "google", token: idToken, nonce: rawNonce });
  if (error) throw new Error(prettifySbError(error.message));
  return data?.user || null;
}

/**
 * Links in our auth emails open stocksaathi.co.in with ?token_hash=&type=
 * instead of going through the Supabase project address. Exchanging the
 * hash here signs the user in (or opens a recovery session for /reset-password).
 * Mail scanners that prefetch the link can't use it up: nothing is spent
 * until this runs in a browser.
 */
const EMAIL_LINK_TYPES = new Set(["recovery", "magiclink", "email", "signup", "invite", "email_change"]);
export function readEmailLinkParams() {
  const q = new URLSearchParams(location.search);
  const tokenHash = q.get("token_hash");
  const type = q.get("type");
  if (!tokenHash || !EMAIL_LINK_TYPES.has(type)) return null;
  // The token must not sit in the address bar, history or anything that
  // reads location later (ads, analytics).
  q.delete("token_hash");
  q.delete("type");
  const rest = q.toString();
  history.replaceState(history.state, "", location.pathname + (rest ? `?${rest}` : ""));
  return { tokenHash, type };
}
export async function verifyEmailLink({ tokenHash, type }) {
  const client = await sb();
  if (!client) throw new Error("Couldn't reach StockSaathi's servers. Check your connection and try again.");
  const { data, error } = await client.auth.verifyOtp({ token_hash: tokenHash, type });
  if (error) {
    if (gotNoAnswer(error)) {
      const e = new Error(error.status === 429 ? "Too many attempts. Wait a minute and try again." : NO_ANSWER);
      e.code = "no_answer";
      throw e;
    }
    if (/expired|invalid|not found/i.test(error.message || "")) {
      throw new Error("This link has expired or was already used. Links work once and last 10 minutes.");
    }
    throw new Error(prettifySbError(error.message));
  }
  return { user: data?.user, session: data?.session };
}

/**
 * Resend the signup OTP. Useful if the first email got lost.
 */
export async function resendSignupOtp(email) {
  const client = await sb();
  if (!client) throw new Error("Backend not configured.");
  const emailN = String(email || "").trim().toLowerCase();
  const { error } = await client.auth.resend({ type: "signup", email: emailN });
  if (error) throw new Error(prettifySbError(error.message));
  return { ok: true };
}

/**
 * Send a password-reset email. The link in the email brings the user back
 * to /reset-password with a recovery session embedded in the URL hash;
 * Supabase-js's detectSessionInUrl picks it up so setNewPassword() can
 * call auth.updateUser({ password }) without a separate verify step.
 */
export async function requestPasswordReset(email) {
  const client = await sb();
  if (!client) throw new Error("Backend not configured.");
  const emailN = String(email || "").trim().toLowerCase();
  if (!_EMAIL_RE().test(emailN)) throw new Error("Enter a valid email address.");
  const redirectBase = (typeof location !== "undefined" && location.origin)
    ? location.origin : "https://stocksaathi.co.in";
  const { error } = await client.auth.resetPasswordForEmail(emailN, {
    redirectTo: `${redirectBase}/reset-password`,
  });
  if (error) throw new Error(prettifySbError(error.message));
  // Supabase silently no-ops for non-existent emails (same enumeration
  // defence as signup). That's fine — UI should claim success regardless
  // so attackers can't probe valid addresses.
  return { ok: true };
}

// Saves a new password. When the answer gets lost on the way back the password
// may well be changed: logging in with it tells, and the student hears which.
async function savePassword(client, email, password) {
  const { error } = await client.auth.updateUser({ password });
  if (!error) return;
  if (!gotNoAnswer(error) || error.status === 429) throw new Error(prettifySbError(error.message));
  await new Promise((r) => setTimeout(r, 1500));
  const { error: tryErr } = email ? await client.auth.signInWithPassword({ email, password }) : { error };
  if (!tryErr) return;
  throw new Error(gotNoAnswer(tryErr)
    ? "The connection dropped, so we can't tell if your new password was saved. When you are back online, log in with the new one first, then with the old one."
    : "The connection dropped and your password was not changed. Try again.");
}

/**
 * After the recovery link opens the app, Supabase-js parses the hash and
 * establishes a PASSWORD_RECOVERY session. Calling updateUser here
 * replaces the password and keeps the session — no re-login needed.
 */
export async function setNewPassword(newPassword) {
  const client = await sb();
  if (!client) throw new Error("Backend not configured.");
  const perr = validatePassword(newPassword);
  if (perr) throw new Error(perr);
  const { data: s, error: sErr } = await client.auth.getSession();
  if (!s?.session?.access_token) {
    if (gotNoAnswer(sErr)) throw new Error(NO_ANSWER);
    throw new Error("Reset link has expired. Request a new one from the login page.");
  }
  await savePassword(client, s.session.user?.email, newPassword);
  notePassword(s.session.user?.id, true);
  // Anyone else signed in to this account (an old phone, or whoever caused
  // the reset) is signed out; this device stays in. Supabase also emails the
  // owner that the password changed.
  try { await client.auth.signOut({ scope: "others" }); } catch {}
  return { ok: true };
}

// Local-only accounts exist for offline demos on localhost. On the live site
// they never hold real users, so falling back to them only produces a
// misleading "No account" error.
function isProductionHost() {
  const h = (typeof location !== "undefined" && location.hostname) || "";
  return h !== "localhost" && h !== "127.0.0.1" && h !== "";
}

// Escape LIKE wildcards so "_" and "%" in a username match literally.
function _likeExact(v) { return String(v).replace(/[\\%_]/g, (m) => "\\" + m); }

function _EMAIL_RE() { return /^[^\s@]+@[^\s@]+\.[^\s@]+$/; }

export async function loginAccount({ emailOrUsername, password }) {
  const q = String(emailOrUsername || "").trim().replace(/^@/, "").toLowerCase();
  if (!q) throw new Error("Enter your email or username.");
  if (!password) throw new Error("Enter your password.");

  // Retry once: a single dropped request while loading the SDK or config
  // used to drop login into the local-only fallback below, which reported
  // "No account with that email or username" for real accounts.
  let client = await sb();
  if (!client) client = await sb();
  if (!client && isProductionHost()) {
    throw new Error("Couldn't reach StockSaathi's servers. Check your connection, or open stocksaathi.co.in in Chrome instead of an in-app browser, then try again.");
  }
  if (client) {
    // Every password login goes through the server (op=auth-login): it
    // counts wrong passwords per account (10 in a row = 15-minute lock) and,
    // for usernames, never hands the email to the browser (the old resolver
    // gave it to anyone who asked, until 8 Nov 2026).
    const isEmail = q.includes("@");
    let res = null, body = {};
    try {
      res = await fetch("/api/ai?op=auth-login", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify(isEmail ? { email: q, password } : { username: q, password }),
      });
      body = await res.json().catch(() => ({}));
    } catch { res = null; }
    if (res && res.ok && body.access_token) {
      const { data, error } = await client.auth.setSession({ access_token: body.access_token, refresh_token: body.refresh_token });
      if (error || !data?.user) throw new Error("Couldn't start your session. Try again.");
      return { id: data.user.id, email: data.user.email };
    }
    if (res && (res.status === 400 || res.status === 429)) {
      if (body.error_code === "email_not_confirmed") {
        const err = new Error(isEmail ? "You haven't confirmed this email yet."
          : "You haven't confirmed your email yet. Log in with your email address (not your username) and we'll send you a new code.");
        err.code = "email_not_confirmed";
        if (isEmail) err.email = q;
        throw err;
      }
      if (body.error_code === "locked") throw triesError("Too many wrong passwords.", body);
      if (body.error_code === "rate_limited") throw new Error("Too many login attempts from this connection. Wait a few minutes and try again.");
      if (body.error_code === "invalid_credentials") throw triesError(prettifySbError("Invalid login credentials"), body);
      // Anything else (a page of a school network, for example) says nothing
      // about the password: go on as if our server could not be reached.
    }
    // Our server is unreachable: email logins still work straight against
    // Supabase (no try counter then); username logins need the server.
    if (!isEmail) throw new Error("Couldn't reach StockSaathi's servers. Check your connection, or log in with your email instead.");
    const email = q;
    const { data, error } = await client.auth.signInWithPassword({ email, password });
    if (error) {
      if (/not confirmed/i.test(error.message || "") || error.code === "email_not_confirmed") {
        const err = new Error("You haven't confirmed this email yet.");
        err.code = "email_not_confirmed";
        err.email = email;
        throw err;
      }
      throw new Error(prettifySbError(error.message));
    }
    return { id: data.user?.id, email };
  }

  // Fallback: local
  const accs = readLocalAccounts();
  const acc = accs.find(a => a.email.toLowerCase() === q || a.username.toLowerCase() === q);
  if (!acc) throw new Error("No account with that email or username.");
  const ok = await verifyPassword(password, acc.passwordHash, acc.passwordSalt);
  if (!ok) throw new Error("Incorrect password.");
  writeSession({ userId: acc.id, startedAt: Date.now() });
  return acc;
}

// LOGOUT — hardened 2026-05-05 after user report "LOGOUT DOESNT WORK".
// Five parallel agents traced it to four compounding issues:
//   1. _cachedUser was never nulled here (only deleteCurrentAccount did).
//      Synchronous currentUser() callers kept seeing the old user.
//   2. ss.sb.session.v1 in localStorage could survive signOut() under
//      GoTrue lock-deadlock conditions (sync.js:17-23 documents this).
//   3. autoRefreshToken can race against signOut and write a fresh
//      token AFTER signOut tried to remove it.
//   4. Click handlers were not awaiting this promise (fixed in nav.js
//      and settings.js separately) — but even when they did, the cache
//      bug above defeated them.
// Fix order matters: clear in-memory cache FIRST so any synchronous
// re-read returns null immediately. Then race the network signOut
// against a 3s timeout (Supabase signOut can hang under network
// flakiness — better to lose the server-side session destroy than
// strand the user logged in client-side). Finally, defensively
// removeItem the storage key to defeat any auto-refresh that wrote
// a token while we were waiting.
export async function logoutAccount() {
  // 1. Null caches synchronously — any re-render between now and the
  //    next tick will see no user.
  const uid = currentUser()?.id || null;
  _cachedUser = null;
  _signOuts++;
  try { writeSession(null); } catch {}

  // 2. Network signOut, raced against a 3s timeout.
  const client = await sb();
  if (client) {
    // While the session is still valid: save a chat edited in the last second
    // (step 4 removes this browser's copy) and turn this browser's push off.
    const last = [
      import("../features/chatCloud.js").then((m) => m.flushThreads()),
      import("../features/notifications.js").then((m) => { m.resetInbox(); return m.pausePush(uid); }),
    ];
    await Promise.race([Promise.allSettled(last), new Promise((resolve) => setTimeout(resolve, 2500))]);
    try {
      await Promise.race([
        // This device only. The default signs out every phone and computer.
        client.auth.signOut({ scope: "local" }),
        new Promise((resolve) => setTimeout(resolve, 3000)),
      ]);
    } catch {
      // Swallow — we're forcibly logging out client-side regardless.
    }
  }

  // 3. Defensive cleanup — even if signOut "succeeded" the storage
  //    key may have been re-written by an in-flight token refresh.
  try {
    localStorage.removeItem("ss.sb.session.v1");
  } catch {}
  setApiAuthCookie(null);      // without internet no SIGNED_OUT comes, which drops it otherwise
  _signOuts++;

  // 4. Remove what this browser keeps about them (portfolio, trades, chats,
  //    projects, saved AI text). First, and without waiting for anything.
  clearDeviceData();

  // 5. Drop the cached coach transcripts. They are plain localStorage keys
  //    with no user scoping, and `/chat` is a PUBLIC route — so leaving them
  //    behind meant a signed-out browser still displayed the last person's
  //    full conversation with the coach: their portfolio figures, what they
  //    were worried about, everything they asked. On a shared laptop or a
  //    school machine that is a straight privacy leak, and these users are
  //    13-18. The server copy in coach_messages is untouched and re-hydrates
  //    on the next sign-in.
  try {
    const { clearChatCaches } = await import("../db/sync.js");
    clearChatCaches();
  } catch (e) {
    // Never let this block logout — fall back to removing the keys directly.
    try { localStorage.removeItem("ss.chat.sessions.v1"); } catch {}
    try { localStorage.removeItem("ss.coachchat.v1"); } catch {}
    try { localStorage.removeItem("ss.chat.owner.v1"); } catch {}
  }
}

/**
 * SYNCHRONOUS check of the currently logged-in user.
 * Callers throughout the app use this — we cache the latest user in memory.
 */
let _cachedUser = null;
let _cachedAt = 0;
// Goes up at every sign-out. A profile request that started before one must not
// put the student back afterwards (and save their portfolio here again).
let _signOuts = 0;

// Hotfix41: setter so completeOnboarding (in state.js) can patch the
// cached user object the moment local state flips. Without this, the
// router's getState() reads _cachedUser.onboarded=false (still the
// pre-completion DB value, since updateProfile is async and hasn't
// resolved) and bounces the just-onboarded user back to /onboarding.
// patchCachedUser does NOT trigger a refresh â€” it just edits the
// cached fields in place. The async DB write still flows through
// updateProfile().
export function patchCachedUser(patch) {
  if (!_cachedUser || !patch) return;
  _cachedUser = { ..._cachedUser, ...patch };
}

// Has the account a password? Supabase's list of ways to sign in says so for an
// account made with an email. One made with Google keeps only "google" there,
// also after a password was set, so for it the database is asked where it
// matters (Settings, a change of password). true, false, or null: not known.
let _pw = { id: null, has: null };
const waysIn = (u) => u.app_metadata?.providers || [u.app_metadata?.provider];
const passwordOf = (u) => ({
  hasPassword: waysIn(u).includes("email") || (_pw.id === u.id ? _pw.has : null),
  byGoogle: !waysIn(u).includes("email"),
});
function notePassword(id, has) {
  _pw = { id, has };
  if (_cachedUser?.id === id) patchCachedUser({ hasPassword: has });
}
/** Asks anew unless it is known that there is one. No answer: null. */
export async function askHasPassword() {
  const me = currentUser();
  if (!me) return null;
  if (me.hasPassword !== false && me.hasPassword !== null) return true;
  let has = null;
  try {
    const client = await sb();
    const r = await Promise.race([client.rpc("my_password_set"), new Promise((resolve) => setTimeout(resolve, 5000))]);
    if (typeof r?.data === "boolean") has = r.data;
  } catch { /* not known */ }
  if (currentUser()?.id !== me.id) return null;
  if (currentUser().hasPassword === true) return true;      // set while the question was on its way
  notePassword(me.id, has);
  return has;
}

export function currentUser() {
  // Fast path: async refreshCurrentUser already filled the cache.
  if (_cachedUser) return _cachedUser;

  // Supabase mode: try to reconstruct the user SYNCHRONOUSLY from the
  // persisted session token. Without this, hard-reload kicks logged-in
  // users to /login during the ~300ms window before the async
  // refreshCurrentUser resolves — because the router calls currentUser()
  // at render time and gets null.
  if (_supabaseConfiguredSync()) {
    const sync = _readSupabaseSessionSync();
    if (sync) return sync;
    return null;
  }

  // Pure local mode (no Supabase configured anywhere) — legacy path.
  const sess = readSession();
  if (!sess) return null;
  const accs = readLocalAccounts();
  const acc = accs.find(a => a.id === sess.userId);
  if (!acc) { writeSession(null); return null; }
  const { passwordHash, passwordSalt, ...safe } = acc;
  return safe;
}

// Reads ss.sb.session.v1 synchronously and returns a minimal user object
// good enough for router guards. refreshCurrentUser() replaces this with
// the full profile (school, classCode, age, riskProfile, onboarded) as
// soon as the DB call resolves.
function _readSupabaseSessionSync() {
  try {
    const raw = localStorage.getItem("ss.sb.session.v1");
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    // Supabase-js stores in two possible shapes depending on version.
    const sess = parsed?.currentSession || parsed;
    const u = sess?.user || parsed?.user;
    if (!u?.id) return null;
    // Also check the access_token hasn't already expired (unix seconds).
    const expSec = sess?.expires_at;
    // An expired one is normal: it lasts an hour and auth-js renews it with the
    // refresh token. Only without that is the visitor signed out.
    if (expSec && Number.isFinite(expSec) && Date.now() / 1000 > expSec && !sess?.refresh_token) return null;
    const meta = u.user_metadata || {};
    return {
      id: u.id,
      email: u.email,
      username: meta.username || (u.email?.split("@")[0] || "user"),
      displayName: meta.display_name || meta.username || "User",
      avatarColor: meta.avatar_color || "green",
      ...passwordOf(u),
      // Unknown until refreshCurrentUser fetches profile — assume true so
      // the user doesn't get bounced to /onboarding on every reload. The
      // async refresh will correct this within a few hundred ms.
      onboarded: true,
      _pendingRefresh: true,
    };
  } catch {
    return null;
  }
}

// Synchronous "is Supabase configured?" check. Critical for the first call
// to currentUser() before refreshCurrentUser has run — otherwise we'd fall
// through to legacy local mode and the router would route authed users
// based on a missing local session → /login on every hard-reload.
let _supabaseConfiguredCache = null;
function _supabaseConfiguredSync() {
  if (_supabaseConfiguredCache != null) return _supabaseConfiguredCache;
  try {
    if (typeof window !== "undefined" && window._ss_supabaseConfigured != null) {
      _supabaseConfiguredCache = !!window._ss_supabaseConfigured;
      return _supabaseConfiguredCache;
    }
    // Strong sync signal: a persisted Supabase session means the user has
    // logged in via Supabase at least once, so Supabase mode is definitely
    // live. Don't cache yet — let refreshCurrentUser make it authoritative.
    if (localStorage.getItem("ss.sb.session.v1")) return true;
  } catch {}
  return false;
}

// The library keeps the sign-in here, so without it nobody is signed in (a
// logout in another tab takes it away).
const signInGone = () => { try { return !localStorage.getItem("ss.sb.session.v1"); } catch { return false; } };

/**
 * ASYNC — refreshes the current-user cache from Supabase (or local).
 * Call on boot + after any auth mutation.
 */
export async function refreshCurrentUser() {
  const client = await sb();
  const signOuts = _signOuts;
  // Set the sync flag so currentUser() knows Supabase mode is live without
  // another round-trip. Also wipe legacy localStorage keys so a ghost local
  // session can't slip back in between tabs.
  if (client) {
    try {
      window._ss_supabaseConfigured = true;
      _supabaseConfiguredCache = true;
      // Clear legacy fallback sessions — they cause "not logged in" errors
      // on every Supabase RPC when the Supabase session is missing/expired.
      localStorage.removeItem("ss.session.v1");
      localStorage.removeItem("ss.accounts.v1");
    } catch {}
    // Certain without asking. The question can hang on a weak line, and the
    // name would stay after a logout in another tab.
    if (_cachedUser && signInGone()) return (_cachedUser = null);
    // 5-s timeout on getUser — same GoTrue _acquireLock deadlock concern
    // documented in sync.js. If auth is stuck, return the existing cached
    // user (if any) so callers that await refreshCurrentUser() can still
    // proceed with a best-effort cached identity rather than hanging
    // forever. DO NOT null out _cachedUser on timeout — that would look
    // like a logout to downstream consumers.
    let u;
    try {
      const getUserP = client.auth.getUser();
      const timeoutP = new Promise((_, rej) =>
        setTimeout(() => rej(new Error("refreshCurrentUser_timeout")), 5000));
      const { data: userData, error: userErr } = await Promise.race([getUserP, timeoutP]);
      u = userData?.user;
      // auth-js returns a failed request instead of throwing it.
      if (!u && gotNoAnswer(userErr)) return _cachedUser;
    } catch (e) {
      console.warn("[accounts] refreshCurrentUser getUser failed:", e?.message || e);
      return _cachedUser;   // return cached if any; never null on timeout
    }
    if (signOuts !== _signOuts) return _cachedUser;
    if (!u) { _cachedUser = null; return null; }
    const [{ data: profile, error: profileErr }, adminRes] = await Promise.all([
      client.from("profiles").select("*").eq("id", u.id).maybeSingle(),
      // Owner previews (admin_users + is_admin(), 2026-10-19). New features
      // ship to these accounts first; the database checks the same function.
      client.rpc("is_admin").then((r) => r, () => ({ data: false })),
    ]);
    if (signOuts !== _signOuts) return _cachedUser;
    if (signInGone()) return (_cachedUser = null);      // signed out in another tab meanwhile
    const isAdmin = adminRes?.data === true;
    // The profile could not be read, which is not "there is none": without
    // this a student was sent back to the first questions.
    if (profileErr && !profile) {
      if (_cachedUser?.id !== u.id) _cachedUser = null;
      // An account made within the last hour goes on to the first questions, as before.
      if (_cachedUser || !(Date.now() - Date.parse(u.created_at) < 3600_000)) return _cachedUser;
    }
    if (!profile) {
      _cachedUser = {
        id: u.id, email: u.email, username: u.email?.split("@")[0] || "user",
        displayName: u.user_metadata?.display_name || "User",
        avatarColor: u.user_metadata?.avatar_color || "green",
        ...passwordOf(u),
      };
      return _cachedUser;
    }
    _cachedUser = {
      id: profile.id,
      username: profile.username,
      displayName: profile.display_name,
      email: profile.email,
      avatarColor: profile.avatar_color,
      school: profile.school,
      classCode: profile.class_code,
      city: profile.city,
      age: profile.age,
      riskProfile: profile.risk_profile,
      heardFrom: profile.heard_from,
      heardFromDetail: profile.heard_from_detail ?? null,
      heardBackfillShownAt: profile.heard_backfill_shown_at ?? null,
      onboarded: profile.onboarded,
      createdAt: profile.created_at,
      ...passwordOf(u),
      isAdmin,
      _supabase: true,
    };
    _cachedAt = Date.now();
    return _cachedUser;
  }

  // Local fallback
  const sess = readSession();
  if (!sess) { _cachedUser = null; return null; }
  const accs = readLocalAccounts();
  const acc = accs.find(a => a.id === sess.userId);
  if (!acc) { _cachedUser = null; writeSession(null); return null; }
  const { passwordHash, passwordSalt, ...safe } = acc;
  _cachedUser = safe;
  return safe;
}

export async function updateProfile(patch) {
  const client = await sb();
  if (client) {
    const user = await (await client.auth.getUser()).data?.user;
    if (!user) throw new Error("Not logged in.");
    const dbPatch = {};
    const map = {
      displayName: "display_name", school: "school", classCode: "class_code",
      city: "city", age: "age", riskProfile: "risk_profile",
      avatarColor: "avatar_color", heardFrom: "heard_from", onboarded: "onboarded",
    };
    for (const [k, v] of Object.entries(patch || {})) {
      if (map[k]) dbPatch[map[k]] = v;
    }
    // The old dropdown has no "Where?" text; a new answer clears any earlier one.
    if ("heardFrom" in (patch || {})) dbPatch.heard_from_detail = null;
    dbPatch.updated_at = new Date().toISOString();
    const { error } = await client.from("profiles").update(dbPatch).eq("id", user.id);
    if (error) throw new Error(error.message);
    await refreshCurrentUser();
    return _cachedUser;
  }
  // Local fallback — update accounts.js compatible
  const sess = readSession();
  if (!sess) throw new Error("Not logged in.");
  const accs = readLocalAccounts();
  const idx = accs.findIndex(a => a.id === sess.userId);
  if (idx === -1) throw new Error("Account not found.");
  accs[idx] = { ...accs[idx], ...patch, updatedAt: Date.now() };
  writeLocalAccounts(accs);
  const { passwordHash, passwordSalt, ...safe } = accs[idx];
  _cachedUser = safe;
  return safe;
}

export async function changePassword({ currentPassword, newPassword }) {
  const client = await sb();
  if (client) {
    // The current password used to be asked for and then ignored: anyone at
    // an unlocked, signed-in school computer could change it. Check it first
    // (an account made with Google may have none yet and set its first one).
    const me = _cachedUser || await refreshCurrentUser();
    if (!me) throw new Error(NO_ANSWER);
    const known = me.hasPassword !== false && me.hasPassword !== null;
    const has = known || await askHasPassword();
    if (has === null) throw new Error("We could not check if your account has a password, so nothing was changed. Try again in a moment.");
    if (has) {
      if (!currentPassword) throw Object.assign(new Error(known ? "Enter your current password." : "Your account has a password. Enter it as the current password."), { code: "needs_current" });
      let { error: authErr } = await client.auth.signInWithPassword({ email: me.email, password: currentPassword });
      // A blank the keyboard put at an end. As typed first: an older password may really have one.
      const cut = currentPassword.trim();
      if (authErr && !gotNoAnswer(authErr) && cut && cut !== currentPassword) {
        ({ error: authErr } = await client.auth.signInWithPassword({ email: me.email, password: cut }));
      }
      if (authErr?.status === 429) throw new Error("Too many attempts. Wait a minute and try again.");
      if (gotNoAnswer(authErr)) throw new Error("No connection, so your password was not changed. Check your internet and try again.");
      if (authErr) throw new Error("Current password is incorrect.");
    }
    await savePassword(client, me.email, newPassword);
    notePassword(me.id, true);
    // Same as a reset: other signed-in devices are signed out.
    try { await client.auth.signOut({ scope: "others" }); } catch {}
    return true;
  }
  // Local
  const sess = readSession();
  if (!sess) throw new Error("Not logged in.");
  const accs = readLocalAccounts();
  const idx = accs.findIndex(a => a.id === sess.userId);
  if (idx === -1) throw new Error("Account not found.");
  const ok = await verifyPassword(currentPassword, accs[idx].passwordHash, accs[idx].passwordSalt);
  if (!ok) throw new Error("Current password is incorrect.");
  const { hash, salt } = await hashPassword(newPassword);
  accs[idx].passwordHash = hash; accs[idx].passwordSalt = salt;
  writeLocalAccounts(accs);
  return true;
}

export async function deleteCurrentAccount() {
  const client = await sb();
  if (client) {
    // This used to sign out and set profiles.onboarded = false, which erased
    // nothing while the privacy policy promises erasure (found 2026-10-19).
    // delete_my_account() (migration 2026-10-19i) erases the caller's login
    // and every row keyed to it, for the signed-in user only, with guards
    // that roll back unless exactly one account goes. Any failure is thrown
    // so the page never tells a student their data is gone when it is not.
    const { error } = await client.rpc("delete_my_account");
    if (error) {
      const missing = error.code === "PGRST202" || /could not find the function/i.test(error.message || "");
      throw new Error(missing
        ? "Account deletion isn't available right now. Email grievance@stocksaathi.co.in and we'll erase your data within 30 days."
        : "Couldn't delete your account: " + (error.message || "unknown error") + ". Nothing was deleted. Try again, or email grievance@stocksaathi.co.in.");
    }
    const uid = currentUser()?.id || null;
    const pushOff = import("../features/notifications.js").then((m) => { m.resetInbox(); return m.pausePush(uid, { remember: false }); }).catch(() => {});
    await Promise.race([pushOff, new Promise((resolve) => setTimeout(resolve, 2500))]);
    try { await client.auth.signOut({ scope: "local" }); } catch {}
    try { localStorage.removeItem("ss.sb.session.v1"); } catch {}
    setApiAuthCookie(null);
    _cachedUser = null;
    _signOuts++;
    clearDeviceData({ eraseId: uid });
    return;
  }
  const sess = readSession();
  if (!sess) return;
  let accs = readLocalAccounts();
  accs = accs.filter(a => a.id !== sess.userId);
  writeLocalAccounts(accs);
  writeSession(null);
  _cachedUser = null;
  clearDeviceData({ eraseId: sess.userId });
}

/**
 * List user handles for friend-search — works in BOTH modes.
 */
export async function listAccountsPublic() {
  const client = await sb();
  if (client) {
    const { data } = await client.from("profiles")
      .select("id, username, display_name, avatar_color, school")   // never other users' emails
      .limit(200);
    return (data || []).map(r => ({
      id: r.id, username: r.username, displayName: r.display_name,
      email: r.email, avatarColor: r.avatar_color, school: r.school,
    }));
  }
  return readLocalAccounts().map(a => ({
    id: a.id, username: a.username, displayName: a.displayName,
    email: a.email, avatarColor: a.avatarColor, school: a.school,
  }));
}

export async function findAccountByHandle(handleOrEmail) {
  const client = await sb();
  const q = handleOrEmail.trim().toLowerCase();
  if (client) {
    // Try both username and email
    const { data } = await client.from("profiles")
      .select("id, username, display_name, avatar_color, school")   // never other users' emails
      .or(`username.ilike."${_likeExact(q).replace(/"/g, "")}",email.ilike."${_likeExact(q).replace(/"/g, "")}"`)
      .limit(1)
      .maybeSingle();
    if (!data) return null;
    return {
      id: data.id, username: data.username, displayName: data.display_name,
      email: data.email, avatarColor: data.avatar_color, school: data.school,
    };
  }
  return readLocalAccounts().find(a =>
    a.username.toLowerCase() === q || a.email.toLowerCase() === q
  );
}

const EMAIL_TAKEN_RE = /already registered|user already|duplicate key|users_email_partial_key|email_exists/i;

function prettifySbError(msg) {
  if (!msg) return "Something went wrong.";
  if (EMAIL_TAKEN_RE.test(msg)) return "An account with this email already exists. Try logging in.";
  if (/invalid login/i.test(msg)) {
    // 2026-05-04: bare "Incorrect email or password." gives no hint why,
    // and on mobile the most common silent culprit is auto-capitalised
    // first letter (autocorrect) or autofill capitalisation. Explicitly
    // cue the user toward the things that are usually wrong.
    return "Incorrect email or password. Passwords are case-sensitive. If you're on mobile, check that your keyboard didn't auto-capitalise the first letter. Tap the eye icon to verify what you typed.";
  }
  if (/invalid email/i.test(msg)) return "That email doesn't look valid.";
  // "New password should be different from the old password." Before the line about the length.
  if (/different from the old|same_password/i.test(msg)) return "This is already your password. Log in with it, or pick a different one.";
  if (/password should be/i.test(msg)) return "Password must be at least 8 characters.";
  // Leaked-password check (Supabase "Prevent use of leaked passwords", on since
  // 13 Dec 2026): the password is on a public list of breached passwords.
  if (/weak and easy to guess|pwned|weak_password/i.test(msg)) return "This password has shown up in data leaks from other sites, so it is easy to guess. Pick a different one, or continue with Google.";
  if (/rate limit/i.test(msg) || /too many requests/i.test(msg)) return "Too many attempts. Wait a minute and try again.";
  if (/email.*disabled/i.test(msg)) return "Email sign-up is paused right now. Try again later.";
  // Also when a web page came back in place of an answer (school or cafe wifi),
  // and "{}", which is all auth-js says when the sign-in service is down.
  if (/failed to fetch|networkerror|load failed|aborted|unexpected (token|character|end)|json|^\{\}$/i.test(msg)) return NO_ANSWER;
  return msg;
}

// Export the backward-compat synchronous signatures used by pages
export function listAccountsPublicSync() {
  if (_cachedUser?._supabase) return [];
  return readLocalAccounts().map(a => ({
    id: a.id, username: a.username, displayName: a.displayName,
    email: a.email, avatarColor: a.avatarColor, school: a.school,
  }));
}
