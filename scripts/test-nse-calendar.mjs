import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import {
  NSE_HOLIDAYS,
  NSE_HOLIDAY_YEARS,
  formatNseHolidayCalendar,
  isNseTradingDay,
  nseHolidayName,
  nseHolidayYearsLabel,
} from "../js/data/nseCalendar.js";
import { lastSessionIst } from "../api/_session.js";
import { appInfo } from "../api/_appInfo.js";
import { sessionKey } from "../js/features/digestRules.js";
import { dayInfo } from "../edge/ops-watch/src/calendar.js";

// Page files ask the browser a few things when they load.
const none = { matches: false, addEventListener() {}, getItem: () => null, setItem() {}, removeItem() {} };
Object.assign(globalThis, { matchMedia: () => none, screen: { width: 1280, height: 800 }, localStorage: none, sessionStorage: none, location: new URL("http://127.0.0.1/"), addEventListener() {}, dispatchEvent() {}, window: globalThis, document: { ...none, documentElement: none, querySelector: () => null, cookie: "" } });
globalThis.navigator ||= { userAgent: "" };   // Node 20 has none, js/features/telemetry.js reads it
const { marketStatus } = await import("../js/data/prices.js");
const { sessionDay } = await import("../js/data/portfolioDay.js");
const { latestSession } = await import("../js/data/companyNews.js");
const { getActiveEvents } = await import("../js/components/eventMarquee.js");
const { SYSTEM_PROMPT, SYSTEM_PROMPT_LEAN } = await import("../js/coach/persona.js");

assert.equal(nseHolidayName("2026-10-20"), "Dussehra");
assert.equal(isNseTradingDay("2026-10-20", "Tue"), false);
assert.equal(nseHolidayName("2026-10-21"), "");
assert.equal(isNseTradingDay("2026-10-21", "Wed"), true);
assert.equal(isNseTradingDay("2026-10-21", "WEDNESDAY"), true);
assert.equal(isNseTradingDay("2026-10-24", "Saturday"), false);
assert.match(formatNseHolidayCalendar(), /2026-10-20: Dussehra/);
assert.doesNotMatch(formatNseHolidayCalendar(), /2026-10-21/);
assert.match(formatNseHolidayCalendar(Date.parse("2027-01-02T10:00:00+05:30")), /^From today on, the next one first: 2027-01-26/);

const afterMidnightOnOct22 = lastSessionIst(new Date("2026-10-22T00:30:00+05:30").getTime());
assert.equal(afterMidnightOnOct22.ymd, "2026-10-21");
const beforeOpenOnOct21 = lastSessionIst(new Date("2026-10-21T08:00:00+05:30").getTime());
assert.equal(beforeOpenOnOct21.ymd, "2026-10-19");

// The calendar is kept in step with NSE by scripts/sync_nse_holidays.py.
// Every date in it must belong to a year it claims to cover, each covered
// year must look like a full NSE list, and the year we are in must be there.
const byYear = {};
for (const ymd of Object.keys(NSE_HOLIDAYS)) (byYear[ymd.slice(0, 4)] ||= []).push(ymd);
assert.deepEqual(Object.keys(byYear).map(Number).sort(), [...NSE_HOLIDAY_YEARS].sort());
for (const [year, days] of Object.entries(byYear)) {
  assert.ok(days.length >= 8, `${year} has only ${days.length} holidays: a partial list`);
}
const thisYear = Number(new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata", year: "numeric" }).format(new Date()));
assert.ok(NSE_HOLIDAY_YEARS.includes(thisYear), `the calendar has no holidays for ${thisYear}`);
assert.equal(nseHolidayYearsLabel(), NSE_HOLIDAY_YEARS.join(" and "));

// The days of 2027 that no moon can move: they were missing until 28 December 2026.
if (thisYear < 2029) for (const d of ["2027-01-26", "2027-03-26", "2027-04-14"]) assert.ok(nseHolidayName(d), `${d} is not in the calendar`);

// On every listed weekday each part of the site knows it at 11:00, and names the last open day.
const weekday = (ymd) => new Date(`${ymd}T00:00:00Z`).toUTCString().slice(0, 3);
const shut = (ymd) => ["Sat", "Sun"].includes(weekday(ymd)) || !!NSE_HOLIDAYS[ymd];
const listed = Object.keys(NSE_HOLIDAYS).filter((d) => !["Sat", "Sun"].includes(weekday(d)));
const RealDate = Date;
const setClock = (ms) => { globalThis.Date = class extends RealDate { constructor(...a) { super(...(a.length ? a : [ms])); } static now() { return ms; } }; };
for (const day of listed) {
  const now = RealDate.parse(`${day}T11:00:00+05:30`);
  let before = day;
  do before = new RealDate(RealDate.parse(before) - 86_400_000).toISOString().slice(0, 10); while (shut(before));
  setClock(now);
  const s = marketStatus(), line = getActiveEvents().find((e) => e.kind === "holiday");
  assert.ok(s.state === "closed" && s.isHoliday && s.holidayName === NSE_HOLIDAYS[day] && s.nextOpenAt > now + 12 * 3_600_000, `the market badge on ${day}`);
  assert.ok(line?.text.includes(NSE_HOLIDAYS[day]), `the line at the top on ${day}`);
  assert.equal(sessionDay(now), before, `today's move on ${day}`);
  assert.equal(latestSession(now), before, `the news of a move on ${day}`);
  assert.equal(sessionKey(new Date(now)), before, `the summary on ${day}`);
  assert.equal(lastSessionIst(now).ymd, before, `the server's last session on ${day}`);
  assert.equal(dayInfo(now).trading, false, `the watcher on ${day}`);
  globalThis.Date = RealDate;
}
// Saathi is told the official dates and no guessed ones, the Android app too.
for (const brief of [SYSTEM_PROMPT, SYSTEM_PROMPT_LEAN]) {
  assert.ok(brief.includes(`# NSE HOLIDAYS ${nseHolidayYearsLabel()}`));
  const told = brief.match(/\b20\d\d-\d\d-\d\d(?=: )/g);
  assert.deepEqual([...new Set(told)].sort(), Object.keys(NSE_HOLIDAYS).sort());
}
assert.deepEqual(appInfo(null).holidays, { ...NSE_HOLIDAYS });

// The guide names the exchange's hours of today: SEBI's circular of 15 October
// 2026 for the closing auction, of 16 January 2026 for the time before the open.
for (const f of ["partials/learn/nse-and-bse-explained.html", "learn/nse-and-bse-explained.html"]) {
  const text = readFileSync(new URL("../" + f, import.meta.url), "utf8").replace(/\s+/g, " ");
  assert.match(text, /since 7 December 2026/i, f);
  assert.match(text, /from 3:30 pm to 3:40 pm/, f);
  assert.match(text, /between 9:08 am and 9:10 am/, f);
  assert.doesNotMatch(text, /3:15 pm|3:35 pm/, f);
}

console.log(`NSE calendar checks passed (${NSE_HOLIDAY_YEARS.join(", ")}).`);
