// GET /api/ai?op=app-info: what an installed Android app cannot know by itself.
// The website updates with every deploy, an installed app does not.
//
//   { "holidays": { "2026-01-26": "Republic Day", ... },  NSE's official dates
//     "holidayYears": [2026],     years those dates cover in full; any other
//                                 year is not known
//     "expected": { "2027-01-26": "Republic Day", ... },  the few dates that are
//                                 sure before NSE publishes that year; empty for
//                                 a year in holidayYears
//     "specialSessions": {},      { "YYYY-MM-DD": { name, open, close } }, IST
//     "androidOldest": 0 }        lowest versionCode that still works; 0 = all
//
// The dates come from public.nse_holidays, which the nse-eod job fills every
// evening from js/data/nseCalendar.js (scripts/sync_nse_holidays.py). When the
// table does not answer or looks cut off, that file itself is used. Nothing to
// do here when NSE publishes 2027.
import { NSE_HOLIDAYS, NSE_HOLIDAY_YEARS } from "../js/data/nseCalendar.js";

// Fixed dates and Good Friday: NSE is closed on these every year. Festivals that
// follow the moon do not belong here, they are guesses until NSE's circular.
export const SURE_DAYS = Object.freeze({
  "2027-01-26": "Republic Day",
  "2027-03-26": "Good Friday",
  "2027-04-14": "Dr. Baba Saheb Ambedkar Jayanti",
});

// Trading at unusual hours, such as Muhurat, from an NSE circular only. The
// order matcher and the website's badge know normal hours only: add a session
// here only when orders are really filled in it.
//   "YYYY-MM-DD": { name: "Muhurat trading", open: "18:00", close: "19:00" },
export const SPECIAL_SESSIONS = Object.freeze({});

// An app with a lower versionCode shows "Update StockSaathi" and nothing else.
// Raise this ONLY when the server can no longer work with the old version, and
// never above ANDROID_ON_PLAY: a student who cannot get the new version would
// be locked out of the account.
export const ANDROID_OLDEST = 0;
// The versionCode every student can get on Google Play today (a release that
// reached 100%, not a test track).
export const ANDROID_ON_PLAY = 0;

const MIN_PER_YEAR = 8;      // as in scripts/sync_nse_holidays.py
// How long a running copy of the server uses one answer. Callers that arrive while
// there is no answer yet, or while an old one is being replaced, each ask once.
const KEEP_MS = 5 * 60_000;
const realDay = (d) => /^\d{4}-\d\d-\d\d$/.test(d) && !Number.isNaN(Date.parse(d)) && new Date(d).toISOString().slice(0, 10) === d;

/** Rows [{ day, name }] -> { holidays, years }, or null when they cannot be the whole list. */
export function readRows(rows) {
  if (!Array.isArray(rows)) return null;
  const holidays = {}, count = {};
  for (const r of [...rows].sort((a, b) => (String(a?.day) < String(b?.day) ? -1 : 1))) {
    const day = String(r?.day ?? ""), name = typeof r?.name === "string" ? r.name.trim() : "";
    if (!realDay(day) || !name || day in holidays) return null;
    holidays[day] = name;
    count[day.slice(0, 4)] = (count[day.slice(0, 4)] || 0) + 1;
  }
  const years = Object.keys(count).map(Number);
  if (!years.length || Object.values(count).some((n) => n < MIN_PER_YEAR)) return null;
  // The table is filled from the file, so a year missing here is a table that is behind.
  return NSE_HOLIDAY_YEARS.every((y) => years.includes(y)) ? { holidays, years } : null;
}

export function appInfo(list, oldest = ANDROID_OLDEST, onPlay = ANDROID_ON_PLAY) {
  const { holidays, years } = list || { holidays: NSE_HOLIDAYS, years: NSE_HOLIDAY_YEARS };
  return {
    holidays,
    holidayYears: [...years],
    expected: Object.fromEntries(Object.entries(SURE_DAYS).filter(([d]) => !years.includes(Number(d.slice(0, 4))))),
    specialSessions: SPECIAL_SESSIONS,
    androidOldest: Math.min(oldest, onPlay),
  };
}

let kept = null;
export const forgetAppInfo = () => { kept = null; };   // for the test

/** `get(path, init)` reads the database with the server's key. Never throws. */
export async function appInfoNow(get, now = Date.now()) {
  if (!kept || now - kept.at > KEEP_MS || now < kept.at) {
    let list = null;
    try {
      const from = `${new Date(now + 19_800_000).getUTCFullYear() - 1}-01-01`;   // last year and later
      const r = await get(`/rest/v1/nse_holidays?select=day,name&day=gte.${from}&order=day`, { signal: AbortSignal.timeout(2500) });
      if (r.ok) list = readRows(await r.json());
    } catch { /* the file takes over */ }
    kept = { at: now, list };
  }
  // The same answer for everyone, so the network keeps it for an hour (a minute
  // when the table gave nothing). The first caller in the hour after that still
  // gets the old one while a new one is fetched. A deploy starts with an empty store.
  return {
    body: appInfo(kept.list),
    cache: `public, max-age=300, s-maxage=${kept.list ? "3600, stale-while-revalidate=3600" : "60"}`,
  };
}
