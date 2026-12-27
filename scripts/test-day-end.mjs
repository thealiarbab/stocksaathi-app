// The one load after the close, by js/data/dayEnd.js: when it is due, that it is
// not repeated when it worked, and that browsers do not all ask at once.
import { lastCloseMs } from "../js/data/prices.js";
import { endMissing, endTurn, endCame, endRange, newestDay, seenOf } from "../js/data/dayEnd.js";
let fail = 0, n = 0;
const ok = (name, c, got) => { n++; if (!c) fail++; if (!c) console.log(`FAIL ${name} got ${JSON.stringify(got)}`); };
const T = (d, hm) => Date.parse(`2026-12-${d}T${hm}:00+05:30`);
const MIN = 60_000, day = 24;   // a Thursday; the 25th is a holiday, then the weekend

ok("the close of today, from its minute on", lastCloseMs(T(day, "15:30")) === T(day, "15:30"), lastCloseMs(T(day, "15:30")));
ok("before it, the one of the day before", lastCloseMs(T(day, "15:29")) === T(23, "15:30"));
ok("a holiday and a weekend have none", lastCloseMs(T(27, "12:00")) === T(day, "15:30") && lastCloseMs(T(28, "09:00")) === T(day, "15:30"));

const seen = (got, last = got, d = day) => ({ gotAt: T(d, got), lastT: T(d, last) });
const due = (s, d, hm, spread = 0) => endMissing(s, T(d, hm), { spread });
ok("asked at 14:00: not while the market is open", !due(seen("14:00"), day, "15:29"));
ok("nor in the first minutes after it", !due(seen("14:00"), day, "15:34"));
ok("then it is", due(seen("14:00"), day, "15:35") && due(seen("14:00"), day, "19:00"));
ok("and still on the holiday and on Monday before the open", due(seen("14:00"), 25, "11:00") && due(seen("14:00"), 28, "08:00"));
ok("every browser at its own moment", !due(seen("15:29"), day, "15:44", 10 * MIN) && due(seen("15:29"), day, "15:45", 10 * MIN));
ok("asked after the close, with the last minute: never again", !due(seen("15:36", "15:29"), day, "23:00") && !due(seen("15:36", "15:29"), 27, "12:00"));
ok("asked after the close and it stops early: once more, later", !due(seen("15:36", "14:58"), day, "15:49") && due(seen("15:36", "14:58"), day, "15:50"));
ok("a quiet share in the evening: never again", !due(seen("15:51", "11:02"), day, "23:00"));
ok("before the open of the day, looked at again in the evening", due({ gotAt: T(day, "08:50"), lastT: T(23, "15:29") }, day, "19:00"));
ok("nothing seen, nothing asked", !due(null, day, "19:00"));

const s = seen("14:00"), turn = (key, hm) => endTurn(key, s, T(day, hm), { spread: 0 });
ok("one turn, and none beside it", turn("a", "19:00") && !turn("a", "19:00"));
ok("each share has its own", turn("b", "19:00"));
ok("when it failed: again after a minute, then after five, then no more", !turn("a", "19:00") && turn("a", "19:01") && !turn("a", "19:03") && turn("a", "19:06") && !turn("a", "19:30") && !turn("a", "23:00"));

const h = (source, got, last) => ({ source, gotAt: got, ohlc: [{ t: last - 3 * MIN }, { t: last }] });
ok("a new answer is taken", endCame(h("yahoo", T(day, "19:00"), T(day, "15:29")), s));
ok("daily closes are not", !endCame(h("nse_eod", undefined, T(day, "15:30")), s) && !endCame(null, s) && !endCame({ ohlc: [], source: "none" }, s));
ok("nor an older day", !endCame(h("yahoo", T(day, "19:00"), T(23, "15:29")), s));
ok("only real prices of a day are remembered", seenOf(h("nse_eod", undefined, 5)) === null && seenOf(h("yahoo", 7, 5)).lastT === 5);
ok("on a later day five days are asked for", endRange(T(day, "19:00")) === "1d" && endRange(T(26, "11:00")) === "5d");
ok("and only the newest is drawn", newestDay([{ t: T(23, "15:29") }, { t: T(day, "09:15") }, { t: T(day, "09:16") }]).length === 2 && newestDay([]).length === 0);

// A thousand browsers, each with its own moment: the module is loaded again for each.
const at = [];
for (let i = 0; i < 1000; i++) {
  const m = await import(`../js/data/dayEnd.js?browser=${i}`);
  let t = T(day, "15:30");
  while (!m.endMissing(s, t)) t += 1000;
  at.push(t);
}
const same = Math.max(...Object.values(at.reduce((o, t) => ({ ...o, [t]: (o[t] || 0) + 1 }), {})));
ok("a thousand open pages: from 15:35 to 15:45, never more than a few in one second", Math.min(...at) >= T(day, "15:35") && Math.max(...at) <= T(day, "15:45") + 1000 && same <= 12, [new Date(Math.min(...at)), new Date(Math.max(...at)), same]);
console.log(fail ? `test-day-end: ${fail} of ${n} FAILED` : `test-day-end: ok (${n} checks)`);
process.exit(fail ? 1 : 0);
