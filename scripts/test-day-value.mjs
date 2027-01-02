// The 1D value chart: worked out by hand here, and by js/data/dayValue.js.
import { dayValueLine } from "../js/data/dayValue.js";
let fail = 0;
const ok = (name, c, got) => { if (!c) fail++; console.log(`${c ? "ok  " : "FAIL"} ${name}${c ? "" : " got " + JSON.stringify(got)}`); };
const T = (hm, d = "2026-12-24") => Date.parse(`${d}T${hm}:00+05:30`);
const bars = (list, d) => list.map(([hm, c]) => ({ t: T(hm, d), c }));
const near = (r, hm) => r?.pts.find((p) => p.t === T(hm))?.v;

// 10 A at 100 yesterday; 101 after the first bar, 103 after the second. Cash 500.
const A = { sym: "A", qty: 10, pxPaise: 10300, prevPaise: 10000, bars: bars([["09:15", 10100], ["09:20", 10300]]) };
let r = dayValueLine({ nowValuePaise: 50000 + 103000, items: [A], now: T("09:27") });
ok("starts at yesterday's close", r.pts[0].v === 150000 && r.fromMs === T("09:15") && r.toMs === T("15:30"), r);
ok("first bar counts when it is over", near(r, "09:20") === 151000 && near(r, "09:25") === 153000, r.pts);
ok("ends on the number shown", r.pts.at(-1).v === 153000 && r.pts.at(-1).t === T("09:27"), r.pts.at(-1));

// Bought 5 of the 10 at 102 at 09:22: before it 5 shares and 510 more cash.
const buy = { sym: "A", side: "BUY", qty: 5, pricePaise: 10200, valuePaise: 51000, ts: T("09:22") };
r = dayValueLine({ nowValuePaise: 153000, items: [A], trades: [buy], now: T("09:27") });
ok("a buy counts from its own time", near(r, "09:20") === 50000 + 51000 + 5 * 10100 && r.pts[0].v === 50000 + 51000 + 50000, r.pts);

// All sold at 102 at 09:22.
const sold = { ...A, qty: 0, pxPaise: null };
r = dayValueLine({ nowValuePaise: 152000, items: [sold, { ...A, sym: "B" , qty: 0 }], trades: [{ ...buy, side: "SELL", qty: 10, valuePaise: 102000 }], now: T("09:27") });
ok("a sale counts from its own time", near(r, "09:20") === 50000 + 101000 && near(r, "09:25") === 152000 && r.pts[0].v === 150000, r.pts);

// 1,000.00 of dividend comes at 09:16: not there at the close before, and no gain of the shares.
r = dayValueLine({ nowValuePaise: 50000 + 103000 + 100000, items: [A], dividends: [{ paise: 100000, ts: T("09:16") }], now: T("09:27") });
ok("a dividend counts from its own time", r.pts[0].v === 150000 && near(r, "09:20") === 251000 && r.pts.at(-1).v === 253000, r.pts);
r = dayValueLine({ nowValuePaise: 253000, items: [A], dividends: [{ paise: 100000, ts: T("09:16", "2026-12-26") }], now: T("11:00", "2026-12-26") });
ok("one that came after the session moves nothing in it", r.pts[0].v === 250000 && r.pts.at(-1).v === 253000, r.pts[0]);

// Not possible without inventing a price.
ok("moved, but no prices from the day: no line", dayValueLine({ nowValuePaise: 1, items: [A, { sym: "C", qty: 1, pxPaise: 500, prevPaise: 400, bars: [], quoteTs: T("10:00") }], now: T("10:00") }) === null);
ok("yesterday's close not known: no line", dayValueLine({ nowValuePaise: 1, items: [{ ...A, prevPaise: null }], now: T("10:00") }) === null);
ok("no price at all: no line", dayValueLine({ nowValuePaise: 1, items: [A, { sym: "D", qty: 1, pxPaise: null, prevPaise: null, bars: [] }], now: T("10:00") }) === null);
ok("only funds: no line", dayValueLine({ nowValuePaise: 1, items: [{ sym: "MF_1", qty: 1, pxPaise: 100, fund: true }], now: T("10:00") }) === null);
// What is allowed to stand still.
r = dayValueLine({ nowValuePaise: 153000 + 1000 + 700, items: [A, { sym: "MF_1", qty: 10, pxPaise: 100, fund: true }, { sym: "E", qty: 1, pxPaise: 700, prevPaise: 650, bars: bars([["15:00", 700]], "2026-12-22"), quoteTs: T("15:00", "2026-12-22") }], now: T("09:27") });
ok("a fund and a share that last traded on an earlier day keep their price", r && r.pts[0].v === 150000 + 1700, r);

// Saturday: Thursday's session, whole, and the line stops at 15:30.
r = dayValueLine({ nowValuePaise: 153000, items: [A], now: T("11:00", "2026-12-26") });
ok("after the close the axis is the session", r.pts.at(-1).t === T("15:30") && r.pts.length === 76, r.pts.length);
// Diwali evening session.
r = dayValueLine({ nowValuePaise: 153000, items: [{ ...A, bars: bars([["18:00", 10100], ["18:55", 10300]]) }], now: T("21:00") });
ok("an evening session has its own hours", r.fromMs === T("18:00") && r.toMs === T("19:00"), r);
console.log(fail ? `${fail} FAILED` : "day value: all passed"); process.exit(fail ? 1 : 0);
