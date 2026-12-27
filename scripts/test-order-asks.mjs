#!/usr/bin/env node
// The line under Buy says "Reviewed on a confirmation step": a limit order asks
// first, like a market order. Nothing goes out before Confirm, one order goes out
// after it, and the box shows the limit and not the market price.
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
  "data/splitDay.js": `export const orderStop = (s, sym, q, madeAt) => madeAt ? globalThis.__t.stopSent || "" : globalThis.__t.stop || "", splitToday = () => !!globalThis.__t.price;`,
  "data/prices.js": `export const marketStatus = () => ({ open: globalThis.__t.open, nextOpenLabel: "Opens Mon 9:15 AM" });`,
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
  "pages/stock/headsUp.js": `export const headsUpFor = () => null, noteHeadsUp = () => {}, headsUpSlotHtml = () => "", headsUpPlaced = () => {};`,
};
const hook = `const STUBS = ${JSON.stringify(STUBS)};
  export async function load(url, ctx, next) {
    const m = /\\/js\\/(.+\\.js)/.exec(url);
    return m && STUBS[m[1]] ? { format: "module", source: STUBS[m[1]], shortCircuit: true } : next(url, m ? { ...ctx, format: "module" } : ctx);
  }`;
register("data:text/javascript," + encodeURIComponent(hook));

class El {
  constructor() { this.kids = new Map(); this.on = {}; this.attrs = new Set(); this._html = ""; this.textContent = ""; this.style = {}; }
  get innerHTML() { return this._html; }
  set innerHTML(v) { this._html = String(v); this.kids.clear(); }
  querySelector(s) { if (!this._html.includes(`id="${s.slice(1)}"`)) return null; if (!this.kids.has(s)) this.kids.set(s, new El()); return this.kids.get(s); }
  addEventListener(t, f) { (this.on[t] ||= []).push(f); }
  click() { for (const f of this.on.click || []) f({}); }
  setAttribute(k) { this.attrs.add(k); } removeAttribute(k) { this.attrs.delete(k); }
  focus() { T.focus = this; } select() {}
}
const modal = new El(), button = new El(), limitBox = new El();
const put = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
put("window", globalThis); put("addEventListener", () => {}); put("removeEventListener", () => {}); put("dispatchEvent", () => true);
put("location", new URL("http://127.0.0.1/stocks/TCS"));
put("document", { getElementById: (id) => ({ "modal-root": modal, "place-trade-btn": button, "limit-price-input": limitBox })[id] || null });
console.log = console.info = console.warn = console.error = () => {};
const say = (t) => process.stdout.write(t + "\n");

const flow = await import(pathToFileURL(join(JS, "pages/stock/orderFlow.js")).href);
const { ui } = await import(pathToFileURL(join(JS, "pages/stock/store.js")).href);
const wait = (ms = 0) => new Promise((r) => setTimeout(r, ms));
const calm = async () => { for (let i = 0; i < 6; i++) await wait(); };
let checks = 0, bad = 0;
const is = (name, got, want) => { checks++; const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) { bad++; say(`FAIL ${name}\n     got  ${a}\n     want ${b}`); } };
const box = () => modal.innerHTML.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const STOCK = { symbol: "TCS", name: "Tata Consultancy", kind: "STOCK", exchange: "NSE" }, ETF = { symbol: "NIFTYBEES", name: "Nifty BeES", kind: "ETF", exchange: "NSE" };
const tap = async (o, inst = STOCK, holding = { qty: 10 }) => {
  T.done?.({}); await calm();
  Object.assign(T, { sent: [], toasts: [], asked: [], open: true, answer: "ok", ends: [], focus: null, done: null, stop: "", stopSent: "", price: 0 }, o.t); modal.innerHTML = "";
  Object.assign(ui, { side: "BUY", qty: 2, orderType: "LIMIT", limitPrice: "95" }, o.ui);
  flow.reviewTrade(inst, inst.symbol, 10000, holding); await calm();
};
const press = async (id) => { modal.querySelector(id)?.click(); await calm(); };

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
await tap({}); modal.querySelector("#confirm-overlay")?.backdrop(); await calm();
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
await tap({ t: { open: false } });
is("market closed, where the line does not stand: as before", [T.sent.length, box()], [1, ""]); T.done({}); await calm(); await wait(20);
// The morning of a split (data/splitDay.js): no order while the shares change.
for (const orderType of ["LIMIT", "MARKET"]) {
  await tap({ t: { stop: "changing" }, ui: { orderType } });
  is(`the shares are changing, ${orderType}: he is told, nothing goes out`, [T.sent.length, box(), T.toasts], [0, "", ["error: changing"]]);
  await tap({ t: { stopSent: "look again" }, ui: { orderType } }); await press("#confirm-btn"); await calm();
  is(`the shares changed while the box was open, ${orderType}: not sent`, [T.sent.length, T.toasts], [0, ["error: look again"]]);
}
await tap({ t: { price: 5000 }, ui: { limitPrice: "60" } });
is("that morning the box has the price of now, not the one drawn before", box().includes("already above the market price (₹50.00)"), true);
await press("#cancel-btn");
// The new look has two steps of its own: they get the plan and no box.
await tap({ t: { answer: "cancel" }, ui: { side: "SELL", qty: 99 } });
Object.assign(ui, { side: "BUY", limitPrice: "95" }); modal.innerHTML = ""; T.sent = [];
const plan = await flow.checkForSteps(STOCK, "TCS", 10000, null, { qty: 3, short: false, say: () => {} });
is("new look: a plan for its second step, nothing sent, no box", [plan?.path, plan?.limitPaise, T.sent.length, box()], ["limit", 9500, 0, ""]);
ui.limitPrice = "105"; T.asked = [];
is("new look: past the market it still asks", [await flow.checkForSteps(STOCK, "TCS", 10000, null, { qty: 3, short: false, say: () => {} }), T.asked.length], [null, 1]);

say(bad ? `test-order-asks: ${bad} of ${checks} failed` : `test-order-asks: ok (${checks} checks)`);
process.exit(bad ? 1 : 0);
