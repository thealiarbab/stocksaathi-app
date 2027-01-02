#!/usr/bin/env node
// "This account was created with Google, so it has no password": said only of an
// account with Google and without a password, and to nobody else a word more.
// Supabase lists only "google" for such an account, also after a password was
// set, so the database is asked (account_password_set, migration 2027-01-09c).
// The real api/ai.js runs against a made-up database.
// Run: node scripts/test-login-hint.mjs
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const json = (b, status = 200) => new Response(JSON.stringify(b), { status });
const P = { gita: ["google"], hari: ["google"], ananya: ["email"], both: ["google", "email"] };
const hasPw = { gita: true, hari: false, ananya: true, both: true };
let pw = null, calls = [];      // pw: another answer than the right one
globalThis.fetch = async (input, init = {}) => {
  const u = new URL(String(input?.url || input)), key = new Headers(init.headers).get("Authorization");
  if (u.hostname !== "db.invalid") return json({});
  calls.push(u.pathname.split("/").slice(-2).join("/"));
  if (u.pathname === "/rest/v1/profiles") { const id = (u.searchParams.get("username") || u.searchParams.get("email")).replace(/^\w+\./, "").split("@")[0]; return json(P[id] ? [{ id }] : []); }
  if (u.pathname.startsWith("/auth/v1/admin/users/")) { const id = u.pathname.split("/").pop(); return json({ id, identities: P[id].map((provider) => ({ provider })), app_metadata: { providers: P[id] } }); }
  if (u.pathname === "/rest/v1/rpc/account_password_set") { assert.equal(key, "Bearer server-key"); return pw ? pw() : json(hasPw[JSON.parse(init.body).p_user]); }
  return json({}, 404);
};
const say = console.log.bind(console);
for (const k of ["log", "warn", "error", "info"]) console[k] = () => {};
for (const k of Object.keys(process.env)) if (/KEY|TOKEN|SECRET|SUPABASE|GEMINI|VERTEX|VERCEL|MESSAGES|RESEND|OPS_/i.test(k)) delete process.env[k];
Object.assign(process.env, { SUPABASE_URL: "https://db.invalid", SUPABASE_ANON_KEY: "a", SUPABASE_SERVICE_ROLE_KEY: "server-key" });
const { default: handler } = await import("../api/ai.js");
const hint = async (handle) => {
  calls = [];
  const r = await handler(new Request("https://x/api/ai?op=auth-login-hint", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ handle }) }));
  return [r.status, await r.json()];
};
let n = 0, bad = 0;
const same = (name, got, want) => { n++; try { assert.deepEqual(got, want); } catch { bad++; say(`FAIL ${name}\n  got  ${JSON.stringify(got)}\n  want ${JSON.stringify(want)}`); } };
const NO = [200, { google: false }], YES = [200, { google: true }];

same("Google, no password", await hint("hari@example.com"), YES);
same("by the username too", await hint("@Hari"), YES);
same("Google with a password set later", await hint("gita@example.com"), NO);
const asGita = calls.length;
same("an account made with an email", await hint("ananya@example.com"), NO);
same("it takes the same questions as one made with Google", calls.length, asGita);
same("both", await hint("both@example.com"), NO);
same("nobody", await hint("nobody@example.com"), NO);
for (const [name, answer] of [["the function is not there yet", () => json({ code: "PGRST202" }, 404)], ["the database is busy", () => json({}, 503)], ["no such account any more", () => json(null)], ["no answer", () => { throw new TypeError("fetch failed"); }], ["an odd answer", () => json("no")]]) {
  pw = answer;
  same(`not known, so nothing is said: ${name}`, await hint("hari@example.com"), NO);
}

// The two functions: yes or no only, a fixed search path, and nobody else may call them.
const sql = readFileSync(new URL("../supabase/migrations/2027-01-09c_is_there_a_password.sql", import.meta.url), "utf8").replace(/\r\n/g, "\n");
for (const [fn, who] of [["my_password_set()", "authenticated"], ["account_password_set(uuid)", "service_role"]]) {
  same(`${fn} is taken from everybody`, sql.includes(`revoke all on function public.${fn} from public, anon, authenticated, service_role;`), true);
  same(`${fn} is given to ${who} only`, [...sql.matchAll(/^grant .*;$/gm)].map((m) => m[0]).filter((g) => g.includes(fn)), [`grant execute on function public.${fn} to ${who};`]);
}
same("yes or no, a fixed search path", [(sql.match(/^returns boolean$/gm) || []).length, (sql.match(/^set search_path = ''$/gm) || []).length], [2, 2]);
say(bad ? `test-login-hint: ${bad} failed (${n} checks)` : `test-login-hint: ok (${n} checks)`);
process.exit(bad ? 1 : 0);
