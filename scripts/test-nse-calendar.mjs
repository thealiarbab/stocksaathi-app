import assert from "node:assert/strict";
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

console.log(`NSE calendar checks passed (${NSE_HOLIDAY_YEARS.join(", ")}).`);
