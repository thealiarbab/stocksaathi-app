// A crash replay draws real closing days only: none added, none invented.
//   node scripts/test-replay-window.mjs
import { reshape, replayWindow } from "../js/features/customCrash.js";
let fails = 0;
const ok = (cond, name) => { console.log(cond ? "ok  " : "FAIL", name); if (!cond) fails++; };
const days = (closes) => closes.map((c, i) => ({ c, d: new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10) }));
const bracket = { startIso: "2020-01-01", endIso: "2020-12-31", symbol: "^NSEI" };

const m = { totalDays: 7, troughDay: 4, keyMoments: [{ day: 0 }, { day: 30 }] };
reshape(m);
ok(m.totalDays === 7, "a moment after the last close adds no days");
ok(m.keyMoments[1].day === 6, "that moment moves to the last real day");

const short = replayWindow(days([100, 95, null, 90, 92, 93]), bracket);
ok(short.points.length === 5 && short.points.every(p => p.c > 0), "a day without a close is left out");
ok(short.bracket === bracket, "a short range keeps its dates");

const late = Array.from({ length: 300 }, (_, i) => (i <= 220 ? 300 - i : 80 + (i - 220)));
const cut = replayWindow(days(late), bracket);
ok(cut.points.length === 140, "a long range is cut to 140 days");
ok(Math.min(...cut.points.map(p => p.c)) === 80, "the cut keeps the lowest day");
ok(cut.points[cut.points.length - 1].c > 80, "and some days after it");
ok(cut.bracket.startIso === cut.points[0].d && cut.bracket.endIso === cut.points[139].d, "the dates follow the cut");

const end = Array.from({ length: 200 }, (_, i) => 300 - i);
const atEnd = replayWindow(days(end), bracket);
ok(atEnd.points.length === 140 && atEnd.points[139].c === 101, "a low on the last day still gives 140 real days");
console.log(fails ? `${fails} failed` : "replay window: all passed");
process.exit(fails ? 1 : 0);
