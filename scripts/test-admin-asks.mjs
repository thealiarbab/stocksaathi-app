#!/usr/bin/env node
// The owner's page: a button never does more than its question says.
//   - "del" and "edit" in the table browser reach the one row with that primary
//     key, and nothing when there is no key (a watchlist went as a whole before)
//   - a reset names the student and everything that goes, and wants the username
//   - Cancel does nothing, and a short reason says so
//   - errors, totals and the window of one student say what is there
// The real api/ai.js runs against a made-up database.
// Run: node scripts/test-admin-asks.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const src = (p) => readFileSync(new URL("../" + p, import.meta.url), "utf8").replace(/\r\n/g, "\n");
const U1 = "00000000-0000-4000-8000-000000000001", U2 = "00000000-0000-4000-8000-000000000002", BOT = "00000000-0000-4000-8000-000000000999";
const db = {}, calls = [];
let keys = {}, rpc = {}, sqls = [];
const json = (b, status = 200, headers = {}) => new Response(b === undefined ? null : JSON.stringify(b), { status, headers });
// As much of the database's own address as is asked for here: eq, not.in, limit, offset, order.
function rows(u) {
  const t = u.pathname.split("/").pop();
  let list = [...(db[t] || [])];
  for (const [k, v] of u.searchParams) {
    if (["select", "limit", "offset", "order", "on_conflict"].includes(k)) continue;
    const eq = /^eq\.(.*)$/.exec(v), not = /^not\.in\.\((.*)\)$/.exec(v);
    if (eq) list = list.filter((r) => String(r[k]) === eq[1]); else if (not) list = list.filter((r) => !not[1].split(",").includes(String(r[k])));
  }
  const order = u.searchParams.get("order")?.split(",")[0].split(".");
  if (order) list.sort((a, b) => (a[order[0]] < b[order[0]] ? -1 : 1) * (order[1] === "desc" ? -1 : 1));
  return [t, list];
}
globalThis.fetch = async (input, init = {}) => {
  const u = new URL(String(input?.url || input)), body = init.body ? JSON.parse(init.body) : null, method = init.method || "GET";
  calls.push([method, u.hostname === "api.vercel.com" ? u.pathname : u.pathname.split("/").pop(), body]);
  if (u.pathname.includes("universeFull")) return json([{ symbol: "AAA", name: "AAA", kind: "STOCK" }]);
  if (u.hostname === "api.vercel.com") return rpc.vercel(method, u, body);
  if (u.pathname.startsWith("/auth/")) return u.pathname.endsWith("/users") ? json({ users: [{ id: U1, user_metadata: { a: 1 } }] }, 200, { "x-total-count": "12500" }) : json({ user_metadata: { from: "google" } });
  if (!u.pathname.startsWith("/rest/")) return json({}, 404);
  if (u.pathname.endsWith("/rpc/admin_exec_sql")) {
    sqls.push(body.p_sql);
    const t = /to_regclass\('public\.(\w+)'\)/.exec(body.p_sql)?.[1];
    return json({ rows: t ? keys[t] || [] : rpc.sql || [], count: 0 });
  }
  if (u.pathname.includes("/rpc/")) { const f = rpc[u.pathname.split("/").pop()]; return f === undefined ? json({}, 404) : json(f); }
  const [t, list] = rows(u);
  if (db[t] === undefined) return json({ message: `no table ${t}` }, 404);
  if (rpc.bad) return json({ message: rpc.bad }, 400);
  if (method === "DELETE") { db[t] = db[t].filter((r) => !list.includes(r)); return json(undefined, 204); }
  if (method === "PATCH") { for (const r of list) Object.assign(r, body); return json(list); }
  if (method === "POST") { db[t].push(body); return json(undefined, 201); }
  if (Number(u.searchParams.get("offset")) > list.length) return json({ message: "Requested range not satisfiable" }, 416, { "content-range": `*/${list.length}` });
  const at = Number(u.searchParams.get("offset") || 0), n = Math.min(1000, Number(u.searchParams.get("limit") || 1000));
  return json(list.slice(at, at + n), 200, { "content-range": `${at}-${at + n}/${list.length}` });
};
const say = console.log.bind(console);
for (const k of ["log", "warn", "error", "info"]) console[k] = () => {};
for (const k of Object.keys(process.env)) if (/KEY|TOKEN|SECRET|SUPABASE|GEMINI|VERTEX|VERCEL|MESSAGES|RESEND|OPS_/i.test(k)) delete process.env[k];
Object.assign(process.env, { SUPABASE_URL: "https://db.invalid", SUPABASE_ANON_KEY: "a", SUPABASE_SERVICE_ROLE_KEY: "s", ADMIN_TOKEN: "admin-token-for-this-test-only", VERCEL_TOKEN: "v", VERCEL_PROJECT_ID: "prj_site" });
const { default: handler } = await import(new URL("../api/ai.js", import.meta.url).href);
const ask = async (op, body) => {
  calls.length = 0; sqls = [];
  const r = await handler(new Request(`https://x/api/ai?op=${op}`, { method: body ? "POST" : "GET", headers: { Authorization: "Bearer admin-token-for-this-test-only", "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify({ reason: "a reason of the owner", ...body }) } : {}) }));
  return { status: r.status, body: await r.json() };
};
let n = 0, bad = 0;
const check = async (name, f) => { n++; try { await f(); } catch (e) { bad++; say(`FAIL ${name}\n     ${String(e.message).slice(0, 600)}`); } };
const col = (name, type = "text", key = false) => ({ name, type, key });

// ---- One row, never more --------------------------------------------------------------
const watch = () => [{ user_id: U1, symbol: "TCS" }, { user_id: U1, symbol: "ITC" }, { user_id: U2, symbol: "TCS" }];
keys = { watchlist: [col("user_id", "uuid", true), col("symbol", "text", true)], log: [col("a"), col("b")] };
db.admin_audit_log = [];
await check("del takes the one row with that key", async () => {
  db.watchlist = watch();
  const r = await ask("admin-db-row-delete", { table: "watchlist", key: { user_id: U1, symbol: "TCS" } });
  assert.equal(r.status, 200); assert.deepEqual(db.watchlist, [watch()[1], watch()[2]]);
  assert.deepEqual(db.admin_audit_log.at(-1).before_state, [watch()[0]]);
});
await check("half a key, no key, another column or the old filter: refused, nothing goes", async () => {
  for (const key of [{ user_id: U1 }, undefined, {}, { user_id: U1, symbol: null }, { user_id: U1, symbol: "TCS", x: 1 }]) {
    db.watchlist = watch();
    for (const op of ["admin-db-row-delete", "admin-db-row-patch"]) {
      const r = await ask(op, { table: "watchlist", key, filter: `user_id=eq.${U1}`, patch: { symbol: "X" } });
      assert.equal(r.status, 409); assert.deepEqual(db.watchlist, watch());
    }
  }
});
await check("a table without a primary key: refused", async () => {
  db.log = [{ a: 1, b: 1 }, { a: 1, b: 2 }];
  const r = await ask("admin-db-row-delete", { table: "log", key: { a: 1 } });
  assert.equal(r.status, 409); assert.match(r.body.error, /no primary key/); assert.equal(db.log.length, 2);
});
await check("edit changes the one row", async () => {
  db.watchlist = watch();
  assert.equal((await ask("admin-db-row-patch", { table: "watchlist", key: { user_id: U1, symbol: "TCS" }, patch: { symbol: "INFY" } })).status, 200);
  assert.deepEqual(db.watchlist.map((r) => r.symbol), ["INFY", "ITC", "TCS"]);
});
await check("the browser hands the key out, and says an error as an error", async () => {
  const r = await ask("admin-db-browse&table=watchlist"); assert.deepEqual(r.body.columns.map((c) => c.key), [true, true]); assert.equal(r.body.total, 3);
  rpc.bad = "column holdings.created_at does not exist";
  const e = await ask("admin-db-browse&table=watchlist&orderBy=created_at"); rpc = {};
  assert.equal(e.status, 502); assert.equal(e.body.error, "column holdings.created_at does not exist");
});
await check("a page behind the last row is empty, not an error", async () => {
  const r = await ask("admin-db-browse&table=watchlist&offset=50"); assert.deepEqual([r.status, r.body.rows, r.body.total, r.body.columns.length], [200, [], 3, 2]);
});
await check("rows that come late never stand under the name of another table; behind the last row it steps back", async () => {
  const s = src("js/pages/admin.js"), from = s.indexOf("async function fetchBrowserRows"), text = s.slice(from, s.indexOf("\n}\n", from) + 2);
  const st = { browseTable: "watchlist", browseRows: [], browseOffset: 0, browseLimit: 50 }, open = [], painted = [];
  const get = (q) => new Promise((ok) => open.push([new URLSearchParams(q.split("?")[1]), ok]));
  const load = new Function("dbState", "adminGet", "paintBrowserRows", "escapeHtml", text + "return fetchBrowserRows;")(st, get, () => painted.push(st.browseTable), String), body = { querySelector: () => ({}) };
  const a = load(body); st.browseTable = "ipo_watch"; const b = load(body);
  open[1][1]({ rows: [{ id: 2 }], total: 1, columns: [] }); await b; open[0][1]({ rows: [{ id: 1 }], total: 1, columns: [] }); await a;
  assert.deepEqual([st.browseRows, painted], [[{ id: 2 }], ["ipo_watch"]]);
  st.browseOffset = 50; const c = load(body); open[2][1]({ rows: [], total: 50 }); await new Promise((r) => setTimeout(r)); assert.equal(open[3][0].get("offset"), "0"); open[3][1]({ rows: [{ id: 3 }], total: 50 }); await c; assert.deepEqual(st.browseRows, [{ id: 3 }]);
});
await check("the SQL page runs its own example", async () => {
  await ask("admin-db-sql", { sql: "select * from profiles limit 10; " }); assert.equal(sqls[0], "select * from profiles limit 10\n");
});

// ---- A reset ---------------------------------------------------------------------------
await check("a reset wants the username", async () => {
  db.profiles = [{ id: U1, username: "asha", display_name: "Asha" }]; db.portfolios = [{ user_id: U1, cash_paise: 5000000, starting_cash_paise: 10000000 }]; rpc.admin_reset_user = { ok: true };
  for (const confirm of [undefined, "Ravi"]) { const r = await ask("admin-user-reset", { userId: U1, confirm }); assert.equal(r.status, 400); assert.ok(!calls.some((c) => c[1] === "admin_reset_user")); }
  assert.equal((await ask("admin-user-reset", { userId: U1, confirm: "asha" })).status, 200); assert.ok(calls.some((c) => c[1] === "admin_reset_user"));
});

// ---- The questions themselves --------------------------------------------------------------
const el = () => ({ style: {}, dataset: {}, classList: { add() {}, remove() {} }, setAttribute() {}, appendChild() {}, append() {}, prepend() {}, remove() {}, addEventListener() {}, querySelector: () => el(), querySelectorAll: () => [], textContent: "", innerHTML: "" });
globalThis.document = { ...el(), createElement: el, getElementById: el, body: el(), head: el(), documentElement: el() };
const A = await import("../js/pages/adminAsk.js");
await check("the question names the student and everything the reset deletes", () => {
  const q = A.resetQuestion({ username: "asha", displayName: "Asha" });
  for (const w of ["Asha (@asha)", "holdings, trades and dividends", "waiting orders", "watchlist", "messages with Saathi", "friends", "value graph", "no way back"]) assert.ok(q.includes(w), w);
  // Every table the two resets empty is named above. A new one has to be added to the question.
  const reset = src("supabase/schema.sql").split("function public.admin_reset_user")[1].split("$$;")[0];
  assert.deepEqual([...reset.matchAll(/delete from public\.(\w+)/g)].map((m) => m[1]), ["holdings", "transactions", "watchlist", "limit_orders", "coach_messages", "transfers", "portfolio_history"]);
});
await check("the reason: Cancel is silent, a short one is said, a good one comes back", () => {
  let said = null; globalThis.prompt = () => said;
  assert.equal(A.askReason(), null); said = "spam"; assert.equal(A.askReason(), null); said = "  asked by mail "; assert.equal(A.askReason(), "asked by mail");
  const admin = src("js/pages/admin.js"); assert.equal(admin.split("trim().length < 8) return;").length - 1, 2, "only where an account is deleted");
});
await check("key and value of a cell", () => {
  const c = keys.watchlist; assert.deepEqual(A.keyOf({ user_id: U1, symbol: "TCS", added_at: 1 }, c), { user_id: U1, symbol: "TCS" });
  assert.equal(A.keyOf({ user_id: U1, symbol: null }, c), null); assert.equal(A.keyOf({ a: 1 }, keys.log), null); assert.equal(A.keyOf({ a: 1 }, undefined), null);
  assert.deepEqual(A.cellValue('{"on": true}', "jsonb"), { on: true }); assert.throws(() => A.cellValue("{on}", "jsonb"), /takes JSON/); assert.equal(A.cellValue("null", "text"), null); assert.equal(A.cellValue("5", "integer"), "5");
  assert.deepEqual(A.cellValue(A.cellText(["a", "b"]), "text[]"), ["a", "b"]); assert.throws(() => A.cellValue('"a"', "text[]"), /takes a list/); assert.throws(() => A.cellValue("{a}", "text[]"), /takes a list/);
});
await check("Cancel at \"Why not?\" leaves the draft as it is", () => {
  const s = src("js/pages/adminAchievements.js"), h = s.slice(s.indexOf("[data-reject]"), s.indexOf("[data-retire]"));
  const run = new Function("prompt", "ctx", "b", h.slice(h.indexOf("{") + 1, h.lastIndexOf("}));")));
  const sent = [], ctx = { act: (x) => sent.push(x) }, b = { dataset: { reject: "x" } };
  run(() => null, ctx, b); assert.equal(sent.length, 0); run(() => "", ctx, b); assert.deepEqual(sent, [{ action: "reject", code: "x", note: "" }]);
});

// ---- One student ------------------------------------------------------------------------------
const day = (i) => new Date(Date.UTC(2026, 9, 1) + i * 3600_000).toISOString();
await check("the window of one student shows his own total, and all his trades count", async () => {
  // Buys 10 BBB for 5,000.00 as trade 1, 600 small ones of AAA, sells BBB for 6,000.00 last. 5,000.00 is held for an order. One CCC without a quote: its close is known.
  const t = (i, symbol, side, qty, price) => ({ id: String(i).padStart(5, "0"), user_id: U1, symbol, side, qty, price_paise: price, value_paise: qty * price, created_at: day(i), bias_flags: [] });
  db.transactions = [t(0, "BBB", "BUY", 10, 50000), ...Array.from({ length: 600 }, (_, i) => t(i + 1, "AAA", i % 2 ? "SELL" : "BUY", 1, 10000)), t(700, "BBB", "SELL", 10, 60000), t(701, "CCC", "BUY", 10, 50000)];
  db.portfolios = [{ user_id: U1, cash_paise: 10000000 + 100000 - 500000 - 500000, starting_cash_paise: 10000000 }];
  db.holdings = [{ user_id: U1, symbol: "CCC", qty: 10, avg_cost_paise: 50000 }]; db.coach_messages = []; db.watchlist = []; db.user_last_seen = []; db.quote_cache = []; db.dividend_payouts = [];
  db.limit_orders = [{ user_id: U1, status: "pending", side: "BUY", reserved_cash: 500000, created_at: day(1) }];
  db.portfolio_history = Array.from({ length: 1300 }, (_, i) => ({ user_id: U1, ts: day(i), total_value_paise: i }));
  rpc.saved_prices = [{ symbol: "CCC", price_paise: 52000 }]; rpc._report_card_signals = { w: [], r: [], cv: [] }; rpc.refresh_admin_overview_user_cache = null;
  const r = (await ask(`admin-user&id=${U1}`)).body, m = r.money;
  assert.deepEqual([m.totalPaise, m.heldPaise, m.worthPaise, m.costPaise, m.plPaise], [10000000 + 100000 + 20000, 500000, 520000, 500000, 120000]);
  assert.deepEqual([r.tradeCount, r.transactions.length, r.reportCard.totalTrades, r.reportCard.wins, r.reportCard.biggestWinRupees], [603, 500, 603, 1, 1000]);
  assert.deepEqual([r.portfolioHistory.length, r.portfolioHistory[0].total_value_paise, r.portfolioHistory.at(-1).total_value_paise], [1300, 0, 1299]);
  assert.deepEqual(r.authMeta.rawUserMetaData, { from: "google" });
});

// ---- Counts ---------------------------------------------------------------------------------------
await check("the watcher's test account is not in the feed", async () => {
  db.ops_test_accounts = [{ uid: BOT }]; db.limit_orders = [{ id: 1, user_id: BOT, created_at: day(2) }, { id: 2, user_id: U1, created_at: day(1) }]; db.transactions = []; db.profiles = [];
  assert.deepEqual((await ask("admin-activity-feed&filter=orders")).body.events.map((e) => e.userId), [U1]);
});
await check("counts are of the whole table", async () => {
  db.ai_response_cache = [{ bucket: "history", hit_count: 1 }]; rpc.sql = [{ bucket: "history", n: 700, hits: 900 }, { bucket: "rare", n: 2, hits: 0 }];
  assert.deepEqual((await ask("admin-ai-cache")).body.bucketStats, { history: { count: 700, totalHits: 900 }, rare: { count: 2, totalHits: 0 } });
  db.quote_cache = Array.from({ length: 2100 }, (_, i) => ({ symbol: "S" + i, updated_at: i }));
  const q = (await ask("admin-quote-cache")).body; assert.deepEqual([q.count, q.rows.length], [2100, 500]);
  assert.equal((await ask("admin-auth-users&perPage=500")).body.total, 12500);
});

// ---- Deploys ----------------------------------------------------------------------------------------
await check("redeploy builds for the same target in the site's own project; back to an older one builds nothing", async () => {
  const made = { old: { name: "stocksaathi", target: "production" }, pre: { name: "stocksaathi", target: null } };
  rpc.vercel = (m, u) => (m === "GET" && u.pathname.includes("/v13/deployments/") ? json(made[u.pathname.split("/").pop()] || made.old) : u.pathname === "/v9/projects/prj_site" ? json({ targets: { production: { id: "dpl_live" } } }) : json({ id: "new", deployments: [] }));
  let r = await ask("admin-vercel-redeploy", { deploymentId: "old" }); const post = () => calls.find((c) => c[0] === "POST" && c[1].startsWith("/v"));
  assert.equal(r.body.target, "production"); assert.deepEqual([post()[1], post()[2].name, post()[2].project, post()[2].deploymentId, post()[2].target], ["/v13/deployments", "stocksaathi", "prj_site", "old", "production"]);
  r = await ask("admin-vercel-redeploy", { deploymentId: "pre" }); assert.equal(r.body.target, "preview"); assert.equal(post()[2].target, undefined);
  await ask("admin-vercel-redeploy", { deploymentId: "live" }); assert.equal(post()[2].deploymentId, "dpl_live");
  await ask("admin-vercel-rollback", { deploymentId: "old", confirm: "old" }); assert.equal(post()[1], "/v10/projects/prj_site/promote/old");
  await ask("admin-vercel-rollback", { deploymentId: "pre", confirm: "pre" }); assert.deepEqual([post()[1], post()[2].target], ["/v13/deployments", "production"]);
  assert.equal((await ask("admin-vercel-deployments")).body.liveId, "dpl_live");
});
say(bad ? `test-admin-asks: ${bad} of ${n} failed` : `test-admin-asks: ok (${n} checks)`);
process.exit(bad ? 1 : 0);
