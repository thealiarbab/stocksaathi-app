#!/usr/bin/env node
// A weak or broken line: an order without an answer never leads to a second
// trade, the account is read again until it is clear what happened, and a trade
// is on the screen once. Runs the site's own order, state and reading code
// against a made-up server; the clock runs 100 times as fast. No network.
// A second tab, or the page opened again, is the same code loaded once more on
// the same storage.
// Run: node scripts/test-slow-orders.mjs
import { spawnSync } from "node:child_process";
import { register } from "node:module";
import { join, dirname } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const JS = join(dirname(fileURLToPath(import.meta.url)), "..", "js");
// 100 times as fast: 10 ms of a busy computer are a second here. When a check
// fails, all of them run once more with a slower clock, and that run counts.
const FAST = Number(process.env.SLOW_ORDERS_FAST) || 100;
const realNow = Date.now, t0 = realNow(), realSet = globalThis.setTimeout;
Date.now = () => t0 + (realNow() - t0) * FAST;
globalThis.setTimeout = (f, ms = 0, ...a) => { const t = realSet(f, ms / FAST, ...a); return t; };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** Until he reads it, with room for a busy computer. */
const told = async (re, max = 120000) => { for (let t = 0; t < max && !re.test(T.toasts.join("|")); t += 500) await wait(500); };

const T = globalThis.__t = { toasts: [], open: true };
const STUBS = {
  "coach/biasCopy.js": `export const biasCopy = () => ({});`,
  "coach/biasDetectors.js": `export const evaluateDecision = () => [], biasFlag = (x) => x;`,
  "coach/orchestrator.js": `export const coach = async () => ({ eventType: "BUY", triggerSymbol: "TCS", payload: { reflection: "a note " + Math.random() } });`,
  "components/askChoice.js": `export const askChoice = async () => "ok";`,
  "components/backdrop.js": `export const onBackdropClick = () => {};`,
  "components/toast.js": `export const toast = (x) => { globalThis.__t.toasts.push(x.kind + ": " + x.message); };`,
  "components/tradeNote.js": `export const pickNote = () => null, showTradeNote = () => {};`,
  "data/marketData.js": `export const getFreshCachedQuote = () => ({ source: "live", pricePaise: 300000, ts: Date.now() }), getCachedQuotes = () => ({ TCS: { pricePaise: 300000 } });`,
  "db/supabase.js": `const mine = globalThis.__t.client;      // a page of an earlier test keeps its own server
    export const sb = async () => mine, sbSignedIn = sb, sbRealtime = async () => null, isSupabaseEnabled = async () => true, hasServer = () => true;
    export const signInState = async () => "ok", notDone = (s) => "Your order was not placed. Try again.";
    export const NO_ANSWER = /^(AbortError|TypeError)\\b|failed to fetch|networkerror|load failed/i;`,
  "auth/accounts.js": `const u = { id: "u1", username: "a", onboarded: true }; export const currentUser = () => u, refreshCurrentUser = async () => u, updateProfile = async () => {}, patchCachedUser = () => {};`,
  "data/splitDay.js": `export const orderStop = () => "", splitToday = () => false, fitting = (s, y, q) => q, heldToday = (s, y) => s.holdings[y], priceOnWay = () => false;`,
  "data/prices.js": `export const marketStatus = () => ({ open: globalThis.__t.open, nextOpenLabel: "Opens Mon 9:15 AM", nextOpenAt: Date.now() + 36e6 }), getPriceAt = () => 300000;`,
  "data/realCloses.js": `export const primeRealCloses = async () => {}, realBars = () => null;`,
  "data/universe.js": `export const getInstrument = () => null;`,
  "features/telemetry.js": `export const logEvent = () => {};`,
  "features/track.js": `export const track = () => {};`,
  "features/ui2.js": `export const isUi2 = () => false;`,
  "features/wantedPage.js": `export const rememberWanted = () => {};`,
  "features/pushAsk.js": `export const offerPushAfterOrder = () => {};`,
  "features/notifications.js": `export const resumePush = async () => {};`,
  "features/chatCloud.js": `export const tellDeleted = async () => {};`,
  "navigation.js": `export const go = () => {};`,
  "layers.js": `export const openLayer = () => () => {}, pageLoads = () => {};`,
  "pages/stock/html.js": `export const escapeHtml = String;`,
  "pages/stock/headsUp.js": `export const headsUpFor = () => null, noteHeadsUp = () => {}, headsUpSlotHtml = () => "", headsUpPlaced = () => {};`,
};
// ?tab=2 is handed on to everything that file imports: a second tab.
const hook = `const STUBS = ${JSON.stringify(STUBS)};
  export async function resolve(s, ctx, next) {
    const r = await next(s, ctx), tab = /\\?(tab=\\d+)$/.exec(ctx.parentURL || "");
    return tab && /\\/js\\/.+\\.js$/.test(r.url) ? { ...r, url: r.url + "?" + tab[1] } : r;
  }
  export async function load(url, ctx, next) {
    const m = /\\/js\\/(.+\\.js)(\\?.*)?$/.exec(url);
    return m && STUBS[m[1]] ? { format: "module", source: STUBS[m[1]], shortCircuit: true } : next(url, m ? { ...ctx, format: "module" } : ctx);
  }`;
register("data:text/javascript," + encodeURIComponent(hook));

const put = (k, v) => Object.defineProperty(globalThis, k, { value: v, configurable: true, writable: true });
const store = () => { const m = new Map(); return { m, getItem: (k) => m.get(k) ?? null, setItem: (k, v) => { m.set(k, String(v)); }, removeItem: (k) => { m.delete(k); }, key: (i) => [...m.keys()][i] ?? null, get length() { return m.size; } }; };
const on = new EventTarget();
put("window", globalThis); put("addEventListener", on.addEventListener.bind(on)); put("removeEventListener", on.removeEventListener.bind(on)); put("dispatchEvent", on.dispatchEvent.bind(on));
put("localStorage", store()); put("sessionStorage", store());
put("navigator", { onLine: true, userAgent: "test" }); put("matchMedia", () => ({ matches: false }));
put("location", new URL("http://127.0.0.1/stocks/TCS"));
put("document", { getElementById: () => null, querySelector: () => null, querySelectorAll: () => [], addEventListener() {}, visibilityState: "visible", documentElement: { getAttribute: () => null } });
console.log = console.info = console.warn = console.error = () => {};
const say = (t) => process.stdout.write(t + "\n");

// ---- the server ---------------------------------------------------------------
// steps: what becomes of each order call in turn.
//   ok: booked and answered        lost: booked, no answer
//   never: does not arrive         broken: the line breaks, not booked
//   brokenBooked: booked, then the line breaks
//   late:N booked, answer after N ms     lands:N arrives after N ms, no answer
//   double: booked by the first copy, this one is told "duplicate key"
//   poor: booked by the first copy, this one is told "insufficient cash"
const DEAD = { data: null, status: 0, error: { code: "", message: "TypeError: Failed to fetch" } };
function server({ cash = 10000000, holdings = {}, steps = [], orderSteps = [] } = {}) {
  const S = { cash, holdings: structuredClone(holdings), trades: [], orders: [], steps, orderSteps, calls: 0, reads: 0, line: "ok", readMs: 200, fail: {} };
  const book = (a) => {
    const old = S.trades.find((t) => t.idempotency_key === a.p_idempotency_key);
    if (old) return { ok: true, txn_id: old.id, price_paise: old.price_paise, idempotent: true };
    const px = 300000, v = px * a.p_qty, h = S.holdings[a.p_symbol];
    if (a.p_side === "BUY") {
      if (S.cash < v) return { refuse: "insufficient cash" };
      S.cash -= v; S.holdings[a.p_symbol] = { qty: (h?.qty || 0) + a.p_qty, avg: px };
    } else {
      if (!h || h.qty < a.p_qty) return { refuse: "insufficient holding" };
      S.cash += v; h.qty -= a.p_qty; if (!h.qty) delete S.holdings[a.p_symbol];
    }
    const t = { id: `t${S.trades.length + 1}`, idempotency_key: a.p_idempotency_key, symbol: a.p_symbol, side: a.p_side, qty: a.p_qty, price_paise: px, value_paise: v, bias_flags: [], created_at: new Date(Date.now()).toISOString() };
    S.trades.push(t);
    return { ok: true, txn_id: t.id, price_paise: px };
  };
  const answer = (r) => r.refuse ? { data: null, status: 400, error: { code: "P0001", message: r.refuse } } : { data: r, status: 200, error: null };
  const never = () => new Promise(() => {});
  const queue = (a) => {
    let o = S.orders.find((x) => x.idempotency_key === a.p_idempotency_key);
    const again = !!o;
    if (!o) {
      const held = a.p_side === "BUY" ? a.p_qty * a.p_limit_price_paise : 0;
      o = { id: `o${S.orders.length + 1}`, idempotency_key: a.p_idempotency_key, symbol: a.p_symbol, side: a.p_side, qty: a.p_qty, limit_price_paise: a.p_limit_price_paise, reserved_cash: held, status: "pending", order_type: a.p_order_type, created_at: new Date(Date.now()).toISOString() };
      S.cash -= held; S.orders.push(o);
    }
    return { ok: true, order_id: o.id, status: o.status, qty: o.qty, ...(again ? { idempotent: true } : {}) };
  };
  async function rpc(name, a) {
    S.calls++;
    await wait(50);
    if (S.line === "dead") return never();
    if (S.line === "broken") return DEAD;
    if (name === "cancel_limit_order") {
      const o = S.orders.find((x) => x.id === a.p_order_id), step = S.cancel; S.cancel = null;
      if (o.status !== "pending") return answer({ refuse: `order already ${o.status}` });
      o.status = "cancelled"; S.cash += o.reserved_cash;
      return step === "lost" ? DEAD : answer({ ok: true });
    }
    const act = name === "apply_trade" ? book : queue;
    const [step, n] = String((name === "apply_trade" ? S.steps : S.orderSteps).shift() || "ok").split(":");
    if (step === "never") return never();
    if (step === "broken") return DEAD;
    if (step === "jwt") return { data: null, status: 401, error: { code: "PGRST301", message: "JWT expired" } };
    if (step === "stale") return answer({ refuse: "The price is more than a minute old" });
    if (step === "lands") { wait(+n).then(() => act(a)); return never(); }
    const r = act(a);
    if (step === "lost") return never();
    if (step === "brokenBooked") return DEAD;
    if (step === "late") await wait(+n);
    if (step === "double") return { data: null, status: 409, error: { code: "23505", message: 'duplicate key value violates unique constraint "transactions_user_id_idempotency_key_key"' } };
    if (step === "poor") return answer({ refuse: "insufficient cash" });
    return answer(r);
  }
  const rows = (t) => ({
    portfolios: () => [{ user_id: "u1", cash_paise: S.cash, starting_cash_paise: 10000000 }],
    holdings: () => Object.entries(S.holdings).map(([symbol, h]) => ({ symbol, qty: h.qty, avg_cost_paise: h.avg, first_bought_at: new Date(t0).toISOString() })),
    transactions: () => [...S.trades].reverse(),
    limit_orders: () => S.orders,
  }[t]?.() || []);
  function from(table) {
    const f = []; let one = false, lim = Infinity;
    const q = {
      select: () => q, order: () => q, range: () => q, in: () => q, insert: () => q, upsert: () => q, delete: () => q,
      limit: (n) => { lim = n; return q; }, eq: (k, v) => { f.push([k, v]); return q; }, maybeSingle: () => { one = true; return q; },
      then: (yes, no) => run().then(yes, no),
    };
    async function run() {
      S.reads++;
      if (S.line === "dead") { await wait(20000); return { ...DEAD, error: { code: "20", message: "AbortError: signal is aborted" } }; }
      if (S.line === "broken") return DEAD;
      if (S.fail[table]) { await wait(20); return { data: null, error: { message: "timeout" } }; }
      const got = structuredClone(rows(table).filter((r) => f.every(([k, v]) => !(k in r) || r[k] === v)).slice(0, lim));   // as it was when it was asked
      await wait(typeof S.readMs === "function" ? S.readMs(table) : S.readMs);
      return { data: one ? got[0] || null : got, error: null, status: 200 };
    }
    return q;
  }
  T.client = { rpc, from, auth: { getSession: async () => ({ data: { session: { user: { id: "u1" } } } }), onAuthStateChange() {} } };
  return S;
}

let tabs = 0;
/** The page opened (again, or in a second tab): all of its code fresh, the storage shared. */
async function openPage({ read = true } = {}) {
  const tabNo = ++tabs;
  const load = (f) => import(pathToFileURL(join(JS, f)).href + `?tab=${tabNo}`);
  const flow = await load("pages/stock/orderFlow.js"), state = await load("state.js"), sync = await load("db/sync.js"), limit = await load("features/limitOrders.js");
  if (read) await sync.bootSync();
  const TCS = { symbol: "TCS", name: "TCS", kind: "STOCK", exchange: "NSE" };
  /** Slides an order in the box. Resolves to "in: ..." or "not: ...". */
  const order = (side, qty, over = {}) => new Promise((done) => {
    flow.sendFromSteps(TCS, "TCS", { path: "market", side, qty, pricePaise: 300000, madeAt: Date.now(), ...over }, { onBooked: (m) => done("in: " + m), onFailed: (m) => done("not: " + m) });
  });
  const held = () => { const s = state.getState(); return [s.holdings.TCS?.qty || 0, s.portfolio.cashPaise / 100, s.transactions.length]; };
  return { flow, state, sync, limit, order, held };
}
const fresh = (o) => { localStorage.m.clear(); T.toasts = []; T.open = true; return server(o); };
const real = (S) => [S.holdings.TCS?.qty || 0, S.cash / 100, S.trades.length];

let checks = 0, bad = 0;
const is = (name, got, want) => { checks++; const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) { bad++; say(`FAIL ${name}\n     got  ${a}\n     want ${b}`); } };
const has = (name, text, re) => is(name, re.test(String(text)) || text, true);
const TEN = { TCS: { qty: 10, avg: 290000 } };
const LOST = ["lost", "lost", "lost"];

// ---- 1. no answer -----------------------------------------------------------------
{ const S = fresh({ steps: [...LOST] }), p = await openPage();
  const r = await p.order("BUY", 5);
  has("no answer: it is not called failed", r, /^not: .*(couldn't confirm|may have gone through)/);
  await told(/success/); await wait(3000);
  is("no answer, booked: the account is read again by itself", p.held(), [5, 85000, 1]);
  has("no answer, booked: he is told that it went in", T.toasts.join("|"), /success: .*[Bb]ought 5 TCS at ₹3,000\.00/);
  await p.order("BUY", 5);
  is("told that it went in, he buys 5 more: two trades", [S.trades.length, ...p.held()], [2, 10, 70000, 2]); }
{ const S = fresh({ steps: [...LOST] }), p = await openPage();
  await p.order("BUY", 5);
  const r = await p.order("BUY", 5);
  is("no answer, the same order again at once: one trade", [S.trades.length, ...p.held()], [1, 5, 85000, 1]);
  has("the second one says that the first had gone in", r, /^in: .*first/i); }
{ const S = fresh({ steps: ["never", "never", "never"] }), p = await openPage();
  await p.order("BUY", 5);
  await told(/did not go in/, 300000);
  has("no answer, nothing booked: he is told so", T.toasts.join("|"), /did not go in/);
  const r = await p.order("BUY", 5);
  is("then the same order again: one trade", [S.trades.length, ...p.held()], [1, 5, 85000, 1]);
  has("and it is a normal one", r, /^in: Bought 5 TCS at ₹3,000\.00$/); }
{ const S = fresh({ steps: ["lands:48000", "never", "never"] }), p = await openPage();
  await p.order("BUY", 5);
  await wait(30000);
  is("the order arrives late, after the page gave up: on the screen, once", [S.trades.length, ...p.held()], [1, 5, 85000, 1]); }
{ const S = fresh({ steps: [...LOST] }), p = await openPage();
  await p.order("BUY", 5);
  S.steps = [];
  await p.order("BUY", 6);
  is("no answer, then another number: first it is looked up, nothing more is bought", [S.trades.length, S.holdings.TCS.qty], [1, 5]);
  await wait(5000);
  is("and the screen has the first", p.held(), [5, 85000, 1]); }
// The line breaks and stays away for a while.
{ const S = fresh({ steps: ["brokenBooked"] }), p = await openPage();
  const go = p.order("BUY", 5); while (!S.trades.length) await wait(10); S.line = "broken"; const r = await go;
  has("the line breaks: not called failed", r, /^not: .*(couldn't confirm|may have gone through)/);
  await wait(60000); is("still no line: the old account stays", p.held()[1], 100000);
  S.line = "ok"; dispatchEvent(new Event("online")); await wait(4000);
  is("the internet is back: the account is read", p.held(), [5, 85000, 1]);
  is("one trade", S.trades.length, 1); }
// A second copy of the call meets the first one on the server.
for (const how of ["double", "poor"]) {
  const S = fresh({ steps: ["lost", how] }), p = await openPage();
  has(`the repeat is answered "${how}": the trade is found`, await p.order("BUY", 5), /^in: Bought 5 TCS/);
  await wait(3000); is(`${how}: once on the screen`, [S.trades.length, ...p.held()], [1, 5, 85000, 1]); }
{ const S = fresh({ cash: 100000 }), p = await openPage();
  has("a real no stays a no", await p.order("BUY", 5), /^not: .*cash/i);
  is("and no reading of the account tells him otherwise", [S.trades.length, T.toasts.length], [0, 0]); }

// The repeat gets a no, and nobody can say what became of the first copy.
{ const S = fresh({ steps: ["lost", "poor"] }), p = await openPage(); S.fail = { transactions: true };
  has("the repeat is refused and the look for the trade fails: not called refused", await p.order("BUY", 5), /^not: .*couldn't confirm/);
  S.fail = {}; await told(/success/); has("then he is told that it went in", T.toasts.join("|"), /success: .*bought 5 TCS/); }
// The server wants a newer price first: the same key goes out a second time.
{ const S = fresh({ steps: ["stale", ...LOST] }), p = await openPage();
  has("a newer price first, then no answer", await p.order("BUY", 5), /^not: .*couldn't confirm/);
  await told(/success/); has("he is told that it went in", T.toasts.join("|"), /success: .*bought 5 TCS/); }
// Sent again with a sign-in that has run out: that says nothing about the first.
{ const S = fresh({ steps: [...LOST, "jwt"] }), p = await openPage();
  await p.order("BUY", 5); S.fail = { transactions: true }; await p.order("BUY", 5);
  const r = await p.order("BUY", 6);
  is("first without an answer, the repeat without a sign-in, then another number: nothing more is bought", [S.trades.length, r.slice(0, 4)], [1, "not:"]);
  S.fail = {}; await told(/success/); has("and he is told about the first", T.toasts.join("|"), /success: .*bought 5 TCS/); }

// ---- waiting orders: limit, for the open, funds ----------------------------------------
const LIMIT = { path: "limit", limitPaise: 290000 };
/** Sent, and neither the answer nor the look for it comes through. */
async function unclearLimit(p, S) {
  S.orderSteps = ["lost", "lost"];
  const go = p.order("BUY", 5, LIMIT); while (!S.orders.length) await wait(10);
  S.line = "dead"; const r = await go; S.line = "ok"; return r;
}
{ const S = fresh(), p = await openPage();
  has("a limit order without an answer: not called failed", await unclearLimit(p, S), /^not: .*couldn't confirm/);
  const r = await p.order("BUY", 5, LIMIT);
  is("the same again: one order waits", S.orders.length, 1);
  has("and he is told so", r, /^in: BUY limit placed.*first try/);
  await wait(4000); is("the cash set aside is on the screen", [p.state.getState().portfolio.cashPaise, p.state.getState().portfolio.reservedCashPaise], [8550000, 1450000]);
  await p.order("BUY", 5, LIMIT); is("once that is clear, the same again is a new order", S.orders.length, 2); }
{ const S = fresh(), p = await openPage();
  await unclearLimit(p, S); S.orderSteps = ["jwt"]; S.fail = { limit_orders: true };
  await p.order("BUY", 5, LIMIT); const r = await p.order("BUY", 6, LIMIT);
  is("the repeat had no sign-in, then another number: one order waits", [S.orders.length, r.slice(0, 4)], [1, "not:"]); }
{ const S = fresh(), p = await openPage(), at = S.reads;
  await p.order("BUY", 5, LIMIT); await wait(6000);
  is("a limit order: the list and one reading of the account", [S.reads - at, p.state.getState().portfolio.reservedCashPaise], [9, 1450000]); }
{ const S = fresh(), p = await openPage();
  await unclearLimit(p, S); await told(/success/);
  has("left alone: he is told that it is in", T.toasts.join("|"), /success: Your order went in: buy 5 TCS, now waiting/); }
{ const S = fresh(), p = await openPage();
  await unclearLimit(p, S); S.orders[0].status = "cancelled"; S.cash += S.orders[0].reserved_cash;
  await p.order("BUY", 5, LIMIT);
  is("he cancelled it since: the same again is a new order", S.orders.map((o) => o.status), ["cancelled", "pending"]); }
{ const S = fresh({ steps: [...LOST] }), p = await openPage();
  await p.order("BUY", 5); const r = await p.order("BUY", 5, LIMIT);
  is("no answer at the market price, then the same with a limit: looked up first", [S.trades.length, S.orders.length, r.slice(0, 4)], [1, 0, "not:"]); }

// ---- 2. the account is read while the order is on its way -----------------------------
for (const [name, side, qty, start, want] of [["buys 5", "BUY", 5, {}, [5, 85000, 1]], ["sells 4 of 10", "SELL", 4, TEN, [6, 112000, 1]], ["sells all 10", "SELL", 10, TEN, [0, 130000, 1]]]) {
  const S = fresh({ holdings: start, steps: ["late:6000"] }), p = await openPage();
  const go = p.order(side, qty); await wait(1000); await p.sync.loadAllFromDb();
  has(`${name}, the account is read meanwhile: it went in`, await go, /^in: /);
  is(`${name}: right at once`, p.held(), want);
  await wait(3000); is(`${name}: and after the next reading`, [p.held(), real(S)], [want, want]); }

// ---- 4. a reading from before the order arrives after it --------------------------------
{ const S = fresh(), p = await openPage();
  S.readMs = 3000; const old = p.sync.loadAllFromDb(); await wait(500);
  await p.order("BUY", 5); is("just bought: there", p.held(), [5, 85000, 1]);
  await wait(2700); is("an old reading does not wipe it out", p.held(), [5, 85000, 1]);
  S.readMs = 100; await old; await wait(4000); is("nor later", p.held(), [5, 85000, 1]); }

// ---- the page left, a second tab -------------------------------------------------------------
{ const S = fresh({ steps: [...LOST] }), p = await openPage();
  p.order("BUY", 5); while (!S.trades.length) await wait(10); T.toasts = [];
  const again = await openPage(); await told(/success/); await wait(3000);
  has("the page was loaded again in the middle: it says what became of the order", T.toasts.join("|"), /[Bb]ought 5 TCS/);
  is("and shows it", again.held(), [5, 85000, 1]); }
{ const S = fresh({ steps: ["lands:3000", "never", "never"] }), p = await openPage();
  p.order("BUY", 5); await wait(1000);
  const two = await openPage(), r = await two.order("BUY", 5); await wait(4000);
  is("the same order in a second tab while the first has no answer: one trade", [S.trades.length, r.slice(0, 3)], [1, "in:"]);
  is("the second tab shows it once", two.held(), [5, 85000, 1]); }

{ const S = fresh({ steps: [...LOST] }), p = await openPage();
  const go = p.order("BUY", 5); while (!S.trades.length) await wait(10);
  const two = await openPage(); await told(/success/, 38000);
  has("a second tab finds the order first and says so", T.toasts.join("|"), /bought 5 TCS/); is("and has it", two.held()[0], 5);
  await go; await p.order("BUY", 5);
  is("the first tab, not told yet, sends the same again: still one trade", S.trades.length, 1); }
{ const S = fresh({ steps: [...LOST] }), p = await openPage();
  const go = p.order("BUY", 5); while (!S.trades.length) await wait(10);
  await openPage(); await told(/success/, 38000); T.toasts = []; await go; await told(/success/);
  has("left alone, the first tab says it too", T.toasts.join("|"), /success: .*bought 5 TCS/); }

// ---- 5. a waiting order that is over ------------------------------------------------------
const wealth = (p) => { const s = p.state.getState(); return (s.portfolio.cashPaise + s.portfolio.reservedCashPaise + (s.holdings.TCS?.qty || 0) * 300000) / 100; };
const waiting = async (o = {}) => { const S = fresh(o), p = await openPage(); await p.order("BUY", 5, LIMIT); await wait(3000); return { S, p }; };
{ const { S, p } = await waiting(), o = S.orders[0];
  is("set aside: still in the total", [wealth(p), p.state.getState().portfolio.reservedCashPaise], [100000, 1450000]);
  o.status = "filled"; S.holdings.TCS = { qty: 5, avg: 280000 }; S.cash += o.reserved_cash - 1400000;
  S.trades.push({ id: "f", idempotency_key: "limit:o1", symbol: "TCS", side: "BUY", qty: 5, price_paise: 280000, value_paise: 1400000, created_at: new Date(Date.now()).toISOString() });
  const at = S.reads; await p.limit.listPendingOrders(); await wait(8000);
  is("filled while the live line was down: the next look at the list brings the shares too", [p.held(), p.state.getState().portfolio.reservedCashPaise], [[5, 86000, 1], 0]);
  is("with one reading of the account", S.reads - at, 9); }
{ const { S, p } = await waiting(); const r = await p.limit.cancelOrder("o1").then(() => "ok", (e) => e.message); await wait(8000);
  is("cancelled: the cash is back", [r, wealth(p), ...p.held()], ["ok", 100000, 0, 100000, 0]); }
{ const { S, p } = await waiting(); S.cancel = "lost"; const r = await p.limit.cancelOrder("o1").then(() => "ok", (e) => e.message); await wait(8000);
  is("cancelled, the answer got lost: it is looked up, no error", [r, wealth(p), ...p.held()], ["ok", 100000, 0, 100000, 0]); }
{ const { S, p } = await waiting(); S.orders[0].status = "cancelled"; S.cash += 1450000; const r = await p.limit.cancelOrder("o1").then(() => "ok", (e) => e.message); await wait(8000);
  is("already cancelled is no error", [r, ...p.held()], ["ok", 0, 100000, 0]); }
{ const { S, p } = await waiting(); S.orders[0].status = "filled"; S.holdings.TCS = { qty: 5, avg: 290000 }; const r = await p.limit.cancelOrder("o1").then(() => "ok", (e) => e.message); await wait(8000);
  is("already filled is one, and the shares are there", [/filled/.test(r), p.held()[0]], [true, 5]); }

// ---- 6. a reading that failed ----------------------------------------------------------------
{ const S = fresh({ holdings: TEN }), p = await openPage(); const readAt = p.state.getState().holdingsAt;
  S.holdings = {}; S.cash = 13000000; S.line = "broken";
  await p.sync.loadAllFromDb(); is("no line: the old numbers stay", p.held(), [10, 100000, 0]);
  is("and it is known from when they are", [p.sync.accountOld?.()?.at, readAt > 0], [readAt, true]);
  S.line = "ok"; await wait(15000);
  is("read again by itself after some seconds", [p.held(), p.sync.accountOld?.() ?? null], [[0, 130000, 0], null]); }
{ const S = fresh({ holdings: TEN }), p = await openPage(); S.line = "broken"; await p.sync.loadAllFromDb(); await wait(200000);
  S.holdings = {}; S.line = "ok"; dispatchEvent(new Event("online")); await wait(6000);
  is("the internet is back: read at once", p.held()[0], 0);
  const at = S.reads; await wait(300000); is("and then not again and again", S.reads, at); }

// ---- 7. one of the readings fails -----------------------------------------------------------------
for (const table of ["portfolios", "holdings", "transactions", "limit_orders"]) {
  const S = fresh({ holdings: TEN }), p = await openPage(); S.holdings = {}; S.cash = 13000000; S.fail = { [table]: true };
  await p.sync.loadAllFromDb(); is(`${table} did not come: all of the account stays as it was`, [wealth(p), ...p.held()], [130000, 10, 100000, 0]);
  S.fail = {}; await wait(15000); is(`${table}: soon all of it is new`, [wealth(p), ...p.held()], [130000, 0, 130000, 0]); }
{ const S = fresh({ holdings: TEN }), p = await openPage(); S.holdings = {}; S.fail = { coach_messages: true };
  await p.sync.loadAllFromDb(); is("the chats did not come: the account is new all the same", [p.held()[0], p.sync.accountOld?.() ?? null], [0, null]); }

// ---- 10. the star ------------------------------------------------------------------------------
{ fresh(); const p = await openPage(), star = () => p.state.getState().watchlist.join(); await wait(5000);
  p.state.addToWatchlist("TCS"); is("the star is on at once", star(), "TCS"); await wait(3000);
  is("saved: it stays, no message", [star(), T.toasts.length], ["TCS", 0]);
  const was = T.client.auth.getSession; T.client.auth.getSession = async () => ({ data: { session: null } });
  p.state.addToWatchlist("INFY"); await wait(5000);
  is("the sign-in cannot be renewed: the star goes back and he is told", [star(), T.toasts], ["TCS", ["error: Your watchlist was not saved. Try again."]]);
  p.state.removeFromWatchlist("TCS"); await wait(5000); is("taking it off: the same", [star(), T.toasts.length], ["TCS", 2]); T.client.auth.getSession = was; }

say(bad ? `test-slow-orders: ${bad} of ${checks} failed` : `test-slow-orders: ok (${checks} checks)`);
if (!bad || process.env.SLOW_ORDERS_FAST) process.exit(bad ? 1 : 0);
say("test-slow-orders: once more with a slower clock");
process.exit(spawnSync(process.execPath, [fileURLToPath(import.meta.url)], { env: { ...process.env, SLOW_ORDERS_FAST: "25" }, stdio: "inherit" }).status === 0 ? 0 : 1);
