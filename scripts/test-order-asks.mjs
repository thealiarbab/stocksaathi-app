#!/usr/bin/env node
// The line under Buy says "Reviewed on a confirmation step": every order asks
// first, also a limit order and one placed while the market is closed. Nothing
// goes out before Confirm, one order goes out after it, and the box shows the
// limit and not the market price.
// Runs the real js/pages/stock/orderFlow.js with a stand-in page and server.
// Run: node scripts/test-order-asks.mjs
import { register } from "node:module";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const JS = join(dirname(fileURLToPath(import.meta.url)), "..", "js");
const T = globalThis.__t = { sent: [], toasts: [], asked: [], open: true, answer: "ok", ends: [], looked: [], row: null };
const STUBS = {
  "coach/biasCopy.js": `export const biasCopy = () => ({});`,
  "coach/biasDetectors.js": `export const evaluateDecision = () => [], biasFlag = (x) => x;`,
  "coach/orchestrator.js": `export const coach = async () => ({});`,
  "components/askChoice.js": `export const askChoice = async (o) => { globalThis.__t.asked.push(o.title); return globalThis.__t.answer; };`,
  "components/backdrop.js": `export const onBackdropClick = (el, f) => { el.backdrop = f; };`,
  "components/toast.js": `export const toast = (x) => { globalThis.__t.toasts.push(x.kind + ": " + x.message); };`,
  "components/tradeNote.js": `export const pickNote = () => null, showTradeNote = () => {};`,
  "data/marketData.js": `export const getFreshCachedQuote = () => ({ source: "live", pricePaise: 10000, ts: Date.now() }), getCachedQuotes = () => ({ TCS: { pricePaise: globalThis.__t.price || 10000 } });`,
  "data/limitRange.js": `import { limitBounds, toStep } from "${pathToFileURL(join(JS, "data/limitRange.js")).href}?real"; export { limitBounds, toStep }; export const limitRange = () => globalThis.__t.range || null, loadLimitRange = async () => null;`,
  "db/supabase.js": `export const sb = async () => null, sbSignedIn = async () => false;`,
  "data/splitDay.js": `export const orderStop = (s, sym, q, madeAt) => madeAt ? globalThis.__t.stopSent || "" : globalThis.__t.stop || "", splitToday = () => !!globalThis.__t.price;`,
  "data/prices.js": `export const marketStatus = () => ({ open: globalThis.__t.open, nextOpenLabel: globalThis.__t.label || "Opens Mon 9:15 AM", nextOpenAt: globalThis.__t.open ? null : globalThis.__t.opensAt || new Date(Date.now() + (globalThis.__t.openIn ?? 600) * 60000) });`,
  "data/realCloses.js": `export const primeRealCloses = async () => {}, realBars = () => null;`,
  "data/universe.js": `export const getInstrument = () => null;`,
  "features/limitOrders.js": `export const listPendingOrders = async () => []; export const orderByKey = async (k) => { globalThis.__t.looked.push(k); return globalThis.__t.row; }; export const placeLimitOrder = (o) => new Promise((res, rej) => { globalThis.__t.sent.push(o); globalThis.__t.done = res; globalThis.__t.refuse = rej; });`,
  "features/telemetry.js": `export const logEvent = () => {};`,
  "features/track.js": `export const track = (n, s, p) => { if (n === "order_result") globalThis.__t.ends.push(p.outcome); };`,
  "features/ui2.js": `export const isUi2 = () => false;`,
  "features/wantedPage.js": `export const rememberWanted = () => {};`,
  "features/pushAsk.js": `export const offerPushAfterOrder = () => {};`,
  "db/sync.js": `export const loadAllFromDb = async () => {};`,
  "navigation.js": `export const go = () => {};`,
  "state.js": `export const getState = () => ({ portfolio: { cashPaise: 1e9 }, holdings: {}, transactions: [] }), applyTrade = async (o) => { globalThis.__t.sent.push(o); return { pricePaise: o.pricePaise }; }, recordCoachMessage = () => {}, genId = () => "1";`,
  "pages/stock/html.js": `export const escapeHtml = String;`,
  "pages/stock/headsUp.js": `export const headsUpFor = (i, s, o) => { globalThis.__t.headsUp = o; return null; }, noteHeadsUp = () => {}, headsUpSlotHtml = () => "", headsUpPlaced = () => {};`,
};
const hook = `const STUBS = ${JSON.stringify(STUBS)};
  export async function load(url, ctx, next) {
    if (url.endsWith("?real")) return next(url, { ...ctx, format: "module" });
    const m = /\\/js\\/(.+\\.js)/.exec(url);
    return m && STUBS[m[1]] ? { format: "module", source: STUBS[m[1]], shortCircuit: true } : next(url, m ? { ...ctx, format: "module" } : ctx);
  }`;
register("data:text/javascript," + encodeURIComponent(hook));

class El {
  constructor() { this.kids = new Map(); this.on = {}; this.attrs = new Set(); this._html = ""; this.textContent = ""; this.style = {}; this.isConnected = true; }
  get innerHTML() { return this._html; }
  set innerHTML(v) { this._html = String(v); for (const k of this.kids.values()) k.isConnected = false; this.kids.clear(); }
  querySelector(s) { if (!this._html.includes(`id="${s.slice(1)}"`)) return null; if (!this.kids.has(s)) this.kids.set(s, new El()); return this.kids.get(s); }
  addEventListener(t, f) { (this.on[t] ||= []).push(f); }
  click() { for (const f of this.on.click || []) f({}); }
  setAttribute(k) { this.attrs.add(k); } removeAttribute(k) { this.attrs.delete(k); }
  focus() { T.focus = this; } select() {}
}
const modal = new El(), button = new El(), limitBox = new El();
const put = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
put("window", globalThis); const heard = {}; put("addEventListener", (t, f) => { (heard[t] ||= new Set()).add(f); }); put("removeEventListener", (t, f) => { heard[t]?.delete(f); });
const fire = (type, detail) => { for (const f of [...heard[type] || []]) f({ type, detail }); }; put("dispatchEvent", () => true);
put("location", new URL("http://127.0.0.1/stocks/TCS"));
put("document", { getElementById: (id) => ({ "modal-root": modal, "place-trade-btn": button, "limit-price-input": limitBox })[id] || null });
console.log = console.info = console.warn = console.error = () => {};
const say = (t) => process.stdout.write(t + "\n");

const flow = await import(pathToFileURL(join(JS, "pages/stock/orderFlow.js")).href);
const { ui } = await import(pathToFileURL(join(JS, "pages/stock/store.js")).href);
const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const calm = async () => { for (let i = 0; i < 6; i++) await wait(); };
// The box takes no tap in its first 350 ms. press() waits for that by moving the clock.
const now = performance.now.bind(performance); let ahead = 0;
performance.now = () => now() + ahead;
let checks = 0, bad = 0;
const is = (name, got, want) => { checks++; const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) { bad++; say(`FAIL ${name}\n     got  ${a}\n     want ${b}`); } };
const box = () => modal.innerHTML.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const STOCK = { symbol: "TCS", name: "Tata Consultancy", kind: "STOCK", exchange: "NSE" }, ETF = { symbol: "NIFTYBEES", name: "Nifty BeES", kind: "ETF", exchange: "NSE" };
const tap = async (o, inst = STOCK, holding = { qty: 10 }) => {
  T.done?.({}); await calm();
  Object.assign(T, { sent: [], toasts: [], asked: [], open: true, answer: "ok", ends: [], focus: null, done: null, stop: "", stopSent: "", price: 0, range: null, opensAt: new Date(Date.now() + 600 * 60000), label: "" }, o.t); modal.innerHTML = "";
  Object.assign(ui, { side: "BUY", qty: 2, orderType: "LIMIT", limitPrice: "95" }, o.ui);
  flow.reviewTrade(inst, inst.symbol, 10000, holding); await calm();
};
const press = async (id) => { ahead += 400; modal.querySelector(id)?.click(); await calm(); };

for (const inst of [STOCK, ETF]) {
  await tap({}, inst);
  is(`${inst.kind}: the first tap asks and sends nothing`, [T.sent.length, /Confirm your limit buy/.test(box())], [0, true]);
  is(`${inst.kind}: the box shows the limit and the total at it`, [box().includes("2 × ₹95.00"), box().includes("₹190.00"), box().includes("₹95.00 or lower")], [true, true, true]);
  await press("#confirm-btn");
  is(`${inst.kind}: Confirm sends one order`, T.sent, [{ symbol: inst.symbol, side: "BUY", qty: 2, limitPricePaise: 9500 }]);
  is(`${inst.kind}: the box is gone and the button is busy`, [box(), button.disabled, button.textContent], ["", true, "Placing your limit order…"]);
  flow.reviewTrade(inst, inst.symbol, 10000, null); await calm();
  is(`${inst.kind}: another tap while it is sent does nothing`, [T.sent.length, box()], [1, ""]);
  T.done({}); await calm(); await wait(20);
  is(`${inst.kind}: it says so and the button is free`, [T.toasts.length, /^success: BUY limit placed/.test(T.toasts[0] || ""), button.disabled, T.ends.at(-1)], [1, true, false, "ok"]);
}
await tap({}); await press("#cancel-btn");
is("Cancel: nothing sent, box gone, button free", [T.sent.length, box(), button.disabled, T.ends.at(-1)], [0, "", false, "cancelled"]);
await tap({}); ahead += 400; modal.querySelector("#confirm-overlay")?.backdrop(); await calm();
is("a tap beside the box: nothing sent", [T.sent.length, box()], [0, ""]);
await tap({ ui: { side: "SELL", limitPrice: "110" } });
is("sale: asks with its own words", [T.sent.length, /Confirm your limit sell/.test(box()), box().includes("₹110.00 or higher")], [0, true, true]);
await press("#confirm-btn"); is("sale: Confirm sends it", T.sent.map((o) => [o.side, o.limitPricePaise]), [["SELL", 11000]]);
await tap({ ui: { limitPrice: "105" } });
is("limit past the market: one box, and it says so", [T.sent.length, T.asked.length, box().includes("already above the market price (₹100.00)")], [0, 0, true]);
await press("#cancel-btn"); is("limit past the market: Cancel goes back to the price", T.focus === limitBox, true);
await tap({}); await press("#confirm-btn"); T.refuse(new Error("Not enough cash.")); await calm();
is("the server refuses: he is told, and can order again", [T.toasts, button.disabled], [["error: Not enough cash."], false]);
// Confirmed, and the answer got lost: the page looks for the order by its key.
const lost = () => Object.assign(new Error("no answer in time"), { isTimeout: true, key: "web_k1" });
await tap({ t: { looked: [], row: { status: "pending" } } }); await press("#confirm-btn"); T.refuse(lost()); await calm(); await wait(20);
is("the answer got lost, the order is in: it says placed", [T.sent.length, T.looked, /^success: BUY limit placed/.test(T.toasts[0] || ""), button.disabled], [1, ["web_k1"], true, false]);
await tap({ t: { looked: [], row: false } }); await press("#confirm-btn"); T.refuse(lost()); await calm();
is("the answer got lost, the order is not in: it says so, once", [T.sent.length, T.looked, T.toasts, button.disabled], [1, ["web_k1"], ["error: no answer in time"], false]);
await tap({ ui: { limitPrice: "" } }); is("no price typed: no box", [T.sent.length, box(), T.toasts.length], [0, "", 1]);
await tap({ ui: { orderType: "MARKET" } });
is("a market order asks as before", [T.sent.length, /Confirm your buy/.test(box()), box().includes("2 × ₹100.00")], [0, true, true]);
await press("#confirm-btn"); is("a market order goes out after Confirm", T.sent.map((o) => [o.symbol, o.side, o.qty]), [["TCS", "BUY", 2]]);
// Market closed: the order waits for the open, and it asks first too.
await tap({ t: { open: false } });
is("closed, limit: asks, with the opening and the limit", [T.sent.length, /Confirm your limit buy/.test(box()), box().includes("2 × ₹95.00"), box().includes("The market opens Mon 9:15 AM."), box().includes("₹95.00 or lower")], [0, true, true, true, true]);
await press("#confirm-btn");
is("closed, limit: Confirm sends one order", [T.sent.map((o) => [o.side, o.qty, o.limitPricePaise, o.orderType]), button.textContent], [[["BUY", 2, 9500, "LIMIT"]], "Queuing your order…"]);
T.done({}); await calm(); await wait(20); is("closed, limit: it says queued, once", [T.toasts.length, /^success: AMO queued: BUY 2 TCS/.test(T.toasts[0] || ""), button.disabled], [1, true, false]);
await tap({ t: { open: false }, ui: { orderType: "MARKET" } });
is("closed, at the open: the box has what is set aside", [T.sent.length, /Confirm your buy/.test(box()), box().includes("2 × ₹100.00"), box().includes("at the opening price (Mon 9:15 AM)"), box().includes("₹240.00 is set aside")], [0, true, true, true, true]);
await press("#confirm-btn"); is("closed, at the open: Confirm sends it", T.sent.map((o) => [o.side, o.qty, o.orderType]), [["BUY", 2, "AMO_MARKET"]]); T.done({}); await calm(); await wait(20);
await tap({ t: { open: false }, ui: { orderType: "MARKET", side: "SELL" } });
is("closed, a sale at the open: nothing is set aside", [T.sent.length, box().includes("It sells at the opening price"), box().includes("set aside")], [0, true, false]);
await press("#cancel-btn"); is("closed: Cancel sends nothing", [T.sent.length, box(), T.ends.at(-1)], [0, "", "cancelled"]);
// What is set aside counts for Saathi's line in the box, as in the panel and in the new look's steps.
await tap({ t: { open: false }, ui: { orderType: "MARKET" } }); is("closed, at the open: Saathi's line counts with what is set aside", T.headsUp, { side: "BUY", qty: 2, pricePaise: 10000, holdPaise: 24000 });
await tap({ t: { open: false } }); is("closed, limit: and with the limit", T.headsUp, { side: "BUY", qty: 2, pricePaise: 9500, holdPaise: null });
await press("#confirm-btn"); T.refuse(new Error("Not enough cash.")); await calm();
is("closed: the cash is gone since, the server refuses, he can order again", [T.sent.length, T.toasts, button.disabled, T.ends.at(-1)], [1, ["error: Not enough cash."], false, "error"]);
// A double tap: the second one lands on the new box, often right on Confirm.
for (const t of [{ open: true }, { open: false }]) for (const orderType of ["LIMIT", "MARKET"]) {
  const name = `${orderType}, market ${t.open ? "open" : "closed"}`;
  await tap({ t, ui: { orderType } });
  modal.querySelector("#confirm-btn")?.click(); modal.querySelector("#cancel-btn")?.click(); modal.querySelector("#confirm-overlay")?.backdrop(); await calm();
  is(`${name}: the second tap of a double tap does nothing`, [T.sent.length, /Confirm your/.test(box()), T.toasts], [0, true, []]);
  const confirm = modal.querySelector("#confirm-btn"); ahead += 400; confirm?.click(); confirm?.click(); await calm();
  is(`${name}: two taps on Confirm send one order`, T.sent.length, 1);
  // The market opens or closes while the box is open: what it says is not true any more.
  await tap({ t, ui: { orderType } }); T.open = !t.open; await press("#confirm-btn");
  is(`${name}: it ${t.open ? "closes" : "opens"} while the box is open: not sent, and he is told`, [T.sent.length, box(), button.disabled, T.toasts],
    [0, "", false, [`error: The market ${t.open ? "closed" : "opened"} in the meantime. Nothing was ordered. Check the order and place it again.`]]);
}
// The box stayed open over midnight, over a whole day, or past 9:10.
await tap({ t: { open: false } }); T.label = "Opens today 9:15 AM"; await press("#confirm-btn"); is("the same opening, now called today: sent", T.sent.length, 1);
await tap({ t: { open: false } }); T.opensAt = new Date(+T.opensAt + 864e5); T.label = "Opens Tue 9:15 AM"; await press("#confirm-btn");
is("another opening than the box says: not sent", [T.sent.length, T.toasts], [0, ["error: The market now opens Tue 9:15 AM. Nothing was ordered. Check the order and place it again."]]);
for (const [orderType, sent] of [["MARKET", 0], ["LIMIT", 1]]) {
  const Real = Date;
  await tap({ t: { open: false, opensAt: new Date(Date.now() + 6 * 60000) }, ui: { orderType } });
  globalThis.Date = class extends Real { constructor(...x) { super(...(x.length ? x : [Real.now() + 2 * 60000])); } };
  await press("#confirm-btn"); globalThis.Date = Real;
  is(`9:10 passes while the box is open, ${orderType}: ${sent ? "sent" : "not sent, it is another price now"}`, [T.sent.length, T.toasts], [sent, sent ? [] : ["error: It is too late for the opening price. Nothing was ordered. Check the order and place it again."]]);
}
// The order of an earlier try without an answer turns out to be in: the page says so, and the box for it goes.
for (const open of [true, false]) {
  await tap({ t: { open } }); const other = [{ symbol: "TCS", side: "SELL" }, { symbol: "INFY", side: "BUY" }];
  for (const o of other) fire("ss:order-settled", o);
  is(`market ${open ? "open" : "closed"}: another order is in, the box stays`, /Confirm your limit buy/.test(box()), true);
  fire("ss:order-settled", { symbol: "TCS", side: "BUY" });
  is(`market ${open ? "open" : "closed"}: this order is in from before, the box goes and nothing is sent`, [T.sent.length, box(), T.ends.at(-1), heard["ss:order-settled"].size], [0, "", "cancelled", 0]);
}
// He goes to another page while the checks still run.
T.done?.({}); await calm(); Object.assign(T, { sent: [], open: false }); modal.innerHTML = ""; ui.side = "SELL"; ui.limitPrice = "105";
flow.reviewTrade(STOCK, "TCS", 10000, { qty: 10 }); location.pathname = "/portfolio"; await calm(); location.pathname = "/stocks/TCS";
is("he left the page during the checks: no box over the next page", [T.sent.length, box(), T.ends.at(-1)], [0, "", "cancelled"]);
// The morning of a split (data/splitDay.js): no order while the shares change.
for (const orderType of ["LIMIT", "MARKET"]) {
  await tap({ t: { stop: "changing" }, ui: { orderType } });
  is(`the shares are changing, ${orderType}: he is told, nothing goes out`, [T.sent.length, box(), T.toasts], [0, "", ["error: changing"]]);
  await tap({ t: { stopSent: "look again" }, ui: { orderType } }); await press("#confirm-btn"); await calm();
  is(`the shares changed while the box was open, ${orderType}: not sent`, [T.sent.length, T.toasts], [0, ["error: look again"]]);
  await tap({ t: { open: false, stopSent: "look again" }, ui: { orderType } }); await press("#confirm-btn"); await calm();
  is(`the same with the market closed, ${orderType}: not sent, the button is free`, [T.sent.length, T.toasts, button.disabled], [0, ["error: look again"], false]);
}
await tap({ t: { price: 5000 }, ui: { limitPrice: "60" } });
is("that morning the box has the price of now, not the one drawn before", box().includes("already above the market price (₹50.00)"), true);
await press("#cancel-btn");
// The exchange's band and price steps of the share (data/limitRange.js).
const NO = "error: Limit must be within 5% of the last close (₹95.00 to ₹105.00).";
const FIVE = { low: 9500, high: 10500, step: 1, pct: 5, of_close: true };
for (const open of [true, false]) {
  await tap({ t: { open, range: FIVE }, ui: { limitPrice: "88" } });
  is(`a band of 5%, 88.00, market ${open ? "open" : "closed"}: refused, nothing sent`, [T.sent.length, box(), T.toasts], [0, "", [NO]]);
}
await tap({ ui: { limitPrice: "79" } }); is("nothing known: 20% as before", T.toasts, ["error: Limit must be within 20% of the last price (₹80.00 to ₹120.00)."]);
const WHOLE = { low: 8000, high: 12000, step: 100, pct: 20, of_close: true };
await tap({ t: { range: WHOLE }, ui: { limitPrice: "95.37" } });
is("whole rupees: the box has the price that is sent, and says so", [box().includes("2 × ₹95.00"), box().includes("₹95.37 is rounded to ₹95.00, this share moves in steps of ₹1.00")], [true, true]);
await press("#confirm-btn"); is("whole rupees: sent rounded", T.sent[0]?.limitPricePaise, 9500);
await tap({ t: { range: WHOLE }, ui: { side: "SELL", limitPrice: "110.37" } }); await press("#confirm-btn");
is("a sale goes up", T.sent[0]?.limitPricePaise, 11100);
await tap({ ui: { limitPrice: "95.37" } }); await press("#confirm-btn"); T.done({ limit_price_paise: 9500 }); await calm(); await wait(20);
is("the server rounded: he reads its price", T.toasts, ["success: BUY limit placed: 2 TCS @ ₹95.00. Fills automatically when market crosses."]);
// The new look has two steps of its own: they get the plan and no box.
await tap({ t: { answer: "cancel" }, ui: { side: "SELL", qty: 99 } });
Object.assign(ui, { side: "BUY", limitPrice: "95" }); modal.innerHTML = ""; T.sent = [];
const plan = await flow.checkForSteps(STOCK, "TCS", 10000, null, { qty: 3, short: false, say: () => {} });
is("new look: a plan for its second step, nothing sent, no box", [plan?.path, plan?.limitPaise, T.sent.length, box()], ["limit", 9500, 0, ""]);
ui.limitPrice = "105"; T.asked = [];
// An order for the open gets the opening price. From 9:10 on that one is already being fixed.
Object.assign(T, { open: false, opensAt: null }); ui.orderType = "MARKET";
for (const [openIn, words] of [[600, "the opening price"], [6, "the opening price"], [4, "the first price after the open"]]) {
  T.openIn = openIn;
  is(`${openIn} minutes before the open the step says`, (await flow.checkForSteps(STOCK, "TCS", 10000, null, { qty: 3, short: false, say: () => {} }))?.openPrice, words);
}
Object.assign(T, { open: true }); ui.orderType = "LIMIT";
is("new look: past the market it still asks", [await flow.checkForSteps(STOCK, "TCS", 10000, null, { qty: 3, short: false, say: () => {} }), T.asked.length], [null, 1]);

say(bad ? `test-order-asks: ${bad} of ${checks} failed` : `test-order-asks: ok (${checks} checks)`);
process.exit(bad ? 1 : 0);
