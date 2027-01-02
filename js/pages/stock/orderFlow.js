// Placing an order from a stock page: the checks before it, the Confirm box,
// the call to the server and what the student is told afterwards. Moved here
// from js/pages/stockDetail.js on 3 Dec 2026, word for word, so the current
// stock page and the new one run one copy of the trading code.
//
// The page that hosts it supplies two things: the form and the quantity box
// (through ./store.js), and its redraw function (once, through
// setOrderRedraw). How a tapped button stays busy through a redraw:
// docs/agents/stock-page.md.
import { biasCopy } from "../../coach/biasCopy.js";
import { evaluateDecision, biasFlag } from "../../coach/biasDetectors.js";
import { coach } from "../../coach/orchestrator.js";
import { askChoice } from "../../components/askChoice.js";
import { onBackdropClick } from "../../components/backdrop.js";
import { toast as showToast } from "../../components/toast.js";
import { pickNote, showTradeNote } from "../../components/tradeNote.js";
import { getCachedQuotes, getFreshCachedQuote } from "../../data/marketData.js";
import { limitBounds, limitRange, toStep } from "../../data/limitRange.js";
import { orderStop, splitToday } from "../../data/splitDay.js";
import { serverNow } from "../../data/serverTime.js";
import { marketStatus } from "../../data/prices.js";
import { primeRealCloses, realBars } from "../../data/realCloses.js";
import { getInstrument } from "../../data/universe.js";
import { placeLimitOrder, listPendingOrders, orderByKey } from "../../features/limitOrders.js";
import { logEvent } from "../../features/telemetry.js";
import { track } from "../../features/track.js";
import { isUi2 } from "../../features/ui2.js";
import { formatRupees, formatPrice, formatQty } from "../../money.js";
import { go } from "../../navigation.js";
import { getState, applyTrade, recordCoachMessage, genId } from "../../state.js";
import { headsUpFor, noteHeadsUp, headsUpSlotHtml, headsUpPlaced } from "./headsUp.js";
import { escapeHtml } from "./html.js";
import { ui, qtySelectorHandle } from "./store.js";
import { rememberWanted } from "../../features/wantedPage.js";
import { openLayer } from "../../layers.js";
import { setOrderChecking } from "../../features/orderWay.js";
import { orderClear } from "../../features/unclearOrders.js";

// The host page's redraw function. Until a page sets it, a redraw does nothing.
let render = () => {};
function setOrderRedraw(fn) { render = fn; }

let _tradeBusy = null;                      // label on #place-trade-btn while an order is being checked or sent
/** A stock page was opened: no order is in progress on it. */
function clearTradeBusy() { _tradeBusy = null; }

async function withRequestTimeout(promiseFactory, { timeoutMs, timeoutMessage }) {
  let timer = null;
  try {
    return await Promise.race([
      promiseFactory(),
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error(timeoutMessage)), timeoutMs);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

// A placeLimitOrder that timed out may still have landed: the RPC can commit
// after the browser gave up on it. Look before telling the user it failed,
// so they neither re-place a duplicate nor think a real order vanished.
// By its key; only without one (an older server) by what it looks like.
async function orderLandedAfterTimeout(symbol, side, qty, key) {
  try {
    const row = key ? await orderByKey(key) : null;
    if (row) orderClear(key);      // he is told here
    if (row != null) return row && row.status !== "cancelled" ? row : null;
    const list = await listPendingOrders();
    const since = Date.now() - 2 * 60_000;
    return (Array.isArray(list) && list.find(o =>
      o.symbol === symbol && o.side === side && Math.abs(Number(o.qty) - qty) < 1e-6
      && new Date(o.created_at).getTime() >= since)) || null;
  } catch { return null; }
}
// Cash and holdings changed on the server: read them again. Waits at most 3 s,
// so a slow connection does not hold the student on the page; the read goes on
// and the portfolio page draws itself again when it lands.
async function reloadAfterOrder() {
  const load = import("../../db/sync.js").then((m) => m.loadAllFromDb({ afterOrder: true }))
    .catch((e) => console.warn("[order] reload after the order failed:", e?.message || e));
  await Promise.race([load, new Promise((r) => setTimeout(r, 3000))]);
}
// The answer is about an earlier try that got none (limitOrders.js).
const earlierLine = (res) => res?.earlier ? " This is the order from your first try. No second one was placed." : "";
// Only for a call that hangs: looking for an earlier order (6 s) and sending
// (22 s, twice when the earlier one was cancelled) end by themselves before.
// Given up sooner, the order went in later and nobody said so.
const ORDER_TIMEOUT_MS = 60_000;
const ORDER_TIMEOUT_MSG = "The server didn't answer in time, so we couldn't confirm this order. Check pending orders on your Portfolio before placing it again.";

// Fund buys and redemptions are orders at any hour: units are allotted at
// the NAV for the day the order counts for (cut-offs: fundCutoff in
// ../../data/funds.js), like at a real AMC. They used to go through the share
// path, where apply_trade has no fund price, so they only ever worked
// after hours, and then as a price limit on the NAV.
async function placeMfOrder(inst, side, units, navPaise, amountPaise, { sellAll = false } = {}) {
  if (_tradeInFlight) { orderEnd("ignored_in_flight"); return; }
  inFlight(true);
  const btn = document.getElementById(side === "BUY" ? "mf-invest-btn" : "mf-redeem-btn");
  const label = btn?.textContent;
  if (btn) { btn.disabled = true; btn.textContent = "Placing…"; }
  try {
    await sendMfOrder(inst, side, units, navPaise, amountPaise, sellAll, (message) => toast({ kind: "success", message, duration: 7000 }));
  } catch (e) {
    console.error("[mf-order]", e);
    toast({ kind: "error", message: e?.message || "Couldn't place the fund order.", duration: 6000 });
    if (btn) { btn.disabled = false; btn.textContent = label; }
  } finally {
    inFlight(false);
  }
}

// The call itself, for the old box and for the order steps. tell(message)
// says it went in, each look in its own way. Throws when it did not.
// A buy goes by amountPaise and "everything" by sellAll; the units are what an
// older server is sent.
async function sendMfOrder(inst, side, units, navPaise, amountPaise, sellAll, tell) {
  const from = location.pathname;
  const res = await withRequestTimeout(
    () => placeLimitOrder({ symbol: inst.symbol, side, qty: units, limitPricePaise: navPaise, orderType: "MF", amountPaise: side === "BUY" ? amountPaise : null, sellAll, label: inst.name }),
    { timeoutMs: ORDER_TIMEOUT_MS, timeoutMessage: ORDER_TIMEOUT_MSG },
  ).catch(async (e) => {
    const row = e?.isTimeout || e?.message === ORDER_TIMEOUT_MSG ? await orderLandedAfterTimeout(inst.symbol, side, units, e.key) : null;
    if (row) return { recovered: true, qty: row.qty, nav_from_date: row.nav_from_date };
    throw e;
  });
  const navDay = res?.nav_from_date
    ? new Date(`${res.nav_from_date}T12:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "short", timeZone: "Asia/Kolkata" })
    : null;
  headsUpPlaced(inst.symbol, side);
  await tell((side === "BUY"
    ? `Order placed: ${formatPrice(amountPaise)} into ${inst.name}. Units are allotted at the ${navDay ? `${navDay} NAV` : "next NAV"} or the next one published after it. They come on the trading day after that NAV, from 9:15 AM.`
    : `Redemption placed: ${formatQty(Number(res?.qty) || units, "MF")} units. Paid out at the ${navDay ? `${navDay} NAV` : "next NAV"} or the next one published after it. The money comes on the trading day after that NAV, from 9:15 AM.`) + earlierLine(res));
  await reloadAfterOrder();
  if (location.pathname === from) go("/portfolio");       // not if the student went on reading elsewhere
  offerPushLater({ symbol: inst.symbol, path: "mf" });
}

/** Rupees into units, 4 decimals. Rounded up, the units can cost a paisa more
 *  than the amount: ₹5,000.00 at ₹176.90 is 28.2646 units, ₹5,000.01. With all
 *  the cash put in, the server refuses that, so the last digit is cut there.
 *  The server holds units times the NAV in whole paise, so that one divides
 *  here too; the units allotted later come from the amount and the exact NAV. */
function fundUnits(amountPaise, nav, cashPaise) {
  const navPaise = Math.round(nav) || nav;
  const units = +(amountPaise / navPaise).toFixed(4), cash = Number(cashPaise);
  return amountPaise <= cash && Math.round(units * navPaise) > cash ? Math.floor(units * 1e4 - 1 + 1e-6) / 1e4 : units;
}

/** Units of a fund that already wait to be redeemed (null: could not be read). */
async function unitsWaiting(symbol) {
  const list = await listPendingOrders().catch(() => null);
  return Array.isArray(list) ? list.reduce((n, o) => n + (o.symbol === symbol && o.side === "SELL" ? Number(o.qty) || 0 : 0), 0) : null;
}

/** The order steps' plan for a fund. Nothing to ask the server first: the NAV on
 *  screen is the last one there is, and the units come at the next one. */
function checkFundForSteps(symbol, plan) {
  if (_tradeInFlight) { track("order_result", symbol, { outcome: "ignored_in_flight", ok: false, side: plan.side, path: "mf" }); return null; }
  orderStart(symbol, { side: plan.side, path: "mf", amount_paise: plan.amountPaise, nav_paise: plan.navPaise, steps: true });
  return { ...plan, path: "mf" };
}

// ── Order telemetry (O13) ─────────────────────────────────────────────
// Every order attempt and how it ended, in user_events, so "I press review
// buy and nothing happens" (one student, 13 Oct) or an order that never
// reached the server (another, 13 Oct) can be traced. Nearly every way
// an attempt ends already shows a toast, so the module's toast() closes the
// open attempt: an error toast as outcome "error" with the message the user
// saw, a success toast as "ok". The rest (cancelled in the confirm box,
// held at the panic pause, a tap ignored while another order was in
// flight) are recorded where they happen.
let _orderAttempt = null;   // { symbol, side, path, t0 }

function orderPath(inst) {
  if (inst?.kind === "MF") return "mf";
  if (!marketStatus().open) return ui.orderType === "LIMIT" ? "amo_limit" : "amo_open";
  return ui.orderType === "LIMIT" ? "limit" : "market";
}

function orderStart(symbol, props) {
  if (_orderAttempt) orderEnd("superseded");
  _orderAttempt = { symbol, side: props.side, path: props.path, t0: Date.now() };
  track("order_submit", symbol, props);
}

function orderEnd(outcome, extra = {}) {
  const a = _orderAttempt;
  if (!a) return;
  _orderAttempt = null;
  track("order_result", a.symbol, {
    outcome, ok: outcome === "ok", side: a.side, path: a.path, ms: Date.now() - a.t0, ...extra,
  });
}

function toast(opts) {
  if (_orderAttempt && opts?.kind === "error") orderEnd("error", { error: String(opts.message || "").slice(0, 200) });
  else if (_orderAttempt && opts?.kind === "success") orderEnd("ok");
  // The new-look stock page closes its order sheet on this.
  if (opts?.kind === "success") { try { window.dispatchEvent(new Event("ss:order-placed")); } catch {} }
  return showToast(opts);
}

// After an order that fills later (AMO / limit): Saathi's quiet note when the
// decision fits a behaviour pattern (option C, 24 Oct: it replaced the pause
// that stopped panic sells before they went through). Runs after the order
// is placed, so it never delays it. Returns whether a note was shown.
async function noteAfterOrder({ symbol, side, qty, pricePaise }) {
  try {
    await Promise.race([primeRealCloses(symbol), new Promise((r) => setTimeout(r, 4000))]);
    const biases = evaluateDecision({ symbol, side, qty, pricePaise });
    const note = pickNote(biases);
    if (!note) return false;
    // An order that fills later carries no flags of ours. The report card works
    // out these two by itself from the filled trade (coach/biasLedger.js).
    showTradeNote(note, { name: symbol, counted: note.bias === "churning" || note.bias === "anchoring" });
    recordCoachMessage({
      id: genId(), ts: Date.now(), eventType: side, triggerSymbol: symbol, model: "template",
      payload: { reflection: biasCopy(note, { name: symbol }).note, historical_context: null, warning_level: "caution", suggested_q: biasCopy(note).question, citations: [`${note.bias}: ${Math.round(note.severity * 100)}% conf`] },
      biases,
    });
    return true;
  } catch (e) {
    console.warn("[bias] note after order failed:", e);
    return false;
  }
}

// After an order that fills later: offer alerts once the next page has drawn
// (features/pushAsk.js decides whether to ask at all).
function offerPushLater(o) {
  setTimeout(() => { import("../../features/pushAsk.js").then((m) => m.offerPushAfterOrder(o)).catch(() => {}); }, 700);
}

// A visitor who is not signed in used to get "Your session expired, please
// refresh the page and sign in again" from the order RPC, which reads as a
// fault to someone who never had an account.
async function promptSignupToTrade(symbol) {
  track("order_result", symbol, { outcome: "signed_out", ok: false, path: orderPath(getInstrument(symbol)) });
  const pick = await askChoice({
    title: "Sign up to place orders",
    body: "Trading here uses virtual money: a free account starts you with ₹1,00,000 to practise with. Sign up, or log in if you already have an account.",
    okLabel: "Sign up free",
    cancelLabel: "Log in",
  });
  if (pick) rememberWanted();
  if (pick === "ok") go("/register");
  else if (pick === "cancel") go("/login");
}

// One trade at a time, whichever button started it. reviewTrade disables
// #place-trade-btn to block double taps, but the mutual-fund Invest/Redeem
// buttons call it too and that element does not exist on a fund page — so a
// double tap there placed two orders. Found 2026-09-27: two identical
// Rs 10,000 liquid-fund orders from one user, created 50 ms apart.
let _tradeInFlight = false;
function inFlight(on) { _tradeInFlight = on; setOrderChecking(on); }

// "Opens Tue 9:15 AM" -> "Tue 9:15 AM", for use inside a sentence.
function openWhen(ms) {
  return (ms?.nextOpenLabel || "").replace(/^Opens\s+/i, "") || "the next open";
}

// Which price an order for the open gets, for use inside a sentence. From 9:10
// the opening price is already being fixed, so an order placed then gets the
// next one (first_price_ms in handlers/match-orders.py).
function openPriceWords(ms) {
  const wait = ms?.nextOpenAt ? ms.nextOpenAt - serverNow() : Infinity;
  return wait <= 5 * 60_000 ? "the first price after the open" : "the opening price";
}

const noPriceMsg = (symbol) => `There is no price for ${symbol} right now. Try again in a moment.`;

// The typed limit in the exchange's price steps, and an error when it lies
// outside the exchange's band for this share. place_limit_order does the same.
function fitLimit(symbol, side, typedPaise, refPaise) {
  const b = limitBounds(limitRange(symbol), refPaise);
  if (!b) return { limitPaise: typedPaise };
  const limitPaise = toStep(side, typedPaise, b.step);
  const error = limitPaise >= b.low && limitPaise <= b.high ? null
    : `Limit must be within ${b.pct}% of the ${b.of} (${formatPrice(b.low)} to ${formatPrice(b.high)}).`;
  return { limitPaise, error, rounded: limitPaise !== typedPaise ? { typedPaise, step: b.step } : null };
}

// The range in words, for beside the price box.
function limitRangeWords(symbol, lastPaise) {
  const b = limitBounds(limitRange(symbol), lastPaise);
  return b ? `It must be between ${formatPrice(b.low)} and ${formatPrice(b.high)}.` : "";
}

// Said where the order is shown before it is sent.
function roundedLine(plan) {
  return plan.rounded ? `${formatPrice(plan.rounded.typedPaise)} is rounded to ${formatPrice(plan.limitPaise)}, this share moves in steps of ${formatPrice(plan.rounded.step)}.` : "";
}

// Shares already promised to queued SELL orders. null = couldn't load them;
// the server checks again either way.
async function queuedSellQty(symbol) {
  const orders = await listPendingOrders().catch(() => null);
  if (!Array.isArray(orders)) return null;
  return orders
    .filter(o => o.symbol === symbol && o.side === "SELL")
    .reduce((sum, o) => sum + Number(o.qty || 0), 0);
}

// The price a market order will book, and whether it is live. apply_trade
// books the server's quote_cache row, which /api/live-quote keeps within 5 s
// of Yahoo during market hours and which this page's own 12 s poll keeps
// warm. So the quote the page already holds is the one the server has, and
// fetching again is only needed when it is older than 20 s.
//
// Until 19 Oct this always called /api/live-quote with nocache=1 (a forced
// Yahoo round trip from Mumbai) BEFORE the confirm box, again at execute,
// with a fake 400-900 ms "exchange latency" wait between. Measured over 7
// days: market orders took 5.7 s median (11.6 s p90) against 0.47 s for the
// one-RPC after-hours path, and 335 users cancelled while waiting.
// "live" mirrors the server's rule: not the exchange's previous-close row,
// and from a trade made today (IST).
const _istDay = (ms) => new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(ms));
async function freshTradeQuote(inst, { force = false } = {}) {
  const wire = inst.exchange === "BSE" && !inst.symbol.includes(".") ? `${inst.symbol}.BO` : inst.symbol;
  const held = force ? null : (getFreshCachedQuote(inst.symbol, 20_000) || getFreshCachedQuote(wire, 20_000));
  if (held && held.source !== "synthetic" && held.pricePaise > 0 && held.ts) {
    return {
      pricePaise: held.pricePaise,
      live: held.source !== "nse_eod" && _istDay(held.ts) === _istDay(Date.now()),
    };
  }
  // Bounded: while this awaits, _tradeInFlight is set and every further tap
  // on Buy is ignored. 8 s, then the order goes on without a fresh quote
  // (the server checks the price again either way). Cache-first: a row the
  // server refreshed in the last 5 s is as fresh as Yahoo gets.
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 8000);
  try {
    // force: the server said its copy is over a minute old (apply_trade's
    // rule), so skip every cache and ask the source.
    // The bare symbol, not the .BO wire name: apply_trade books
    // quote_cache[inst.symbol], and live-quote writes the row under the name
    // it was asked for (it tries .NS, then .BO). Asking for SYMBOL.BO left
    // the row apply_trade reads stale, so BSE-only stocks were refused twice.
    const r = await fetch(`/api/live-quote?symbols=${encodeURIComponent(inst.symbol)}${force ? "&nocache=1" : ""}`, { cache: "no-store", signal: ctrl.signal });
    const d = await r.json();
    const q = d?.quotes?.[inst.symbol];
    if (!q || !(q.price > 0)) return null;
    return {
      pricePaise: Math.round(q.price * 100),
      live: q.source !== "nse_eod" && !!q.ts_ms && _istDay(q.ts_ms) === _istDay(Date.now()),
    };
  } catch { return null; }
  finally { clearTimeout(timer); }
}

async function reviewTrade(inst, symbol, curPrice, holding) {
  if (_tradeInFlight) {
    console.warn("[trade] ignored a second submit while one is in flight");
    track("order_result", symbol, { outcome: "ignored_in_flight", ok: false, side: ui.side, path: orderPath(inst) });
    return;
  }
  inFlight(true);
  // Busy from the first tap until this returns: the checks below can wait on
  // the network for several seconds before anything else shows.
  setTradeBusy("Checking…");
  orderStart(symbol, {
    side: ui.side, path: orderPath(inst),
    qty: qtySelectorHandle?.get?.() ?? ui.qty,
    price_paise: curPrice || null,
    limit_paise: ui.orderType === "LIMIT" && parseFloat(ui.limitPrice) > 0 ? Math.round(parseFloat(ui.limitPrice) * 100) : null,
    market_open: !!marketStatus().open,
  });
  try {
    return await _reviewTrade(inst, symbol, curPrice, holding);
  } finally {
    inFlight(false);
    setTradeBusy(null);
  }
}

// The words on the order button when nothing is in flight.
function tradeBtnLabel() {
  const buy = ui.side === "BUY";
  if (!marketStatus().open) return ui.orderType === "LIMIT" ? `Queue ${buy ? "buy" : "sell"} limit` : `Queue ${buy ? "buy" : "sell"} at open`;
  return ui.orderType === "LIMIT" ? `Place ${buy ? "Buy" : "Sell"} limit` : `Review ${buy ? "Buy" : "Sell"} order`;
}

// Show (label) or clear (null) the order button's busy state. The button is
// changed on the spot, and the page template draws the same thing from
// _tradeBusy, so a redraw while the order is in flight cannot undo it. The
// fund page has no such button; then only the flag is kept.
function setTradeBusy(label) {
  _tradeBusy = label || null;
  const btn = document.getElementById("place-trade-btn");
  if (!btn) return;
  if (_tradeBusy) {
    btn.disabled = true;
    btn.setAttribute("data-busy", "");
    btn.textContent = _tradeBusy;
  } else {
    btn.removeAttribute("data-busy");
    btn.disabled = false;
    btn.textContent = tradeBtnLabel();
  }
}

// The morning of a split (data/splitDay.js): "" or why this order has to wait.
const splitStop = (symbol, madeAt = null) => orderStop(getState(), symbol, getCachedQuotes([symbol])[symbol], madeAt);

async function _reviewTrade(inst, symbol, curPrice, holding) {
  const from = location.pathname;
  const plan = await checkOrder(inst, symbol, curPrice, holding, { askPast: false });
  if (!plan) return;
  // He went to another page during the checks: no box over that one.
  if (location.pathname !== from) { orderEnd("cancelled", { at: "left_page" }); return; }
  showConfirm(inst, symbol, plan);
}

// Every check before an order, and how it will go in. Returns a plan
//   { path: "amo" | "limit" | "market", side, qty, ... }
// or null after telling the student why not (say: a toast, unless the new
// look's order steps show it in place). Changes nothing on the server.
async function checkOrder(inst, symbol, curPrice, holding, {
  qty = qtySelectorHandle?.get?.() ?? ui.qty,
  short = !!qtySelectorHandle?.short?.(),
  say = toast,
  askPast = true,      // false: the Confirm box says that a limit is past the market price
} = {}) {
  const side = ui.side;
  const stop = splitStop(symbol);
  if (stop) { say({ kind: "error", message: stop, duration: 6000 }); return null; }
  if (splitToday(symbol)) curPrice = getCachedQuotes([symbol])[symbol]?.pricePaise || curPrice;   // not the one drawn before 09:13
  const madeAt = +serverNow();
  // Cash does not cover one whole share: say that, not "Enter a valid quantity."
  if (side === "BUY" && short) {
    const cashPaise = getState().portfolio?.cashPaise || 0;
    say({ kind: "info", duration: 6000, message: `One share of ${symbol} is ${formatRupees(curPrice, { showDecimals: true })} and you have ${formatRupees(cashPaise, { showDecimals: true })} in cash. Shares are bought whole, so pick one priced under your cash.` });
    return null;
  }
  if (!qty || qty <= 0) { say({ kind: "error", message: "Enter a valid quantity." }); return null; }
  if (side === "SELL" && (!holding || holding.qty < qty - 1e-9)) {
    say({ kind: "error", message: `You only hold ${holding?.qty || 0}.` });
    return null;
  }
  if (side === "SELL" && inst.kind !== "MF") {
    const queued = await queuedSellQty(symbol);
    if (queued > 0 && holding.qty - queued < qty - 1e-9) {
      say({ kind: "error", message: `You hold ${formatQty(holding.qty, inst.kind)} but ${formatQty(queued, inst.kind)} are already queued to sell. Cancel that order first.`, duration: 6000 });
      return null;
    }
  }

  // ---- After-hours AMO path --------------------------------------------
  // Mirror Groww: when NSE is closed, we never call apply_trade — we queue
  // the order, and the matcher fills it after the open at the opening price
  // of the day (admin_fill_order_at_open), not at the price of that minute.
  // This also sidesteps the apply_trade RPC hang that happens out-of-hours.
  const ms = marketStatus();
  if (!ms.open) {
    // Market tab = fill at the opening price; Limit tab = an AMO at the
    // user's price.
    const atOpen = ui.orderType !== "LIMIT";
    // An empty limit box asks for a price. It never takes the one on screen.
    const limitRupees = atOpen ? curPrice / 100 : parseFloat(ui.limitPrice);
    if (!atOpen && !(limitRupees > 0)) {
      say({ kind: "error", message: "Enter a valid limit price." });
      return null;
    }
    if (atOpen && !(curPrice > 0)) { say({ kind: "error", message: noPriceMsg(symbol) }); return null; }
    let limitPaise = Math.round(limitRupees * 100);
    if (!Number.isFinite(limitPaise) || limitPaise <= 0) {
      say({ kind: "error", message: "Couldn't read the AMO price. Edit the limit price field and try again." });
      return null;
    }
    const fit = inst.kind === "MF" || atOpen ? null : fitLimit(symbol, side, limitPaise, curPrice);
    if (fit?.error) { say({ kind: "error", message: fit.error, duration: 6000 }); return null; }
    if (fit) limitPaise = fit.limitPaise;
    const holdPaise = Math.round(qty * limitPaise * (atOpen ? 1.2 : 1));
    if (side === "BUY" && holdPaise > (getState().portfolio?.cashPaise || 0)) {
      say({ kind: "error", message: atOpen
        ? `Not enough cash. The price can open higher when the market opens, so this order needs ${formatRupees(holdPaise, { showDecimals: true })} (20% more than now) set aside until it fills; you get the rest back. Buy fewer shares, or choose Limit and set your own price.`
        : "Not enough cash to reserve for this AMO.", duration: 6000 });
      return null;
    }
    return { path: "amo", madeAt, side, qty, atOpen, limitPaise, rounded: fit?.rounded, holdPaise, pricePaise: curPrice, when: openWhen(ms), openPrice: openPriceWords(ms), opensAt: +(ms.nextOpenAt || 0) };
  }

  // ---- Limit order path — DB RPC reserves cash and records order --------
  if (ui.orderType === "LIMIT") {
    const limitRupees = parseFloat(ui.limitPrice);
    if (!Number.isFinite(limitRupees) || limitRupees <= 0) {
      say({ kind: "error", message: "Enter a valid limit price." });
      return null;
    }
    let limitPaise = Math.round(limitRupees * 100);
    const fit = inst.kind === "MF" ? null : fitLimit(symbol, side, limitPaise, curPrice);
    if (fit?.error) { say({ kind: "error", message: fit.error, duration: 6000 }); return null; }
    if (fit) limitPaise = fit.limitPaise;
    console.info("[limit] click fired", { symbol, side, qty, limitRupees, limitPaise, curPrice });
    // Basic UX sanity: BUY limit above current price or SELL limit below
    // current price would fire immediately — still valid, but warn once.
    const wouldFireNow = curPrice > 0 && (
      (side === "BUY" && curPrice <= limitPaise) ||
      (side === "SELL" && curPrice >= limitPaise));
    if (wouldFireNow && askPast) {
      const atMarket = curPrice === limitPaise;
      const mine = `Your ${side === "BUY" ? "buy" : "sell"} limit of ${formatPrice(limitPaise)} is already`;
      // An in-app box, not the native confirm() (O14): a mobile WebView can
      // dismiss confirm() with no input at all, which read as a dead button.
      const ok = "ok" === await askChoice({
        title: atMarket ? "Limit is at the market price" : "Limit is past the market price",
        body: atMarket
          ? `${mine} at the market price, so it will fill straight away.`
          : `${mine} ${side === "BUY" ? "above" : "below"} the market (${formatPrice(curPrice)}), so it will fill straight away at about the market price.`,
        okLabel: "Place anyway",
        cancelLabel: "Edit price",
      });
      if (!ok) {
        orderEnd("cancelled", { at: "limit_past_market" });
        const input = document.getElementById("limit-price-input");
        if (input) { input.focus(); input.select?.(); }
        return null;
      }
    }
    return { path: "limit", madeAt, side, qty, limitPaise, rounded: fit?.rounded, pricePaise: curPrice, firesNow: wouldFireNow };
  }

  // ---- Market order path — existing flow --------------------------------
  // Market orders book the server's latest price, so there must be a live
  // one. Stocks with no feed today (mostly SME) can only take limit orders.
  const fresh = await freshTradeQuote(inst);
  if (fresh && !fresh.live) {
    // Do the switch for them. The old toast said "Switch to Limit" and
    // stayed up for 7 s, so a user who did switch saw it sitting over the
    // Limit tab and read it as the Limit order failing too.
    ui.orderType = "LIMIT";
    ui.limitPrice = (fresh.pricePaise / 100).toFixed(2);
    render(inst, symbol);
    say({ kind: "info", message: isUi2()
      ? `${symbol} has not traded today. Your order waits at the last price, ${formatPrice(fresh.pricePaise)}. Change it if you like.`
      : `${symbol} hasn't traded yet today, so there's no live price for a market order. Switched to Limit at the last price (${formatPrice(fresh.pricePaise)}). Check the price, then place it.`, duration: 7000 });
    return null;
  }
  if (fresh) curPrice = fresh.pricePaise;
  if (!(curPrice > 0)) { say({ kind: "error", message: noPriceMsg(symbol) }); return null; }
  if (side === "BUY" && Math.round(qty * curPrice) > getState().portfolio.cashPaise) {
    say({ kind: "error", message: "Not enough cash." });
    return null;
  }
  return { path: "market", madeAt, side, qty, pricePaise: curPrice };
}

// Send a plan from checkOrder. Every order goes straight in here (the old look
// asks in its Confirm box first, see showConfirm). o.quiet: the order
// steps say how it went in their own slider: o.onBooked(message, result) once
// the order is in, o.onFailed(message) if it is not, and no toast either way.
async function sendOrder(inst, symbol, plan, o = {}) {
  const { side, qty } = plan;
  const fail = (message, duration) => {
    if (o.quiet) { orderEnd("error", { error: String(message).slice(0, 200) }); o.onFailed?.(message); }
    else toast({ kind: "error", message, ...(duration ? { duration } : {}) });
  };
  const stop = splitStop(symbol, plan.madeAt);
  if (stop) { fail(stop, 6000); return; }
  if (plan.path === "market") return executeTrade(inst, side, qty, plan.pricePaise, o);

  if (plan.path === "amo") {
    const { atOpen } = plan;
    let { limitPaise } = plan;
    const from = location.pathname;
    // The button says what is happening while the order is sent. reviewTrade
    // clears it when this returns, whichever way it ends.
    if (!o.quiet) setTradeBusy("Queuing your order…");
    try {
      console.log("[AMO] placing", { symbol, side, qty, limitPaise });
      // Generous 25 s timeout. Supabase cold-start + edge-function
      // routing from India to an EU/US region can legitimately take
      // 8-15 s the first time in a session; 12 s was too tight and
      // made successful AMOs look like failures. At 25 s anything
      // that hasn't come back is genuinely broken.
      const res = await withRequestTimeout(
        () => placeLimitOrder({ symbol, side, qty, limitPricePaise: limitPaise, orderType: atOpen ? "AMO_MARKET" : "LIMIT" }),
        { timeoutMs: ORDER_TIMEOUT_MS, timeoutMessage: ORDER_TIMEOUT_MSG },
      ).catch(async (e) => {
        if ((e?.isTimeout || e?.message === ORDER_TIMEOUT_MSG) && await orderLandedAfterTimeout(symbol, side, qty, e.key)) return { recovered: true };
        throw e;
      });
      console.log("[AMO] placed", res);
      if (!atOpen && res?.limit_price_paise > 0) limitPaise = Number(res.limit_price_paise);   // as it was booked
      headsUpPlaced(symbol, side);
      const message = (atOpen
        ? `Queued: ${side} ${formatQty(qty, inst.kind)} ${symbol} at the open (${plan.when}).`
        : `AMO queued: ${side} ${formatQty(qty, inst.kind)} ${symbol} @ ${formatPrice(limitPaise)}. Fills from the open (${plan.when}) once the price gets there.`) + earlierLine(res);
      // The steps play their "queued" moment before the page changes.
      if (o.quiet) await o.onBooked?.(message, { pricePaise: atOpen ? plan.pricePaise : limitPaise });
      else toast({ kind: "success", message, duration: 5000 });
      // Refresh local state from DB so the user sees the cash reservation
      // reflected in the UI (portfolio cashPaise drops by the reserve
      // amount). Without this, the page still shows full cash and the
      // user thinks nothing happened. Best-effort — don't block the nav.
      await reloadAfterOrder();
      // Navigate to portfolio so the queued order is visible in the
      // "Pending limit orders" card — gives the user concrete evidence
      // the AMO landed, not just a toast. Not if the
      // student went on reading elsewhere.
      if (location.pathname === from) go("/portfolio");
      if (!await noteAfterOrder({ symbol, side, qty, pricePaise: atOpen ? plan.pricePaise : limitPaise }))
        offerPushLater({ symbol, path: "amo", when: plan.when });
    } catch (e) {
      console.error("[AMO] placeLimitOrder failed:", e);
      fail(e?.message || "Could not queue AMO. Check console for details.", 6000);
    }
    return;
  }

  // Limit, market open. Mirror AMO's 25-s Promise.race timeout pattern. The
  // LIMIT path previously did a bare `await placeLimitOrder(...)` with no
  // timeout, and placeLimitOrder calls a Supabase RPC that is KNOWN
  // to hang indefinitely when the session has silently expired (see
  // the comment block at features/limitOrders.js:62-64). With no
  // timeout, the await never resolves, no success toast fires, no
  // catch runs — button permanently stuck at "Processing…".
  // The 25-s race guarantees one of three toasts: success, explicit
  // error, or timeout-error.
  let { limitPaise } = plan;
  if (!o.quiet) setTradeBusy("Placing your limit order…");
  try {
    const res = await withRequestTimeout(
      () => placeLimitOrder({ symbol, side, qty, limitPricePaise: limitPaise }),
      { timeoutMs: ORDER_TIMEOUT_MS, timeoutMessage: ORDER_TIMEOUT_MSG },
    ).catch(async (e) => {
      if ((e?.isTimeout || e?.message === ORDER_TIMEOUT_MSG) && await orderLandedAfterTimeout(symbol, side, qty, e.key)) return { recovered: true };
      throw e;
    });
    if (res?.limit_price_paise > 0) limitPaise = Number(res.limit_price_paise);   // as it was booked
    headsUpPlaced(symbol, side);
    const message = `${side} limit placed: ${formatQty(qty, inst.kind)} ${symbol} @ ${formatPrice(limitPaise)}. Fills automatically when market crosses.${earlierLine(res)}`;
    if (o.quiet) o.onBooked?.(message, { pricePaise: limitPaise });
    else toast({ kind: "success", message });
    reloadAfterOrder();           // the page stays: show the cash that is held
    if (!await noteAfterOrder({ symbol, side, qty, pricePaise: limitPaise }))
      offerPushLater({ symbol, path: "limit" });
  } catch (e) {
    console.error("[limit] placeLimitOrder failed:", e);
    fail(e?.message || "Could not place limit order.");
  }
}

// The new look's order steps (./orderSteps.js). Step 1 asks for a plan, step
// 2 shows it, and the slider sends it. One order at a time, as reviewTrade.
async function checkForSteps(inst, symbol, curPrice, holding, opts) {
  if (_tradeInFlight) {
    track("order_result", symbol, { outcome: "ignored_in_flight", ok: false, side: ui.side, path: orderPath(inst) });
    return null;
  }
  inFlight(true);
  orderStart(symbol, {
    side: ui.side, path: orderPath(inst), qty: opts.qty, steps: true,
    price_paise: curPrice || null,
    limit_paise: ui.orderType === "LIMIT" && parseFloat(ui.limitPrice) > 0 ? Math.round(parseFloat(ui.limitPrice) * 100) : null,
    market_open: !!marketStatus().open,
  });
  try {
    return await checkOrder(inst, symbol, curPrice, holding, opts);
  } finally {
    inFlight(false);
  }
}

// Busy from the slide until the order is in or has failed; not through the
// coach's reply after a fill, which can take seconds.
async function sendFromSteps(inst, symbol, plan, { onBooked, onFailed } = {}) {
  if (_tradeInFlight) { onFailed?.("Another order is still being placed. Wait for it, then try again."); return; }
  inFlight(true);
  let held = true;
  const release = () => { if (held) { held = false; inFlight(false); } };
  try {
    if (plan.path === "mf") {
      try {
        await sendMfOrder(inst, plan.side, plan.qty, plan.navPaise, plan.amountPaise, plan.sellAll, (message) => { release(); return onBooked?.(message, {}); });
      } catch (e) {
        console.error("[mf-order]", e);
        const message = e?.message || "Couldn't place the fund order.";
        orderEnd("error", { error: String(message).slice(0, 200) });
        release();
        onFailed?.(message);
      }
      return;
    }
    await sendOrder(inst, symbol, plan, {
      quiet: true,
      onBooked: (message, res) => { release(); return onBooked?.(message, res); },
      onFailed: (message) => { release(); onFailed?.(message); },
    });
  } finally {
    release();
  }
}

/** The steps gave up on an order (back, close): end the attempt that was started. */
function stepsCancelled(at) { orderEnd("cancelled", { at }); }
/** The steps showed a check's error in place of a toast: record it as the toast would. */
function stepsError(message) { orderEnd("error", { error: String(message || "").slice(0, 200) }); }

// What a limit order does, for the Confirm box.
function limitLine({ side, limitPaise, pricePaise, firesNow }) {
  const buy = side === "BUY", limit = formatPrice(limitPaise);
  if (firesNow) return `Virtual money. Your limit is already ${limitPaise === pricePaise ? "at" : buy ? "above" : "below"} the market price (${formatPrice(pricePaise)}), so it will fill straight away at about the market price.`;
  return buy
    ? `Virtual money. It buys once the price is ${limit} or lower. The cash is set aside until then.`
    : `Virtual money. It sells once the price is ${limit} or higher.`;
}
// The same for an order placed while the market is closed.
function closedLine(plan) {
  const buy = plan.side === "BUY";
  if (!plan.atOpen) return `The market opens ${plan.when}. ${limitLine(plan)}`;
  return `Virtual money. It ${buy ? "buys" : "sells"} at ${plan.openPrice} (${plan.when}).${buy ? ` Until then ${formatPrice(plan.holdPaise)} is set aside, 20% more than now, because the price can open higher. You get the rest back.` : ""}`;
}

// Why the box no longer says what would happen, or "": the market opened or
// closed while it was open, or the opening it names is over.
function boxTooOld(plan) {
  const ms = marketStatus(), again = "Nothing was ordered. Check the order and place it again.";
  if (ms.open !== (plan.path !== "amo")) return `The market ${ms.open ? "opened" : "closed"} in the meantime. ${again}`;
  if (ms.open) return "";
  if (+(ms.nextOpenAt || 0) !== plan.opensAt) return `The market now opens ${openWhen(ms)}. ${again}`;
  return plan.atOpen && openPriceWords(ms) !== plan.openPrice ? `It is too late for the opening price. ${again}` : "";
}

// The second tap of a double tap lands on the box that has just come up, often
// right on Confirm. For this long the box takes no tap.
const BOX_DEAF_MS = 350;

// The old look's step between the button and the order, for every order. The
// new look has its own two steps (./orderSteps.js).
function showConfirm(inst, symbol, plan) {
  const modalRoot = document.getElementById("modal-root");
  const { side, qty } = plan;
  const closed = plan.path === "amo", limit = plan.path === "limit" || (closed && !plan.atOpen);
  const curPrice = limit ? plan.limitPaise : plan.pricePaise;
  const total = Math.round(qty * curPrice);
  const hu = headsUpFor(inst, symbol, { side, qty, pricePaise: curPrice, holdPaise: closed && plan.atOpen && side === "BUY" ? plan.holdPaise : null });
  noteHeadsUp(symbol, side, hu, "confirm");

  modalRoot.innerHTML = `
    <div class="modal-overlay" id="confirm-overlay" role="dialog" aria-modal="true">
      <div class="modal" style="max-width: 440px;">
        <div class="modal-head">
          <div class="modal-icon ${side === "BUY" ? "success" : "warn"}">${side === "BUY" ? "✓" : "↓"}</div>
          <div>
            <div class="text-xs uppercase font-bold" style="color: ${side === "BUY" ? "var(--up-ink)" : "var(--down-ink)"};">${side}${limit ? " limit" : ""} order</div>
            <h2>Confirm your ${limit ? "limit " : ""}${side.toLowerCase()}</h2>
          </div>
        </div>
        <div class="modal-body">
          <div class="intervention-data">
            <div class="flex items-center justify-between">
              <div>
                <div class="dim text-xs uppercase">Instrument</div>
                <div class="font-semi" style="color: var(--text-strong);">${escapeHtml(inst.name)}</div>
                <div class="dim text-xs">${symbol}</div>
              </div>
              <div class="right">
                <div class="dim text-xs uppercase">Qty × ${limit ? "Limit" : "Price"}</div>
                <div class="font-mono font-bold" style="color: var(--text-strong);">${formatQty(qty, inst.kind)} × ${formatPrice(curPrice)}</div>
              </div>
            </div>
            <div style="margin-top: var(--sp-3); padding-top: var(--sp-3); border-top: 1px solid var(--border);">
              <div class="flex items-center justify-between">
                <span class="dim text-xs uppercase">${side === "BUY" ? "Total cost" : "Total proceeds"}</span>
                <span class="font-mono font-bold" style="font-size: var(--text-xl); color: ${side === "BUY" ? "var(--down-ink)" : "var(--up-ink)"};">
                  ≈ ${side === "BUY" ? "−" : "+"}${formatPrice(total)}
                </span>
              </div>
            </div>
          </div>
          ${hu ? headsUpSlotHtml(hu, "trade-nudge-slot") : ""}
          <p class="text-xs dim" style="text-align: center;">${limit || closed ? [roundedLine(plan), closed ? closedLine(plan) : limitLine(plan)].filter(Boolean).join(" ") : `Virtual money. Executes at the live price when you confirm (about ${formatPrice(curPrice)}). Coach reflection follows.`}</p>
        </div>
        <div class="modal-foot">
          <button class="btn btn-outline" id="cancel-btn">Cancel</button>
          <button class="btn ${side === "BUY" ? "btn-buy" : "btn-sell"}" id="confirm-btn">Confirm ${side}</button>
        </div>
      </div>
    </div>
  `;

  const overlay = modalRoot.querySelector("#confirm-overlay");
  const close = () => { window.removeEventListener("ss:order-settled", onSettled); gone(); modalRoot.innerHTML = ""; };
  const gone = openLayer((how) => dismiss(how), { alive: () => overlay.isConnected });
  track("trade_modal", symbol, { action: "open", side });
  const dismiss = (how) => {
    track("trade_modal", symbol, { action: how, side });
    if (hu) logEvent("trade_headsup", symbol, { action: "cancelled", key: hu.key, sev: hu.severity, side, where: "confirm" });
    orderEnd("cancelled", { at: "confirm_" + how });
    close();
    if (plan.firesNow && how === "cancel") { const el = document.getElementById("limit-price-input"); el?.focus(); el?.select?.(); }
  };
  // This order was sent before without an answer, and now it is known to be in
  // (features/unclearOrders.js tells him): Confirm would place a second one.
  const onSettled = (e) => {
    if (!overlay.isConnected) window.removeEventListener("ss:order-settled", onSettled);
    else if (e.detail?.symbol === symbol && e.detail.side === side) dismiss("settled");
  };
  window.addEventListener("ss:order-settled", onSettled);
  const upAt = performance.now(), deaf = () => performance.now() - upAt < BOX_DEAF_MS;
  onBackdropClick(overlay, () => { if (!deaf()) dismiss("backdrop"); });
  modalRoot.querySelector("#cancel-btn").addEventListener("click", () => { if (!deaf()) dismiss("cancel"); });
  modalRoot.querySelector("#confirm-btn").addEventListener("click", () => {
    if (deaf()) return;
    track("trade_modal", symbol, { action: "confirm", side });
    close();
    const old = boxTooOld(plan);
    if (old) { toast({ kind: "error", message: old, duration: 6000 }); return; }
    if (limit || closed) { sendConfirmedLimit(inst, symbol, plan); return; }   // sendOrder notes the heads-up itself
    const stop = splitStop(symbol, plan.madeAt);
    if (stop) { toast({ kind: "error", message: stop, duration: 6000 }); return; }
    headsUpPlaced(symbol, side);
    sendConfirmedTrade(inst, side, qty, curPrice);
  });
  setTimeout(() => modalRoot.querySelector("#confirm-btn")?.focus(), 50);
}

// The limit order, or one for the open, after Confirm: one at a time, and the button stays busy.
async function sendConfirmedLimit(inst, symbol, plan) {
  if (_tradeInFlight) { orderEnd("ignored_in_flight"); return; }
  inFlight(true);
  try { await sendOrder(inst, symbol, plan); }
  finally { inFlight(false); setTradeBusy(null); }
}

// The market order after Confirm: the same, until it is booked or refused. Not
// through Saathi's note after it, which can take seconds.
async function sendConfirmedTrade(inst, side, qty, pricePaise) {
  if (_tradeInFlight) { orderEnd("ignored_in_flight"); return; }
  inFlight(true);
  setTradeBusy("Placing your order…");
  let held = true;
  const release = () => { if (held) { held = false; inFlight(false); setTradeBusy(null); } };
  try { await executeTrade(inst, side, qty, pricePaise, { onAnswer: release }); }
  finally { release(); }
}

async function executeTrade(inst, side, qty, pricePaise, o = {}) {
  // Market order: the server books its own latest quote (apply_trade), so
  // the toast and the coach use the price it returns, not the screen's.
  // dbApplyTrade re-asks the server when a call is slow; say so, so nobody
  // taps again thinking it froze.
  const onSlow = () => toast({ kind: "info", message: "Slow connection, still placing your order. Don't tap again.", duration: 5000 });
  // Quiet (the order steps): the slider says how it went, not a toast.
  let booked = false;
  const fail = (message) => {
    if (o.quiet) { orderEnd("error", { error: String(message).slice(0, 200) }); o.onFailed?.(message); }
    else toast({ kind: "error", message });
  };
  window.addEventListener("ss:trade-slow", onSlow);
  try {
    // Key is generated ONCE at call time — deterministic for this click
    // intent. If the RPC times out and any internal layer retries, the
    // same key dedupes on the server. Math.random() used to be in here,
    // which defeated idempotency entirely.
    // After an order without an answer, the same one goes out with the key of
    // that one instead (applyTrade, features/unclearOrders.js).
    const clickTs = Date.now();
    const idempotencyKey = `${clickTs}_${inst.symbol}_${side}_${qty}`;

    if (!o.quiet) toast({ kind: "info", message: `Placing ${side.toLowerCase()} order…`, duration: 900 });

    // The price may have ticked while the confirm box was open. Free when
    // the page's quote is under 20 s old (see freshTradeQuote); otherwise
    // this also refreshes the server row apply_trade books from.
    let fillPrice = pricePaise;
    const fresh = await freshTradeQuote(inst);
    if (fresh) fillPrice = fresh.pricePaise;

    // Guard: if we reached here with no valid price (Tier-2 imported stock
    // with no seed series AND no live upstream), refuse the trade rather
    // than debit NaN from cash. This is the B3 NaN-fillPrice fix.
    if (!Number.isFinite(fillPrice) || fillPrice <= 0) {
      fail("No live price available right now. Try again in a moment.");
      return;
    }

    // The coach's detectors need the portfolio as it was BEFORE this trade
    // (state is replaced, never mutated, so this snapshot stays as it is).
    const before = getState();
    const holdingBefore = before.holdings[inst.symbol];
    // Judged at the moment of the decision, at the price the user accepted.
    // Real bars are usually loaded by now (trade box touch); if not, the
    // check runs after the fill instead and the trade carries no flags.
    let biases = realBars(inst.symbol) || inst.kind === "MF"
      ? evaluateDecision({ symbol: inst.symbol, side, qty, pricePaise: fillPrice }, before) : null;
    const place = () => applyTrade({
      symbol: inst.symbol, side, qty, pricePaise: fillPrice, idempotencyKey,
      biasFlags: (biases || []).map(biasFlag),
    });
    let txn;
    try {
      txn = await place();
    } catch (e) {
      // The server's price is over a minute old (nobody has had this stock
      // open lately): refresh it once and place the same order again. The
      // idempotency key makes a double booking impossible.
      if (!/more than a minute old/.test(String(e?.message || ""))) throw e;
      const again = await freshTradeQuote(inst, { force: true });
      if (again?.pricePaise > 0) fillPrice = again.pricePaise;
      txn = await place();
    }
    booked = true;
    const flagsSaved = !!biases;   // checked before the order, so the trade carries them
    const bookedPaise = Number(txn?.pricePaise) > 0 ? txn.pricePaise : fillPrice;
    const movedText = txn?.priceAdjusted
      ? ` (price moved from ${formatPrice(txn.shownPaise)})`
      : "";
    const words = `${side === "BUY" ? "Bought" : "Sold"} ${formatQty(qty, inst.kind)} ${inst.symbol} at ${formatPrice(bookedPaise)}${movedText}`;
    const filled = txn?.earlier ? `Your first order had gone in: ${words.charAt(0).toLowerCase()}${words.slice(1)}. No second one was placed.` : words;
    o.onAnswer?.();
    if (o.quiet) o.onBooked?.(filled, { pricePaise: bookedPaise, moved: !!txn?.priceAdjusted });
    else toast({ kind: "success", message: filled, duration: 4500 });

    const state = getState();
    const isFirstTrade = state.transactions.length === 1;
    if (!biases) {
      await Promise.race([primeRealCloses(inst.symbol), new Promise((r) => setTimeout(r, 4000))]);
      biases = evaluateDecision({ symbol: inst.symbol, side, qty, pricePaise: bookedPaise }, before);
    }
    const msg = await coach({ type: side, symbol: inst.symbol, qty, pricePaise: bookedPaise, txnId: txn?.id, isFirstTrade, holdingBefore, biases });
    recordCoachMessage(msg);
    const note = pickNote(biases);
    // The two "too much in one" patterns are saved but not counted (PATTERNS in coach/reportCardCore.js).
    if (note) showTradeNote(note, { name: inst.symbol, counted: flagsSaved && !/concentration$/.test(note.bias) });
  } catch (e) {
    if (booked) console.error("[trade] after the fill:", e);
    else fail(e.message || "Trade failed");
    console.error(e);
  } finally {
    window.removeEventListener("ss:trade-slow", onSlow);
  }
}

export { _tradeBusy, placeMfOrder, fundUnits, unitsWaiting, checkFundForSteps, orderStart, toast, promptSignupToTrade, openWhen, openPriceWords, limitRangeWords, roundedLine, freshTradeQuote, reviewTrade, tradeBtnLabel, clearTradeBusy, setOrderRedraw, checkForSteps, sendFromSteps, stepsCancelled, stepsError };
