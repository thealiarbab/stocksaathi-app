// =============================================================================
// STATE — dual-mode reactive store.
//   Supabase mode: Postgres-backed. RLS enforces isolation. Cross-device.
//   Local mode:   per-user localStorage (legacy fallback).
//
// All pages read from getState() synchronously regardless of mode. In Supabase
// mode, js/db/sync.js populates this store from the DB on boot + auth change.
// Writes call DB RPCs first, then update local cache for snappy UI.
// All money is PAISE (integer).
// =============================================================================

import { currentUser } from "./auth/accounts.js";
import { dbApplyTrade, dbAddWatchlist, dbRemoveWatchlist, dbAddCoachMessage, ensureAuthedOrRedirect, handleSessionLost, loadAllFromDb } from "./db/sync.js";
import { sb } from "./db/supabase.js";
import { duringOrder, keepOrder, noteTold } from "./features/orderWay.js";
import { keyFromBefore, orderClear, followUp } from "./features/unclearOrders.js";
import { setCompactKeepsPaise } from "./money.js";

// The default an account starts with. One account can be given a different
// amount on the server (portfolios.starting_cash_paise); once the first sync
// lands, state.portfolio.startingCashPaise is that account's own figure and
// every page reads it from there.
const STARTING_CASH_PAISE = 1_00_00_000;
const VERSION = 3;

const DEFAULT_STATE = () => ({
  version: VERSION,
  portfolio: { cashPaise: STARTING_CASH_PAISE, startingCashPaise: STARTING_CASH_PAISE },
  holdings: {},
  transactions: [],
  dividends: [],          // data/dividends.js
  coachMessages: [],
  watchlist: [],
  badges: [],
  // v275: portfolio-value snapshots, {ts, valuePaise}[], ascending by ts.
  // Populated from public.portfolio_history by sync.js:loadAllFromDb.
  portfolioHistory: [],
  profile: {
    riskProfile: null, school: null, classCode: null, age: null,
    heardFrom: null,
    onboarded: false,
  },
  demo: { crashReplayCompleted: [], firstTradeDone: false },
});

const GLOBAL_SETTINGS_KEY = "ss.settings.v1";
const GLOBAL_SETTINGS_DEFAULTS = {
  // U4: until someone picks Light or Dark (themeChosen), the theme follows
  // the phone / computer setting. Every stored settings object already says
  // theme: "light" (the old default), so that value alone cannot mean a choice.
  theme: "light",
  themeChosen: false,
  hinglish: false,
  coachPanelOpen: false,  // Closed by default; user opens via FAB. Prevents
                          // mobile overlay from blocking signup/CTAs.
  finnhubKey: "",
  emailjs: { serviceId: "", templateId: "", publicKey: "" },
};

function keyFor(userId) { return `ss.userstate.${userId}`; }

function readUserState(userId) {
  try {
    const raw = localStorage.getItem(keyFor(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    // After a logout only `demo` is left here (auth/deviceData.js).
    return migrateUserState({ ...DEFAULT_STATE(), ...parsed });
  } catch { return null; }
}

// One-time client-side migrations applied to whatever shape the user's
// localStorage held when the page last persisted. Runs on every read but
// must be idempotent — produces the same output if called twice. Wired
// into readUserState in the next commit.
function migrateUserState(st) {
  if (!st || typeof st !== "object") return st;
  // Migration: purge gibberish STOCK_INTRO coach messages persisted from
  // pre-Hotfix15 runs of the page. Pattern: the orchestrator pre-fix
  // discarded the merged event.instrument and looked up the universe row
  // afresh — which had inst.pe=null (Landing F stripped hand-typed PE
  // values), producing the literal text "P/E is —, which means investors
  // are paying ₹— for every ₹1 of annual earnings." for every stock.
  // Plus a sister symptom: "{NAME} is a Other company." from stocks that
  // were classified before sector taxonomy expanded. Both messages stick
  // forever once persisted because the existing-symbol guard at
  // stockDetail.js:269 prevents a fresh STOCK_INTRO from re-firing.
  if (Array.isArray(st.coachMessages) && st.coachMessages.length) {
    const before = st.coachMessages.length;
    st.coachMessages = st.coachMessages.filter(m => {
      if (m?.eventType !== "STOCK_INTRO") return true;
      // The payload field is `reflection`. This filter previously read
      // `payload.body` / `body` / `text`, none of which exist on a coach
      // message, so it matched nothing and the migration was a no-op —
      // the broken messages it was written to purge were still on screen.
      const body = String(
        m?.payload?.reflection || m?.payload?.body || m?.body || m?.text || ""
      );
      if (/P\/E is\s+[—-]/.test(body)) return false;
      if (/₹—/.test(body)) return false;
      if (/is a (?:Other|Unknown|undefined|null) company/.test(body)) return false;
      // Fund/ETF rows that went through the equity copy.
      if (/\b(?:ETF|Fund|FOF|IDCW|Index Fund)\b.*\bcompany\b/i.test(body)) return false;
      return true;
    });
    if (st.coachMessages.length < before) {
      console.info(`[state migration] purged ${before - st.coachMessages.length} stale STOCK_INTRO message(s)`);
    }
  }
  return st;
}
function writeUserState(userId, st) {
  const stamped = { ...st, _persistedAt: Date.now() };
  try {
    localStorage.setItem(keyFor(userId), JSON.stringify(stamped));
  } catch (e) {
    // Quota handling: large coach histories can blow the 5 MB cap. Trim the
    // heaviest arrays (coachMessages + transactions) and retry
    // once — losing old chat history is better than losing new trades.
    const isQuota = e && (e.name === "QuotaExceededError"
                          || (e.code && (e.code === 22 || e.code === 1014)));
    if (!isQuota) { console.warn("state persist failed:", e); return; }
    try {
      const trimmed = {
        ...stamped,
        coachMessages: (stamped.coachMessages || []).slice(-50),
        transactions: (stamped.transactions || []).slice(-500),
        portfolioHistory: (stamped.portfolioHistory || []).slice(-500),
      };
      localStorage.setItem(keyFor(userId), JSON.stringify(trimmed));
      console.warn("state trimmed after QuotaExceededError (coach history shrunk).");
    } catch (e2) {
      console.error("state persist failed even after trim:", e2);
    }
  }
}

function readSettings() {
  try {
    const raw = localStorage.getItem(GLOBAL_SETTINGS_KEY);
    if (!raw) return { ...GLOBAL_SETTINGS_DEFAULTS };
    const parsed = JSON.parse(raw);
    // A model API key typed into the old Settings box (removed April 2026)
    // may still sit here. Nothing reads it any more: wipe it from storage now
    // rather than leave a secret lying around.
    if (parsed && ("llmApiKey" in parsed || "anthropicKey" in parsed)) {
      delete parsed.llmApiKey;
      delete parsed.anthropicKey;
      try { localStorage.setItem(GLOBAL_SETTINGS_KEY, JSON.stringify(parsed)); } catch {}
    }
    return { ...GLOBAL_SETTINGS_DEFAULTS, ...parsed };
  } catch { return { ...GLOBAL_SETTINGS_DEFAULTS }; }
}
function writeSettings(s) { localStorage.setItem(GLOBAL_SETTINGS_KEY, JSON.stringify(s)); }

// --------------------------------------------------------------------------
const listeners = new Set();

let _userState = null;
let _activeUserId = null;
let _settings = readSettings();

// A Reality Mode account (started on a small amount) sees paise in the short
// amounts too (money.js). Kept in step wherever the loaded account changes.
function syncMoneyMode() {
  const pf = _userState?.portfolio;
  setCompactKeepsPaise(!!pf && (pf.realityMode === true || pf.revealPending === true));
}

function ensureUserLoaded() {
  const user = currentUser();
  if (!user) { _userState = null; _activeUserId = null; setCompactKeepsPaise(false); return null; }
  if (_activeUserId !== user.id) {
    _activeUserId = user.id;
    _userState = readUserState(user.id) || DEFAULT_STATE();
    syncMoneyMode();
  }
  return _userState;
}

ensureUserLoaded();

function merge(base, over) {
  const out = { ...base };
  for (const k of Object.keys(over || {})) {
    if (typeof base[k] === "object" && base[k] !== null && !Array.isArray(base[k])
        && typeof over[k] === "object" && over[k] !== null && !Array.isArray(over[k])) {
      out[k] = { ...base[k], ...over[k] };
    } else {
      out[k] = over[k];
    }
  }
  return out;
}

export function getState() {
  ensureUserLoaded();
  const user = currentUser();
  const us = _userState || DEFAULT_STATE();
  return {
    user: {
      id: user?.id || null,
      username: user?.username || null,
      displayName: user?.displayName || null,
      isAdmin: !!user?.isAdmin,
      email: user?.email || null,
      avatarColor: user?.avatarColor || "green",
      // null = the student emptied it. Only undefined (the profile is not read
      // yet) falls back to what this device kept.
      age: user?.age === undefined ? us.profile.age : user.age,
      school: user?.school === undefined ? us.profile.school : user.school,
      classCode: user?.classCode === undefined ? us.profile.classCode : user.classCode,
      riskProfile: user?.riskProfile ?? us.profile.riskProfile,
      heardFrom: user?.heardFrom ?? us.profile.heardFrom,
      // Hotfix41: was `user?.onboarded ?? us.profile.onboarded`. The `??`
      // operator only falls through on null/undefined â€” so if the auth
      // layer's cached user has onboarded=false (DB write hadn't yet
      // resolved), that false beat local state's `true` and the router
      // bounced the just-onboarded user back to /onboarding. Onboarding
      // is a one-way flag (no legitimate "un-onboard"), so a true from
      // EITHER source means the user is onboarded.
      onboarded: !!(user?.onboarded) || !!(us.profile.onboarded),
      createdAt: user?.createdAt || null,
      heardBackfillShownAt: user?.heardBackfillShownAt || null,
    },
    portfolio: us.portfolio,
    holdings: us.holdings,
    holdingsAt: us.holdingsAt,      // when they were read from the server
    transactions: us.transactions,
    dividends: us.dividends || [],
    coachMessages: us.coachMessages,
    watchlist: us.watchlist,
    badges: us.badges,
    // v275 BUGFIX: this projection is an allowlist, not a spread — any key
    // missing from BOTH this literal and applyFullPatch's literal below is
    // silently discarded. sync.js has been fetching portfolio_history and
    // calling setState({portfolioHistory}) since Hotfix66a, but neither list
    // named it, so the rows were written into a throwaway object and dropped
    // on the very next line. portfolio.js read `state.portfolioHistory` as
    // undefined for EVERY user, making hasRealHistory permanently false and
    // pinning the "Make your first trade to start charting" placeholder on
    // screen even for users with 50 snapshots in the table.
    portfolioHistory: us.portfolioHistory || [],
    demo: us.demo,
    settings: _settings,
    isAuthed: !!user,
  };
}

/**
 * Is this the student's own account, or still the default every state starts
 * from (₹1,00,000, nothing held)? Only the server's row carries realityMode
 * (db/sync.js), and it is saved on the device with the rest.
 */
export const accountKnown = (s) => typeof s.portfolio?.realityMode === "boolean"
  || Object.keys(s.holdings || {}).length > 0 || (s.transactions || []).length > 0;

export function subscribe(fn) { listeners.add(fn); return () => listeners.delete(fn); }
function emit(prev) { for (const fn of listeners) fn(getState(), prev); }

// --------------------------------------------------------------------------
export function setState(patch) {
  const prev = getState();
  if (typeof patch === "function") {
    const full = patch(prev);
    applyFullPatch(full, prev);
  } else {
    applyFullPatch(merge(prev, patch), prev);
  }
}

function applyFullPatch(full, prev) {
  if (full.settings) {
    _settings = { ...GLOBAL_SETTINGS_DEFAULTS, ..._settings, ...full.settings };
    writeSettings(_settings);
  }
  if (_activeUserId && _userState) {
    _userState = {
      version: VERSION,
      portfolio: full.portfolio ?? _userState.portfolio,
      holdings: full.holdings ?? _userState.holdings,
      holdingsAt: full.holdingsAt ?? _userState.holdingsAt,
      transactions: full.transactions ?? _userState.transactions,
      dividends: full.dividends ?? _userState.dividends ?? [],
      coachMessages: full.coachMessages ?? _userState.coachMessages,
      watchlist: full.watchlist ?? _userState.watchlist,
      badges: full.badges ?? _userState.badges,
      portfolioHistory: full.portfolioHistory ?? _userState.portfolioHistory ?? [],
      profile: {
        riskProfile: full.user?.riskProfile ?? _userState.profile.riskProfile,
        school: full.user?.school === undefined ? _userState.profile.school : full.user.school,
        classCode: full.user?.classCode === undefined ? _userState.profile.classCode : full.user.classCode,
        age: full.user?.age === undefined ? _userState.profile.age : full.user.age,
        heardFrom: full.user?.heardFrom ?? _userState.profile.heardFrom,
        onboarded: full.user?.onboarded ?? _userState.profile.onboarded,
      },
      demo: full.demo ?? _userState.demo,
    };
    writeUserState(_activeUserId, _userState);
    syncMoneyMode();
  }
  emit(prev);
}

/** "light" | "dark": the picked theme, or the system's until one is picked (U4). */
export function resolvedTheme(settings = _settings) {
  if (settings?.themeChosen && (settings.theme === "light" || settings.theme === "dark")) return settings.theme;
  try { return window.matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light"; }
  catch { return "light"; }
}

export function setSetting(key, value) {
  const prev = getState();
  _settings = { ..._settings, [key]: value };
  writeSettings(_settings);
  emit(prev);
}
export function setSettings(patch) {
  const prev = getState();
  _settings = { ..._settings, ...patch };
  writeSettings(_settings);
  emit(prev);
}

export function switchUser() {
  _activeUserId = null;
  _userState = null;
  ensureUserLoaded();
  emit(getState());
}

// ---- profile mutations (DB-backed via auth/accounts.js:updateProfile) ----
import { updateProfile, patchCachedUser } from "./auth/accounts.js";

export function completeOnboarding({ age, school, classCode, riskProfile }) {
  // Update local state IMMEDIATELY so any route that checks `onboarded`
  // (e.g. the portfolio route guard) sees true right away — otherwise a
  // slow Supabase write can make navigate("/portfolio") bounce back to
  // /onboarding (which resets step → 0 and the user sees "step 1" again).
  setState(s => ({
    ...s,
    user: { ...s.user, age, school, classCode, riskProfile, onboarded: true },
  }));
  // Hotfix41: ALSO patch the auth-layer's _cachedUser. Without this,
  // getState() at line ~180 does `user?.onboarded ?? us.profile.onboarded`
  // — and `??` returns the auth layer's stale `false` over the local
  // truth. Router then bounces to /onboarding even though local state
  // says onboarded=true. The setter mutates _cachedUser in place so the
  // very next currentUser() returns onboarded=true.
  patchCachedUser({ age, school, classCode, riskProfile, onboarded: true });
  // Fire the DB write in the background. Errors get logged but never block
  // the UI. On next login the server row is fetched fresh, so a transient
  // failure here just means the write retries naturally next session.
  updateProfile({ age, school, classCode, riskProfile, onboarded: true })
    .catch(e => console.warn("onboarding profile update failed:", e));
}

export function recordCoachMessage(msg) {
  const enriched = { ...msg, id: msg.id || genId(), ts: msg.ts || Date.now() };
  setState(s => ({ ...s, coachMessages: [...s.coachMessages, enriched] }));
  // Fire-and-forget DB write
  dbAddCoachMessage(enriched).catch(() => {});
}

const showWatch = (symbol, on) => setState(s => ({ ...s, watchlist: on
  ? (s.watchlist.includes(symbol) ? s.watchlist : [...s.watchlist, symbol])
  : s.watchlist.filter(x => x !== symbol) }));

// The star changes at once. Once the server has answered every tap on it and
// did not take the last one, the star goes back to what the server has, and a
// line says so. Nothing happens if the student signed out in between.
const _watchTaps = new Map();   // symbol -> taps the server has not answered yet
async function setWatch(symbol, on, write) {
  const had = getState().watchlist.includes(symbol);
  let w = _watchTaps.get(symbol);
  if (!w || w.uid !== _activeUserId) {
    w = { uid: _activeUserId, saved: had, tap: 0, open: 0, lost: false };
    _watchTaps.set(symbol, w);
  }
  const tap = ++w.tap;
  w.open++;
  showWatch(symbol, on);
  let ok = true;
  try { await write(symbol); }
  catch (e) { ok = false; console.warn("[watchlist] not saved:", e?.message || e); }
  if (ok) w.saved = on;
  if (tap === w.tap) w.lost = !ok;
  if (--w.open) return;
  if (_watchTaps.get(symbol) === w) _watchTaps.delete(symbol);
  if (!w.lost || w.uid !== _activeUserId || getState().watchlist.includes(symbol) === w.saved) return;
  showWatch(symbol, w.saved);
  const { toast } = await import("./components/toast.js");
  toast({ kind: "error", message: "Your watchlist was not saved. Try again." });
}
export function addToWatchlist(symbol) { setWatch(symbol, true, dbAddWatchlist); }
export function removeFromWatchlist(symbol) { setWatch(symbol, false, dbRemoveWatchlist); }

export function genId() {
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
}

// ---- Trades — DB-backed if available, else local --------------------------
export async function applyTrade({ symbol, side, qty, pricePaise, biasFlags = [], idempotencyKey }) {
  const valuePaise = Math.round(qty * pricePaise);
  const s = getState();
  if (!s.isAuthed) throw new Error("Please log in to trade.");

  // Idempotency: check local cache
  if (idempotencyKey) {
    const existing = s.transactions.find(t => t.idempotencyKey === idempotencyKey);
    if (existing) return existing;
  }

  const client = await sb();
  if (client) {
    // ---- Supabase mode: the DB is the ledger, full stop. ------------------
    // This block always returns or throws; it never falls through to the
    // local path below. Previously an auth-shaped RPC failure was swallowed
    // and the trade was written to local state only — the user saw a filled
    // trade, the DB had no row, and the next loadAllFromDb() erased it. That
    // is the real origin of the "my data disappeared after a deploy"
    // reports. An offline-trading affordance is not worth a ledger that
    // disagrees with the server.
    // No real session but isAuthed said otherwise — the ghost-session bug
    // described in db/sync.js. Clear the phantom cache and send them to
    // /login rather than booking a trade nobody will honour.
    await ensureAuthedOrRedirect(client);

    // The same order may have gone out before without an answer: then it goes
    // with the key of that one, and the server cannot book it twice.
    const uid = s.user.id, what = String(qty);
    const before = await keyFromBefore({ uid, kind: "trade", symbol, side, what });
    const key = before || idempotencyKey || genId();
    const inList = () => getState().transactions.find((t) => t.idempotencyKey === key);
    const there = inList();
    if (there) { orderClear(key); return { ...there, earlier: true }; }
    keepOrder({ uid, key, kind: "trade", symbol, side, what, text: `${Number(qty).toLocaleString("en-IN", { maximumFractionDigits: 4 })} ${symbol}` });
    try {
      return await duringOrder(async () => {
        const res = await dbApplyTrade({ symbol, side, qty, pricePaise, idempotencyKey: key, biasFlags });
        orderClear(key);
        const earlier = !!before && !!res?.idempotent;
        // The account was read meanwhile and has it: adding it would count it twice.
        const read = inList();
        if (read) return { ...read, earlier };
        // apply_trade always books its own quote_cache price; pricePaise is only
        // what the screen showed. Record what was actually booked so cash,
        // average cost, the toast and the coach all match the ledger.
        const bookedPaise = Number(res?.price_paise) > 0 ? Number(res.price_paise) : pricePaise;
        const txn = makeLocalTxn({
          symbol, side, qty, pricePaise: bookedPaise,
          valuePaise: Math.round(qty * bookedPaise), biasFlags, idempotencyKey: key,
        });
        applyLocalTradeEffect(txn);
        return { ...txn, earlier, priceAdjusted: !earlier && bookedPaise !== pricePaise, shownPaise: pricePaise };
      });
    } catch (e) {
      const msg = String(e?.message || "");
      if (msg === "trade_timeout") {
        // Do not invite a second order: the first one has often been booked.
        followUp(key, uid, () => _activeUserId === uid);
        throw new Error("Your connection is very slow, so we couldn't confirm this trade yet. It may have gone through, so don't place it again. We keep checking and tell you here.");
      }
      // A clear no. An earlier copy without an answer could still arrive: then
      // the key stays, for the same order only.
      if (before || e?.sentBefore) noteTold(key); else orderClear(key);
      // Only dbApplyTrade's own sentence for a sign-in that is gone. "auth" or
      // "permission" inside a refusal used to log the student out and hide the
      // reason.
      if (/^Your session expired/.test(msg)) await handleSessionLost();
      // Real business errors (insufficient cash / holding) bubble up as-is.
      throw e;
    } finally {
      // Clear or not: the server has the last word on cash and holdings.
      loadAllFromDb({ afterOrder: true }).catch(() => {});
    }
  }

  // ---- Local mode only (no Supabase configured at all) -------------------
  // Reached only when sb() returned null, i.e. the legacy localStorage mode
  // documented at the top of this file. Never reached in Supabase mode.
  if (side === "BUY") {
    if (valuePaise > s.portfolio.cashPaise) {
      throw new Error(`Insufficient cash. Need ₹${(valuePaise / 100).toLocaleString("en-IN")}, have ₹${(s.portfolio.cashPaise / 100).toLocaleString("en-IN")}.`);
    }
  } else {
    const h = s.holdings[symbol];
    if (!h || h.qty < qty - 1e-9) {
      throw new Error(`Insufficient quantity to sell. You hold ${h?.qty || 0}.`);
    }
  }
  const txn = makeLocalTxn({ symbol, side, qty, pricePaise, valuePaise, biasFlags, idempotencyKey });
  applyLocalTradeEffect(txn);
  return txn;
}

function makeLocalTxn({ symbol, side, qty, pricePaise, valuePaise, biasFlags, idempotencyKey }) {
  return {
    id: genId(),
    idempotencyKey: idempotencyKey || genId(),
    ts: Date.now(),
    symbol, side, qty, pricePaise, valuePaise, biasFlags,
  };
}

function applyLocalTradeEffect(txn) {
  setState(state => {
    const { symbol, side, qty, pricePaise, valuePaise } = txn;
    const cur = heldToday(state, symbol), updatedAt = +serverNow();
    // Sold, and this page does not have the shares (another tab bought them):
    // nothing to work out here, the account is read right after.
    if (side === "SELL" && !(cur?.qty >= qty - 1e-9)) return state;
    let nextHoldings;
    if (side === "BUY") {
      const newQty = (cur?.qty || 0) + qty;
      // Rounded to whole paise after every buy, as apply_trade does
      // (2026-10-13b_order_safety.sql), so the page and the server agree.
      const prevQty = cur?.qty || 0;
      const avgCostPaise = newQty > 0
        ? Math.round(((cur?.avgCostPaise || 0) * prevQty + qty * pricePaise) / newQty)
        : pricePaise;
      nextHoldings = {
        ...state.holdings,
        [symbol]: {
          qty: newQty,
          avgCostPaise,
          firstBoughtAt: cur?.firstBoughtAt || Date.now(),
          updatedAt,
        },
      };
    } else {
      const remainingQty = cur.qty - qty;
      if (remainingQty <= 1e-9) {
        const { [symbol]: _, ...rest } = state.holdings;
        nextHoldings = rest;
      } else {
        // Keep avgCostPaise on partial sells — cost basis per
        // share is unchanged by selling any amount.
        nextHoldings = { ...state.holdings, [symbol]: { ...cur, qty: remainingQty, updatedAt } };
      }
    }
    const cashDelta = side === "BUY" ? -valuePaise : +valuePaise;
    return {
      ...state,
      portfolio: { ...state.portfolio, cashPaise: state.portfolio.cashPaise + cashDelta },
      holdings: nextHoldings,
      transactions: [...state.transactions, txn],
      demo: { ...state.demo, firstTradeDone: true },
    };
  });
}

// --- Derived selectors ----------------------------------------------------
import { getPriceAt } from "./data/prices.js";
// Hotfix57a: live /api/live-quote prices come from the marketData cache
// (Tier-2 rows leave inst.price=null; the real price arrives there).
import { getCachedQuotes } from "./data/marketData.js";
import { computeTradeStats, returnSummary } from "./data/tradeStats.js";
import { paidPaise } from "./data/dividends.js";
import { pickPricePaise, valueHoldings, accountValuePaise } from "./data/valuation.js";
import { fitting, heldToday, priceOnWay } from "./data/splitDay.js";
import { serverNow } from "./data/serverTime.js";

// A fund's published NAV (from the fund list), else null. Never the chart walk:
// getPriceAt returns null for a fund whose NAV has not loaded.
function _navPaise(sym) {
  if (!String(sym).startsWith("MF_")) return null;
  const px = getPriceAt(sym, 0);
  return Number.isFinite(px) && px > 0 ? px : null;
}

// The price a holding is valued at, for every total in the app: the newest
// real quote the app has (stale, hours old or an end-of-day row: all real),
// else a fund's NAV, else null. The rule itself is pickPricePaise in
// data/valuation.js, which the portfolio page uses too, so the nav, the
// drawer, the coach and the report card cannot drift from the page again.
// Never the seeded walk, so anything that JUDGES a user (coach bias
// detectors, report card) can't be fed an invented number (D3).
// On the morning of a split it is in the size of the shares this page has (splitDay.js).
export function getRealPricePaise(sym) {
  return pickPricePaise(fitting(getState(), sym, [getCachedQuotes([sym])[sym]]), _navPaise(sym));
}
/** Held shares that split and have no close known in either size. While there is
 *  one, a total would be wrong: the pages say "Price on its way" instead. */
export function pricesOnWay(state = getState()) {
  return Object.keys(state.holdings || {}).filter((sym) => priceOnWay(state, sym, [getCachedQuotes([sym])[sym]]));
}
const _bestKnownPxPaise = getRealPricePaise;

/** Holdings at real prices; a holding with no real price at all counts at cost. */
export function getHoldingsValue(state = getState()) {
  return valueHoldings(state.holdings, _bestKnownPxPaise).valuePaise;
}
/**
 * Total portfolio value: free cash + holdings + cash reserved against
 * pending BUY orders.
 *
 * That third term matters. place_limit_order deducts the reservation from
 * `cash_paise` the moment an order is queued, but the shares do not exist
 * yet — so without counting it the money is in NEITHER bucket and simply
 * vanishes from the total. Queueing a ₹6,287 AMO on a ₹1,00,019 portfolio
 * rendered as "₹93,732 · -6.27% since start", which tells a teenager they
 * lost 6% for placing an order. They lost nothing; the money is earmarked.
 *
 * Defaults to 0, so this is a no-op for anyone with no pending orders.
 */
export function getReservedCashPaise(state = getState()) {
  const v = state?.portfolio?.reservedCashPaise;
  return Number.isFinite(v) ? v : 0;
}

export function getPortfolioValue(state = getState()) {
  return accountValuePaise({
    cashPaise: state.portfolio.cashPaise,
    holdingsPaise: getHoldingsValue(state),
    reservedPaise: getReservedCashPaise(state),
  });
}

/**
 * Record how much cash is currently earmarked by pending BUY orders.
 * Called by whoever has just loaded the pending-order list.
 */
export function setReservedCashPaise(paise) {
  const n = Number.isFinite(paise) ? Math.max(0, Math.round(paise)) : 0;
  const st = getState();
  if (getReservedCashPaise(st) === n) return;   // no-op, don't churn subscribers
  setState({ portfolio: { ...st.portfolio, reservedCashPaise: n } });
}
/**
 * Profit since the start (booked + on paper + dividends) and the return on the money put
 * in. See returnSummary in data/tradeStats.js: cash that arrived outside a
 * trade is capital, not profit.
 */
export function getReturnSummary(state = getState()) {
  return returnSummary({
    cashPaise: state.portfolio.cashPaise,
    reservedPaise: getReservedCashPaise(state),
    startingCashPaise: state.portfolio.startingCashPaise,
    stats: computeTradeStats(state.transactions || []),
    paperPaise: valueHoldings(state.holdings, _bestKnownPxPaise).paperPaise,
    dividendPaise: paidPaise(state.dividends),
  });
}
export function getPortfolioReturnPct(state = getState()) {
  return getReturnSummary(state).pct;
}
export function getHoldingPLPaise(symbol, state = getState()) {
  const h = state.holdings[symbol];
  if (!h) return 0;
  const curPx = _bestKnownPxPaise(symbol);
  // Guard against NaN/undefined from Tier-2 stubs with no price source —
  // otherwise this would propagate NaN into portfolio totals via callers.
  if (!Number.isFinite(curPx)) return 0;
  return Math.round((curPx - h.avgCostPaise) * h.qty);
}
export function getHoldingPLPct(symbol, state = getState()) {
  const h = state.holdings[symbol];
  if (!h) return 0;
  const curPx = _bestKnownPxPaise(symbol);
  // Guard against (a) missing current price, (b) zero avg cost (free grants).
  // Capping at +999% / -100% keeps UI sort stable; pure Infinity was
  // breaking sorts and rendering "Infinity%".
  if (!curPx) return 0;
  const avg = h.avgCostPaise || 0;
  if (avg <= 0) return curPx > 0 ? 9.99 : 0;
  const pct = (curPx - avg) / avg;
  if (!Number.isFinite(pct)) return 0;
  return Math.max(-1, Math.min(9.99, pct));
}

// Multi-tab safety: only adopt another tab's state if it was persisted LATER
// than ours. Prevents Tab A clobbering Tab B's in-flight trade after a rapid
// A→B→A ping-pong. Ties favour the incoming value (slight bias toward the
// most-recently active tab).
window.addEventListener("storage", (e) => {
  if (!e.key) return;
  if (e.key === GLOBAL_SETTINGS_KEY) {
    _settings = readSettings();
    emit(getState());
    return;
  }
  if (_activeUserId && e.key === keyFor(_activeUserId)) {
    const incoming = readUserState(_activeUserId);
    if (!incoming) return;
    const ourTs = _userState?._persistedAt || 0;
    const theirTs = incoming._persistedAt || 0;
    if (theirTs < ourTs - 50) return; // we're newer, ignore
    _userState = incoming;
    emit(getState());
  }
});
