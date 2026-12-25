// /api/ai?op=app-info: market holidays and the oldest Android version that works.
//
// The real handler (api/ai.js) runs with a made-up database, so nothing leaves
// this machine. Run: node scripts/test-app-info.mjs
import assert from "node:assert/strict";
import { NSE_HOLIDAYS, NSE_HOLIDAY_YEARS } from "../js/data/nseCalendar.js";
import { ANDROID_OLDEST, ANDROID_ON_PLAY, SPECIAL_SESSIONS, SURE_DAYS, appInfo, appInfoNow, forgetAppInfo, readRows } from "../api/_appInfo.js";

for (const k of ["OPS_WATCH_URL", "OPS_WATCH_SECRET"]) delete process.env[k];
Object.assign(process.env, { SUPABASE_URL: "https://db.invalid", SUPABASE_SERVICE_ROLE_KEY: "service-test" });
const ROWS = Object.entries(NSE_HOLIDAYS).map(([day, name]) => ({ day, name })), LAST = Math.max(...NSE_HOLIDAY_YEARS);
const json = (x, status = 200) => () => new Response(JSON.stringify(x), { status });
let asked = [], answer = json(ROWS);
globalThis.fetch = async (u) => { asked.push(String(u?.url || u)); return answer(); };
const ai = (await import("../api/ai.js")).default;
const ask = (init, more = "") => ai(new Request("https://stocksaathi.co.in/api/ai?op=app-info" + more, init), { waitUntil() {} });
const fresh = async (a) => { answer = a; asked = []; forgetAppInfo(); const r = await ask(); return { r, cache: r.headers.get("Cache-Control"), body: await r.json() }; };
const file = JSON.stringify(appInfo(null));

// ---- the table answers. The app sends no Origin and no sign-in ----
const good = await fresh(json([...ROWS].reverse()));
assert.equal(good.r.status, 200);
assert.match(good.r.headers.get("Content-Type"), /application\/json/);
assert.match(good.cache, /s-maxage=3600, stale-while-revalidate=3600$/);   // an old answer lives two hours, not a day
assert.deepEqual(Object.keys(good.body).sort(), ["androidOldest", "expected", "holidayYears", "holidays", "specialSessions"]);
assert.equal(JSON.stringify(good.body), file);
assert.deepEqual(Object.entries(good.body.holidays), Object.entries(NSE_HOLIDAYS));
assert.deepEqual(good.body.holidayYears, [...NSE_HOLIDAY_YEARS]);
assert.equal(asked.length, 1);
assert.match(asked[0], /^https:\/\/db\.invalid\/rest\/v1\/nse_holidays\?select=day,name&day=gte\.\d{4}-01-01&order=day$/);
for (const q of ["&a=1", "&day=x", "&select=*"]) await ask({}, q);
assert.equal(asked.length, 1, "one question to the database is enough for many callers");

// ---- the table already has a date the deployed file does not have ----
const later = await fresh(json([...ROWS, { day: `${LAST}-12-29`, name: "Added by NSE" }]));
assert.equal(later.body.holidays[`${LAST}-12-29`], "Added by NSE");

// ---- the table gives nothing usable: the file it is filled from ----
const full = (y) => Array.from({ length: 9 }, (_, i) => ({ day: `${y}-0${i + 1}-05`, name: "x" }));
for (const [why, a] of Object.entries({
  "no connection": () => { throw new Error("down"); }, "not allowed": json({ message: "permission denied" }, 403),
  "no such table": json({}, 404), "not JSON": () => new Response("<html>"), "empty": json([]), "an object": json({}), "null": json(null),
  "rows of null": json([null]), "cut off": json(ROWS.slice(0, 7)), "other rows": json([{ id: 1, email: "a@b.co" }]),
  "a bad date": json([...ROWS, { day: `${LAST}-02-30`, name: "x" }]), "no name": json([...ROWS, { day: `${LAST}-12-29`, name: " " }]),
  "a day twice": json([...ROWS, ROWS[0]]), "without the newest year": json(full(LAST - 1)),
})) {
  const x = await fresh(a);
  assert.equal(x.r.status, 200, why);
  assert.equal(JSON.stringify(x.body), file, why);
  assert.match(x.cache, /s-maxage=60$/, why + ": kept for a minute only");
}

// ---- before NSE publishes 2027: three sure dates, apart from the official ones ----
assert.deepEqual(Object.keys(SURE_DAYS), ["2027-01-26", "2027-03-26", "2027-04-14"]);
const before = appInfo({ holidays: { "2026-01-26": "Republic Day" }, years: [2026] });
assert.deepEqual(before.expected, { ...SURE_DAYS });
assert.deepEqual(before.holidayYears, [2026]);
assert.ok(!Object.keys(before.holidays).some((d) => d.startsWith("2027")));
// ---- when 2027 is there, the official list stands alone ----
const both = { holidays: Object.fromEntries(full(2027).map((r) => [r.day, r.name])), years: [2026, 2027] };
assert.deepEqual(appInfo(both).expected, {});

// ---- the database is asked again after five minutes, not before ----
let n = 0;
const get = async () => { n++; return json(ROWS)(); }, t = Date.parse("2026-12-26T06:00:00Z");
forgetAppInfo();
for (const s of [0, 60, 299, 301, 400]) await appInfoNow(get, t + s * 1000);
assert.equal(n, 2);
// Callers that come together while nothing is stored each ask, but only once, and nobody after them.
forgetAppInfo(); n = 0;
const crowd = () => Promise.all(Array.from({ length: 50 }, () => appInfoNow(get, t)));
await crowd();
const first = n;
assert.ok(first >= 1 && first <= 50, String(first));
await crowd();
assert.equal(n, first);
assert.ok(readRows(ROWS));

// ---- special sessions and the version numbers ----
for (const [d, s] of Object.entries(SPECIAL_SESSIONS)) {
  assert.match(d, /^\d{4}-\d\d-\d\d$/);
  assert.ok(s.name && s.open < s.close, d);
  for (const x of [s.open, s.close]) assert.match(x, /^([01]\d|2[0-3]):[0-5]\d$/);
}
for (const v of [ANDROID_OLDEST, ANDROID_ON_PLAY]) assert.ok(Number.isInteger(v) && v >= 0, String(v));
assert.ok(ANDROID_OLDEST <= ANDROID_ON_PLAY, "ANDROID_OLDEST is above what students can get on Google Play");
assert.equal(good.body.androidOldest, ANDROID_OLDEST);
assert.equal(appInfo(null, 12, 9).androidOldest, 9);
assert.equal(appInfo(null, 7, 9).androidOldest, 7);

// ---- only reading, and not from inside another website ----
asked = []; forgetAppInfo(); answer = json(ROWS);
for (const method of ["POST", "PUT", "DELETE"]) assert.equal((await ask({ method, body: "{}" })).status, 405);
assert.equal((await ask({ headers: { Origin: "https://example.com" } })).status, 403);
assert.equal(asked.length, 0);
assert.equal((await ask({ headers: { Origin: "https://stocksaathi.co.in" } })).status, 200);

console.log(`App info checks passed (${ROWS.length} holidays, years ${NSE_HOLIDAY_YEARS.join(", ")}, oldest version ${ANDROID_OLDEST}).`);
