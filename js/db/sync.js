// =============================================================================
// SYNC — mirrors local state to Supabase in real time (when enabled).
// If Supabase is enabled at boot, this hooks into state changes + runs an
// initial load from DB so the portfolio, holdings, transactions and
// watchlist all come from the server.
// =============================================================================

import { sb, signInState, notDone, NO_ANSWER, hasServer } from "./supabase.js";
import { serverNow } from "../data/serverTime.js";
import { withExactFundAverages } from "../data/tradeStats.js";
import { fromRow } from "../data/dividends.js";
import { getState, setState, subscribe as subscribeState } from "../state.js";
import { refreshCurrentUser, currentUser } from "../auth/accounts.js";
import { go } from "../navigation.js";
import { byTurn, repairTurnOrder } from "../features/chatOrder.js";
import { allMessages } from "../features/chatBranches.js";
import { deletedHere, untoldDeleted } from "../features/chatSessions.js";
import { normalizeLookupProvenance } from "../coach/lookupProvenance.js";
import { rememberWanted } from "../features/wantedPage.js";
import { ordersOnWay, orderChanges, onOrdersDone } from "../features/orderWay.js";
import { noAnswer, saysNothing } from "../features/orderCall.js";
import { followKept } from "../features/unclearOrders.js";

let _booted = false;
let _syncing = null;    // the load that is running
let _again = false;     // an order was placed meanwhile: read once more
let _from = -1;         // orderChanges() when it began
let _missed = false;    // a reading met an order on its way, so its cash and holdings were not used
onOrdersDone(() => { if (_missed) loadAllFromDb({ afterOrder: true }).catch(() => {}); });

// 5-second race around any supabase-js auth call. The internal GoTrue
// `_acquireLock` mutex can deadlock in supabase-js 2.45.4 when
// autoRefreshToken collides with a stale refresh token. Pre-v137, a
// stuck auth call here would hang `loadAllFromDb` forever — portfolio
// state never got populated, UI stuck at DEFAULT_STATE (₹1L cash, no
// coach messages, no holdings) until a hard refresh let supabase-js
// re-initialize. That manifested as "my data disappeared after a
// deploy" — it wasn't actually wiped server-side, just the local
// hydrate was hung. Bounded race lets us fail fast and bail gracefully.
async function authWithTimeout(fn, name, ms = 5000) {
  const p = fn();
  const t = new Promise((_, rej) =>
    setTimeout(() => rej(new Error(`auth_timeout:${name}`)), ms));
  return Promise.race([p, t]);
}

// Alerts were turned off here at this account's last logout: turn them back on.
// Once per account per page load.
let _pushBackFor = null;
function pushBack(uid) {
  if (_pushBackFor === uid) return;
  _pushBackFor = uid;
  import("../features/notifications.js").then((m) => m.resumePush(uid)).catch(() => {});
}
// Signed in and the account was asked for: alerts back on, and orders an earlier
// page got no answer for are looked up.
function signedIn(uid) {
  pushBack(uid);
  followKept(uid, () => currentUser()?.id === uid);
}

// Opened as signed in, and the server has not said yes or no to it so far.
let unconfirmed = !!currentUser();

export async function bootSync() {
  if (_booted) return;
  _booted = true;
  const client = await sb();
  if (!client) {         // local mode: nothing to do. Or its code did not load: try again
    if (hasServer()) { _booted = false; noteRead(false); }
    return;
  }

  // Refresh user profile cache on auth changes.
  //
  // 2026-05-05 fix: SIGNED_OUT used to do nothing here (comment said
  // "state will be cleared by the UI"). But cross-tab logouts left
  // sibling tabs visually stuck on the logged-in nav because no UI
  // re-render was triggered. Same problem if a session expires: GoTrue
  // fires SIGNED_OUT but the nav doesn't update.
  //
  // Now: on SIGNED_OUT, explicitly call switchUser() — which fires
  // emit() on all subscribers, so the nav (and every other subscribed
  // component) re-renders with isAuthed=false.
  //
  // THE CALLBACK MUST NOT AWAIT ANY SUPABASE CALL. supabase-js runs it while
  // holding its auth lock and waits for it before releasing (TOKEN_REFRESHED
  // from the refresh tick, SIGNED_IN from _recoverAndRefresh every time the
  // tab becomes visible again). This used to `await refreshCurrentUser()`
  // (getUser, which needs that same lock) and then `await loadAllFromDb()`:
  // the call queued behind the operation that was waiting for it, and every
  // later request in the tab queued behind both. On 19 Oct an admin came back
  // to the tab and NOTHING reached Supabase again (no order, not even
  // telemetry): "The server didn't answer in time". Supabase's docs say the
  // same: defer the work with setTimeout. So the callback only schedules.
  const authChanged = (event, session) => {
    setTimeout(async () => {
      try {
        const wasSignedIn = !!currentUser() || unconfirmed;      // unconfirmed: a no that came after the 5 s below
        await refreshCurrentUser();
        if (session?.user) {
          unconfirmed = false;
          await loadAllFromDb();
          signedIn(session.user.id);
        } else if (event === "SIGNED_OUT") {
          // Signed out in another tab, or the session expired: clear up here
          // too. Not for a visitor (sign-up also sends SIGNED_OUT), and not if
          // someone has signed in again since.
          let session = null;
          try { session = localStorage.getItem("ss.sb.session.v1"); } catch {}
          if (wasSignedIn && !session) (await import("../auth/deviceData.js")).clearDeviceData();
          const { switchUser } = await import("../state.js");
          switchUser();
          _pushBackFor = null;
          if (!session) unconfirmed = false;
          if (wasSignedIn && !session) window.dispatchEvent(new Event("ss:signed-out"));     // router.js: to the login page
        }
      } catch (e) { console.warn("[sync] auth change handling failed:", e?.message || e); }
    }, 0);
  };
  client.auth.onAuthStateChange(authChanged);
  // Signed out in another tab without internet: the library tells nobody then,
  // and only the stored sign-in is gone. This tab clears itself all the same.
  window.addEventListener("storage", (e) => {
    if (e.key === "ss.sb.session.v1" && e.newValue === null) authChanged("SIGNED_OUT", null);
  });

  // Initial boot — if already logged in, load everything. Bounded
  // 5-s timeout on getSession so a stuck GoTrue lock doesn't block
  // the entire app boot. If it times out, the onAuthStateChange
  // handler above will pick up any real session on the next refresh.
  try {
    const { data: sessData } = await authWithTimeout(() => client.auth.getSession(), "boot_getSession");
    if (sessData?.session?.user) {
      unconfirmed = false;
      await refreshCurrentUser();
      await loadAllFromDb();
      signedIn(sessData.session.user.id);
    } else if (unconfirmed) {
      // The page opened as signed in, and the server has refused that login
      // since (auth-js then deletes it). Without internet it is still stored.
      let kept = null;
      try { kept = localStorage.getItem("ss.sb.session.v1"); } catch {}
      if (!kept) {
        unconfirmed = false;
        (await import("../auth/deviceData.js")).clearDeviceData();
        (await import("../state.js")).switchUser();
        window.dispatchEvent(new Event("ss:signed-out"));     // router.js: to the login page
      } else noteRead(false);
    }
  } catch (e) {
    console.warn("[sync] bootSync getSession failed:", e?.message || e);
    noteRead(false);
  }
}

// A reading that failed is tried again after some seconds, and at once when the
// internet is back. Until one works, Portfolio says from when its numbers are.
let _readOk = true, _goodAt = 0, _tries = 0, _retry = 0;
/** null, or { at } while the last reading failed: at = when the numbers on screen were read, if known. */
export const accountOld = () => _readOk ? null : { at: getState().holdingsAt || null };
function noteRead(ok) {
  const was = _readOk;
  _readOk = ok || !currentUser();
  clearTimeout(_retry);
  if (ok) _goodAt = Date.now();
  if (_readOk) _tries = 0;
  else {
    const again = () => {
      if (document.visibilityState !== "visible") { _retry = setTimeout(again, 30_000); return; }   // coming back reads it anyway
      readAgain();
    };
    _retry = setTimeout(again, [5_000, 10_000, 20_000, 40_000][_tries++] ?? 60_000);
  }
  if (was !== _readOk) { try { window.dispatchEvent(new Event("ss:account-read")); } catch {} }
}
if (typeof window !== "undefined") window.addEventListener?.("online", () => {
  // Also after a good reading: the live line for filled orders was down.
  if (currentUser() && (!_readOk || Date.now() - _goodAt > 60_000)) readAgain();
});
const readAgain = () => (_booted ? loadAllFromDb() : bootSync()).catch(() => {});

/**
 * Pull portfolio / holdings / transactions / watchlist
 * from the DB into local state. Called on auth + periodically.
 */
export function loadAllFromDb({ fresh = false, afterOrder = false } = {}) {
  // One load at a time: whoever asks meanwhile waits for the running one. After
  // an order (fresh) that one may have read too early, so another follows it.
  // afterOrder: for an order of this page, which knows whether it was too early.
  if (_syncing) { if (fresh || (afterOrder && _from !== orderChanges())) _again = true; return _syncing; }
  _syncing = (async () => {
    do {
      _again = false;
      let ok = false;
      try { ok = (await loadOnce()) !== false; } finally { noteRead(ok); }
    } while (_again);
  })().finally(() => { _syncing = null; });
  return _syncing;
}

async function loadOnce() {
    const client = await sb();
    if (!client) return !hasServer();
    // Prefer the synchronous currentUser() cache — no auth call, no
    // lock acquisition. Only fall back to client.auth.getUser() (with
    // a 5-s timeout) if the cache is genuinely empty. This is the
    // single biggest source of "my data vanished on deploy" bug: a
    // stuck getUser call in v135 left loadAllFromDb hung forever,
    // so setState at line 121 never ran and the UI sat on
    // DEFAULT_STATE (₹1L cash, no coach messages). The cache is
    // populated by refreshCurrentUser(), which bootSync + the
    // onAuthStateChange handler both call.
    let uid = currentUser()?.id || null;
    const known = !!uid;
    if (!uid) {
      try {
        const { data: userData } = await authWithTimeout(
          () => client.auth.getUser(), "loadAllFromDb_getUser"
        );
        uid = userData?.user?.id || null;
      } catch (e) {
        console.warn("[sync] loadAllFromDb getUser failed:", e?.message || e);
        // CRITICAL: return WITHOUT calling setState. Bail gracefully
        // so the existing populated state (from a previous successful
        // load, persisted in localStorage) stays intact. Users don't
        // see ₹1L defaults just because auth is temporarily stuck.
        return false;
      }
    }
    if (!uid) return false;

    const readAt = +serverNow();      // before the reading: a split in between counts as not seen (data/splitDay.js)
    const began = Date.now(), onWay = ordersOnWay();
    _from = orderChanges();
    const [pf, holdings, txns, wl, msgs, hist, held, divs] = await Promise.all([
      client.from("portfolios").select("*").eq("user_id", uid).maybeSingle(),
      client.from("holdings").select("*").eq("user_id", uid),
      fetchAllTransactions(client, uid),
      client.from("watchlist").select("symbol").eq("user_id", uid),
      client.from("coach_messages").select("*").eq("user_id", uid).order("created_at", { ascending: false }).limit(500),
      // Hotfix66a: portfolio_history fetch — was missing entirely. Fixes
      // the "Chart will start drawing soon" placeholder that showed
      // forever even after dozens of trades. The DB table is populated
      // by trg_transaction_portfolio_snapshot (every trade) + the nightly
      // run (handlers/admin-snapshot-portfolios.py), and RLS policy
      // portfolio_history_self_read lets each user fetch their own
      // rows. We just never asked. Capped at 2000 rows (~5 years of
      // hourly snapshots) so the JSON payload stays under 200KB.
      client.from("portfolio_history")
        .select("ts,total_value_paise")
        .eq("user_id", uid)
        .order("ts", { ascending: false })   // the newest 2000, turned round below
        .limit(2000),
      // Cash held for pending BUY orders. Without it every total is short by
      // that amount.
      client.from("limit_orders")
        .select("reserved_cash")
        .eq("user_id", uid).eq("status", "pending").eq("side", "BUY"),
      client.from("dividend_payouts")
        .select("id,symbol,ex_date,kind,nr,qty,rupees,value_paise,pay_on,status,paid_at")
        .eq("user_id", uid).in("status", ["coming", "paid"]).order("ex_date", { ascending: false }).limit(1000),
    ]);

    // Signed out during the reading, here or in another tab: nothing of it may
    // be kept in this browser any more. Somebody else is in: read for him.
    const now = currentUser()?.id;
    if (now ? now !== uid : known) { if (now) _again = true; return false; }

    // Every account has a portfolio row. None at all and nothing in the lists
    // means the sign-in could not be renewed and the reads went out as a
    // visitor's: that is no answer about this student either.
    if (!pf.error && !pf.data && !holdings.data?.length && !txns.data?.length) return false;

    // An order of this page left or was answered during the reading: part of it
    // may be from before and part from after. Cash, holdings and trades stay as
    // they are, and all is read again once no order is on its way.
    _missed = onWay || ordersOnWay() || _from !== orderChanges();
    if (_missed && !ordersOnWay()) _again = true;
    // Cash, the cash set aside, holdings and trades belong together: old cash
    // beside new holdings is a loss that never was. All of them or none.
    const broken = !!(pf.error || holdings.error || txns.error || held.error);
    const keepMoney = _missed || broken;

    // A read that failed keeps what is on screen. Only an answer from the
    // server may empty the holdings, the trades or the watchlist.
    const state = getState();
    const reservedCashPaise = (held.data || []).reduce((sum, o) => sum + (Number(o.reserved_cash) || 0), 0);
    const nextPortfolio = pf.data
      ? {
          cashPaise: Number(pf.data.cash_paise), startingCashPaise: Number(pf.data.starting_cash_paise), reservedCashPaise,
          // Starting-capital reveal (features/capitalReveal.js): pending = play
          // it once on /portfolio; realityMode = it was seen, show the badge.
          revealPending: pf.data.capital_reveal_pending === true,
          realityMode: !!pf.data.capital_reveal_seen_at,
        }
      : state.portfolio;

    const nextHoldings = {};
    for (const h of (holdings.data || [])) {
      nextHoldings[h.symbol] = {
        qty: Number(h.qty),
        avgCostPaise: Number(h.avg_cost_paise),
        firstBoughtAt: new Date(h.first_bought_at).getTime(),
        updatedAt: h.updated_at ? new Date(h.updated_at).getTime() : undefined,
      };
    }

    _tradesRead = !txns.error;
    const nextTxns = txns.error ? state.transactions : (txns.data || []).reverse().map(t => ({
      id: t.id, idempotencyKey: t.idempotency_key, ts: new Date(t.created_at).getTime(),
      symbol: t.symbol, side: t.side, qty: Number(t.qty),
      pricePaise: Number(t.price_paise), valuePaise: Number(t.value_paise),
      // Always a list: 13 old rows hold {} and broke every .some/.filter on it.
    biasFlags: Array.isArray(t.bias_flags) ? t.bias_flags : [],
    }));

    const nextWatchlist = wl.error ? state.watchlist : (wl.data || []).map(w => w.symbol);

    const nextCoachMessages = msgs.error ? state.coachMessages : (msgs.data || []).reverse().map(m => ({
      id: m.id, ts: new Date(m.created_at).getTime(),
      eventType: m.event_type, triggerSymbol: m.trigger_symbol,
      payload: m.payload, model: m.model,
    }));
    // Saathi's note on a trade is written while the account is read after it.
    if (!msgs.error) for (const m of state.coachMessages || []) {
      if (m.ts >= began && !nextCoachMessages.some((x) => x.eventType === m.eventType && x.payload?.reflection === m.payload?.reflection)) nextCoachMessages.push(m);
    }

    // Hotfix66a: project portfolio_history rows to {ts, valuePaise}
    // tuples. portfolio.js maps these to a flat numeric series for
    // areaChart and gates "hasRealHistory" on length > 1.
    const nextPortfolioHistory = hist.error ? state.portfolioHistory : (hist.data || []).reverse().map(r => ({
      ts: new Date(r.ts).getTime(),
      valuePaise: Number(r.total_value_paise),
    }));

    setState(s => ({
      ...s,
      ...(keepMoney ? {} : {
        portfolio: nextPortfolio,
        holdings: withExactFundAverages(nextHoldings, nextTxns),
        holdingsAt: readAt,
        transactions: nextTxns,
      }),
      dividends: divs.error ? state.dividends : (divs.data || []).map(fromRow),
      watchlist: nextWatchlist,
      coachMessages: nextCoachMessages,
      portfolioHistory: nextPortfolioHistory,
    }));

    // Rebuild the /chat multi-session envelope + side-panel running log
    // from the coach_messages rows we just fetched. v142: coach_messages
    // is the single source of truth; localStorage is a cache. Every chat
    // turn was already being written per-row via logChatTurn → this
    // just reads them back and regroups. Idempotent — running it on
    // every boot is fine.
    try { rebuildChatSessionsFromDb(msgs.data || [], uid || null); }
    catch (e) { console.warn("[sync] rebuild chat sessions failed:", e?.message || e); }
    if (untoldDeleted(uid).length) import("../features/chatCloud.js").then((m) => m.tellDeleted()).catch(() => {});
    return !broken;
}

// ---------------------------------------------------------------------------
// Write-side helpers — called by state.js / features when user mutates data.
// ---------------------------------------------------------------------------

// The signed-in user's id from the local session. These writes used to call
// auth.getUser(), a network round trip to Supabase Auth before every insert
// (8,801 /auth/v1/user calls in a day; two per coach turn). The server checks
// the token on the insert itself (RLS), so the local id gives nothing away.
async function sessionUserId(client) {
  try { return (await client.auth.getSession())?.data?.session?.user?.id || null; } catch { return null; }
}

/** The client and who is signed in, for the watchlist. null in local mode; an
 *  error when the star cannot be saved, so that it goes back (state.js). */
async function forWatchlist() {
  const client = await sb();
  if (!client && !hasServer()) return null;
  const uid = client && await sessionUserId(client);
  if (!uid) throw new Error("no connection or no sign-in");
  return { client, uid };
}

/** Add a stock to watchlist */
export async function dbAddWatchlist(symbol) {
  const { client, uid } = await forWatchlist() || {};
  if (!client) return;
  const { error } = await client.from("watchlist").upsert({ user_id: uid, symbol }).select();
  if (error) throw new Error(error.message);
}

export async function dbRemoveWatchlist(symbol) {
  const { client, uid } = await forWatchlist() || {};
  if (!client) return;
  const { error } = await client.from("watchlist").delete().eq("user_id", uid).eq("symbol", symbol);
  if (error) throw new Error(error.message);
}

export async function dbAddCoachMessage(msg) {
  const client = await sb();
  if (!client) return;
  const uid = await sessionUserId(client);
  if (!uid) return;
  const row = {
    user_id: uid,
    event_type: msg.eventType,
    trigger_symbol: msg.triggerSymbol || null,
    payload: msg.payload || {},
    model: msg.model || null,
  };
  // v142: session_id + surface columns added so the client can rebuild
  // its multi-session chat UI from coach_messages directly (retiring
  // the redundant coach_chats blob table + all its sync race fixes).
  // Both columns are nullable — legacy rows without them still render
  // in admin via the existing 30-min-gap session heuristic, and new
  // chat turns now carry explicit grouping info.
  if (msg.sessionId) row.session_id = msg.sessionId;
  if (msg.surface)   row.surface    = msg.surface;
  const { error } = await client.from("coach_messages").insert(row);
  if (error) console.warn("[coach-msg] insert failed:", error.message);
}

// Every trade, newest first, 1,000 a page. The boot load used to stop at the
// newest 200, so win/loss, realised P&L and hold times would quietly drop
// older trades once a user passed 200 (O12). Same { data, error } shape as a
// single query.
// Whether the last read of the trades worked: null before the first one. The
// trade history says "could not be loaded" instead of "No trades yet".
let _tradesRead = null;
export const tradesRead = () => _tradesRead;

async function fetchAllTransactions(client, uid) {
  const PAGE = 1000;
  const rows = [];
  for (let from = 0; from < 20_000; from += PAGE) {
    const { data, error } = await client.from("transactions").select("*")
      .eq("user_id", uid).order("created_at", { ascending: false })
      .range(from, from + PAGE - 1);
    if (error) return { data: null, error };   // half the trades would pass for all of them
    rows.push(...(data || []));
    if (!data || data.length < PAGE) break;
  }
  return { data: rows, error: null };
}

// The trade with this key, false when it is not there, null when nobody answers.
async function findBookedTrade(client, idempotencyKey) {
  if (!idempotencyKey) return null;
  let seen = null;
  for (const pause of [1_500, 4_000]) {
    await new Promise((r) => setTimeout(r, pause));
    const { data } = await Promise.race([
      client.from("transactions").select("id,price_paise").eq("idempotency_key", idempotencyKey).limit(1),
      new Promise((r) => setTimeout(() => r({ data: null }), 10_000)),
    ]);
    if (data?.length) return data[0];
    seen = Array.isArray(data) ? false : null;
  }
  return seen;
}

/** Apply a trade via the apply_trade RPC (atomic). sentBefore: it went out before with this key, without an answer. */
export async function dbApplyTrade({ symbol, side, qty, pricePaise, idempotencyKey, biasFlags, sentBefore = false }) {
  const client = await sb();
  if (!client) throw new Error("Backend not configured.");
  await ensureAuthedOrRedirect(client);
  // Race the RPC against a 10 s timeout. apply_trade has occasionally hung
  // on SELL when earlier failed calls left row-locks queued in the pool —
  // without this, the confirm modal would sit forever and the UI looks
  // dead. 10 s is generous (usually completes in <200ms); anything longer
  // is either a real problem or a transient lock that'll clear in a minute.
  //
  // 8 Nov 2026: on phones a 10 s cut-off was the network, not the database
  // (apply_trade averages 86 ms). 41 of 53 trades reported as "took too long"
  // in a week had been booked, and people placed them again. Now a slow call
  // is asked again with the SAME idempotency key: the server returns the
  // trade it already booked instead of booking a second one.
  const call = () => client.rpc("apply_trade", {
    p_symbol: symbol,
    p_side: side,
    p_qty: qty,
    p_price_paise: pricePaise,
    p_idempotency_key: idempotencyKey,
    p_bias_flags: biasFlags || [],
  });
  const timed = (p, ms) => Promise.race([
    p, new Promise((_, reject) => setTimeout(() => reject(new Error("trade_timeout")), ms)),
  ]);
  let res;
  for (let attempt = 0; ; attempt++) {
    try {
      res = await timed(call(), attempt === 0 ? 12_000 : 15_000);
      break;
    } catch (e) {
      if (String(e?.message) !== "trade_timeout") { res = { data: null, error: e }; break; }
      if (!idempotencyKey || attempt >= 2) throw e;
      sentBefore = true;
      try { window.dispatchEvent(new CustomEvent("ss:trade-slow", { detail: { attempt: attempt + 1 } })); } catch {}
    }
  }
  const { data, error } = res;
  // The connection broke, or an earlier copy got no answer and this one met it
  // on the server ("duplicate key", or no cash because the first one took it):
  // the trade may be booked. Look for it by its key instead of sending it again.
  const broke = !!error && (NO_ANSWER.test(error.message || "") || noAnswer(res) || error.code === "23505");
  if (error && (broke || sentBefore)) {
    if (!sentBefore) try { window.dispatchEvent(new CustomEvent("ss:trade-slow", { detail: { attempt: 1 } })); } catch {}
    const seen = await findBookedTrade(client, idempotencyKey);
    if (seen) return { ok: true, txn_id: seen.id, price_paise: seen.price_paise, idempotent: true };
    if (broke || seen === null || saysNothing(error)) throw new Error("trade_timeout");
  }
  if (error) {
    // Refused for its sign-in, so nothing was booked. state.js logs out only
    // when the sign-in service says it is gone.
    if (/not logged in|\bjwt\b|permission denied for function/i.test(error.message)) {
      const state = await signInState(client, { renew: true });
      throw new Error(state === "gone" ? "Your session expired. Please log in again." : notDone(state));
    }
    throw Object.assign(new Error(prettifyErr(error.message)), { sentBefore });
  }
  return data;
}

// ---------------------------------------------------------------------------
// COACH CHAT RECONSTRUCTION — v142 architecture.
//
// Chat history has ALWAYS been written to the `coach_messages` table in real
// time via logChatTurn → dbAddCoachMessage (event_type "chat_user" /
// "chat_assistant"). The per-user `coach_chats` blob table I added in v138
// was redundant — the admin panel already rendered everyone's chats from
// coach_messages regardless of any localStorage sync.
//
// v142 retires the coach_chats table. coach_messages is the single source
// of truth. The client reconstructs its multi-session `/chat` envelope +
// side-panel running log from coach_messages rows on every boot. New
// session_id + surface columns (migration 2026-04-25a) carry the
// grouping info; legacy rows with NULL columns fall back to a 30-minute
// time-gap heuristic — same logic renderCoachSection already uses in
// admin.js.
//
// localStorage remains a cache for instant paint + offline, but is no
// longer authoritative. Writes go straight to coach_messages via
// dbAddCoachMessage; there's no debounced upsert, no gate, no race.
// ---------------------------------------------------------------------------
const SESSIONS_LS_KEY = "ss.chat.sessions.v1";
const COACHLOG_LS_KEY = "ss.coachchat.v1";
const CHAT_OWNER_KEY  = "ss.chat.owner.v1";
const SESSION_GAP_MS = 30 * 60_000;

function readLocalJson(key) {
  try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : null; }
  catch { return null; }
}

const chatMsgKey = (m) => `${m.role}|${String(m.text || "").trim()}`;
const usableMsg = (m) => m && !m.streaming && (m.role === "user" || m.role === "assistant") &&
  typeof m.text === "string" && m.text.trim();

/**
 * Fold this device's not-yet-persisted chat messages into the rebuilt
 * structures, in place. Local messages newer than a matching session's
 * latest DB row survive even inside the usual 2 s clock-skew window. Local
 * sessions the DB has never seen are kept when active or newer than all DB
 * sessions.
 * Call only after enforceChatCacheOwner(), so the cache is this user's.
 */
// The DB log is one flat line of text per turn. The copy on this device may
// hold more: command cards, edited and regenerated versions, feedback, pins.
// Where this device's chat has at least as many messages as the log, keep
// it; the rebuild used to replace it with the flat text, which dropped every
// card and put the log's (then misordered) turns on screen. A chat taken
// from the log is marked fromLog, so the cloud copy (chat_threads) wins over
// it on the chat page.
// An edited question shows fewer lines than the log, which keeps every old
// line and never gets the edit. Such a chat stays too when each line of the
// log is in it, on screen or as an old version.
function keepRicherLocal(sessions) {
  const local = readLocalJson(SESSIONS_LS_KEY);
  const byId = new Map((local?.sessions || []).filter(x => x?.id && Array.isArray(x.messages)).map(x => [x.id, x]));
  for (let i = 0; i < sessions.length; i++) {
    const db = sessions[i], ls = byId.get(db.id);
    const have = ls ? new Set(allMessages(ls.messages).filter(usableMsg).map(chatMsgKey)) : null;
    if (ls && (ls.messages.filter(usableMsg).length >= db.messages.length || db.messages.every((m) => have.has(chatMsgKey(m))))) {
      const dbMessages = new Map(db.messages.map(m => [chatMsgKey(m), m]));
      for (const message of ls.messages) {
        const logged = dbMessages.get(chatMsgKey(message));
        const provenance = normalizeLookupProvenance(logged?.lookupProvenance);
        if (!normalizeLookupProvenance(message.lookupProvenance).length && provenance.length) {
          message.lookupProvenance = provenance;
        }
      }
      repairTurnOrder(ls.messages);
      sessions[i] = { ...ls, updatedAt: Math.max(ls.updatedAt || 0, db.updatedAt || 0) };
      delete sessions[i].fromLog;
    } else {
      db.fromLog = true;
    }
  }
}

function mergeLocalChatTail(sessions, coachLog) {
  const SKEW_MS = 2_000;

  const local = readLocalJson(SESSIONS_LS_KEY);
  if (local && Array.isArray(local.sessions)) {
    const dbNewest = sessions.reduce((n, s) => Math.max(n, s.updatedAt || 0), 0);
    const byId = new Map(sessions.map(s => [s.id, s]));
    for (const ls of local.sessions) {
      if (!ls?.id || !Array.isArray(ls.messages)) continue;
      const msgs = ls.messages.filter(usableMsg);
      const db = byId.get(ls.id);
      if (db) {
        const seen = new Map(db.messages.map(m => [chatMsgKey(m), m]));
        for (const message of msgs) {
          const logged = seen.get(chatMsgKey(message));
          const provenance = normalizeLookupProvenance(message.lookupProvenance);
          if (logged && !normalizeLookupProvenance(logged.lookupProvenance).length && provenance.length) {
            logged.lookupProvenance = provenance;
          }
        }
        const localTailStart = msgs.findIndex((m) => (m.ts || 0) > (db.updatedAt || 0));
        const extra = localTailStart < 0 ? [] : msgs.slice(localTailStart).filter((m) =>
          !seen.has(chatMsgKey(m)) || (m.ts || 0) > (db.updatedAt || 0));
        if (extra.length) {
          db.messages.push(...extra.map(m => {
            const lookupProvenance = normalizeLookupProvenance(m.lookupProvenance);
            return {
              role: m.role, text: m.text, ts: m.ts,
              ...(lookupProvenance.length ? { lookupProvenance } : {}),
            };
          }));
          db.updatedAt = Math.max(db.updatedAt || 0, ...extra.map(m => m.ts || 0));
        }
      } else {
        const newest = Math.max(ls.createdAt || 0, ...msgs.map(m => m.ts || 0));
        if ((newest > dbNewest + SKEW_MS || ls.id === local.activeId) && (msgs.length || ls.id === local.activeId)) {
          sessions.push({
            id: ls.id,
            title: ls.title || "New chat",
            messages: msgs.map(m => {
              const lookupProvenance = normalizeLookupProvenance(m.lookupProvenance);
              return {
                role: m.role, text: m.text, ts: m.ts,
                ...(lookupProvenance.length ? { lookupProvenance } : {}),
              };
            }),
            createdAt: ls.createdAt || newest,
            updatedAt: newest,
          });
        }
      }
    }
  }

  const localLog = readLocalJson(COACHLOG_LS_KEY);
  if (Array.isArray(localLog) && localLog.length) {
    const dbNewest = coachLog.reduce((n, m) => Math.max(n, m.ts || 0), 0);
    const seen = new Map(coachLog.map(m => [chatMsgKey(m), m]));
    for (const message of localLog) {
      const logged = seen.get(chatMsgKey(message));
      const provenance = normalizeLookupProvenance(message?.lookupProvenance);
      if (logged && !normalizeLookupProvenance(logged.lookupProvenance).length && provenance.length) {
        logged.lookupProvenance = provenance;
      }
    }
    const extra = localLog.filter(m => usableMsg(m) && (m.ts || 0) > dbNewest + SKEW_MS && !seen.has(chatMsgKey(m)));
    coachLog.push(...extra.map(m => {
      const lookupProvenance = normalizeLookupProvenance(m.lookupProvenance);
      return {
        role: m.role, text: m.text, ts: m.ts,
        ...(lookupProvenance.length ? { lookupProvenance } : {}),
      };
    }));
  }
}

/**
 * Which user the cached chat history on this device belongs to.
 *
 * The coach caches are PLAIN localStorage keys with no user scoping, and
 * logout only ever removed the auth session — so a signed-out browser kept a
 * full transcript of the last person's conversations with the coach. `/chat`
 * is a PUBLIC route (router.js), so anyone could then open it and read them:
 * portfolio values, what they were worried about, their questions. On a
 * shared family laptop or a school computer that is a straight privacy leak,
 * and these are 13-18 year olds.
 *
 * There is a second path to the same place: rebuildChatSessionsFromDb()
 * returns early when the incoming user has NO chat rows, leaving the previous
 * user's cache untouched. So signing in as someone new who has never chatted
 * showed them the previous account's history.
 *
 * RLS on coach_messages is correct (auth.uid() = user_id) — nothing leaked
 * server-side. This is purely the local cache outliving its owner.
 */
export function clearChatCaches() {
  try { localStorage.removeItem(SESSIONS_LS_KEY); } catch {}
  try { localStorage.removeItem("ss.chat.meta.v1"); } catch {}
  try { localStorage.removeItem(COACHLOG_LS_KEY); } catch {}
  try { localStorage.removeItem(CHAT_OWNER_KEY); } catch {}
  try { window.dispatchEvent(new CustomEvent("ss:coach-sync")); } catch {}
}

/**
 * Drop the cached chat history unless it belongs to `userId`.
 * Pass null/undefined for "nobody is logged in" — which also wipes.
 * Safe to call on every boot and every user switch.
 */
export function enforceChatCacheOwner(userId) {
  let owner = null;
  try { owner = localStorage.getItem(CHAT_OWNER_KEY); } catch {}
  const hasCache = (() => {
    try {
      return !!(localStorage.getItem(SESSIONS_LS_KEY) || localStorage.getItem(COACHLOG_LS_KEY));
    } catch { return false; }
  })();

  if (!userId) {
    if (hasCache) clearChatCaches();
    return;
  }
  if (owner !== userId) {
    // Either unowned legacy cache or someone else's — never show it to
    // this user. Their own history re-hydrates from coach_messages.
    if (hasCache) clearChatCaches();
    try { localStorage.setItem(CHAT_OWNER_KEY, userId); } catch {}
  }
}

/**
 * Reconstruct the `/chat` multi-session envelope + the coach-panel running
 * log from coach_messages rows. Called from loadAllFromDb after each boot.
 *
 * Expected input: rows coming out of loadAllFromDb's coach_messages query
 * in whatever order Supabase returned (usually newest first — we re-sort).
 *
 * Writes to localStorage (as a cache) and dispatches ss:coach-sync so any
 * live-mounted chat view reloads. No-op if the user has never chatted.
 */
export function rebuildChatSessionsFromDb(coachMessagesRows, userId = null) {
  if (!Array.isArray(coachMessagesRows)) return;
  // Do this FIRST. The early return below (no chat rows for this user) used
  // to leave the previous account's cached transcript sitting on the device,
  // so signing in as someone who had never chatted showed them the last
  // person's conversation.
  enforceChatCacheOwner(userId);
  const chatRows = coachMessagesRows
    .filter(r => r && typeof r.event_type === "string" &&
      (r.event_type === "chat_user" || r.event_type === "chat_assistant") &&
      String(r.payload?.text || "").trim())   // the words of an erased chat are gone, its lines stay for the counts
    // The client's own timestamp when the row has one (payload.ts, since
    // 19 Oct): created_at is when the insert landed, and the reply's insert
    // used to land before its question's. On a tie the question goes first.
    .map(r => ({ ...r, _ts: Number(r.payload?.ts) || new Date(r.created_at).getTime() }))
    .sort((a, b) => byTurn({ ts: a._ts, role: a.event_type === "chat_user" ? "user" : "assistant" },
                           { ts: b._ts, role: b.event_type === "chat_user" ? "user" : "assistant" }));
  if (!chatRows.length) return;

  // Split by surface. Legacy rows (surface=NULL, pre-v142) belong to the
  // chat-page history — except the side panel's tool-path turns, which were
  // logged without a surface until 2026-10-13 (model "gemini-chat-tools").
  // Filed under the chat page, those replies vanished from the panel on the
  // next boot and turned up as stray sessions on /chat instead.
  const panelToolRow = new Set();
  for (let i = 0; i < chatRows.length; i++) {
    const r = chatRows[i];
    if (r.surface || r.event_type !== "chat_assistant" || r.model !== "gemini-chat-tools") continue;
    panelToolRow.add(r);
    const u = chatRows[i - 1];
    if (u && !u.surface && u.event_type === "chat_user" &&
        new Date(r.created_at) - new Date(u.created_at) < 5_000) panelToolRow.add(u);
  }
  const chatPageRows = chatRows.filter(r => (!r.surface && !panelToolRow.has(r)) || r.surface === "chat_page");
  const sidePanelRows = chatRows.filter(r => r.surface === "side_panel" || panelToolRow.has(r));

  // /chat multi-session envelope. Prefer explicit session_id; fall back
  // to the 30-min time-gap heuristic for legacy rows.
  const sessions = [];
  let cur = null;
  let lastTs = 0;
  for (const r of chatPageRows) {
    const ts = r._ts;
    const rowSid = r.session_id || null;
    let startNew = false;
    if (!cur) startNew = true;
    else if (rowSid && cur.id !== rowSid) startNew = true;
    else if (!rowSid && ts - lastTs > SESSION_GAP_MS) startNew = true;
    // Back in an earlier chat after another one: its lines go on in that chat.
    // A second one with the same id stood twice in the list, each with a part.
    const known = startNew && rowSid ? sessions.findIndex((s) => s.id === rowSid) : -1;
    if (known >= 0) {
      cur = sessions.splice(known, 1)[0];
      sessions.push(cur);
    } else if (startNew) {
      cur = {
        id: rowSid || `legacy_${ts}`,
        title: "New chat",
        messages: [],
        createdAt: ts,
        updatedAt: ts,
      };
      sessions.push(cur);
    }
    const lookupProvenance = normalizeLookupProvenance(r.payload?.lookup_provenance);
    cur.messages.push({
      role: r.event_type === "chat_user" ? "user" : "assistant",
      text: r.payload?.text || "",
      ts,
      ...(lookupProvenance.length ? { lookupProvenance } : {}),
    });
    cur.updatedAt = ts;
    lastTs = ts;
  }

  // A chat deleted on this device is not made again from the log: it stays out
  // of this browser and of the list.
  const gone = deletedHere();
  if (gone.size) sessions.splice(0, sessions.length, ...sessions.filter((s) => !gone.has(s.id)));

  // Derive titles from the first user message in each session, matching
  // chatSessions.deriveTitle()'s behaviour so the list looks the same
  // whether rebuilt from DB or built fresh in chatSessions.js.
  for (const s of sessions) {
    const firstUser = s.messages.find(m => m.role === "user" && m.text);
    if (firstUser) {
      s.title = String(firstUser.text).replace(/\s+/g, " ").trim().slice(0, 42) || "New chat";
    }
  }

  // Side-panel running log — flat, chronological.
  const coachLog = sidePanelRows.map(r => {
    const lookupProvenance = normalizeLookupProvenance(r.payload?.lookup_provenance);
    return {
      role: r.event_type === "chat_user" ? "user" : "assistant",
      text: r.payload?.text || "",
      ts: r._ts,
      ...(lookupProvenance.length ? { lookupProvenance } : {}),
    };
  });
  for (const s of sessions) repairTurnOrder(s.messages);
  repairTurnOrder(coachLog);

  // Keep turns this device has that the DB does not yet. In a matching
  // session, retain the local tail even when it is only milliseconds newer
  // than the last DB row; otherwise a boot-time rebuild could drop a prompt
  // sent just before a hard refresh while its insert was still in flight.
  mergeLocalChatTail(sessions, coachLog);
  keepRicherLocal(sessions);

  let touched = false;
  if (sessions.length) {
    let activeId = sessions[sessions.length - 1].id;
    const localActive = readLocalJson(SESSIONS_LS_KEY)?.activeId;
    if (localActive && sessions.some(s => s.id === localActive)) activeId = localActive;
    try {
      localStorage.setItem(SESSIONS_LS_KEY, JSON.stringify({ activeId, sessions }));
      touched = true;
    } catch (e) { console.warn("[coach-sync] rebuild sessions write failed:", e); }
  }
  if (coachLog.length) {
    try {
      localStorage.setItem(COACHLOG_LS_KEY, JSON.stringify(coachLog));
      touched = true;
    } catch (e) { console.warn("[coach-sync] rebuild coachLog write failed:", e); }
  }
  if (touched) {
    if (userId) { try { localStorage.setItem(CHAT_OWNER_KEY, userId); } catch {} }
    try { window.dispatchEvent(new CustomEvent("ss:coach-sync")); } catch {}
    console.log(`[coach-sync] rebuilt ${sessions.length} session(s), ${coachLog.length} panel msg(s) from coach_messages`);
  }
}

// Backward-compat shim: chatSessions.saveSessions + coachPanel.saveChat
// in the old code tried to dynamic-import this function and call it on
// every save. That v138-era path is deprecated — writes now go through
// logChatTurn → dbAddCoachMessage — but keeping the export as a no-op
// means any stale cached JS (service worker) doesn't throw on import.
export function dbSaveCoachChatsSoon() { /* retired in v142 */ }

function prettifyErr(msg) {
  if (!msg) return "Something went wrong.";
  if (/insufficient cash/i.test(msg)) return "Not enough cash.";
  if (/insufficient holding/i.test(msg)) return "You don't have enough of that stock to sell.";
  if (/not logged in/i.test(msg)) return "Your session expired. Please log in again.";
  return msg;
}

// Guard against the silent ghost-session bug: a stale ss.session.v1 used to
// let users past needsAuth with no Supabase session at all. If that happens
// now we clear the phantom cache, nudge them to /login, and surface a clean
// error instead of the raw postgres "not logged in".
export async function ensureAuthedOrRedirect(client) {
  const state = await signInState(client);
  if (state === "ok") return;
  // Busy or unreachable is not "gone": keep the sign-in, the order was not sent.
  if (state !== "gone") throw new Error(notDone(state));
  await handleSessionLost();
  throw new Error("Your session expired. Please log in again.");
}

// Exported so state.js can route a failed trade through the same
// session-lost path instead of silently writing a local-only txn.
export async function handleSessionLost() {
  const was = location.pathname + location.search;
  try {
    const { logoutAccount } = await import("../auth/accounts.js");
    await logoutAccount();
  } catch {}
  rememberWanted(was);
  try { go("/login"); } catch {}
}
