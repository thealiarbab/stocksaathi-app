#!/usr/bin/env node
// The range and the price steps of a limit order (js/data/limitRange.js).
// Run: node scripts/test-limit-range.mjs
import { register } from "node:module";
const T = globalThis.__t = { asked: [], signedIn: true, answer: null };
register("data:text/javascript," + encodeURIComponent(`export async function load(url, ctx, next) {
  if (/\\/js\\/db\\/supabase\\.js$/.test(url)) return { format: "module", shortCircuit: true, source: "const t = globalThis.__t; export const sbSignedIn = async () => t.signedIn; export const sb = async () => ({ rpc: async (f, a) => { t.asked.push(f + ' ' + a.p_symbol); if (t.answer instanceof Error) throw t.answer; return { data: t.answer }; } });" };
  return next(url, /\\/js\\//.test(url) ? { ...ctx, format: "module" } : ctx);
}`));
const { limitRange, limitRangeOld, loadLimitRange, limitBounds, toStep } = await import(new URL("../js/data/limitRange.js", import.meta.url).href);
let n = 0, bad = 0;
const is = (name, got, want) => { n++; const a = JSON.stringify(got), b = JSON.stringify(want); if (a !== b) { bad++; console.log(`FAIL ${name}\n     got  ${a}\n     want ${b}`); } };

const FIVE = { low: 9500, high: 10500, step: 1, pct: 5, of_close: true };
is("nothing known yet", limitRange("A"), null);
T.answer = FIVE;
const both = [loadLimitRange("A"), loadLimitRange("A")];
is("asked once, the page goes on meanwhile", [limitRange("A"), (await Promise.all(both)).length, T.asked], [null, 2, ["limit_range A"]]);
await loadLimitRange("A"); is("kept", [limitRange("A"), T.asked.length], [FIVE, 1]);
// A sheet that stays open: after five minutes it is asked again, and until the answer the range must not
// jump to 20% of the price. Without an answer it goes after half an hour.
const real = Date.now, later = (min) => { Date.now = () => real() + min * 60_000; };
is("fresh", limitRangeOld?.("A"), false);
later(6); is("six minutes on: still said, and due again", [limitRange("A"), limitRangeOld?.("A")], [FIVE, true]);
T.answer = new Error("offline"); is("asked again without an answer: what was known stays", [await loadLimitRange("A"), limitRangeOld?.("A"), T.asked.length], [FIVE, false, 2]);
later(29); is("still", limitRange("A"), FIVE); later(31); is("not for ever", limitRange("A"), null);
T.answer = { ...FIVE, high: 10900 }; is("the new one counts", [(await loadLimitRange("A")).high, limitRange("A").high], [10900, 10900]); Date.now = real; T.asked = [1];
T.answer = new Error("offline"); is("no answer: null, no error", [await loadLimitRange("B"), limitRange("B")], [null, null]);
await loadLimitRange("B"); is("and it is not asked again at once", T.asked.length, 2);
T.answer = { low: 0 }; is("a broken answer", await loadLimitRange("C"), null);
T.signedIn = false; is("nobody signed in: not asked", [await loadLimitRange("D"), T.asked.length], [null, 3]);

is("a band of 5%", limitBounds(FIVE, 12345), { low: 9500, high: 10500, step: 1, pct: 5, of: "last close" });
is("no band: 20% of the price of now, in steps", limitBounds({ ...FIVE, step: 100, pct: 20, of_close: false }, 1271050), { low: 1016900, high: 1525200, step: 100, pct: 20, of: "last price" });
is("nothing known: as before", limitBounds(null, 10000), { low: 8000, high: 12000, step: 1, pct: 20, of: "last price" });
is("no price", limitBounds(null, 0), null);
is("12,710.37 at whole rupees", [toStep("BUY", 1271037, 100), toStep("SELL", 1271037, 100), toStep("BUY", 1271000, 100), toStep("SELL", 1271000, 100)], [1271000, 1271100, 1271000, 1271000]);
is("steps of 0.05", [toStep("BUY", 25003, 5), toStep("SELL", 25003, 5), toStep("BUY", 25003, 1), toStep("BUY", 25003, undefined)], [25000, 25005, 25003, 25003]);
console.log(bad ? `test-limit-range: ${bad} of ${n} failed` : `test-limit-range: ok (${n} checks)`);
process.exit(bad ? 1 : 0);
