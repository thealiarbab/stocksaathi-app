// =============================================================================
// PRICE REFUND: the message that gives a student virtual money back, and the
// moment he takes it. A user_notices row of kind "order_refund";
// noticeModal.js hands it over here (as it does for whatsNew.js).
//
// Order of things: he taps, the server books (claim_price_refund, which takes
// nothing and books only his own refund, once), and only after its answer does
// the money fly. The notes and coins that fly are the exact sum: each one adds
// its own value to the cash when it lands.
//
// Closing without taking marks nothing as read, so the message comes back on
// the next visit. Taking it marks it on the server, in the same step.
// =============================================================================
import { ensureStylesheet } from "../features/styles.js";
import { accountKnown, getState, setState, subscribe } from "../state.js";
import { formatPrice } from "../money.js";
import { onBackdropClick } from "./backdrop.js";
import { openLayer } from "../layers.js";
import { toast } from "./toast.js";

const SMALL = 100;        // paise: under one rupee
const LARGE = 100000;     // paise: from 1,000 rupees
const SLOW_MS = 3500, GIVE_UP_MS = 15000;
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
const num = (v) => { const n = Number(v); return Number.isInteger(n) ? n.toLocaleString("en-IN") : String(+n.toFixed(6)); };
const shares = (q) => `${num(q)} ${Number(q) === 1 ? "share" : "shares"}`;
const day = (iso, year = true) => new Date(`${String(iso).slice(0, 10)}T12:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "long", ...(year ? { year: "numeric" } : {}), timeZone: "Asia/Kolkata" });
const clock = (iso) => new Date(iso).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "Asia/Kolkata" });
const calm = () => { try { return matchMedia("(prefers-reduced-motion: reduce)").matches; } catch { return false; } };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
const buzz = (p) => { if (!calm()) try { navigator.vibrate?.(p); } catch {} };
const signedInAs = () => { try { return JSON.parse(localStorage.getItem("ss.sb.session.v1"))?.user?.id || null; } catch { return null; } };
const TAKEN = "ss.refund.taken";   // tells his other open tabs

let said = null;   // the small note after closing; it must not lie over the message when he opens that again
// The moment runs a little slower than it was drawn: Ali, 25 December, "the text
// disappears quickly, so people can't read why", but not "abysmally slow".
const PACE = .8, HOLD_MS = 700;   // HOLD_MS: the first words stay this long after the last coin
let speed = PACE;   // the demo page plays the moment slowly
export const setRefundSpeed = (n) => { speed = PACE * (n > 0 ? n : 1); };

/** Shows the message; resolves once it is closed. */
export async function presentPriceRefund(client, notice, index = 0, total = 1) {
  const p = notice.payload || {}, orders = Array.isArray(p.orders) ? p.orders : [], sum = Number(p.total_paise);
  const root = document.getElementById("modal-root");
  if (!root || !orders.length || !(sum > 0)) return;
  await ensureStylesheet("refund-stylesheet", "/css/priceRefund.css");
  return new Promise((resolve) => new Refund(client, notice, orders, sum, root, resolve, index, total).open());
}

// Which price was the right one comes from the server with each order (rule):
// "open" the opening price, for an order that was waiting before the market
// opened; "high" or "low" the edge of the day, for one placed later.
// Without it, it is a buy above the highest price of the day.
const kindOf = (o) => { const sale = o.side === "SELL"; return `${sale ? "sale" : "buy"} ${o.rule || (sale ? "low" : "high")}`; };
const WRONG = {
  "buy open": "You paid more than the opening price of the day.", "buy high": "You paid more than the highest price of the day.",
  "sale open": "You got less than the opening price of the day.", "sale low": "You got less than the lowest price of the day.",
};
const RIGHT = {
  "buy open": "waiting before the market opened, so the opening price was the right one.",
  "buy high": "A buy can never cost more than the highest price of its day.",
  "sale low": "A sale can never bring less than the lowest price of its day.",
};
RIGHT["sale open"] = RIGHT["buy open"];
/** What was wrong with the price, true for every kind of order in the list. */
export function why(orders) {
  const kinds = [...new Set(orders.map(kindOf))], opens = orders.filter((o) => o.rule === "open").length, n = orders.length;
  if (kinds.length === 1) {
    const text = n === 1 ? WRONG[kinds[0]].replace("the day.", "that day.") : `Each time ${WRONG[kinds[0]].replace(/^You/, "you")}`;
    return opens ? `${text} ${n === 1 ? "Your order was" : "Your orders were"} ${RIGHT[kinds[0]]}` : text;
  }
  const waiting = opens === n ? "All the orders were" : opens === 1 ? "One order was" : opens ? `${opens} orders were` : "";
  return ["The prices were wrong.", waiting && `${waiting} ${RIGHT["buy open"]}`, ...kinds.filter((k) => !k.endsWith("open")).map((k) => RIGHT[k])].filter(Boolean).join(" ");
}
// The short form, for a low screen and for the end.
function short(orders, n = "") {
  const sales = orders.filter((o) => o.side === "SELL").length, had = n ? "You" : "You had", little = n ? "got too little" : "received too little";
  if (sales && sales < orders.length) return n ? `The prices of ${n} were wrong.` : "The prices were wrong.";
  return `${had} ${sales ? little : "paid too much"}${n ? ` for ${n}` : ""}.`;
}
const these = (n) => (n === 1 ? "this order" : n === 2 ? "these two orders" : `these ${n} orders`);
function story(orders, sum, p) {
  const o = orders[0], one = orders.length === 1;
  const what = one
    ? `Your waiting order ${o.side === "SELL" ? "to sell" : "for"} ${esc(shares(o.qty))} was filled on the evening of ${esc(day(o.session, false))}. ${why(orders)}`
    : `${orders.length === 2 ? "Two" : orders.length} of your waiting orders were filled in the evening. ${why(orders)}`;
  const extra = sum >= LARGE
    ? `This much was missing from your cash${one ? ` since ${esc(day(o.session))}` : ""}. I am sorry it took me until ${esc(day(p.found_on, false))} to find it.`
    : sum < SMALL ? "It is a small amount. It is yours, so it goes back too." : "";
  return `<p>${what} That was a mistake in my code. It is repaired.</p>${extra ? `<p>${extra}</p>` : ""}`;
}

const STRIKE = `<svg class="pr-pen" viewBox="0 0 100 24" preserveAspectRatio="none" aria-hidden="true"><path d="M2 15C22 9 38 17 55 11S86 12 98 7"/></svg>`;
const UNDER = `<svg class="pr-under" viewBox="0 0 100 10" preserveAspectRatio="none" aria-hidden="true"><path d="M2 5C30 2 62 8 98 3"/></svg>`;
const orderHtml = (o, i, many) => `
  <div class="pr-order" data-i="${i}">
    <div class="pr-row"><strong class="pr-sym">${esc(o.symbol)}</strong><span>${esc(day(o.session))}</span></div>
    <div class="pr-row pr-prices"><span>${esc(shares(o.qty))}${o.side === "SELL" ? " sold" : ""} at</span>
      <span class="pr-pair"><s class="pr-old"><span class="pr-sr">${o.side === "SELL" ? "you got" : "you paid"} </span>${esc(formatPrice(o.paid_paise))}${STRIKE}</s>
      <b class="pr-new"><span class="pr-sr">right price </span><span class="pr-ink">${esc(formatPrice(o.right_paise))}</span>${UNDER}</b></span></div>
    ${many ? `<div class="pr-row pr-each"><span>${o.side === "SELL" ? "Too little" : "Too much"}</span><span>${esc(formatPrice(o.refund_paise))}</span></div>` : ""}
  </div>`;

class Refund {
  constructor(client, notice, orders, sum, root, resolve, index, total) {
    Object.assign(this, { client, notice, orders, sum, root, resolve, index, total });
    this.phase = "idle";      // idle, asking, paying, done
    this.owner = signedInAs();
    this.tries = 0;
    this.cash = null;
    this.sign = notice.payload.signoff || "Ali";
  }
  $(s) { return this.el.querySelector(s); }

  open() {
    const o = this.orders[0], one = this.orders.length === 1, gap = Math.abs(o.paid_paise - o.right_paise);
    // Only shown when it multiplies out to the paisa.
    const sumLine = one && Math.abs(gap * Number(o.qty) - this.sum) < 0.001 ? `${num(o.qty)} × ${formatPrice(gap)}` : one ? "" : `${this.orders.length} orders`;
    this.back = document.activeElement;
    this.el = document.createElement("div");
    this.el.className = "pr-overlay";
    this.el.innerHTML = `
      <div class="pr-card${one ? "" : " many"}" role="dialog" aria-modal="true" aria-labelledby="pr-title" aria-describedby="pr-text" tabindex="-1">
        <button type="button" class="pr-x" aria-label="Close. This message comes back on your next visit."><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6L6 18"/></svg></button>
        <div class="pr-scroll">
          <h2 id="pr-title" class="pr-title">I owe you <span class="pr-nb">${esc(formatPrice(this.sum))}</span></h2>
          <p class="pr-lead">${short(this.orders, these(this.orders.length))} My mistake. <b>${esc(this.sign)}</b></p>
          <div id="pr-text" class="pr-text">${story(this.orders, this.sum, this.notice.payload)}<p class="pr-sign">${esc(this.sign)}</p></div>
          <div class="pr-paper">
            <div class="pr-slip">${this.orders.map((x, i) => orderHtml(x, i, !one)).join("")}</div>
            <div class="pr-stub"><span class="pr-calc">${esc(sumLine)}</span><span class="pr-sum"><span class="pr-sr">back to you </span>${esc(formatPrice(this.sum))}</span></div>
            <div class="pr-stamp" aria-hidden="true" hidden><b>PAID BACK</b><i></i></div>
          </div>
        </div>
        <div class="pr-more" hidden><button type="button" aria-label="Read on"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 9.5l6 6 6-6"/></svg></button></div>
        <div class="pr-foot">
          <div class="pr-wallet">
            <span class="pr-back" aria-hidden="true"></span>
            <div class="pr-front">
              <span class="pr-lab">Your cash <i>virtual money</i></span>
              <span class="pr-cash" aria-hidden="true">&nbsp;</span>
              <span class="pr-snap" aria-hidden="true"><svg viewBox="0 0 24 24"><path pathLength="1" d="M6 12.5l4 4 8-9"/></svg></span>
            </div>
          </div>
          <p class="pr-say" role="status" aria-live="polite"></p>
          <div class="pr-acts"><button type="button" class="pr-btn pr-take"><span>Put it in my cash</span></button></div>
          ${this.total > 1 ? `<p class="pr-of">Message ${this.index + 1} of ${this.total}</p>` : ""}
        </div>
        <canvas class="pr-fly" aria-hidden="true"></canvas>
      </div>`;
    said?.remove(); said = null;
    this.root.append(this.el);
    this.card = this.$(".pr-card");
    this.showCash();
    this.unsub = subscribe(() => { if (this.phase === "idle") { this.showCash(); this.fit(); } });
    this.$(".pr-take").addEventListener("click", () => this.take());
    this.$(".pr-x").addEventListener("click", () => this.close());
    this.$(".pr-more button").addEventListener("click", () => { const b = this.box(); b.scrollBy({ top: b.clientHeight * .7, behavior: calm() ? "auto" : "smooth" }); });
    for (const b of [this.card, this.$(".pr-scroll")]) b.addEventListener("scroll", () => this.more(), { passive: true });
    // A tap while the money flies goes straight to the end.
    this.card.addEventListener("click", () => { if (this.phase === "paying") this.skip?.(); });
    onBackdropClick(this.el, () => (this.phase === "paying" ? this.skip?.() : this.close()));
    this.onKey = (e) => this.key(e);
    this.onStore = (e) => { if (e.key === TAKEN && e.newValue === String(this.notice.id) && this.phase === "idle") this.take(); };
    this.onNet = () => { if (this.phase === "idle" && this.wasOffline) { this.wasOffline = false; this.say("You are back online."); } };
    document.addEventListener("keydown", this.onKey, true);
    addEventListener("storage", this.onStore);
    addEventListener("online", this.onNet);
    this.onSize = () => this.fit();
    addEventListener("resize", this.onSize);
    this.fit();
    // Back closes it as the cross does. Not while the server is asked for the
    // money; while the money flies, Back goes straight to the end.
    this.gone = openLayer(() => this.close(), { stays: true, alive: () => this.el.isConnected,
      hold: () => { if (this.phase === "paying") { this.skip?.(); return true; } return this.phase === "asking"; } });
    this.$(".pr-take").focus({ preventScroll: true });
  }

  // Little room. "low": one short line, then a smaller slip, then the rest of
  // the words. "tight": less than 12 lines of text fit, so the whole card
  // scrolls instead of a thin strip of it.
  fit() {
    if (this.phase === "paying") return;
    const c = this.card, s = this.$(".pr-scroll"), over = () => this.long() > s.clientHeight + 4;
    c.classList.remove("tight");
    if (this.phase !== "done") c.classList.remove("low");   // at the end the slip stays where it is
    c.classList.remove("brief");
    if (over()) c.classList.add("low");
    // The end on a low screen: the whole reason stands on top while the stamp
    // still fits below it, else one short line there and the reason under the stamp.
    if (this.phase === "done" && c.classList.contains("low")) {
      const p = this.$(".pr-paper");
      c.classList.toggle("brief", p.offsetTop + p.offsetHeight + 12 - s.offsetTop > s.clientHeight);
    }
    c.classList.toggle("tight", over() && s.clientHeight < 12 * (parseFloat(getComputedStyle(this.$(".pr-text")).lineHeight) || 24));
    this.more();
    // Large letters: the cash gets smaller before it would break in the middle.
    const e = this.$(".pr-cash"), text = e.textContent;
    e.style.fontSize = ""; e.textContent = formatPrice(Math.max(this.cash || 0, 0) + (this.phase === "idle" ? this.sum : 0));
    if (e.scrollWidth > e.clientWidth) e.style.fontSize = `${Math.floor(parseFloat(getComputedStyle(e).fontSize) * e.clientWidth / e.scrollWidth)}px`;
    e.textContent = text;
  }

  // How high title, words and slip are together. Not scrollHeight: the stamp
  // comes down large and would count as text that does not fit.
  long() {
    const top = this.$(".pr-scroll").offsetTop;
    return 14 + Math.max(...[".pr-text", ".pr-paper"].map((x) => this.$(x)).map((e) => e.offsetTop + e.offsetHeight - top));
  }
  box() { return this.card.classList.contains("tight") ? this.card : this.$(".pr-scroll"); }
  // An arrow while there is more to read below.
  more() {
    const b = this.box();
    this.$(".pr-more").hidden = this.phase === "paying" || (b === this.card ? b.scrollHeight : this.long()) - b.clientHeight - b.scrollTop < 12;
  }
  // The end: the stamp is seen in full, also where not everything fits.
  reveal() {
    const b = this.box(), miss = this.$(".pr-paper").getBoundingClientRect().bottom + 12 - b.getBoundingClientRect().bottom;
    if (miss > 0) b.scrollTop += miss;
    this.more();
  }

  showCash(paise) {
    const st = getState();
    const v = paise ?? (accountKnown(st) ? st.portfolio.cashPaise : null);
    if (v === null || v === this.cash) return;
    this.cash = v;
    this.$(".pr-cash").textContent = formatPrice(v);
  }
  say(text, tone = "") { const s = this.$(".pr-say"); s.textContent = text; s.dataset.tone = tone; }

  key(e) {
    if (e.key === "Tab" || e.key.startsWith("Arrow")) this.el.classList.add("keys");
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); if (this.phase === "paying") this.skip?.(); else this.close(); }
    if (e.key !== "Tab") return;
    const list = [...this.card.querySelectorAll("button, a[href]")].filter((b) => !b.disabled && b.offsetParent);
    e.preventDefault();
    if (list.length) list[(list.indexOf(document.activeElement) + (e.shiftKey ? -1 : 1) + list.length) % list.length].focus();
  }

  busy(on) {
    const b = this.$(".pr-take");
    b.setAttribute("aria-disabled", on ? "true" : "false");   // stays focused, unlike disabled
    b.classList.toggle("on", on);
    b.firstElementChild.textContent = on ? "Booking it" : this.tries ? "Try again" : "Put it in my cash";
    this.card.classList.toggle("open", on);
    this.$(".pr-x").hidden = on;
  }

  // ---- the tap ---------------------------------------------------------------
  async take() {
    if (this.phase !== "idle") return;   // a second tap does nothing
    if (!this.owner || signedInAs() !== this.owner) return this.loggedOut();
    if (navigator.onLine === false) {
      this.wasOffline = true;
      return this.say(this.unsure ? "You are offline. I do not know yet if it went through. Tap again when you are back online, it is counted only once."
        : "You are offline. Nothing was booked. Tap again once you are back online.", "warn");
    }
    this.phase = "asking"; this.busy(true); this.say(""); buzz(8);
    const slow = setTimeout(() => this.say("The server is slow right now. Still trying."), SLOW_MS);
    const again = this.tries++ > 0;
    let res = null, err = null;
    try {
      res = await Promise.race([this.client.rpc("claim_price_refund"), wait(GIVE_UP_MS).then(() => ({ error: { message: "timeout" } }))]);
      err = res?.error || null;
    } catch (e) { err = e; }
    clearTimeout(slow);
    if (!this.el.isConnected) return;
    const d = res?.data;
    if (err || !d?.status) {
      this.phase = "idle"; this.busy(false);
      if (err && (err.code === "42501" || err.code === "28000" || err.status === 401 || /not logged in|jwt/i.test(err.message || ""))) return this.loggedOut();
      this.unsure = true;
      return this.say("No answer from the server. Tap again. If it went through already, it is counted only once.", "warn");
    }
    if (d.status === "taken" || (d.status === "already" && again)) return this.pay(d);
    if (d.status === "already") return this.already(d);
    this.phase = "done"; this.busy(false);
    this.finished = true;
    if (d.status === "stopped") {   // the server keeps it for a person and does not show it again
      this.leaveOnly("Close");
      return this.say("I have to check this order by hand first. Nothing is booked yet.", "warn");
    }
    // Withdrawn: nothing is open on this account.
    try { this.client.rpc("ack_notice", { p_notice_id: this.notice.id })?.then?.(() => {}, () => {}); } catch {}
    this.card.classList.add("gone");
    this.$(".pr-title").textContent = "This message is out of date";
    this.$(".pr-text").innerHTML = "<p>Nothing was changed in your cash.</p>";
    this.fit();
    this.leaveOnly("Close");
    this.say("This message is out of date. Nothing was changed in your cash.", "heard");
  }

  loggedOut() {
    this.phase = "done"; this.finished = true;   // the login page says the rest, no toast
    this.busy(false);
    this.$(".pr-cash").textContent = "\u2014";
    this.$(".pr-acts").innerHTML = `<a class="pr-btn" href="/login">Log in</a>`;
    this.$(".pr-acts a").addEventListener("click", () => this.close());
    this.say(this.unsure ? "You are logged out. Log in and look at your cash: the money is there already, or this message comes back."
      : "You are logged out. Nothing was booked. Log in and this message comes back.", "warn");
    this.$(".pr-acts a").focus({ preventScroll: true });
  }
  leaveOnly(label) {
    this.$(".pr-acts").innerHTML = `<button type="button" class="pr-btn pr-plain">${label}</button>`;
    this.$(".pr-acts button").addEventListener("click", () => this.close());
    this.$(".pr-acts button").focus({ preventScroll: true });
  }
  already(d) {
    this.phase = "done"; this.finished = true; this.busy(false);
    this.showCash(d.cash_now_paise); this.settle(d);
    this.endState(d, `You already took it at ${clock(d.taken_at)}.`);
    this.card.classList.add("paid", "still");
    this.fit(); this.reveal();
  }

  // ---- the moment ------------------------------------------------------------
  async pay(d) {
    this.phase = "paying"; this.finished = true; this.more();
    try { localStorage.setItem(TAKEN, String(this.notice.id)); } catch {}
    const to = Number(d.cash_now_paise), from = to - Number(d.total_paise);
    this.showCash(from); this.say("");
    this.$(".pr-take").classList.remove("on"); this.$(".pr-take span").textContent = "Here it comes";
    this.card.style.height = `${this.card.offsetHeight}px`;   // the card keeps its size
    if (!calm()) {
      const skipped = new Promise((r) => { this.skip = r; });
      await Promise.race([this.fly(from, d.total_paise), skipped]);
      this.skip = null;
    }
    if (!this.el.isConnected) return;
    this.flight?.finish();
    this.showCash(to);
    this.settle(d);
    this.card.classList.add("paid"); this.card.classList.toggle("still", calm());
    this.card.classList.remove("open");
    if (this.card.classList.contains("tight")) this.card.scrollTop = 0;
    buzz([16, 60, 34]);
    this.phase = "done";
    this.endState(d);
    this.shrink();
  }

  // What is left needs less room: the card settles to that size.
  shrink() {
    const c = this.card, from = c.offsetHeight;
    c.style.height = "";
    this.fit(); this.reveal();
    const to = c.offsetHeight;
    if (calm()) return;
    if (Math.abs(to - from) < 4) return this.flight?.follow(c, this.$(".pr-front"), Promise.resolve());
    const a = c.animate([{ height: `${from}px` }, { height: `${to}px` }], { duration: 420 / speed, delay: 120 / speed, easing: "cubic-bezier(.3, 0, .1, 1)", fill: "backwards" });
    this.flight?.follow(c, this.$(".pr-front"), a.finished.catch(() => {}));
    a.finished.then(() => this.reveal(), () => {});
  }

  async fly(from, total) {
    const stub = this.$(".pr-stub"), scroll = this.$(".pr-scroll");
    if (this.card.classList.contains("tight")) this.$(".pr-foot").scrollIntoView({ block: "end" }); else stub.scrollIntoView({ block: "nearest" });
    const play = (el, frames, ms, more = {}) => { const a = el.animate(frames, { duration: ms / speed, fill: "forwards", ...more }); return a.finished.catch(() => {}); };
    // It tears at one corner first, comes off, and turns edge-on.
    this.card.classList.add("torn");
    await play(stub, [
      { transform: "none", easing: "cubic-bezier(.3,0,.4,1)" },
      { transform: "rotate(2.2deg) translateY(3px)", offset: .3, easing: "cubic-bezier(.5,0,.8,.4)" },
      { transform: "rotate(-1.5deg) translateY(12px) scale(1.02)", offset: .62, easing: "cubic-bezier(.4,0,.9,.6)" },
      { transform: "rotate(0deg) translateY(8px) scale(1.02, .03)" }], 620);
    if (this.phase !== "paying" || !this.el.isConnected) return;   // skipped or gone meanwhile
    stub.style.visibility = "hidden";
    const c = this.card.getBoundingClientRect(), s = stub.getBoundingClientRect(), v = scroll.getBoundingClientRect();
    const f = this.$(".pr-front").getBoundingClientRect();
    const top = c.top - this.card.scrollTop;   // the card itself scrolls when there is little room
    this.flight = new Flight(this.$(".pr-fly"), { width: c.width, height: this.card.scrollHeight }, {
      x: s.left - c.left + s.width / 2, y: Math.min(s.top + s.height / 2, v.bottom - 6) - top, w: s.width,
      mouth: { x: f.left - c.left + f.width / 2, y: f.top - top, w: f.width },
    }, pieces(total));
    const cloth = [this.$(".pr-front"), this.$(".pr-back")];
    let shown = from, goal = from, last = 0;
    await this.flight.run((value) => {
      goal += value;
      for (const e of cloth) e.animate([{ translate: "0 0" }, { translate: "0 4px", offset: .3 }, { translate: "0 0" }], { duration: 190 / speed, easing: "ease-out" });
      if (performance.now() - last > 80) { last = performance.now(); buzz(9); }
    }, () => {
      if (shown === goal) return;
      const step = (goal - shown) * .34;   // runs up to the sum that has landed, never past it
      shown = Math.abs(goal - shown) < 2 ? goal : shown + (Math.trunc(step) || Math.sign(step));
      this.showCash(shown);
    });
    await wait(HOLD_MS / speed);
  }

  // The page behind gets the same numbers, changed in place.
  settle(d) {
    const st = getState();
    if (!accountKnown(st)) return;
    const holdings = { ...st.holdings }, byId = new Map(d.orders.map((o) => [o.txn_id, o]));
    for (const o of d.orders) if (holdings[o.symbol] && o.avg_after_paise) holdings[o.symbol] = { ...holdings[o.symbol], avgCostPaise: Number(o.avg_after_paise) };
    setState({
      portfolio: { ...st.portfolio, cashPaise: Number(d.cash_now_paise) }, holdings,
      transactions: st.transactions.map((t) => {
        const o = byId.get(t.id);
        return o ? { ...t, pricePaise: Number(o.right_paise), valuePaise: Math.round(Number(o.right_paise) * t.qty) } : t;
      }),
    });
  }

  endState(d, first = "") {
    const seen = new Map();   // one line per share, also with two orders of it
    const buys = d.orders.filter((o) => o.side !== "SELL"), sales = d.orders.filter((o) => o.side === "SELL");
    for (const o of buys) seen.set(o.symbol, { ...o, avg_before_paise: seen.get(o.symbol)?.avg_before_paise ?? o.avg_before_paise });
    const lines = [...seen.values()].map((o) => {
      if (!(Number(o.qty_held) > 0)) return `<p>You have sold your ${esc(o.symbol)} since, so there is no average price to correct.</p>`;
      if (Number(o.avg_before_paise) === Number(o.avg_after_paise)) return `<p>Your average price for ${esc(o.symbol)} stays <b>${esc(formatPrice(o.avg_after_paise))}</b>.</p>`;
      return `<p class="pr-avg"><span>Your average price for ${esc(o.symbol)}</span><span class="pr-nb"><s>${esc(formatPrice(o.avg_before_paise))}</s> <b>${esc(formatPrice(o.avg_after_paise))}</b></span></p>`;
    }).join("") + sales.map((o) => `<p>Your sale of ${esc(shares(o.qty))} of ${esc(o.symbol)} now stands at <b>${esc(formatPrice(o.right_paise))}</b> each.</p>`).join("");
    const kind = d.total_paise < SMALL ? `<p>${d.orders.length === 1 ? "This order is" : "These orders are"} right to the paisa now.</p>` : d.total_paise >= LARGE ? "<p>Thank you for your patience.</p>" : "";
    this.$(".pr-title").innerHTML = `<span class="pr-nb">${esc(formatPrice(d.total_paise))}</span> is back`;
    // Why it came back stays readable to the end, on a low screen too (fit chooses).
    this.$(".pr-lead").innerHTML = `<span class="pr-full">${why(d.orders)}</span><span class="pr-brief">${short(d.orders)}</span> My mistake. <b>${esc(this.sign)}</b>`;
    this.$(".pr-text").innerHTML = `${first ? `<p>${esc(first)}</p>` : ""}<p class="pr-why">${why(d.orders)} That was my mistake.</p>${lines}${kind}`;
    const stamp = this.$(".pr-stamp");
    stamp.hidden = false; stamp.querySelector("i").textContent = day(new Date(new Date(d.taken_at).getTime() + 19800000).toISOString()).toUpperCase();
    this.$(".pr-x").hidden = false;
    this.$(".pr-x").setAttribute("aria-label", "Close");
    const one = d.orders.length === 1, sym = new Set(d.orders.map((o) => o.symbol)).size === 1 ? d.orders[0].symbol : "";
    const href = `/portfolio?view=trades${sym ? `&stock=${encodeURIComponent(sym)}` : ""}`;   // both looks know this address
    this.$(".pr-acts").innerHTML = `<a class="pr-btn pr-plain" href="${esc(href)}">${one ? "See the order" : "See the orders"}</a><button type="button" class="pr-btn">Done</button>`;
    this.$(".pr-acts a").addEventListener("click", () => this.close());
    this.$(".pr-acts button").addEventListener("click", () => this.close());
    this.$(".pr-acts button").focus({ preventScroll: true });
    this.$(".pr-scroll").scrollTop = 0;
    this.say(`Done. Your cash is ${formatPrice(this.cash)}.`, "heard");   // for a screen reader; the wallet shows it
  }

  async close() {
    if (this.closing || this.phase === "asking") return;   // an answer is on its way, at most 15 seconds
    this.closing = true;
    this.gone?.();
    this.unsub?.(); this.flight?.stop();
    document.removeEventListener("keydown", this.onKey, true);
    removeEventListener("resize", this.onSize); removeEventListener("storage", this.onStore); removeEventListener("online", this.onNet);
    if (!calm()) { this.el.classList.add("leaving"); await wait(200); }
    this.el.remove();
    try { this.back?.focus?.({ preventScroll: true }); } catch {}
    if (!this.finished) {
      toast({ kind: "info", duration: 6000, message: this.unsure
      ? `${formatPrice(this.sum)} is yours. It is in your cash already, or this message comes back on your next visit.`
      : `${formatPrice(this.sum)} stays yours. This message comes back on your next visit.` });
      said = document.getElementById("toast-root")?.lastElementChild;
    }
    // The server's own numbers once more, in case a load from before the tap was still under way.
    if (this.tries) import("../db/sync.js").then((m) => m.loadAllFromDb({ fresh: true })).catch(() => {});
    // The line in his inbox has changed too.
    if (this.tries) import("../features/notifications.js").then((m) => m.loadInbox({ force: true })).catch(() => {});
    this.resolve();
  }
}

// ---- the money -----------------------------------------------------------------
// Own drawings, no real note is shown. [value, face, dark, light]
const NOTES = [[50000, "#00B386", "#007A5C", "#3BE3A9"], [20000, "#F5A623", "#B7791F", "#FEF4E4"], [10000, "#9B59B6", "#7E3EDB", "#EAEDFF"], [5000, "#5367FF", "#3A47CF", "#EAEDFF"], [2000, "#FBBF24", "#C98A1B", "#FEF4E4"], [1000, "#C98A1B", "#8A560A", "#FFF0E2"]];
const COINS = [[500, "#F5A623", "#B7791F", "#FBBF24"], [200, "#D3D7DF", "#878E9C", "#F1F3F7"], [100, "#D3D7DF", "#878E9C", "#F1F3F7"], [50, "#C98A1B", "#8A560A", "#F5A623"], [20, "#C98A1B", "#8A560A", "#F5A623"], [10, "#C98A1B", "#8A560A", "#F5A623"], [5, "#C98A1B", "#8A560A", "#F5A623"], [2, "#C98A1B", "#8A560A", "#F5A623"], [1, "#C98A1B", "#8A560A", "#F5A623"]];

/** The fewest notes and coins that make the sum exactly. Over 24 of them, the largest carry more. */
export function pieces(paise) {
  const out = []; let left = Math.round(paise);
  for (const [list, coin] of [[NOTES, false], [COINS, true]]) for (const [value, face, dark, light] of list) {
    while (left >= value) { out.push({ value, coin, face, dark, light, mark: value >= 100 ? String(value / 100) : `${value}p` }); left -= value; }
  }
  const extra = out.length - 24;
  if (extra > 0) out.splice(0, extra).forEach((a, i) => { const j = i % 12; out[j] = { ...out[j], value: out[j].value + a.value }; });
  return out;
}

const SLICES = 14;
class Flight {
  constructor(canvas, card, path, list) {
    const up = 150, side = 40;   // room for the arc above and beside the card
    this.cv = canvas; this.g = canvas.getContext("2d");
    const dpr = Math.min(2, devicePixelRatio || 1);
    Object.assign(canvas.style, { left: `${-side}px`, top: `${-up}px`, width: `${card.width + side * 2}px`, height: `${card.height + up}px` });
    canvas.width = (card.width + side * 2) * dpr; canvas.height = (card.height + up) * dpr;
    this.g.setTransform(dpr, 0, 0, dpr, side * dpr, up * dpr);
    this.box = [-side, -up, card.width + side * 2, card.height + up];
    this.dpr = dpr; this.path = path; this.settled = [];
    const n = list.length, m = path.mouth, scale = Math.min(1, card.width / 360);
    let at = 0, seed = 11; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 2 - 1;
    this.items = list.map((p, i) => {
      // The rhythm of someone counting it out: slow, quick, and slow for the last ones.
      const fromEnd = n - 1 - i;
      const gap = i === 0 ? 0 : fromEnd < 3 ? [230, 180, 130][fromEnd] : i < 3 ? [0, 150, 105][i] : 62;
      at += gap;
      const w = p.coin ? 0 : 104 * scale, r = p.coin ? (n === 1 ? 34 : n < 7 ? 25 : 17) * scale : 0;
      const T = (p.coin ? (n === 1 ? 1250 : 860) : 800) + rnd() * 40;
      const spread = p.coin ? .22 : .16;
      return { ...p, at, T, w, h: w * .47, r, x0: path.x + rnd() * path.w * (n === 1 ? 0 : .3), y0: path.y, x1: m.x + rnd() * m.w * (n === 1 ? .04 : spread), y1: m.y + (p.coin ? r + 14 : 30),
        grav: n === 1 ? 1500 : 2500, turn: rnd() * .5, end: rnd() * .07, flip: (rnd() > 0 ? 1 : -1) * (p.coin ? (n === 1 ? 5 : 3.5) : 1) * Math.PI, wave: rnd() * 6, art: this.art(p, w, r) };
    });
    this.dur = at + this.items[n - 1].T;
  }

  art(p, w, r) {
    const c = document.createElement("canvas"), k = this.dpr, g = c.getContext("2d");
    if (p.coin) {
      c.width = c.height = Math.ceil(r * 2 * k); g.scale(k, k); g.translate(r, r);
      const disc = (rad, col) => { g.fillStyle = col; g.beginPath(); g.arc(0, 0, rad, 0, 7); g.fill(); };
      disc(r, p.dark); disc(r * .93, p.light); disc(r * .8, p.face);
      g.fillStyle = "#3A3432"; g.textAlign = "center"; g.textBaseline = "middle";
      g.font = `800 ${r * (p.mark.length > 2 ? .68 : .9)}px Inter, sans-serif`; g.fillText(p.mark, 0, r * .05);
      return c;
    }
    const h = w * .47;
    c.width = Math.ceil(w * k); c.height = Math.ceil(h * k); g.scale(k, k);
    const box = (x, y, bw, bh, rad) => { g.beginPath(); g.roundRect ? g.roundRect(x, y, bw, bh, rad) : g.rect(x, y, bw, bh); };
    g.fillStyle = p.face; box(0, 0, w, h, 4); g.fill();
    g.strokeStyle = p.light; g.lineWidth = 1.5; box(4, 4, w - 8, h - 8, 3); g.stroke();
    g.fillStyle = p.dark; g.beginPath(); g.arc(w * .5, h * .5, h * .33, 0, 7); g.fill();
    g.fillStyle = p.light; g.textAlign = "center"; g.textBaseline = "middle"; g.font = `800 ${h * .42}px Inter, sans-serif`; g.fillText("₹", w * .5, h * .53);
    g.fillStyle = p.dark; g.font = `800 ${h * .26}px Inter, sans-serif`;
    g.fillText(p.mark, w * .19, h * .3); g.fillText(p.mark, w * .81, h * .73);
    return c;
  }

  note(it, x, y, turn, flip, wave, amp) {
    const g = this.g, { w, h, art } = it, sw = w / SLICES, tall = Math.cos(flip), k = this.dpr;
    const hh = h * Math.max(.05, Math.abs(tall)), bend = (i) => Math.sin((i / SLICES - .5) * 4.4 + wave) * amp;
    g.save(); g.translate(x, y); g.rotate(turn);
    for (let i = 0; i < SLICES; i++) {
      const dy = bend(i), rise = bend(i + 1) - dy;   // each strip leans to meet the next one
      g.save(); g.transform(1, rise / sw, 0, 1, -w / 2 + i * sw, dy);
      g.drawImage(art, i * sw * k, 0, Math.min(sw * k + 1, art.width - i * sw * k), art.height, 0, -hh / 2, sw + .5, hh);
      // Light falls in steps, so the paper bends without a colour wash.
      const dark = rise / sw * 1.5 + (tall < 0 ? .5 : 0);
      if (dark > .12) { g.globalAlpha = dark > .45 ? .24 : dark > .28 ? .16 : .08; g.fillStyle = "#0A0B0F"; g.fillRect(0, -hh / 2, sw + .1, hh); }
      g.restore();
    }
    g.restore();
  }
  coin(it, x, y, flip, turn) {
    const g = this.g, { r, art, dark } = it, wide = Math.abs(Math.cos(flip)), thick = r * .2 * Math.abs(Math.sin(flip)), s = Math.sin(flip) * Math.cos(flip) > 0 ? 1 : -1;
    g.save(); g.translate(x, y); g.rotate(turn);
    g.fillStyle = dark;
    g.beginPath(); g.ellipse(-s * thick / 2, 0, Math.max(.5, r * wide), r, 0, 0, 7); g.fill();
    g.fillRect(-thick / 2, -r, thick, r * 2);
    g.beginPath(); g.ellipse(s * thick / 2, 0, Math.max(.5, r * wide), r, 0, 0, 7); g.fill();
    g.drawImage(art, s * thick / 2 - r * wide, -r, r * 2 * wide, r * 2);
    g.restore();
  }

  draw(t) {
    const g = this.g; g.clearRect(...this.box);
    for (const it of this.settled) this.note(it, it.sx, it.sy, it.end, 0, it.wave, 1.5);
    for (const it of this.items) {
      const e = (t - it.at) / it.T;
      if (e < 0 || e >= 1) continue;
      const s = e * it.T / 1000, T = it.T / 1000;
      const vy = (it.y1 - it.y0 - .5 * it.grav * T * T) / T;
      const y = it.y0 + vy * s + .5 * it.grav * s * s;
      const x = it.x0 + (it.x1 - it.x0) * (1 - (1 - e) ** 1.6);
      const born = Math.min(1, e * 7);
      if (it.coin) { g.save(); if (born < 1) { g.translate(x, y); g.scale(born, born); g.translate(-x, -y); } this.coin(it, x, y, it.flip * (1 - (1 - e) ** 1.4), it.turn * .4 * (1 - e)); g.restore(); }
      else this.note(it, x, y, it.turn * Math.sin(e * Math.PI) + it.end * e, Math.PI / 2 * (1 - born) + Math.sin(e * Math.PI) * .9 * Math.sign(it.flip), it.wave + e * 8, 7 * (1 - e * .7));
    }
  }
  land(it) {
    if (it.landed) return; it.landed = true;
    if (it.coin) return;
    // Up to five notes keep looking out of the wallet.
    const m = this.path.mouth, k = this.settled.length % 5;
    const spot = { ...it, sx: m.x + [-.17, .12, -.02, .2, -.25][k] * m.w, sy: m.y + [6, 3, -1, 8, 9][k], end: [-.06, .05, .015, .09, -.1][k] };
    if (this.settled.length < 5) this.settled.push(spot); else this.settled[k] = spot;
    this.settled.sort((a, b) => a.sy - b.sy);
  }
  run(onLand, onFrame) {
    return new Promise((done) => {
      const t0 = performance.now();
      const tick = (now) => {
        if (this.over) return done();
        const t = (now - t0) * speed;
        for (const it of this.items) if (!it.landed && t >= it.at + it.T) { this.land(it); onLand(it.value); }
        this.draw(t); onFrame();
        if (t < this.dur + 260) this.raf = requestAnimationFrame(tick); else done();
      };
      this.raf = requestAnimationFrame(tick);
    });
  }
  finish() { this.stop(); for (const it of this.items) this.land(it); this.draw(1e9); }
  // The notes that look out stay with the wallet while the card changes size.
  follow(card, front, until) {
    let on = true; until.then(() => { on = false; });
    const tick = () => {
      if (!card.isConnected) return;
      const c = card.getBoundingClientRect(), f = front.getBoundingClientRect();
      const x = f.left - c.left + f.width / 2 - this.path.mouth.x, y = f.top - c.top + card.scrollTop - this.path.mouth.y;
      this.cv.style.transform = `translate(${x}px, ${y}px)`;
      if (on) requestAnimationFrame(tick);
    };
    tick();
  }
  stop() { this.over = true; cancelAnimationFrame(this.raf); }
}
