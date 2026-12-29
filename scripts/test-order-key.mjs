// =============================================================================
// scripts/test-order-key.mjs: a waiting order is never placed twice.
//
// Runs the real js/features/orderCall.js against a pretend server that keeps
// orders by key, the way place_limit_order_v2 does, and looks that no page sends
// an order any other way. No network, no database.
//
// Run: node scripts/test-order-key.mjs
// =============================================================================
import { readFileSync, readdirSync } from "node:fs";
import { newOrderKey, orderArgs, sendWaitingOrder, ORDER_WAITS_MS } from "../js/features/orderCall.js";

let failed = 0, passed = 0;
const check = (name, cond, extra = "") => { if (cond) passed++; else { failed++; console.log("FAIL", name, extra); } };

// What supabase-js 2.45.4 really hands back, tried with its own file.
const BROKEN = {
  dead: { status: 0, data: null, error: { code: "", message: "TypeError: Failed to fetch" } },
  abort: { status: 0, data: null, error: { code: "20", message: "AbortError: signal is aborted without reason" } },
  cut: { status: 0, data: null, error: { code: "", message: "SyntaxError: Unexpected end of JSON input" } },
  gateway: { status: 504, data: null, error: { message: "<html><head><title>504 Gateway Time-out</title></head></html>" } },
  upstream: { status: 502, data: null, error: { message: "An invalid response was received from the upstream server" } },
};
// A "no" that is not about the order.
const REFUSED = {
  signedOut: { status: 401, error: { code: "PGRST301", message: "JWT expired" } },
  noToken: { status: 400, error: { code: "P0001", message: "not logged in" } },
  busy: { status: 500, error: { code: "57014", message: "canceling statement due to statement timeout" } },
  double: { status: 409, error: { code: "23505", message: 'duplicate key value violates unique constraint "limit_orders_user_key_uidx"' } },
};
/** steps: what happens to each call in turn: "ok", "lost" (placed, no answer), "never" (does not arrive), "refuse", "gone" (no such function), or placed with one of BROKEN as the answer. */
function server(steps, { hasV2 = true } = {}) {
  const orders = [], calls = [];
  const rpc = async (name, a) => {
    const step = steps[calls.length] || "ok";
    calls.push({ name, a });
    if (step === "never") return new Promise(() => {});
    if (name === "place_limit_order_v2" && (step === "gone" || hasV2 !== true)) return { status: 404, data: null, error: { code: step === "gone" ? "PGRST202" : hasV2, message: "no such function" } };
    if (REFUSED[step]) return { data: null, ...REFUSED[step] };
    if (step === "refuse") return { status: 400, data: null, error: { code: "P0001", message: "The smallest amount for this fund is ₹500.00." } };
    let o = a.p_idempotency_key && orders.find((x) => x.key === a.p_idempotency_key);
    const again = !!o;
    if (!o) { o = { id: `o${orders.length + 1}`, key: a.p_idempotency_key }; orders.push(o); }
    if (step === "lost") return new Promise(() => {});
    if (BROKEN[step]) return BROKEN[step];
    return { status: 200, data: { ok: true, order_id: o.id, ...(again ? { idempotent: true } : {}) }, error: null };
  };
  return { rpc, orders, calls };
}
const fund = { symbol: "MF_120716", side: "BUY", qty: 0.7872, limitPricePaise: 127030, orderType: "MF", amountPaise: 100000 };
const share = { symbol: "TCS", side: "BUY", qty: 2, limitPricePaise: 312000 };
const waits = [30, 30];
const send = (s, o) => sendWaitingOrder(s.rpc, o, { waits, oldWait: 30 }).then((r) => ({ r }), (e) => ({ e }));

// 1. The normal case: one call, one order.
{ const s = server(["ok"]); const { r } = await send(s, fund);
  check("one call when it answers", s.calls.length === 1 && s.orders.length === 1 && r.data.order_id === "o1"); }

// 2. Placed, but the answer is lost: asked again with the same key, still one order.
for (const how of ["lost", ...Object.keys(BROKEN)]) for (const o of [fund, share]) {
  const s = server([how, "ok"]); const { r } = await send(s, o);
  check(`${o.symbol} ${how}: one order`, s.orders.length === 1, `${s.orders.length}`);
  check(`${o.symbol} ${how}: same key both times`, s.calls.length === 2 && s.calls[0].a.p_idempotency_key === s.calls[1].a.p_idempotency_key);
  check(`${o.symbol} ${how}: the answer is the first order`, r?.data?.idempotent === true && r.data.order_id === "o1");
}

// 3. It never arrived: the second call places it, once.
{ const s = server(["never", "ok"]); const { r } = await send(s, fund);
  check("never arrived: placed once by the second call", s.orders.length === 1 && r.data.ok === true && !r.data.idempotent); }

// 4. No answer at all: says so, and sends no third.
{ const s = server(["lost", "lost", "ok"]); const { e } = await send(s, fund);
  check("no answer: isTimeout", e?.isTimeout === true && /couldn't confirm/.test(e.message), e?.message);
  check("no answer: two calls, one order", s.calls.length === 2 && s.orders.length === 1);
  check("no answer: the key to look for comes along", !!e.key && e.key === s.orders[0].key); }

// 5. A refusal is an answer: it is passed on and not asked again.
{ const s = server(["refuse", "ok"]); const { r } = await send(s, fund);
  check("refusal: not repeated", s.calls.length === 1 && s.orders.length === 0 && /smallest amount/.test(r.error.message)); }

// 6. The new call is not there (before go-live, or after the undo): the old one, once.
for (const code of ["PGRST202", "42501"]) {
  const s = server(["ok", "ok"], { hasV2: code }); const { r } = await send(s, share);
  check(`${code}: old call used`, r.data.ok && s.calls[1].name === "place_limit_order" && s.orders.length === 1);
  check(`${code}: old call gets its five inputs only`, Object.keys(s.calls[1].a).sort().join() === "p_limit_price_paise,p_order_type,p_qty,p_side,p_symbol");
  const t = server(["ok", "dead", "ok"], { hasV2: code }); const { e } = await send(t, share);
  check(`${code}: old call is never repeated`, e?.isTimeout === true && t.calls.length === 2);
  check(`${code}: it has no key to look for`, e && !("key" in e));
  const u = server(["ok", "lost"], { hasV2: code }); const { e: e2 } = await send(u, share);
  check(`${code}: old call without an answer`, e2?.isTimeout === true && u.calls.length === 2 && u.orders.length === 1);
}

// 6b. The new call goes away between two tries (undone at that moment): the first
// try may be in, so the old call, which knows no key, is not used.
for (const how of ["lost", "dead"]) {
  const s = server([how, "gone", "ok"]); const { e } = await send(s, fund);
  check(`${how}, then undone: no second order`, e?.isTimeout === true && s.orders.length === 1 && s.calls.length === 2); }

// 6d. The first try got no answer, and the second a "no" that says nothing about
// the first: nobody knows, so it must not read as "not placed".
for (const how of Object.keys(REFUSED)) {
  const s = server(["lost", how, "ok"]); const { r, e } = await send(s, share);
  check(`lost, then ${how}: unclear, not refused`, !r && e?.isTimeout === true && s.calls.length === 2);
  const t = server([how, "ok"]); const { r: r2 } = await send(t, share);
  check(`${how} at once: a refusal`, r2?.error?.code === REFUSED[how].error.code && t.calls.length === 1);
}
{ const s = server(["never", "refuse"]); const { r } = await send(s, fund);
  check("no answer, then the order function says no: refused", /smallest amount/.test(r?.error?.message)); }

// 6c. The server's own "no" with a 500 status (a statement that took too long) is an answer.
{ const rpc = async () => ({ status: 500, data: null, error: { code: "57014", message: "canceling statement due to statement timeout" } });
  const r = await sendWaitingOrder(rpc, fund, { waits });
  check("a database error is a refusal", r.error.code === "57014"); }

// 7. What is sent.
{ const a = orderArgs(fund, "k");
  check("fund buy goes by amount", a.p_amount_paise === 100000 && a.p_sell_all === false);
  const b = orderArgs({ ...fund, side: "SELL", sellAll: true }, "k");
  check("fund redemption: everything, no amount", b.p_sell_all === true && b.p_amount_paise === null);
  const c = orderArgs({ ...share, amountPaise: 5, sellAll: true }, "k");
  check("a share order has neither", c.p_amount_paise === null && c.p_sell_all === false && c.p_order_type === "LIMIT"); }

// 8. Keys: different every time, and what the server takes.
{ const keys = new Set(Array.from({ length: 2000 }, newOrderKey));
  check("2000 keys, all different", keys.size === 2000);
  check("keys fit the server's rule", [...keys].every((k) => /^[A-Za-z0-9._:&^=|-]{8,120}$/.test(k)));
  check("both waits fit under the page's 30 s", ORDER_WAITS_MS.reduce((x, y) => x + y, 0) < 30_000); }

// 9. Nothing sends a waiting order past this file, and both looks hand on the
// typed amount and "everything".
{ const js = new URL("../js/", import.meta.url), read = (f) => readFileSync(new URL(f, js), "utf8").replace(/\r\n/g, "\n");
  const senders = readdirSync(js, { recursive: true }).map((f) => String(f).replace(/\\/g, "/"))
    .filter((f) => f.endsWith(".js") && !f.startsWith("vendor/") && /["'`]place_limit_order(_v2)?["'`]/.test(read(f)));
  check("only orderCall.js names the call", senders.join() === "features/orderCall.js", senders.join());
  const flow = read("pages/stock/orderFlow.js"), steps = read("pages/stock/orderSteps.js"), old = read("pages/stockDetail.js");
  check("a fund order carries the amount and sellAll", /orderType: "MF", amountPaise: side === "BUY" \? amountPaise : null, sellAll \}/.test(flow));
  check("new look: the plan's sellAll is sent", /sendMfOrder\(inst, plan\.side, plan\.qty, plan\.navPaise, plan\.amountPaise, plan\.sellAll,/.test(flow) && /sellAll: !buy\(\) && st\.units != null && st\.pct === "100"/.test(steps));
  check("old look: the filled-in amount means every unit", /placeMfOrder\(inst, "SELL", [^)]*\)?, \{ sellAll \}\)/.test(old)); }

console.log(failed ? `${failed} FAILED, ${passed} passed` : `ok: ${passed} checks passed`);
process.exit(failed ? 1 : 0);
