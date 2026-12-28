#!/usr/bin/env node
// The admin page's buttons about money, and its list of winners and losers.
// The real api/ai.js runs against a made-up database: a refusal by the
// database reaches the owner in words, and the return is the one the student
// sees (js/data/tradeStats.js, returnSummary).
// Run: node scripts/test-admin-money.mjs
const calls = [], reply = {};
globalThis.fetch = async (input, init = {}) => {
  const path = String(input?.url || input).replace("https://db.invalid/rest/v1/", "");
  calls.push([init.method || "GET", path.split("?")[0], init.body ? JSON.parse(init.body) : null]);
  const r = reply[path.split("?")[0]];
  return r === undefined ? new Response("[]", { status: 200 }) : typeof r === "number" ? new Response("{}", { status: r }) : new Response(JSON.stringify(r), { status: 200 });
};
for (const k of ["log", "warn", "error", "info"]) { const f = console[k].bind(console); if (k === "log") globalThis.say = f; console[k] = () => {}; }
for (const k of Object.keys(process.env)) if (/KEY|TOKEN|SECRET|SUPABASE|GEMINI|VERTEX|MESSAGES|RESEND|OPS_/i.test(k)) delete process.env[k];
Object.assign(process.env, { SUPABASE_URL: "https://db.invalid", SUPABASE_ANON_KEY: "a", SUPABASE_SERVICE_ROLE_KEY: "s", ADMIN_TOKEN: "admin-token-for-this-test-only" });
const { default: handler } = await import(new URL("../api/ai.js", import.meta.url).href);
let n = 0, bad = 0;
const is = (name, got, want) => { n++; const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) { bad++; say(`FAIL ${name}\n     got  ${a}\n     want ${b}`); } };
const ask = async (op, body) => {
  calls.length = 0;
  const r = await handler(new Request(`https://x/api/ai?op=${op}`, { method: body ? "POST" : "GET", headers: { Authorization: "Bearer admin-token-for-this-test-only", "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify({ reason: "a reason of the owner", ...body }) } : {}) }));
  return { status: r.status, body: await r.json() };
};
const wrote = (table) => calls.filter(([m, p]) => m !== "GET" && p === table).length;
const log = () => calls.find(([m, p]) => m === "POST" && p === "admin_audit_log")?.[2];

// Cancel an order: one call to the database, which pays the held cash back.
reply.limit_orders = [{ id: "o1", user_id: "u1", status: "pending", side: "BUY", reserved_cash: 2000000 }];
reply["rpc/admin_cancel_order"] = { ok: true, refunded_paise: 2000000, order: { id: "o1", status: "cancelled" } };
let r = await ask("admin-order-cancel", { orderId: "o1" });
is("cancelled", [r.status, r.body], [200, { ok: true, refundedPaise: 2000000, order: { id: "o1", status: "cancelled" } }]);
is("by the database alone", [wrote("rpc/admin_cancel_order"), wrote("portfolios"), wrote("limit_orders")], [1, 0, 0]);
is("the log says what came back", [log()?.action, log()?.target_user_id, log()?.after_state?.refunded_paise], ["order_cancel", "u1", 2000000]);
reply["rpc/admin_cancel_order"] = { ok: false, reason: "not_waiting", message: "This order has filled already." };
r = await ask("admin-order-cancel", { orderId: "o1" });
is("a filled order: he reads why", [r.status, r.body.error, wrote("limit_orders")], [409, "This order has filled already.", 0]);
reply["rpc/admin_cancel_order"] = 404;
r = await ask("admin-order-cancel", { orderId: "o1" }); is("the database is not ready: an error, nothing written", [r.status, r.body.error, wrote("limit_orders")], [502, "cancel_failed", 0]);

// Reverse a trade.
reply.transactions = [{ id: "t1", user_id: "u1", side: "BUY" }];
reply["rpc/admin_reverse_trade"] = { ok: true, reversed_txn_id: "t1" };
r = await ask("admin-trade-delete", { txnId: "t1" }); is("reversed", [r.status, r.body.ok], [200, true]);
for (const no of [{ ok: false, reason: "later_trade", message: "The student traded this share again after it." }, { error: "not_found" }]) {
  reply["rpc/admin_reverse_trade"] = no; r = await ask("admin-trade-delete", { txnId: "t1" });
  is("refused: he reads why", [r.status, r.body.error], [409, no.message || "not_found"]);
}

// Winners and losers. 1,00,000 to start with in every account.
const L = 10000000, who = (id, cash, cost) => { const row = Array(28).fill(null); Object.assign(row, { 0: id, 1: id, 11: "2026-12-01T00:00:00Z", 13: cash, 14: L, 16: cost }); return row; };
reply["rpc/admin_overview"] = { users: [who("waits", L / 2, 0), who("doubled", L - 1000000, 1000000), who("fell", L - 1000000, 1000000), who("gift", 3 * L, 0), who("nothing", null, 0), who("divided", L - 900000, 1000000)], counts: {} };
//                               user, cash, start, held, worth, cost, bought, sold, dividends (from 2027-01-02i on)
reply["rpc/admin_returns"] = [["waits", L / 2, L, L / 2, 0, 0, 0, 0], ["doubled", L - 1000000, L, 0, 2000000, 1000000, 1000000, 0], ["fell", L - 1000000, L, 0, 500000, 1000000, 1000000, 0],
  ["gift", 3 * L, L, 0, 0, 0, 1000000, 1100000], ["divided", L - 900000, L, 0, 900000, 1000000, 1000000, 0, 100000]];
r = await ask("admin-overview");
const by = Object.fromEntries(r.body.users.map((u) => [u.id, u]));
is("half of it held for an order is no loss", [by.waits.unrealizedPLPct, by.waits.totalPortfolioRupees], [0, 100000]);
is("doubled shares are a win", [by.doubled.unrealizedPLPct, by.doubled.totalPortfolioRupees, by.doubled.holdingsValueRupees], [10, 110000, 20000]);
is("money from outside is no win", by.gift.unrealizedPLPct, 0.33);
is("a dividend that made good the fall of the price", [by.divided.unrealizedPLPct, by.divided.totalPortfolioRupees], [0, 100000]);
is("an account without a portfolio", [by.nothing.unrealizedPLPct, by.nothing.cashRupees], [null, null]);
is("the lists", [r.body.top.biggestLosers.map((x) => x.id), r.body.top.biggestGainers.map((x) => x.id)], [["fell"], ["doubled", "gift"]]);
is("the sum of all", [r.body.aggregates.totalPortfolioRupees, r.body.aggregates.totalCashRupees + r.body.aggregates.totalHeldRupees + r.body.aggregates.totalHoldingsValueRupees], [100000 + 110000 + 95000 + 300000 + 100000, 705000]);
reply["rpc/admin_returns"] = 404;
r = await ask("admin-overview");
is("the numbers are missing: no percent and no list, never a wrong one", [r.status, r.body.users.map((u) => u.unrealizedPLPct), r.body.top.biggestLosers, r.body.top.biggestGainers], [200, [null, null, null, null, null, null], [], []]);
is("the cash and the shares at cost are still there", [r.body.users[1].cashRupees, r.body.users[1].holdingsValueRupees], [90000, 10000]);
say(bad ? `test-admin-money: ${bad} of ${n} failed` : `test-admin-money: ok (${n} checks)`);
process.exit(bad ? 1 : 0);
