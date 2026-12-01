// =============================================================================
// DIGEST RULES — when the portfolio digest may be reused (1 Dec 2026).
// Pure (no app state, no browser APIs) so scripts/test-digest-reuse.mjs runs
// this exact code. Used by features/portfolioDigest.js.
// =============================================================================

import { isNseTradingDay } from "../data/nseCalendar.js";

const WEEKDAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];

/**
 * The trading session a digest belongs to: the last NSE day whose session has
 * started (09:15 IST). It was the IST calendar day, so every student paid for
 * a fresh digest on Saturday, Sunday and holidays with Friday's numbers, and
 * again before 09:15 with yesterday's.
 */
export function sessionKey(now = new Date()) {
  const IST = 5.5 * 3_600_000, DAY = 86_400_000;
  let t = now.getTime() + IST;
  const d0 = new Date(t);
  if (d0.getUTCHours() * 60 + d0.getUTCMinutes() < 555) t -= DAY;      // before 09:15
  for (let i = 0; i < 12; i++, t -= DAY) {
    const d = new Date(t);
    const ymd = d.toISOString().slice(0, 10);
    if (isNseTradingDay(ymd, WEEKDAYS[d.getUTCDay()])) return ymd;
  }
  return new Date(now.getTime() + IST).toISOString().slice(0, 10);
}

/**
 * A digest is kept for at least this long whatever changes (owner, 1 Dec
 * 2026): 54% of digests were written within 5 minutes of the same student's
 * previous one, mostly during a run of quick trades. Replayed on that week,
 * this alone cut digest calls by 56%. The holdings list and numbers on the
 * page update instantly; only the AI paragraph can trail a trade.
 */
export const DIGEST_MIN_AGE_MS = 15 * 60_000;

/** Is a saved digest still the one to show? */
export function savedDigestUsable(obj, { userId, day, lang, now = Date.now(), fits = () => false }) {
  if (!obj || obj.userId !== userId || obj.dayKey !== day || (obj.lang ?? "") !== lang || !obj.data) return false;
  const age = now - obj.savedAt;
  if (Number.isFinite(age) && age >= 0 && age < DIGEST_MIN_AGE_MS) return true;
  return !!fits(obj.basis);
}
