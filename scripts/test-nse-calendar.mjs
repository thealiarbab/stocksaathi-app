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
import { nseExpected2027Section } from "../js/data/nseCalendarExpected.js";
import { lastSessionIst } from "../api/_session.js";

assert.equal(nseHolidayName("2026-10-20"), "Dussehra");
assert.equal(isNseTradingDay("2026-10-20", "Tue"), false);
assert.equal(nseHolidayName("2026-10-21"), "");
assert.equal(isNseTradingDay("2026-10-21", "Wed"), true);
assert.equal(isNseTradingDay("2026-10-21", "WEDNESDAY"), true);
assert.equal(isNseTradingDay("2026-10-24", "Saturday"), false);
assert.match(formatNseHolidayCalendar(), /2026-10-20: Dussehra/);
assert.doesNotMatch(formatNseHolidayCalendar(), /2026-10-21/);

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

// The coach's "expected 2027" section shows only while 2027 is not official.
const section = nseExpected2027Section("INTRO ");
if (NSE_HOLIDAY_YEARS.includes(2027)) assert.equal(section, "");
else assert.match(section, /^INTRO 2027-01-26: Republic Day/);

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
