// NSE cash-market holidays from the exchange's official trading holiday master.
//
// The block between the markers is written by scripts/sync_nse_holidays.py,
// which the nse-eod workflow runs on a GitHub runner every trading day (NSE
// blocks Vercel, not runners). When NSE publishes next year's list it lands
// here by itself; nobody has to remember each December.
// Source: https://www.nseindia.com/api/holiday-master?type=trading (segment CM).
// 2027 came from NSE's circular NSE/CMTR/78111 of 22 December 2026, through the
// same script (--from), because that address still gave 2026 only.
//
// Never add an estimated date here: handlers/match-orders.py reads every
// `"YYYY-MM-DD":` line in this file as a real holiday, and the market badge
// and the order matcher must only follow NSE's official dates.

// BEGIN NSE HOLIDAYS (generated; do not edit by hand)
export const NSE_HOLIDAYS = Object.freeze({
  "2026-01-15": "Municipal Corporation Election (Maharashtra)",
  "2026-01-26": "Republic Day",
  "2026-02-15": "Mahashivratri",
  "2026-03-03": "Holi",
  "2026-03-21": "Id-Ul-Fitr (Ramadan Eid)",
  "2026-03-26": "Shri Ram Navami",
  "2026-03-31": "Shri Mahavir Jayanti",
  "2026-04-03": "Good Friday",
  "2026-04-14": "Dr. Baba Saheb Ambedkar Jayanti",
  "2026-05-01": "Maharashtra Day",
  "2026-05-28": "Bakri Id",
  "2026-06-26": "Muharram",
  "2026-08-15": "Independence Day",
  "2026-09-14": "Ganesh Chaturthi",
  "2026-10-02": "Mahatma Gandhi Jayanti",
  "2026-10-20": "Dussehra",
  "2026-11-08": "Diwali Laxmi Pujan",
  "2026-11-10": "Diwali-Balipratipada",
  "2026-11-24": "Prakash Gurpurb Sri Guru Nanak Dev",
  "2026-12-25": "Christmas",
  "2027-01-26": "Republic Day",
  "2027-03-06": "Mahashivratri",
  "2027-03-10": "Id-Ul-Fitr (Ramadan Eid)",
  "2027-03-22": "Holi",
  "2027-03-26": "Good Friday",
  "2027-04-14": "Dr. Baba Saheb Ambedkar Jayanti",
  "2027-04-15": "Shri Ram Navami",
  "2027-04-19": "Shri Mahavir Jayanti",
  "2027-05-01": "Maharashtra Day",
  "2027-05-17": "Bakri Id",
  "2027-06-16": "Muharram",
  "2027-08-15": "Independence Day",
  "2027-09-04": "Ganesh Chaturthi",
  "2027-10-02": "Mahatma Gandhi Jayanti",
  "2027-10-09": "Dussehra",
  "2027-10-29": "Diwali Laxmi Pujan",
  "2027-10-30": "Diwali-Balipratipada",
  "2027-11-14": "Prakash Gurpurb Sri Guru Nanak Dev",
  "2027-12-25": "Christmas",
});
// Years NSE has published. A date in any other year is not known either way.
export const NSE_HOLIDAY_YEARS = Object.freeze([2026, 2027]);
// END NSE HOLIDAYS

export function nseHolidayName(ymd) {
  return NSE_HOLIDAYS[ymd] || "";
}

export function isNseTradingDay(ymd, weekday) {
  const day = String(weekday || "").toLowerCase().slice(0, 3);
  return day !== "sat" && day !== "sun" && !nseHolidayName(ymd);
}

/** When the last trading day that is over closed (15:30 India time), in ms. */
export function lastNseCloseMs(now = Date.now()) {
  const DAY = 86_400_000, IST = 5.5 * 3_600_000;
  const today = Math.floor((now + IST) / DAY) * DAY;          // the Indian date, as midnight UTC
  for (let back = 0; back < 12; back++) {
    const day = new Date(today - back * DAY);
    const close = day.getTime() - IST + 15.5 * 3_600_000;
    if (close <= now && isNseTradingDay(day.toISOString().slice(0, 10), ["sun", "mon", "tue", "wed", "thu", "fri", "sat"][day.getUTCDay()])) return close;
  }
  return null;
}

// "2026", then "2026 and 2027" once next year's list is published.
export function nseHolidayYearsLabel() {
  return NSE_HOLIDAY_YEARS.join(" and ");
}

// What is over stands apart: with last year's list first, "the next holiday" asked
// in January could be one of a year ago.
export function formatNseHolidayCalendar(now = Date.now()) {
  const today = new Date(now + 19_800_000).toISOString().slice(0, 10), all = Object.entries(NSE_HOLIDAYS).sort();
  const words = (rows) => rows.map(([date, name]) => `${date}: ${name}`).join("; ") || "none";
  return `From today on, the next one first: ${words(all.filter(([d]) => d >= today))}.\nAlready over: ${words(all.filter(([d]) => d < today))}.`;
}
