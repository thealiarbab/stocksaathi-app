// How far a share is under its highest close on record, after a split
// (js/data/dips.js, js/coach/historicalAnalog.js). The record is rebuilt once a
// week, so for some days its prices are of the old share.
import assert from "node:assert/strict";
import { dipPeak, dipsReady, setDipsForTest } from "../js/data/dips.js";
import { buildAnalogContext, formatAnalog } from "../js/coach/historicalAnalog.js";
let n = 0; const ok = (c, m) => { assert.ok(c, m); n++; };
const at = (s) => Date.parse(s + ":00+05:30");
await dipsReady;
setDipsForTest({
  now: { STYLAMIND: [3736.4, "2026-08-18", 3223.1, "2026-12-24", "2026-09-01"], TCS: [4000, "2026-08-18", 3500, "2026-12-24", "2026-09-01"] },
  dips: { STYLAMIND: { 5: [20, 3, 5, 40, 80], 10: [30, 2, 9, 60, 78], 15: [40, 2, 9, 80, 0], 20: [50, 2, 9, 90, 0] }, TCS: { 5: [20, 3, 5, 40, 80], 10: [30, 2, 9, 60, 78] } },
  since: { STYLAMIND: "2011-01-03", TCS: "2011-01-03" },
});
// 1 to 5 on 8 January 2027. The evening before: 13.7% under the high.
const before = buildAnalogContext("STYLAMIND", 322310, at("2027-01-07T15:00"));
ok(before.drawdownPct === 13.7 && before.bucket === 10 && before.peak === 3736.4, `before: ${before.drawdownPct}%`);
const day = buildAnalogContext("STYLAMIND", 64462, at("2027-01-08T09:13"));
ok(day.drawdownPct === 13.7 && day.bucket === 10 && Math.abs(day.peak - 747.28) < 1e-9, `on the day: ${day.drawdownPct}%, falls of ${day.bucket}%`);
ok(!/still going/.test(formatAnalog(day)) && /10% or more/.test(formatAnalog(day)), formatAnalog(day));
ok(buildAnalogContext("STYLAMIND", 74700, at("2027-01-08T10:00")) === null, "at its high: no fall at all");
ok(dipPeak("STYLAMIND", at("2027-01-08T09:12")).peak === 3736.4, "a minute earlier the price is still the old one");
// A record made after the split is in the new size already.
setDipsForTest({ now: { STYLAMIND: [747.28, "2026-08-18", 650, "2027-01-08", ""] } });
ok(dipPeak("STYLAMIND", at("2027-01-11T10:00")).peak === 747.28, "the next record is not divided again");
setDipsForTest({ now: { TCS: [4000, "2026-08-18", 3500, "2026-12-24", ""] } });
ok(dipPeak("TCS", at("2027-01-11T10:00")).peak === 4000 && dipPeak("NOTHERE") === null, "a share without a split");
console.log(`test-past-falls: ok (${n} checks)`);
