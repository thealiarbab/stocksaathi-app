// =============================================================================
// NOTIFICATIONS — the inbox behind the bell, and web push on this device.
//
// Rows are written by the database (migration 2026-10-19f): an order filling,
// and every personal notice (order cancelled / expiring / allotted, refunds).
// The bell shows them; the push-dispatch Edge Function sends the same rows to
// the phone when this device has allowed push. Nothing here creates a
// notification: a client could only ever notify itself.
//
// Live updates: Supabase Realtime on public.notifications (own rows only, by
// RLS), with a refetch on focus as the fallback.
// =============================================================================

import { sb, sbSignedIn } from "../db/supabase.js";

// Public half of the VAPID key pair; the private half is in Vault.
export const VAPID_PUBLIC_KEY = "BC6r3vJ9ogpV33jH0WUO0B_e5eZnZr4AOKG9J9OTKsu2tJn2O_2SWjaH54Q5w8IWA6WoAm0qdgVprHsdOnc5L_s";
export const CATEGORIES = [
  { key: "orders", label: "Orders", hint: "An order fills, is cancelled or is about to expire" },
  { key: "account", label: "Account", hint: "Refunds and notes from StockSaathi" },
  { key: "achievements", label: "Achievements", hint: "Badges and streaks you earn" },
  { key: "coach", label: "Coach", hint: "Saathi's notes on your trades" },
  { key: "recap", label: "Recaps", hint: "Your stocks after the close on trading days, and your week on Sunday" },
];

let _items = [];
let _loadedFor = null;
let _failed = false;   // the last read did not come through
let _channel = null;
const _subs = new Set();

const emit = () => { for (const f of _subs) { try { f(_items); } catch {} } };

/** Subscribe to inbox changes. Returns an unsubscribe function. */
export function onInbox(fn) {
  _subs.add(fn);
  fn(_items);
  return () => _subs.delete(fn);
}
export const unreadCount = () => _items.filter((n) => !n.read_at).length;
export const inboxItems = () => _items;
/** "ready", "loading" (nothing read yet) or "failed": an empty list only means "no notifications" when it was read. */
export const inboxState = () => (_loadedFor ? "ready" : _failed ? "failed" : "loading");

// Also hands Realtime the session token: a channel that joins before
// supabase-js does so joins as anon and is refused (see sbRealtime).
async function uid(client) {
  try {
    const s = (await client.auth.getSession())?.data?.session;
    if (s?.access_token) client.realtime.setAuth(s.access_token);
    return s?.user?.id || null;
  } catch { return null; }
}

// Before the first read, not after it: a read that failed is tried again on the
// next focus and when the internet is back.
let _focusHooked = false;
function readOnFocus() {
  if (_focusHooked) return;
  _focusHooked = true;
  window.addEventListener("focus", () => loadInbox({ force: true }));
  window.addEventListener("online", () => loadInbox({ force: true }));
}

/** Load the newest 50 and start listening. Safe to call repeatedly. */
export async function loadInbox({ force = false } = {}) {
  readOnFocus();
  const client = await sb();
  if (!client) { if (!_loadedFor) { _failed = true; emit(); } return; }
  const me = await uid(client);
  if (!me) { _items = []; _loadedFor = null; _failed = false; emit(); return; }
  if (!force && _loadedFor === me) return;
  let data = null, error = null;
  try {
    ({ data, error } = await client.from("notifications")
      .select("id,kind,category,title,body,url,created_at,read_at")
      .order("created_at", { ascending: false }).limit(50));
  } catch (e) { error = e; }
  if (error) { console.warn("[inbox] load failed:", error.message || error); _failed = true; emit(); return; }
  _failed = false;
  _items = (data || []).map((n) => (_heldBack.has(n.id) && !n.read_at ? { ...n, read_at: new Date().toISOString() } : n));
  _loadedFor = me;
  emit();
  listen(client, me);
}

function listen(client, me) {
  if (_channel) return;
  try {
    const ch = client.channel(`inbox-${me}`)
      .on("postgres_changes", { event: "INSERT", schema: "public", table: "notifications", filter: `user_id=eq.${me}` }, (p) => {
        const n = p.new;
        if (!n?.id || _items.some((x) => x.id === n.id)) return;
        _items = [n, ..._items].slice(0, 50);
        emit();
        document.dispatchEvent(new CustomEvent("ss:notification", { detail: n }));
      })
      .subscribe((status) => {
        // A refused or dropped join must not leave a dead channel behind:
        // clear it so the next focus refetch subscribes again.
        if ((status === "CHANNEL_ERROR" || status === "TIMED_OUT") && _channel === ch) {
          _channel = null;
          try { client.removeChannel(ch); } catch {}
        }
      });
    _channel = ch;
  } catch (e) { console.warn("[inbox] realtime failed:", e?.message || e); }
}

// Marked on this screen, not on the server yet: a refetch must not undo it.
const _heldBack = new Set();
/**
 * Mark some (or, with no ids, all) as read here, and leave the server for
 * later: send() tells it, undo() makes them new again. n = how many changed.
 */
export function holdRead(ids = null) {
  const mine = _items.filter((n) => !n.read_at && (!ids || ids.includes(n.id))).map((n) => n.id);
  const now = new Date().toISOString();
  const put = (at) => { _items = _items.map((n) => (mine.includes(n.id) ? { ...n, read_at: at } : n)); emit(); };
  mine.forEach((id) => _heldBack.add(id));
  put(now);
  return {
    n: mine.length,
    undo() { mine.forEach((id) => _heldBack.delete(id)); put(null); },
    send() { return markRead(ids ? mine : null).finally(() => mine.forEach((id) => _heldBack.delete(id))); },
  };
}

/** Mark some (or, with no ids, all) as read. */
export async function markRead(ids = null) {
  const now = new Date().toISOString();
  _items = _items.map((n) => (!n.read_at && (!ids || ids.includes(n.id)) ? { ...n, read_at: now } : n));
  emit();
  try {
    const client = await sb();
    await client?.rpc("mark_notifications_read", { p_ids: ids });
  } catch (e) { console.warn("[inbox] mark read failed:", e?.message || e); }
}

/** Forget the signed-out user's inbox. */
export function resetInbox() {
  _items = []; _loadedFor = null; _failed = false; emit();
  const ch = _channel;   // kept: _channel is empty by the time sb() answers
  _channel = null;
  if (ch) sb().then((c) => c?.removeChannel(ch)).catch(() => {});
}

// ---- Web push ------------------------------------------------------------------

export function pushSupported() {
  return "serviceWorker" in navigator && "PushManager" in window && "Notification" in window;
}
/** iPhone and iPad only deliver web push to the app added to the Home Screen. */
export function needsHomeScreen() {
  const ios = /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia?.("(display-mode: standalone)").matches || navigator.standalone;
  return ios && !standalone;
}

const toKey = (b64) => {
  const s = b64.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((b64.length + 3) % 4);
  return Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
};

/** "on" | "off" | "blocked" | "unsupported" for this device. */
export async function pushState() {
  if (!pushSupported()) return "unsupported";
  if (Notification.permission === "denied") return "blocked";
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    return sub && Notification.permission === "granted" ? "on" : "off";
  } catch { return "off"; }
}

async function save(sub, { categories = null, disabled = false } = {}) {
  const j = sub.toJSON();
  const client = await sb();
  if (!client) throw new Error("Sign in first.");
  const { error } = await client.rpc("save_push_subscription", {
    p_endpoint: j.endpoint, p_p256dh: j.keys?.p256dh, p_auth: j.keys?.auth,
    p_categories: categories, p_user_agent: navigator.userAgent, p_disabled: disabled,
  });
  if (error) throw new Error(error.message);
}

/** Ask permission (must run from a tap), subscribe, store. Returns the new state. */
export async function enablePush(categories = null) {
  if (!pushSupported()) return "unsupported";
  const perm = await Notification.requestPermission();
  if (perm !== "granted") return perm === "denied" ? "blocked" : "off";
  const reg = await navigator.serviceWorker.ready;
  let sub = await reg.pushManager.getSubscription();
  if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKey(VAPID_PUBLIC_KEY) });
  await save(sub, { categories });
  return "on";
}

export async function disablePush() {
  if (!pushSupported()) return "unsupported";
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub) {
    try { await save(sub, { disabled: true }); } catch {}
    try { await sub.unsubscribe(); } catch {}
  }
  return "off";
}

// ---- Off at logout, back on at that person's next login (owner, 22 Dec) ---------
// Shared computers: after a logout nobody should see the last student's order
// alerts. The browser keeps its "Allow", so nobody is asked twice. Which
// subscription to restore is remembered per account on this device; its row,
// readable only by its owner, holds the chosen categories and proves that this
// account was the one that had alerts on here.
const BACK_KEY = "ss.pushBack.v1.";

async function localSub() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration();   // .ready never settles without a worker
  return reg ? reg.pushManager.getSubscription() : null;
}
async function ownRow(client, endpoint) {
  const { data } = await client.from("push_subscriptions").select("categories,disabled").eq("endpoint", endpoint).maybeSingle();
  return data || null;
}

/** At logout: stop push in this browser. `remember`: restore it at `userId`'s next login. */
export async function pausePush(userId, { remember = true } = {}) {
  try {
    const sub = await localSub();
    if (!sub) return;
    if (remember && userId) { try { localStorage.setItem(BACK_KEY + userId, sub.endpoint); } catch {} }
    const tellServer = (async () => {
      const client = await sbSignedIn();
      // Someone else's leftover subscription: saving would move it to this account.
      if (client && await ownRow(client, sub.endpoint)) await save(sub, { disabled: true });
    })().catch(() => {});
    await Promise.race([tellServer, new Promise((r) => setTimeout(r, 1500))]);
    await sub.unsubscribe();
  } catch (e) { console.warn("[push] off at logout failed:", e?.message || e); }
}

/** "Log out everywhere": stop push on this account's other devices too. */
export async function pausePushEverywhere() {
  try {
    const client = await sbSignedIn();
    if (!client) return;
    const { data } = await client.from("push_subscriptions").select("endpoint,p256dh,auth,user_agent").eq("disabled", false);
    await Promise.all((data || []).map((r) => client.rpc("save_push_subscription", {
      p_endpoint: r.endpoint, p_p256dh: r.p256dh, p_auth: r.auth, p_categories: null, p_user_agent: r.user_agent, p_disabled: true,
    })));
  } catch (e) { console.warn("[push] off everywhere failed:", e?.message || e); }
}

let _resuming = false;
/** At login: put push back if this account had it on in this browser. */
export async function resumePush(userId) {
  if (!userId || _resuming || !pushSupported() || Notification.permission !== "granted") return;
  _resuming = true;
  try {
    let endpoint = null;
    try { endpoint = localStorage.getItem(BACK_KEY + userId); } catch {}
    let sub = await localSub();
    // Still subscribed here but switched off by "Log out everywhere" elsewhere.
    const known = endpoint || sub?.endpoint;
    if (!known) return;
    const client = await sbSignedIn();
    if (!client) return;
    const row = await ownRow(client, known);
    if (row && (endpoint || row.disabled)) {
      const reg = await navigator.serviceWorker.ready;
      if (!sub) sub = await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toKey(VAPID_PUBLIC_KEY) });
      await save(sub, { categories: row.categories });
    }
    try { localStorage.removeItem(BACK_KEY + userId); } catch {}
  } catch (e) {
    console.warn("[push] back on at login failed:", e?.message || e);   // tried again on the next page load
  } finally { _resuming = false; }
}

/** Categories this device receives (all when not subscribed yet). */
export async function pushCategories() {
  try {
    const reg = await navigator.serviceWorker.ready;
    const sub = await reg.pushManager.getSubscription();
    if (!sub) return CATEGORIES.map((c) => c.key);
    const client = await sb();
    const { data } = await client.from("push_subscriptions").select("categories").eq("endpoint", sub.endpoint).maybeSingle();
    return data?.categories || CATEGORIES.map((c) => c.key);
  } catch { return CATEGORIES.map((c) => c.key); }
}
export async function setPushCategories(categories) {
  const reg = await navigator.serviceWorker.ready;
  const sub = await reg.pushManager.getSubscription();
  if (sub) await save(sub, { categories });
}
