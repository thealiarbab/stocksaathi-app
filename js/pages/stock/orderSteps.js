// The new look's way to buy or sell a share (the owner's pick, 21 Dec 2026:
// the stock page of direction A, the buying of direction B, and a slider in
// place of the last button). Two steps inside the order sheet:
//   1  "How many shares?"  a number pad, 25% / 50% / 75% / Max, the price type
//   2  "Check your order"  what it costs, Saathi's line, and a slider whose
//      track is a price line that turns green (red for a sale) as the knob
//      moves. Let go before the end and the knob springs back: nothing is sent.
//
// The page draws an empty <div id="o2" data-keep> in the sheet and mounts this
// once; morphHtml leaves a data-keep node alone, so a price poll never
// rebuilds the pad under a finger or the slider under a drag. The page calls
// update() after every redraw with fresh numbers, and this patches text only.
//
// The checks and the sending are the same code the old look runs
// (./orderFlow.js: checkForSteps, sendFromSteps).
//
// Funds take the same two steps (his decision of 22 December), typed in
// rupees. A fund has no market hours and no price of its own to set: the order
// waits for the next NAV. A buy is sent as the typed amount. Max redeems all
// free units (sellAll: the server takes every one, to the last decimal), not
// rupees turned back into units, or a small rest would stay.
import { pricesOnWay } from "../../state.js";
import { limitRangeOld, loadLimitRange } from "../../data/limitRange.js";
import { sharesBehind } from "../../data/splitDay.js";
import { icon } from "../../components/icons.js";
import { clock24 } from "../../components/figures.js";
import { fundRowName } from "../../data/funds.js";
import { track } from "../../features/track.js";
import { formatPrice, formatQty } from "../../money.js";
import { getState, getPortfolioValue } from "../../state.js";
import { headsUpFor, noteHeadsUp, headsUpPlaced } from "./headsUp.js";
import { escapeHtml } from "./html.js";
import { checkForSteps, checkFundForSteps, sendFromSteps, limitRangeWords, roundedLine, fundUnits, unitsWaiting, stepsCancelled, stepsError, promptSignupToTrade, toast } from "./orderFlow.js";
import { ui } from "./store.js";

const KNOB = 54;          // px, the knob's width (css/ui.css .o2-knob)
const PAD = 5;            // px between the knob and the track's edge
const READY = 0.9;        // past this, letting go places the order
const DONE_MS = 950;      // how long "Bought 5 at ..." shows before the sheet closes

const calm = () => window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const buzz = (pattern) => { try { navigator.vibrate?.(pattern); } catch {} };
const shortName = (inst, symbol) => (inst?.kind === "MF" ? fundRowName(inst) : String(inst?.name || symbol || "").replace(/\s+(Limited|Ltd\.?)$/i, ""));
const plural = (n, one, many) => (n === 1 ? one : many);

// The slider's line: a day that ends higher. A sale runs the same line upside down.
const RISE = [42, 38, 40, 34, 37, 31, 33, 35, 29, 31, 25, 27, 22, 24, 26, 20, 22, 17, 19, 15, 17, 12, 14, 9];

function shell() {
  const shut = `<small class="o2-shut" hidden>${icon("clock", { size: 14 })}<span></span></small>`;
  const key = (k) => `<button type="button" class="o2-key" data-o2-key="${k}">${k}</button>`;
  return `
    <div class="o2-steps">
      <section class="o2-step o2-s1" aria-label="How many">
        <div class="o2-top">
          <button type="button" class="u-tap o2-x" data-o2-close aria-label="Close" data-track="o2_close">${icon("close")}</button>
          <div class="o2-head"><b class="o2-title"></b>${shut}</div>
          <span class="o2-pips" aria-hidden="true"><i class="on"></i><i></i></span>
        </div>
        <div class="u-seg o2-side" role="group" aria-label="Buy or sell">
          <button type="button" data-o2-side="BUY">Buy</button>
          <button type="button" data-o2-side="SELL">Sell</button>
        </div>
        <p class="o2-note" hidden></p>
        <p class="o2-nav" hidden>${icon("calendar", { size: 16 })}<span></span></p>
        <div class="u-seg o2-type" role="group" aria-label="Price">
          <button type="button" data-o2-type="MARKET"></button>
          <button type="button" data-o2-type="LIMIT">My price</button>
        </div>
        <div class="o2-limit" hidden>
          <label class="u-num">₹<input id="limit-price-input" type="text" inputmode="none" autocomplete="off" aria-label="My price in rupees" /><small></small></label>
          <p></p>
        </div>
        <div class="o2-q">
          <span class="o2-ask"></span>
          <output class="o2-n u-num" aria-live="polite">1</output>
          <span class="o2-cost u-num"></span>
        </div>
        <div class="o2-chips">
          <button type="button" data-o2-pct="25">25%</button><button type="button" data-o2-pct="50">50%</button><button type="button" data-o2-pct="75">75%</button><button type="button" data-o2-pct="100">Max</button>
        </div>
        <div class="o2-keys">
          ${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(key).join("")}<button type="button" class="o2-key" data-o2-key="." aria-label="Point" hidden>.</button><span></span>${key(0)}<button type="button" class="o2-key" data-o2-key="del" aria-label="Delete">${icon("erase")}</button>
        </div>
        <div class="o2-foot">
          <p class="o2-hint" role="status"></p>
          <button type="button" class="u-pb buy o2-next" data-track="o2_next">Next: check the order</button>
        </div>
      </section>
      <section class="o2-step o2-s2" aria-label="Check your order" inert>
        <div class="o2-top">
          <button type="button" class="u-tap" data-o2-back aria-label="Back" data-track="o2_back">${icon("back")}</button>
          <div class="o2-head"><b>Check your order</b>${shut}</div>
          <span class="o2-pips" aria-hidden="true"><i class="on"></i><i class="on"></i></span>
        </div>
        <div class="o2-bill"></div>
        <p class="o2-say"><span class="o2-tile" role="img" aria-label="Saathi"></span><span class="o2-said"></span></p>
        <p class="o2-fine"></p>
        <p class="o2-err" role="alert" hidden></p>
        <div class="o2-foot">
          <div class="o2-slide">
            <div class="o2-fill"></div>
            <svg class="o2-line" aria-hidden="true" focusable="false">
              <defs><clipPath id="o2-clip"><rect x="0" y="0" width="0" height="56"/></clipPath></defs>
              <path class="o2-base" pathLength="1"/><path class="o2-lit" clip-path="url(#o2-clip)"/>
            </svg>
            <span class="o2-label"><b></b></span>
            <span class="o2-status" aria-live="polite"></span>
            <button type="button" class="o2-knob" data-track="o2_slide"><span class="o2-arrow"></span><span class="o2-ring"></span><span class="o2-tick">${icon("check")}</span></button>
          </div>
          <button type="button" class="o2-again" data-o2-back data-o2-change>Change the number</button>
        </div>
      </section>
    </div>`;
}

export function mountOrderSteps(el, first) {
  let c = first;
  const st = { step: 1, side: null, qty: 1, fresh: true, into: "qty", price: null, plan: null, checking: false, sending: false, done: false, p: 0, anim: 0, units: null, waiting: 0, touched: false };
  el.innerHTML = shell();
  el.classList.add("o2");
  const $ = (s) => el.querySelector(s);
  const s1 = $(".o2-s1"), s2 = $(".o2-s2");
  const num = $(".o2-n"), next = $(".o2-next"), hint = $(".o2-hint");
  const slide = $(".o2-slide"), knob = $(".o2-knob"), clip = $("#o2-clip rect");
  const limitBox = $(".o2-limit"), limitInput = $("#limit-price-input");

  // ---- numbers -------------------------------------------------------------
  const open = () => !!c.marketOpen;
  const buy = () => ui.side === "BUY";
  const fund = () => c.fund;
  const limited = () => !fund() && ui.orderType === "LIMIT";
  const limitPaise = () => (limited() ? Math.round(parseFloat(ui.limitPrice) * 100) || 0 : 0);
  // What one share takes from cash: the limit, the price plus 20% for an
  // at-the-open buy (place_limit_order holds that much), else the price.
  const unit = () => limitPaise() || (!open() && buy() ? Math.round(c.curPrice * 1.2) : c.curPrice);
  const held = () => c.holding?.qty || 0;
  const maxQty = () => (buy() ? (unit() > 0 ? Math.floor(c.cashPaise / unit()) : 0) : Math.floor(held()));

  // Funds: st.qty is rupees; st.units is set by 25% / 50% / 75% / Max.
  const rs = (v) => `₹${v.toLocaleString("en-IN")}`;
  const freeUnits = () => { const h = Number(c.holding?.qty) || 0; return st.waiting ? Math.max(0, +(h - st.waiting).toFixed(4)) : h; };
  const worth = (units) => Math.round(units * c.curPrice);
  const cashRs = () => Math.floor(c.cashPaise / 100);
  const minRs = () => (held() > 0 ? c.fund.minMore : c.fund.minFirst);
  const units = () => (c.curPrice > 0 ? st.units ?? (buy() ? fundUnits(st.qty * 100, c.curPrice, c.cashPaise) : +(st.qty * 100 / c.curPrice).toFixed(4)) : 0);
  const amountPaise = () => (st.units != null ? worth(st.units) : st.qty * 100);
  const amountWords = () => (st.units != null ? formatPrice(amountPaise()) : rs(st.qty));
  /** The four amounts under the number: those he can pay, or shares of the cash. */
  function amounts() {
    if (!buy() || c.fund.small) return [];
    const list = (held() > 0 ? [100, 500, 1000, 5000] : [500, 1000, 2500, 5000]).filter((v) => v >= minRs() && (!c.isAuthed || v <= cashRs()));
    return list.length > 1 ? list : [];
  }
  function startFund() {
    st.units = null; st.pct = null;
    if (buy()) st.qty = c.isAuthed ? Math.max(0, Math.min(c.fund.start, cashRs())) : c.fund.start;
    else takeUnits("100");
  }
  function takeUnits(pct) {
    const free = freeUnits();
    st.pct = pct;
    st.units = pct === "100" ? free : Math.floor(free * pct * 100) / 1e4;
    st.qty = Math.floor(worth(st.units) / 100);
  }

  function paintFund() {
    const b = buy(), n = units(), nav = c.curPrice, day = c.fund.navDay, shown = amountWords();
    if (num.textContent !== shown) num.textContent = shown;
    num.classList.toggle("zero", !(amountPaise() > 0));
    num.classList.toggle("long", shown.length > 10);
    $(".o2-cost").textContent = !(nav > 0) ? "" : amountPaise() > 0
      ? `About ${formatQty(n, "MF")} units at the NAV${day ? ` of ${day}` : ""}, ${formatPrice(nav)}`
      : `NAV${day ? ` of ${day}` : ""}: ${formatPrice(nav)}`;
    let text, warn = true;
    const amount = amountPaise(), free = freeUnits();
    if (!c.isAuthed) { text = "A free account starts with ₹1,00,000.00 of virtual money."; warn = false; }
    else if (!(nav > 0)) text = "NAV not available right now. Try again in a moment.";
    else if (b && c.fund.closed) text = c.fund.why;
    else if (b && amount > c.cashPaise) text = `That is more than your cash covers. You have ${formatPrice(c.cashPaise)} in cash.`;
    else if (b && amount > 0 && st.qty < minRs()) text = `The smallest amount for this fund is ${formatPrice(minRs() * 100)}.`;
    else if (b) { warn = false; text = `Cash ${formatPrice(c.cashPaise)}. ${held() > 0 ? `At least ${rs(c.fund.minMore)} more.` : `At least ${rs(c.fund.minFirst)} to start.`}`; }
    else if (!(held() > 0)) text = "You hold no units of this fund, so there is nothing to redeem.";
    else if (!(free > 0)) text = "All your units already wait to be redeemed.";
    else if (n > free + 1e-9) text = `You only hold ${formatQty(free, "MF")} units${st.waiting ? " that are free" : ""}.`;
    else { warn = false; text = `You hold ${formatQty(held(), "MF")} units, worth about ${formatPrice(worth(held()))}.${st.waiting ? ` ${formatQty(st.waiting, "MF")} of them already wait to be redeemed.` : ""}`; }
    if (!st.checking) { hint.textContent = text; hint.classList.toggle("warn", warn); }
    next.disabled = st.checking || (c.isAuthed && (warn || !(amount > 0) || !(n > 0)));
    next.className = `u-pb ${b ? "buy" : "sell"} o2-next`;
    next.textContent = c.isAuthed ? "Next: check the order" : "Sign up to invest";
    const list = amounts();
    [...el.querySelectorAll(".o2-chips button")].forEach((btn, i) => {
      const v = list[i], pct = btn.dataset.o2Pct;
      btn.hidden = !!list.length && v == null;
      btn.dataset.o2Rs = v ?? "";
      btn.textContent = v != null ? rs(v) : pct === "100" ? "Max" : `${pct}%`;
      btn.disabled = !c.isAuthed && !v ? true : !v && (b ? cashRs() < 1 : !(free > 0));
      btn.classList.toggle("on", v != null ? st.units == null && st.qty === v : st.pct === pct);
    });
  }

  // ---- step 1 ----------------------------------------------------------------
  function paintS1() {
    const b = buy();
    const name = shortName(c.inst, c.symbol);
    $(".o2-title").textContent = `${fund() ? (b ? "Invest in" : "Redeem") : b ? "Buy" : "Sell"} ${name}`;
    el.dataset.side = b ? "BUY" : "SELL";
    for (const btn of el.querySelectorAll("[data-o2-side]")) {
      const on = btn.dataset.o2Side === ui.side;
      btn.className = on ? `on ${b ? "b" : "s"}` : "";
      btn.setAttribute("aria-pressed", String(on));
      if (fund()) { btn.textContent = btn.dataset.o2Side === "BUY" ? "Invest" : "Redeem"; btn.hidden = btn.dataset.o2Side === "BUY" ? c.fund.closed : !(held() > 0); }
    }
    const navLine = $(".o2-nav");
    navLine.hidden = !fund();
    $(".o2-type").hidden = !!fund();
    if (fund()) navLine.lastElementChild.textContent = c.fund.note[b ? "BUY" : "SELL"];
    const notes = [];
    for (const el2 of el.querySelectorAll(".o2-shut")) {
      el2.hidden = open() || !!fund();
      el2.lastElementChild.textContent = `Market is closed. Opens ${clock24(c.openWhen)}.`;
    }
    if (c.inst.listed === false) notes.push("Not on StockSaathi's stock list now. It trades here only while the exchange still gives a real price.");
    if (c.rights) notes.push("Rights entitlement: it trades for a couple of weeks, then stops for good.");
    const note = $(".o2-note");
    note.textContent = notes.join(" ");
    note.hidden = !notes.length;

    const limit = limited();
    for (const btn of el.querySelectorAll("[data-o2-type]")) {
      const on = (btn.dataset.o2Type === "LIMIT") === limit;
      btn.className = on ? "on" : "";
      btn.setAttribute("aria-pressed", String(on));
    }
    el.querySelector('[data-o2-type="MARKET"]').textContent = open() ? "Market price" : "At the open";
    limitBox.hidden = !limit;
    if (!limit) st.into = "qty";
    el.classList.toggle("with-price", limit);
    paintInto();
    if (limit) {
      limitBox.querySelector("small").textContent = c.curPrice > 0 ? `Now ${formatPrice(c.curPrice)}` : "";
      if (st.price == null && document.activeElement !== limitInput) limitInput.value = ui.limitPrice ? inr(Number(ui.limitPrice).toFixed(2)) : "";
      limitBox.querySelector("p").textContent = !open()
        ? `Fills from the open once the price is ${b ? "at or below" : "at or above"} this.${rangeWords()}`
        : `${b ? "Buys when the price is at or below this." : "Sells when the price is at or above this."}${rangeWords()}`;
    }
    $(".o2-ask").textContent = fund() ? (b ? "How much?" : "How much to redeem?") : b ? "How many shares?" : "How many to sell?";
    paintQty();
  }

  // The exchange's range for this share, once it is known.
  function rangeWords() {
    if (limitRangeOld(c.symbol)) loadLimitRange(c.symbol).then((r) => { if (r && el.isConnected && st.step === 1) paintS1(); });
    const words = limitRangeWords(c.symbol, c.curPrice);
    return words && ` ${words}`;
  }

  // Commas while the digits after the point stay as they were typed.
  const inr = (t) => { const [a, b] = String(t).split("."); return `${a ? Number(a).toLocaleString("en-IN") : ""}${b == null ? "" : `.${b}`}`; };

  /** Which of the two the keys type into: the number, or the student's own price. */
  function paintInto() {
    limitBox.classList.toggle("on", st.into === "price");
    num.classList.toggle("caret", st.into === "qty" && limited());
    const dot = el.querySelector('[data-o2-key="."]');
    dot.hidden = st.into !== "price";
    dot.nextElementSibling.hidden = !dot.hidden;
  }

  // A key that cannot be: the number shakes and stays.
  function refuse(node) {
    if (calm()) return;
    node.classList.remove("no"); void node.offsetWidth; node.classList.add("no");
  }

  function paintQty() {
    if (fund()) { if (!st.touched && st.step === 1) startFund(); paintFund(); return; }
    const b = buy(), max = maxQty(), q = st.qty, shown = q.toLocaleString("en-IN");
    if (num.textContent !== shown) num.textContent = shown;
    num.classList.toggle("zero", q === 0);
    const lim = limitPaise();
    let cost = "";
    if (q === 0 && (lim || c.curPrice > 0)) cost = `${formatPrice(lim || c.curPrice)} each`;
    else if (q > 0 && c.curPrice > 0 && (lim || ui.orderType !== "LIMIT")) {
      if (lim) cost = `${formatPrice(q * lim)} at your price`;
      else if (!open() && b) cost = `${formatPrice(q * unit())} set aside (the price plus 20%)`;
      else cost = `${b ? "" : "About "}${formatPrice(q * c.curPrice)} ${q === 1 ? "for 1 share" : `at ${formatPrice(c.curPrice)} each`}`;
    }
    $(".o2-cost").textContent = cost;

    let text, warn = false, can = q > 0;
    if (!c.isAuthed) text = "A free account starts with ₹1,00,000.00 of virtual money.";
    else if (b && !(unit() > 0)) {
      text = "Waiting for a price."; can = false;
    } else if (b && max < 1) {
      text = `One share is ${formatPrice(unit())} and you have ${formatPrice(c.cashPaise)} in cash. Shares are bought whole.`;
      warn = true; can = false;
    } else if (b) {
      warn = q > max; can = can && !warn;
      text = warn ? `That is more than your cash covers. You can buy up to ${max}.` : `Cash ${formatPrice(c.cashPaise)}. You can buy up to ${max}.`;
    } else if (ui.orderType === "LIMIT" && !lim) {
      text = "Enter a valid limit price."; warn = true; can = false;
    } else if (!held()) {
      text = `You hold no ${shortName(c.inst, c.symbol)}, so there is nothing to sell.`;
      warn = true; can = false;
    } else {
      warn = q > max; can = can && !warn;
      text = warn ? `You hold ${formatQty(held(), c.inst.kind)}. You can sell up to ${max}.` : `You hold ${formatQty(held(), c.inst.kind)} ${plural(held(), "share", "shares")}.`;
    }
    if (!st.checking) {
      hint.textContent = text;
      hint.classList.toggle("warn", warn);
    }
    next.disabled = st.checking || (c.isAuthed && !can);
    next.className = `u-pb ${b ? "buy" : "sell"} o2-next`;
    if (!st.checking) next.textContent = c.isAuthed ? "Next: check the order" : "Sign up to trade";
    for (const btn of el.querySelectorAll("[data-o2-pct]")) {
      const v = Math.max(1, Math.floor(max * btn.dataset.o2Pct / 100));
      btn.disabled = !c.isAuthed || max < 1;
      btn.classList.toggle("on", st.pct === btn.dataset.o2Pct && max >= 1 && q === v);
    }
  }

  function setQty(q, { bump = true } = {}) {
    st.qty = Math.max(0, q);
    st.touched = true;
    if (fund()) st.units = null;
    else ui.qty = st.qty;
    paintQty();
    if (bump && !calm()) { num.classList.remove("bump"); void num.offsetWidth; num.classList.add("bump"); }
  }

  function press(k) {
    if (st.step !== 1 || st.checking) return;
    if (st.into === "price") { pressPrice(k); return; }
    if (k === ".") return;
    const now = k === "del" ? (st.fresh ? 0 : Math.floor(st.qty / 10)) : (st.fresh ? +k : st.qty * 10 + +k);
    if (now > (fund() ? 99999999 : 999999) && k !== "del") { refuse(num); return; }
    st.pct = null;
    setQty(now);
    st.fresh = false;
    paintQty();
  }

  // The same keys type the student's own price. The first one starts it anew.
  function pressPrice(k) {
    const t = st.price ?? "";
    const now = k === "del" ? (st.price == null ? "" : t.slice(0, -1)) : k === "." && !t ? "0." : t + k;
    if (!/^\d{0,7}(\.\d{0,2})?$/.test(now)) { refuse(limitBox); return; }
    setPrice(now.replace(/^0+(?=\d)/, ""));
    limitInput.value = inr(st.price);
  }

  function setPrice(t) {
    st.price = t;
    const v = parseFloat(t);
    // An emptied box is an empty price: the order check asks for one.
    ui.limitPrice = Number.isFinite(v) && v > 0 ? v : "";
    ui._limitDirty = true;
    paintQty();
  }

  function typeInto(what) {
    if (st.into === what) return;
    st.into = what;
    if (what === "qty") { st.price = null; st.fresh = true; }
    paintS1();
  }

  async function goNext() {
    if (!getState().isAuthed) { promptSignupToTrade(c.symbol); return; }
    if (st.checking || next.disabled) return;
    if (fund()) {
      const n = units();
      const plan = checkFundForSteps(c.symbol, { side: ui.side, qty: n, navPaise: c.curPrice, amountPaise: amountPaise(), words: amountWords(), holdPaise: buy() ? amountPaise() : worth(n), sellAll: !buy() && st.units != null && st.pct === "100" });
      if (plan) toStep2(plan);
      return;
    }
    st.checking = true;
    next.textContent = "Checking…";
    next.setAttribute("data-busy", "");
    paintQty();
    let said = null;
    const say = (o) => { said = o; if (o?.kind === "error") stepsError(o.message); };
    let plan = null;
    try {
      plan = await checkForSteps(c.inst, c.symbol, c.curPrice, c.holding, { qty: st.qty, short: buy() && maxQty() < 1, say });
    } finally {
      st.checking = false;
      next.removeAttribute("data-busy");
      paintS1();
    }
    if (said) { hint.textContent = said.message; hint.classList.add("warn"); }
    if (plan) toStep2(plan);
  }

  // ---- step 2 ----------------------------------------------------------------
  const row = (label, value, sub = "") => [label, value, sub];
  // A price tick changes a value or two: patch those, so the rows (and their
  // entrance) are built once per visit to step 2.
  function drawBill(rows) {
    const bill = $(".o2-bill");
    const same = bill.children.length === rows.length
      && rows.every(([label], i) => bill.children[i].firstElementChild?.textContent === label);
    if (!same) {
      bill.innerHTML = rows.map(([label, value, sub]) =>
        `<div><span>${escapeHtml(label)}</span><b class="u-num"><span>${escapeHtml(value)}</span><small>${escapeHtml(sub)}</small></b></div>`).join("");
      return;
    }
    rows.forEach(([, value, sub], i) => {
      const b = bill.children[i].lastElementChild;
      if (b.firstElementChild.textContent !== value) b.firstElementChild.textContent = value;
      if (b.lastElementChild.textContent !== sub) b.lastElementChild.textContent = sub;
    });
  }

  function paintBill() {
    const p = st.plan;
    if (!p) return;
    const b = p.side === "BUY";
    if (p.path === "mf") {
      const day = c.fund.navDay;
      drawBill([
        row(b ? "You are investing" : "You are redeeming", formatPrice(p.amountPaise), [shortName(c.inst, c.symbol), c.fund.version].filter(Boolean).join(", ")),
        row("NAV", formatPrice(p.navPaise), day),
        row("About", `${formatQty(p.qty, "MF")} units`),
        b ? row("Cash left", formatPrice(c.cashPaise - p.holdPaise)) : row("You get about", formatPrice(p.holdPaise)),
      ]);
      $(".o2-fine").textContent = `${c.fund.note[b ? "BUY" : "SELL"]} The exact ${b ? "units" : "amount"} ${b ? "come" : "comes"} with it. Virtual money.`;
      return;
    }
    const n = `${formatQty(p.qty, c.inst.kind)} ${plural(p.qty, "share", "shares")}`;
    const price = p.path === "market" ? c.curPrice || p.pricePaise : p.pricePaise;
    const rows = [row(b ? "You are buying" : "You are selling", n, c.inst.name || c.symbol)];
    let fine = "";
    if (p.path === "market") {
      const total = p.qty * price;
      rows.push(row("Price now", formatPrice(price)));
      rows.push(row(b ? "Cost" : "You get about", formatPrice(total)));
      rows.push(row(b ? "Cash left" : "Cash after", formatPrice(b ? c.cashPaise - total : c.cashPaise + total)));
      fine = "Fills at the market price the moment you slide. Virtual money.";
    } else if (p.path === "limit") {
      rows.push(row("Your price", formatPrice(p.limitPaise), c.curPrice > 0 ? `Now ${formatPrice(c.curPrice)}` : ""));
      rows.push(row(b ? "Cost at your price" : "You get at your price", formatPrice(p.qty * p.limitPaise)));
      fine = b ? `Waits until the price is ${formatPrice(p.limitPaise)} or lower. Cash for it is set aside now. Virtual money.` : `Waits until the price is ${formatPrice(p.limitPaise)} or higher. Virtual money.`;
    } else {
      rows.push(p.atOpen ? row("Price at the close", formatPrice(p.pricePaise)) : row("Your price", formatPrice(p.limitPaise)));
      if (b && p.atOpen) rows.push(row("Set aside until it fills", formatPrice(p.holdPaise), "20% extra, the price can open higher"));
      else rows.push(row(b ? "Cost" : "You get about", formatPrice(p.qty * p.limitPaise)));
      fine = p.atOpen
        ? `Waits for the open, ${clock24(p.when)}, and fills at ${p.openPrice}.${b ? " What is not used comes back." : ""} Virtual money.`
        : `Fills from the open, ${clock24(p.when)}, once the price gets to yours. Virtual money.`;
    }
    drawBill(rows);
    $(".o2-fine").textContent = [roundedLine(p), fine].filter(Boolean).join(" ");
  }

  // Saathi's line: the heads-up when one fits this order, else what the order
  // does to the student's money.
  function paintSay() {
    const p = st.plan;
    const price = p.path === "mf" ? p.navPaise : p.path === "market" ? c.curPrice || p.pricePaise : (p.limitPaise || p.pricePaise);
    const hu = headsUpFor(c.inst, c.symbol, { side: p.side, qty: p.qty, pricePaise: price, holdPaise: p.atOpen && p.side === "BUY" ? p.holdPaise : null });
    noteHeadsUp(c.symbol, p.side, hu, "steps");
    // fact_buy and fact_sell are the old look's one-line stat strips (joined
    // with dots); the bill above already shows the cash, so the step says the
    // same fact as a sentence. Warnings, cash_low and first_trade keep the
    // coach's own words.
    let text = hu?.text && !String(hu.key || "").startsWith("fact_") ? hu.text : "";
    if (!text) {
      const name = shortName(c.inst, c.symbol);
      if (p.side === "BUY") {
        const total = pricesOnWay().length || sharesBehind(getState()).length ? 0 : getPortfolioValue();
        const after = (held() + p.qty) * price;
        if (total > 0) text = `After this, ${name} is ${Math.min(100, (after / total) * 100).toFixed(1)}% of your money.`;
      } else if (c.holding) {
        const pl = Math.round(p.qty * (price - c.holding.avgCostPaise));
        const known = !pricesOnWay().includes(c.symbol) && !sharesBehind(getState()).includes(c.symbol);      // price and average of one share size
        const left = +(held() - p.qty).toFixed(4);
        if (p.path === "mf") text = `${left > 0 ? `You keep ${formatQty(left, "MF")} units.` : `This redeems all your ${name}.`} ${pl >= 0 ? "Profit" : "Loss"} on these: ${formatPrice(Math.abs(pl))}.`;
        else text = `${left > 0 ? `You keep ${formatQty(left, c.inst.kind)} ${plural(left, "share", "shares")}.` : `This sells all your ${name}.`}${known ? ` ${pl >= 0 ? "Profit" : "Loss"} on these: ${formatPrice(Math.abs(pl))}.` : ""}`;
      }
    }
    const box = $(".o2-say");
    box.hidden = !text;
    const warn = hu?.severity === "warn", tile = $(".o2-tile");
    box.classList.toggle("warn", warn);
    if (tile.dataset.i !== String(warn)) { tile.dataset.i = String(warn); tile.innerHTML = icon(warn ? "alert" : "saathi", { size: 18 }); }
    $(".o2-said").textContent = text;
  }

  function slideWords() {
    const p = st.plan;
    const b = p.side === "BUY";
    if (p.path === "mf") return `Slide to ${b ? "invest" : "redeem"} ${p.words}`;
    if (p.path === "market") return `Slide to ${b ? "buy" : "sell"} ${formatQty(p.qty, c.inst.kind)}`;
    if (p.path === "limit") return `Slide to place at ${formatPrice(p.limitPaise)}`;
    return p.atOpen ? "Slide to queue for the open" : `Slide to queue at ${formatPrice(p.limitPaise)}`;
  }

  function toStep2(plan) {
    st.plan = plan;
    st.wasOpen = open();
    st.step = 2;
    st.done = false;
    paintBill();
    paintSay();
    const err = $(".o2-err");
    err.hidden = true;
    err.textContent = "";
    $("[data-o2-change]").textContent = plan.path === "mf" ? "Change the amount" : "Change the number";
    $(".o2-label b").textContent = slideWords();
    knob.setAttribute("aria-label", `${slideWords()}. Or press Enter.`);
    slide.className = "o2-slide";
    $(".o2-arrow").innerHTML = icon(plan.side === "BUY" ? "rise" : "drop");
    el.dataset.step = "2";
    s1.inert = true;
    s2.inert = false;
    track("trade_modal", c.symbol, { action: "open", side: plan.side, steps: true });
    // Measure once the step is on screen (it has no width while hidden on a phone).
    // A short phone may have scrolled step 1: start step 2 at its top, then
    // bring the slider in if it is below the fold.
    const sheet = el.closest(".s2-sheet");
    if (sheet && sheet.scrollTop > 0) sheet.scrollTop = 0;
    requestAnimationFrame(() => {
      drawLine();
      setP(0);
      if (sheet && sheet.scrollHeight > sheet.clientHeight) slide.scrollIntoView({ block: "nearest" });
    });
  }

  // reason: why an order that was ready to send was dropped (null: it was sent).
  function toStep1(reason) {
    if (st.sending) return;
    if (reason && st.step === 2 && st.plan && !st.done) {
      stepsCancelled(reason);
      track("trade_modal", c.symbol, { action: reason === "steps_back" ? "back" : "close", side: st.plan.side, steps: true });
    }
    cancelAnimationFrame(st.anim);
    st.step = 1;
    st.plan = null;
    st.done = false;
    el.dataset.step = "1";
    s1.inert = false;
    s2.inert = true;
    paintS1();
  }

  // ---- the slider --------------------------------------------------------------
  const run = () => Math.max(1, slide.clientWidth - KNOB - 2 * PAD);

  function drawLine() {
    const w = slide.clientWidth || 320;
    const h = slide.clientHeight || 56;
    const svg = $(".o2-line");
    svg.setAttribute("viewBox", `0 0 ${w} ${h}`);
    const pts = st.plan?.side === "SELL" ? RISE.map((y) => 51 - y) : RISE;
    const d = pts.map((y, i) => `${i ? "L" : "M"}${(12 + (w - 24) * i / (pts.length - 1)).toFixed(1)} ${(y * h / 56).toFixed(1)}`).join(" ");
    for (const path of svg.querySelectorAll("path")) path.setAttribute("d", d);
    clip.setAttribute("height", String(h));
  }

  function setP(p) {
    st.p = p;
    const x = p * run();
    slide.style.setProperty("--x", `${x.toFixed(1)}px`);
    slide.style.setProperty("--p", Math.max(0, Math.min(1, p)).toFixed(3));
    clip.setAttribute("width", Math.max(0, x + PAD + KNOB / 2).toFixed(1));
  }

  // Back to the start on a spring: a little past it, then settled.
  function springBack() {
    cancelAnimationFrame(st.anim);
    if (calm()) { setP(0); return; }
    const from = st.p, t0 = performance.now();
    const step = (now) => {
      const t = (now - t0) / 1000;
      const p = from * Math.exp(-9 * t) * Math.cos(15 * t);
      if (t > 0.7) { setP(0); return; }
      setP(Math.max(-0.04, p));
      st.anim = requestAnimationFrame(step);
    };
    st.anim = requestAnimationFrame(step);
  }

  function runTo(target, ms) {
    cancelAnimationFrame(st.anim);
    return new Promise((resolve) => {
      if (calm()) { setP(target); resolve(); return; }
      const from = st.p, t0 = performance.now();
      const step = (now) => {
        const t = Math.min(1, (now - t0) / ms);
        const e = 1 - Math.pow(1 - t, 3);
        setP(from + (target - from) * e);
        if (t < 1) st.anim = requestAnimationFrame(step);
        else resolve();
      };
      st.anim = requestAnimationFrame(step);
    });
  }

  async function commit() {
    if (st.sending || st.done || !st.plan) return;
    st.sending = true;
    st.sentAt = Date.now();
    buzz(12);
    await runTo(1, 140);
    slide.classList.add("is-sending");
    $(".o2-status").textContent = st.plan.path === "amo" ? "Queuing your order…" : "Placing your order…";
    $(".o2-err").hidden = true;
    const plan = st.plan;
    track("trade_modal", c.symbol, { action: "confirm", side: plan.side, steps: true });
    if (plan.path === "market") headsUpPlaced(c.symbol, plan.side);
    await sendFromSteps(c.inst, c.symbol, plan, { onBooked: booked, onFailed: failed });
  }

  function booked(message, res) {
    const plan = st.plan;
    st.sending = false;
    st.done = true;
    const b = plan.side === "BUY";
    const n = formatQty(plan.qty, c.inst.kind);
    // Another stock was opened meanwhile and this box is empty: still say it went in.
    if (!$(".o2-status")) { toast({ kind: "success", message, duration: 4500 }); return Promise.resolve(); }
    $(".o2-status").textContent = plan.path === "mf" ? "Order placed" : plan.path === "market"
      ? `${b ? "Bought" : "Sold"} ${n} at ${formatPrice(res?.pricePaise || plan.pricePaise)}`
      : plan.path === "limit" ? `Placed at ${formatPrice(plan.limitPaise)}` : `Queued for ${clock24(plan.when)}`;
    slide.classList.remove("is-sending");
    slide.classList.add("is-done");
    buzz([10, 40, 16]);
    return new Promise((resolve) => setTimeout(() => {
      // The toast closes the sheet (ss:order-placed) and ends the attempt as "ok".
      toast({ kind: "success", message, duration: 4500 });
      setTimeout(reset, 260);
      resolve();
    }, calm() ? 400 : DONE_MS));
  }

  function failed(message) {
    st.sending = false;
    slide.classList.remove("is-sending");
    const err = $(".o2-err");
    // The box is empty, or the student was sent to the login page: say it there.
    if (!err || !el.isConnected || !location.pathname.startsWith("/stocks/")) { toast({ kind: "error", message, duration: 6000 }); return; }
    err.textContent = message;
    err.hidden = false;
    if (!ui.sheet && !window.matchMedia?.("(min-width: 900px)").matches) toast({ kind: "error", message, duration: 6000 });
    if (!calm()) { slide.classList.remove("is-failed"); void slide.offsetWidth; slide.classList.add("is-failed"); }
    buzz([30, 30, 30]);
    springBack();
  }

  // Drag the knob, from anywhere on the track.
  let drag = null, moved = false;
  slide.addEventListener("pointerdown", (e) => {
    moved = false;
    if (st.sending || st.done || st.step !== 2 || drag) return;
    cancelAnimationFrame(st.anim);
    slide.setPointerCapture?.(e.pointerId);
    drag = { x: e.clientX, p: Math.max(0, st.p), ready: false };
    slide.classList.add("is-drag");
  });
  slide.addEventListener("pointermove", (e) => {
    if (!drag) return;
    const p = Math.max(0, Math.min(1, drag.p + (e.clientX - drag.x) / run()));
    if (Math.abs(e.clientX - drag.x) > 4) moved = true;
    setP(p);
    const ready = p >= READY;
    if (ready !== drag.ready) { drag.ready = ready; slide.classList.toggle("is-ready", ready); if (ready) buzz(8); }
  });
  const letGo = () => {
    if (!drag) return;
    const go = st.p >= READY;
    drag = null;
    slide.classList.remove("is-drag", "is-ready");
    if (go) commit(); else springBack();
  };
  slide.addEventListener("pointerup", letGo);
  slide.addEventListener("pointercancel", letGo);
  // A keyboard (and a screen reader) places it with Enter or Space.
  knob.addEventListener("keydown", (e) => {
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); if (!e.repeat) commit(); }
  });
  // A tap without a drag says what to do, by nudging the knob.
  slide.addEventListener("click", () => {
    if (moved || st.sending || st.done || st.p > 0.02 || calm()) return;
    runTo(0.14, 160).then(springBack);
  });

  // ---- taps ------------------------------------------------------------------
  el.addEventListener("click", (e) => {
    const t = e.target.closest("button");
    if (!t || !el.contains(t)) return;
    if (t.dataset.o2Key != null) press(t.dataset.o2Key);
    else if (t.dataset.o2Pct && fund()) {
      st.fresh = true; st.touched = true;
      if (t.dataset.o2Rs) { st.pct = null; setQty(+t.dataset.o2Rs); }
      else if (buy()) { st.pct = t.dataset.o2Pct; setQty(Math.max(1, Math.floor(cashRs() * st.pct / 100))); }
      else { takeUnits(t.dataset.o2Pct); paintQty(); }
    }
    else if (t.dataset.o2Pct) {
      const max = maxQty();
      // The next key starts a new number instead of standing behind this one.
      if (max >= 1) { typeInto("qty"); st.fresh = true; st.pct = t.dataset.o2Pct; setQty(Math.max(1, Math.floor(max * t.dataset.o2Pct / 100))); }
    } else if (t.dataset.o2Type) {
      ui.orderType = t.dataset.o2Type;
      if (ui.orderType === "LIMIT" && !(parseFloat(ui.limitPrice) > 0) && c.curPrice > 0) ui.limitPrice = (c.curPrice / 100).toFixed(2);
      st.price = null;
      st.into = ui.orderType === "LIMIT" ? "price" : "qty";
      paintS1();
    } else if (t.dataset.o2Side) {
      if (ui.side !== t.dataset.o2Side) { st.side = ui.side = t.dataset.o2Side; reset(); }
    } else if (t.hasAttribute("data-o2-back")) toStep1("steps_back");
    else if (t.hasAttribute("data-o2-close")) { toStep1("steps_close"); c.onClose?.(); }
    else if (t === next) goNext();
  });
  limitInput.addEventListener("input", () => {
    setPrice(limitInput.value.replace(/[^\d.]/g, ""));
  });
  limitInput.addEventListener("focus", () => typeInto("price"));
  num.addEventListener("click", () => typeInto("qty"));
  // Typing numbers works too, on a computer, once focus is in the order box.
  const onKey = (e) => {
    const host = el.closest(".s2-sheet") || el;
    if (!host.contains(document.activeElement) || !el.isConnected) return;
    if (st.step !== 1 || e.target === limitInput || e.metaKey || e.ctrlKey || e.altKey) return;
    if (/^[0-9.]$/.test(e.key)) { e.preventDefault(); press(e.key); }
    else if (e.key === "Backspace") { e.preventDefault(); press("del"); }
    else if (e.key === "Enter" && e.target.tagName !== "BUTTON") { e.preventDefault(); goNext(); }
  };
  document.addEventListener("keydown", onKey);
  const onResize = () => { if (st.step === 2) { drawLine(); setP(st.done ? 1 : st.p); } };
  window.addEventListener("resize", onResize);
  // An order of this box had no answer, and now it is known to be in
  // (features/unclearOrders.js): do not leave it here, ready to slide again.
  const onSettled = (e) => { if (st.step === 2 && !st.sending && !st.done && e.detail?.symbol === c.symbol && e.detail.side === st.plan?.side) reset(); };
  window.addEventListener("ss:order-settled", onSettled);

  // ---- from the page ---------------------------------------------------------
  function reset() {
    const sent = st.done;
    cancelAnimationFrame(st.anim);
    st.sending = false;
    st.done = false;
    st.qty = 1;
    st.fresh = true;
    st.into = "qty";
    st.price = null;
    st.pct = null;
    st.units = null;
    st.touched = false;
    if (!fund()) ui.qty = 1;
    slide.className = "o2-slide";
    $(".o2-status").textContent = "";
    if (st.step === 2) toStep1(sent ? null : "steps_reset");
    else paintS1();
  }

  function sync() {
    if (fund()?.closed && buy()) ui.side = "SELL";
    // Never under an order that is on its way: its answer still has to be said here.
    if (st.side !== ui.side && !st.sending && !st.done) { st.side = ui.side; if (st.qty !== 1 || st.step !== 1 || fund()) reset(); }
    if (st.step === 1) paintS1();
    // The market opened or closed meanwhile: the order on this screen is another kind now.
    else if (!st.sending && !st.done && !fund() && st.wasOpen !== open()) toStep1("steps_market");
    else if (!st.sending && !st.done) { paintBill(); paintQty(); }
  }

  if (fund()?.closed) ui.side = "SELL";
  st.side = ui.side;
  el.dataset.step = "1";
  paintS1();

  return {
    el,
    get: () => st.qty,
    update(next) { c = next; sync(); },
    /** An order is on its way: the sheet stays until the answer is there, half a minute at most. */
    busy: () => st.sending && Date.now() - st.sentAt < 30_000,
    // The sheet was opened again: start from step 1.
    open() {
      if (!st.sending && !st.done) reset();
      if (fund() && c.isAuthed && held() > 0) {
        unitsWaiting(c.symbol).then((n) => { if (n != null && n !== st.waiting) { st.waiting = n; if (st.step === 1) paintQty(); } });
      }
    },
    destroy() {
      window.removeEventListener("resize", onResize);
      window.removeEventListener("ss:order-settled", onSettled);
      document.removeEventListener("keydown", onKey);
      cancelAnimationFrame(st.anim);
      el.innerHTML = "";
    },
  };
}
