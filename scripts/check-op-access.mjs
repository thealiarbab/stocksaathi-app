// Every /api/ai op is marked public, session or locked, and behaves that way.
//
// 1. Each `case "<op>"` in api/ai.js must be listed below. A new op fails this
//    check until someone decides who may call it. `admin-*` ops are locked by
//    name and need no entry.
// 2. The real handler runs against a fake network in which every database row
//    is full of marker personal data. Called with no login:
//      - a locked op must refuse before it asks the network for anything
//      - no op may send a marker back, whatever query flags are switched on
//        (every flag api/ai.js reads is tried, alone and all together)
//
// No real network, no keys, a few seconds. Run: node scripts/check-op-access.mjs [path to ai.js]

import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";

// Anyone may call these, and none may return a personal field.
const PUBLIC = {
  "app-info": {},           // market holidays and a version number, the same for everyone
  "cache-get": {}, "cache-put": {}, "explain": {}, "news-tldr": {}, "portfolio-digest": {},
  "stock-why": {}, "chat-title": {}, "trade-nudge": {}, "market-mood": {}, "market-search": {},
  "report-card": {}, "crash-suggestions": {}, "command": {}, "history": {}, "time": {},
  "app-check-start": {}, "app-check": {},   // counts per day and a pass; nothing about a person
  "human-check": {}, "signup-count": {}, "ev": {}, "search-snapshot": {}, "day-moves": {},
  "card-page": {}, "card-og-svg": {},
  "auth-resolve-username": {}, "auth-login": {}, "auth-login-hint": {}, "auth-code-attempt": {},
  "restore-start": {}, "restore-sign-in": {},   // the app on a new phone: a random text, and a signature for a sign-in
  "admin-path-check": {},   // answers only yes or no to a guessed page address
};
// Needs a signed-in student; acts on that student only.
const SESSION = new Set(["restore-save", "report-card-week", "report-card-share"]);
// Needs a server secret (cron, the watcher, the email hook).
const SECRET = new Set(["ops-mail", "ops-ask", "ops-canary", "ach-draft", "logo-judge",
  "auth-email-send", "auth-email-hook"]);

const file = resolve(process.argv[2] || new URL("../api/ai.js", import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, "$1"));
const src = readFileSync(file, "utf8");
const ops = [...new Set([...src.matchAll(/^\s*case "([a-z0-9-]+)":\s/gm)].map((m) => m[1]))]
  .filter((op) => new RegExp(`case "${op}":[^\\n]*(return|await)`).test(src));
const problems = [];
if (ops.length < 80) problems.push(`only ${ops.length} ops found in api/ai.js: the pattern in this check no longer fits the file`);

const kindOf = (op) => (op in PUBLIC ? "public" : SESSION.has(op) ? "session"
  : SECRET.has(op) || op.startsWith("admin-") ? "locked" : null);
for (const op of ops) if (!kindOf(op)) problems.push(`op "${op}" is not marked: add it to PUBLIC, SESSION or SECRET in scripts/check-op-access.mjs`);
for (const op of [...Object.keys(PUBLIC), ...SESSION, ...SECRET]) if (!ops.includes(op)) problems.push(`op "${op}" is marked here but no longer exists in api/ai.js`);

// Taken out on purpose: it saved days at what the shares had cost, not at what
// they were worth. The nightly run (handlers/admin-snapshot-portfolios.py) saves the day.
if (ops.includes("admin-backfill-history")) problems.push(`op "admin-backfill-history" is back: it saves days of the value chart at cost`);

// ---- fake network ------------------------------------------------------------
const UID = "0ca11ab1-e000-4000-8000-000000000001";
const MARK = {
  email: "marker-email@leak.invalid", parent_email: "marker-parent@leak.invalid",
  username: "marker_username", display_name: "Marker Displayname", school: "Marker School",
  city: "Markercity", class_code: "MARKERCLASS", phone: "9999900001", heard_from_detail: "Marker heard detail",
  user_id: UID, id: UID, cash_paise: 77700077700, starting_cash_paise: 77700077701,
};
const ROW = { ...MARK, age: 15, created_at: new Date().toISOString(), updated_at: new Date().toISOString(), count: 1, n: 1 };
const LEAKS = Object.entries(MARK).map(([k, v]) => [k, String(v)]).concat([["cash", "777000777"]]);
// Database functions that read share prices only, never a table about people.
// They are passed straight through, so the fake network answers with a price.
const MARKET_RPC = /\/rpc\/search_snapshot$/;
let calls = 0;
globalThis.fetch = async (input) => {
  const url = String(input?.url || input);
  if (/_ops|ops_ingest|ops\./.test(url)) return new Response("{}", { status: 200 });
  calls++;
  if (url.includes("/auth/v1/user")) return new Response('{"message":"no session"}', { status: 401 });
  if (url.includes("/auth/v1/")) return new Response('{"error_code":"invalid_credentials"}', { status: 400 });
  if (MARKET_RPC.test(url)) return new Response('{"rows":[["TCS",3000]]}', { status: 200 });
  if (url.includes("/rest/v1/")) {
    return new Response(JSON.stringify([ROW]), { status: 200, headers: { "Content-Type": "application/json", "Content-Range": "0-0/1" } });
  }
  return new Response("{}", { status: 503 });
};
for (const k of ["log", "warn", "error", "info"]) { const f = console[k]; console["_" + k] = f; console[k] = () => {}; }
const say = console._log.bind(console), shout = console._error.bind(console);

for (const k of Object.keys(process.env)) if (/KEY|TOKEN|SECRET|SUPABASE|GEMINI|VERTEX|MESSAGES|RESEND|OPS_/i.test(k)) delete process.env[k];
Object.assign(process.env, {
  SUPABASE_URL: "https://db.invalid", SUPABASE_ANON_KEY: "anon-test", SUPABASE_SERVICE_ROLE_KEY: "service-test",
  ADMIN_TOKEN: "admin-token-for-this-test-only", CRON_SECRET: "cron-secret-for-this-test-only", ADMIN_PATH: "path-for-this-test",
});
const { default: handler, MOOD_SECTORS } = await import(pathToFileURL(file).href);

const flags = [...new Set([...[...src.matchAll(/searchParams\.get\("([A-Za-z_]+)"\)/g)].map((m) => m[1]),
  "detailed", "debug", "raw", "full", "all", "verbose", "users"])].filter((f) => f !== "op");
const all = flags.map((f) => `${f}=1`).join("&");

async function hit(op, method, qs, headers = {}) {
  const init = { method, headers: { "Content-Type": "application/json", ...headers } };
  if (method === "POST") init.body = JSON.stringify({ username: "someone", handle: "someone", email: "a@b.co", password: "x", event: "check", reason: "test", userId: UID, id: UID, detailed: true });
  calls = 0;
  const work = (async () => {
    const r = await handler(new Request(`https://stocksaathi.co.in/api/ai?op=${op}${qs ? "&" + qs : ""}`, init));
    return { status: r.status, text: await r.text() };
  })();
  let t;
  const cap = new Promise((res) => { t = setTimeout(() => res({ status: 0, text: "" }), 8000); });
  const out = await Promise.race([work, cap]);
  clearTimeout(t);
  return { ...out, calls };
}

function noLeak(op, how, r) {
  for (const [field, value] of LEAKS) {
    if (r.text.includes(value)) { problems.push(`op "${op}" returned "${field}" to a caller with no login (${how})`); return false; }
  }
  return true;
}

for (const op of ops) {
  const kind = kindOf(op);
  if (kind === "locked") {
    for (const method of ["GET", "POST"]) {
      for (const [how, headers, qs] of [["no token", {}, all], ["a wrong token", { Authorization: "Bearer wrong" }, ""],
        ["a wrong token of the right length", { Authorization: "Bearer " + "x".repeat(process.env.ADMIN_TOKEN.length) }, ""]]) {
        const r = await hit(op, method, qs, headers);
        if (r.status >= 200 && r.status < 400) problems.push(`locked op "${op}" answered ${r.status} to ${method} with ${how}`);
        else if (r.calls > 0) problems.push(`locked op "${op}" used the network before refusing ${method} with ${how}`);
        if (!noLeak(op, `${method}, ${how}`, r)) break;
      }
    }
    continue;
  }
  for (const method of ["GET", "POST"]) {
    if (!noLeak(op, method, await hit(op, method, ""))) continue;
    noLeak(op, `${method}, all flags on`, await hit(op, method, all));
    for (const f of flags) {
      let ok = true;
      for (const v of ["1", "true"]) ok = ok && noLeak(op, `${method}, ${f}=${v}`, await hit(op, method, `${f}=${v}`));
      if (!ok) break;
    }
  }
}

// The shared market-mood text is written only from sector names we know.
const stockList = JSON.parse(readFileSync(new URL("../js/data/universeFull.json", import.meta.url), "utf8"));
const sectors = new Set();
JSON.stringify(stockList, (k, v) => { if (k === "sector" && v) sectors.add(v); return v; });
if (!sectors.size) problems.push("no sector names found in js/data/universeFull.json");
for (const s of sectors) if (!MOOD_SECTORS?.has(s)) problems.push(`sector "${s}" is in the stock list but not in MOOD_SECTORS (api/ai.js)`);

if (problems.length) {
  shout("API access check failed:\n  " + [...new Set(problems)].join("\n  "));
  process.exit(1);
}
say(`api op access: ok (${ops.length} ops, ${flags.length} flags tried)`);
process.exit(0);
