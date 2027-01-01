#!/usr/bin/env node
// The owner's card for dividends: the question says what happens to the money,
// the list shows what waits first, and only a real entry reaches the audit log.
// Run: node scripts/test-admin-dividends.mjs
import assert from "node:assert/strict";
import { askText, listHtml } from "../js/pages/adminDividends.js";

const d = { symbol: "LINDE", day: "2027-02-05", rupees: 18, students: 41, in_paise: 123400, pay_on: "2027-03-07", paid_before: false, ask: null };
assert.equal(askText(d), "LINDE, 5 Feb 2027: ₹18.00 a share, for the whole day. 41 students, ₹1,234.00 in all, in the cash on 7 Mar 2027. Enter it?");
assert.equal(askText({ ...d, rupees: 0, students: 0, in_paise: 0 }), "LINDE, 5 Feb 2027: no dividend. Nobody gets money for it. Enter it?");
assert.ok(askText({ ...d, ask: "850 a share is more than a fifth of the last close, 900.00." }).startsWith("850 a share is more than a fifth"));
assert.equal(askText({ ...d, rupees: 5, paid_before: true, students: 2, in_paise: 0, out_paise: 450000, short: 1 }),
  "LINDE, 5 Feb 2027: ₹5.00 a share, for the whole day. It is paid already, so it is put right: ₹4,500.00 goes out, 2 students. 1 student has too little cash and keeps the rest. Enter it?");

const row = (o) => ({ symbol: "A", day: "2027-01-01", kind: "interim", rupees: 8.5, words: "w", doubt: null, by_hand: false, pay_on: "2027-01-31", done: false, students: 3, paise: 2550, ...o });
const html = listHtml([row(), row({ symbol: "B", paise: 100000 }), row({ symbol: "C<", rupees: null, words: "Dividend 50%", students: 0, paise: 0 }), row({ symbol: "D", by_hand: true }), row({ symbol: "E", done: true })]);
assert.ok(html.indexOf("Dividend 50%") < html.indexOf("On their way: 2, ₹1,025.50"), html);
assert.ok(html.includes("C&lt;") && html.includes("₹8.50 a share") && html.includes('data-out="D"') && !html.includes('data-out="E"') && html.includes("Paid: 1, ₹25.50"), html);
assert.ok(listHtml([]).includes("No dividends yet"));

// The real api/ai.js on a made-up database.
const calls = [];
globalThis.fetch = async (input, init = {}) => {
  calls.push([String(input).replace("https://db.invalid/rest/v1/", ""), init.body ? JSON.parse(init.body) : null]);
  return new Response(JSON.stringify(String(input).includes("rpc/") ? { ok: true, rows: [1], students: 2 } : []), { status: 200 });
};
const log = console.log.bind(console);
for (const k of ["log", "warn", "error", "info"]) console[k] = () => {};
for (const k of Object.keys(process.env)) if (/KEY|TOKEN|SECRET|SUPABASE|GEMINI|VERTEX|MESSAGES|RESEND|OPS_/i.test(k)) delete process.env[k];
Object.assign(process.env, { SUPABASE_URL: "https://db.invalid", SUPABASE_ANON_KEY: "a", SUPABASE_SERVICE_ROLE_KEY: "s", ADMIN_TOKEN: "admin-token-for-this-test-only" });
const { default: handler } = await import(new URL("../api/ai.js", import.meta.url).href);
const ask = async (op, body, token = "admin-token-for-this-test-only") => {
  calls.length = 0;
  const r = await handler(new Request(`https://x/api/ai?op=${op}`, { method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" }, ...(body ? { body: JSON.stringify(body) } : {}) }));
  return [r.status, calls.map(([p]) => p.split("?")[0])];
};
assert.deepEqual(await ask("admin-dividends"), [200, ["rpc/admin_dividend_by_hand"]]);
assert.deepEqual(calls[0][1], { p: null });
assert.deepEqual(await ask("admin-dividends-set", { symbol: "X", day: "2027-02-05", rupees: "18", dry: true }), [200, ["rpc/admin_dividend_by_hand"]]);
assert.deepEqual(await ask("admin-dividends-set", { symbol: "X", day: "2027-02-05", rupees: "18", sure: true }), [200, ["rpc/admin_dividend_by_hand", "admin_audit_log"]]);
assert.deepEqual([calls[0][1].p, calls[1][1].target_id, calls[1][1].after_state], [{ symbol: "X", day: "2027-02-05", rupees: "18", dry: false, sure: true, remove: false }, "X 2027-02-05", { ok: true, students: 2 }]);
assert.deepEqual(await ask("admin-dividends", null, "wrong"), [401, []]);
log("test-admin-dividends: ok");
process.exit(0);
