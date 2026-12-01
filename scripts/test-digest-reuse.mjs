// scripts/test-digest-reuse.mjs — when the portfolio digest may be reused
// (js/features/digestRules.js, 1 Dec 2026). 54% of digests were written within
// 5 minutes of the same student's previous one; the 15-minute reuse cut 56% of
// calls when replayed on that week. The day a digest belongs to is the last
// trading session, so weekends and holidays reuse Friday's.
//
// Run:  node scripts/test-digest-reuse.mjs
import { sessionKey, savedDigestUsable, DIGEST_MIN_AGE_MS } from "../js/features/digestRules.js";

let pass = 0, fail = 0;
const ok = (name, cond, extra = "") => { if (cond) pass++; else { fail++; console.log("FAIL", name, extra); } };
const ist = (s) => new Date(`${s}+05:30`);

// ---- Session day ----------------------------------------------------------------
ok("Tue 1 Dec 10:00 → same day", sessionKey(ist("2026-12-01T10:00:00")) === "2026-12-01");
ok("Tue 1 Dec 09:14 → Mon 30 Nov", sessionKey(ist("2026-12-01T09:14:00")) === "2026-11-30", sessionKey(ist("2026-12-01T09:14:00")));
ok("Tue 1 Dec 09:15 → same day", sessionKey(ist("2026-12-01T09:15:00")) === "2026-12-01");
ok("Tue 1 Dec 23:30 → same day", sessionKey(ist("2026-12-01T23:30:00")) === "2026-12-01");
ok("Sat 5 Dec → Fri 4 Dec", sessionKey(ist("2026-12-05T12:00:00")) === "2026-12-04", sessionKey(ist("2026-12-05T12:00:00")));
ok("Sun 6 Dec → Fri 4 Dec", sessionKey(ist("2026-12-06T18:00:00")) === "2026-12-04");
ok("Mon 7 Dec 08:00 → Fri 4 Dec", sessionKey(ist("2026-12-07T08:00:00")) === "2026-12-04");
// Christmas 2026 (Friday) is an NSE holiday in nseCalendar.js.
ok("Fri 25 Dec (holiday) → Thu 24 Dec", sessionKey(ist("2026-12-25T11:00:00")) === "2026-12-24", sessionKey(ist("2026-12-25T11:00:00")));
ok("Mon 28 Dec 09:00 → Thu 24 Dec", sessionKey(ist("2026-12-28T09:00:00")) === "2026-12-24", sessionKey(ist("2026-12-28T09:00:00")));

// ---- Reuse rule ------------------------------------------------------------------
const now = Date.parse("2026-12-01T06:00:00Z");
const saved = (o = {}) => ({ userId: "u1", dayKey: "2026-12-01", lang: "", data: { narrative: "x" }, basis: { r: 1, h: {} }, savedAt: now - 60_000, ...o });
const ctx = (o = {}) => ({ userId: "u1", day: "2026-12-01", lang: "", now, fits: () => false, ...o });
ok("fresh (1 min) reused even when it no longer fits", savedDigestUsable(saved(), ctx()));
ok("14:59 old reused", savedDigestUsable(saved({ savedAt: now - (DIGEST_MIN_AGE_MS - 1000) }), ctx()));
ok("15 min old and not fitting → new one", !savedDigestUsable(saved({ savedAt: now - DIGEST_MIN_AGE_MS }), ctx()));
ok("old but still fits → reused", savedDigestUsable(saved({ savedAt: now - 3 * 3_600_000 }), ctx({ fits: () => true })));
ok("other user → not reused", !savedDigestUsable(saved({ userId: "u2" }), ctx()));
ok("other session day → not reused", !savedDigestUsable(saved({ dayKey: "2026-11-30" }), ctx()));
ok("other language → not reused", !savedDigestUsable(saved({ lang: "&lang=hi" }), ctx()));
ok("no savedAt (old entry) → only if it fits", !savedDigestUsable(saved({ savedAt: undefined }), ctx()) && savedDigestUsable(saved({ savedAt: undefined }), ctx({ fits: () => true })));
ok("clock went backwards → not treated as fresh", !savedDigestUsable(saved({ savedAt: now + 3_600_000 }), ctx()));
ok("no data → not reused", !savedDigestUsable(saved({ data: null }), ctx({ fits: () => true })));
ok("null entry → not reused", !savedDigestUsable(null, ctx()));

console.log(`\ndigest reuse: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
