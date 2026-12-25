// New look: the big chart, drawn on a canvas. The drawing and the finger rules
// are the ones of the approved app design; pages/stock/fullChart.js gives it the
// prices and the words around it. Everything is in paise and in milliseconds.
import { formatPrice, formatPct, formatQty } from "../../money.js";

export const DAY = 86400000;
const IST = 19800000, MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const ist = (t) => new Date(Number(t) + IST);
/** Times as they read in India, whatever the clock of this device says. */
export const time = {
  ymd: (t) => ist(t).toISOString().slice(0, 10),
  day: (t) => ist(t).getUTCDate() + " " + MONTHS[ist(t).getUTCMonth()],
  dayYear: (t) => time.day(t) + " " + ist(t).getUTCFullYear(),
  clock: (t) => ist(t).toISOString().slice(11, 16),
  at: (ymd, hm) => Date.parse(ymd + "T" + hm + ":00+05:30"),
};
const fmt = { price: formatPrice, pct: formatPct, qty: (n, kind) => formatQty(n, kind) + " " + (kind === "MF" ? "unit" : "share") + (Number(n) === 1 ? "" : "s") };
// The design's colour names, where ours are called differently.
const TOKENS = { "--amber-text": "--amber-ink", "--up-text": "--up-ink", "--down-text": "--down-ink" };
/** Runs fn from 0 to 1. Returns what stops it. With reduced motion it is at the end at once. */
function animate(ms, fn) {
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) { fn(1); return null; }
  let id = 0; const t0 = performance.now();
  const step = (t) => { const k = Math.min(1, Math.max(0, (t - t0) / ms)); fn(k); if (k < 1) id = requestAnimationFrame(step); };
  id = requestAnimationFrame(step);
  return () => cancelAnimationFrame(id);
}

/** Round numbers for the price scale: steps of 1, 2, 2.5 or 5. In paise. */
function priceSteps(lo, hi, most) { const raw = (hi - lo) / Math.max(1, most), p = Math.pow(10, Math.floor(Math.log10(raw))), step = Math.max(1, [1, 2, 2.5, 5, 10].map((k) => k * p).find((s) => s >= raw)), out = []; for (let v = Math.ceil(lo / step) * step; v <= hi; v += step) out.push(Math.round(v)); return out; }
/** Where a new hour, day, week, month or year starts, with its name on the time scale: the finest of them that fits. A last number: only every 2nd or 3rd trading day. */
const SPLITS = [
  ["min30", 1800000, (t) => Math.floor((t + 19800000) / 1800000), (t) => time.clock(t)],
  ["hour", 3600000, (t) => Math.floor((t + 19800000) / 3600000), (t) => time.clock(t)],
  ["hour2", 7200000, (t) => Math.floor((t + 19800000) / 7200000), (t) => time.clock(t)],
  ["day", DAY, (t) => time.ymd(t), (t) => time.day(t)],
  ["day2", 2 * DAY, (t) => time.ymd(t), (t) => time.day(t), 2],
  ["day3", 3 * DAY, (t) => time.ymd(t), (t) => time.day(t), 3],
  ["week", 7 * DAY, (t) => Math.floor((Date.parse(time.ymd(t)) / DAY + 3) / 7), (t) => time.day(t)],
  ["week2", 14 * DAY, (t) => Math.floor((Date.parse(time.ymd(t)) / DAY + 3) / 14), (t) => time.day(t)],
  ["month", 30 * DAY, (t) => time.ymd(t).slice(0, 7), (t) => monthName(t)],
  ["quarter", 91 * DAY, (t) => time.ymd(t).slice(0, 4) + Math.floor((Number(time.ymd(t).slice(5, 7)) - 1) / 3), (t) => monthName(t)],
  ["half", 182 * DAY, (t) => time.ymd(t).slice(0, 4) + (Number(time.ymd(t).slice(5, 7)) > 6), (t) => monthName(t)],
  ["year", 365 * DAY, (t) => time.ymd(t).slice(0, 4), (t) => time.ymd(t).slice(0, 4)],
];
const monthName = (t) => { const [, m, y] = time.dayYear(t).split(" "); return m === "Jan" ? y : m; };

/**
 * A chart with its numbers written on it: prices down the right, times along the bottom, the last price on its own
 * colour. Zooms sideways (pinch, mouse wheel, + and -) and moves when zoomed; the price scale follows what is on screen.
 * A finger shows two lines with the price and the time at their ends, and o.onRead gets the point.
 * o.turned(): the box is drawn turned a quarter, so the finger's place is read the other way.
 * o.room(): how much to keep free above and below the line, for the words and the button that lie on the chart.
 * o.top(): sideways, how high the line of words at the top of the chart is.
 * more(x) lays things over the line: vs { t, p, prev } another line, both then in percent; trades, avg, splits.
 * measure(true): two lines to drag; o.onMeasure gets both points. o.onTick: the finger came to a point worth a small tick.
 */
export function bigChart(el, o) {
  el.innerHTML = `<canvas></canvas>`;
  const cv = el.firstElementChild, g = cv.getContext("2d"), ease = (k) => 1 - Math.pow(1 - k, 3);
  let W = 0, H = 0, data = null, bars = null, a = 0, b = 1, at = null, halt = null, gone = false, G = null, shown = 1, last = 1, daily = false, step = 0, from = null, room = [0, 0], over = {}, vs = null, marks = [], cuts = [], holes = new Map(), two = null, tops = [], oneDay = false;
  const css = (n) => getComputedStyle(el).getPropertyValue(TOKENS[n] || n).trim();
  const count = () => (bars ? bars.length : data ? data.p.length : 0);
  const val = (i) => (bars ? bars[i].c : data.p[i]), when = (i) => (bars ? bars[i].t : data.t[i]);
  // 1D keeps the whole trading day on its axis, 09:15 to 15:30, and the line grows to the right. last: the place where the axis ends.
  const whole = () => last, whenAt = (i) => (i < count() ? when(i) : when(0) + i * step), least = () => Math.min(whole(), Math.max(11, whole() / 8));
  const zoom = () => whole() / (b - a);
  const seen = () => { const n = count(), i0 = Math.min(n - 1, Math.max(0, Math.floor(a))); return [i0, Math.max(i0, Math.min(n - 1, Math.ceil(b)))]; };
  function size() { const w = el.clientWidth, h = el.clientHeight; if (!w || !h) return false; if (w === W && h === H) return true; W = w; H = h; const d = Math.min(3, window.devicePixelRatio || 1); cv.width = Math.round(W * d); cv.height = Math.round(H * d); g.setTransform(d, 0, 0, d, 0, 0); return true; }
  /** With another line beside it: how far each has come at this point, counted from its first point on screen, on 1D from yesterday's close. */
  const both = (i) => { if (!vs || bars) return null; const [i0, i1] = seen(), all = from != null && zoom() < 1.01, m = all ? from : val(i0), c = all && over.vs.prev ? over.vs.prev : vs.slice(i0, i1 + 1).find((v) => v != null); return { m: val(i) / m - 1, c: vs[i] == null || !c ? null : vs[i] / c - 1 }; };
  const makeRoom = () => { room = (o.room && o.room()) || [0, 0]; };
  const line = (x0, y0, x1, y1) => { g.beginPath(); g.moveTo(x0, y0); g.lineTo(x1, y1); g.stroke(); };
  /** A price on the right scale or a time on the bottom one, on its own colour. */
  function tag(text, cx, cy, back, ink, w) { const f = G.f, tw = w || Math.ceil(g.measureText(text).width) + 12, h = f + 8, x0 = Math.max(2, Math.min(W - tw - 2, cx - tw / 2)); g.fillStyle = back; g.beginPath(); g.roundRect(x0, cy - h / 2, tw, h, 4); g.fill(); g.fillStyle = ink; g.textAlign = "center"; g.fillText(text, x0 + tw / 2, cy + 0.5); }
  function times(e1, room) {
    const span = whenAt(e1) - whenAt(G.i0);
    for (const [name, long, key, label, every] of SPLITS) {
      if (daily && long < DAY) continue; if (span / long > 60) continue;
      const list = []; let was = null, end = -1e9, clash = false, nth = 0;
      for (let i = G.i0; i <= e1; i++) { const k = key(whenAt(i)); if (k === was) continue; const first = was === null; was = k; if (first || (every && nth++ % every)) continue; const x = G.x(i), t = label(whenAt(i)), w = g.measureText(t).width; if (x - w / 2 < 2 || x + w / 2 > room) continue; if (x - w / 2 < end + 12) { clash = true; if (name !== "year") break; continue; } list.push([x, t]); end = x + w / 2; }
      if ((clash && name !== "year") || (!list.length && name !== "min30")) continue;
      if (list.length) return list;
    }
    return [];
  }
  function paint(k) {
    shown = k; const n = count(); g.clearRect(0, 0, W, H); G = null; if (!n || !W) return;
    const f = parseFloat(getComputedStyle(el).fontSize) || 12; g.font = "500 " + f + "px " + getComputedStyle(el).fontFamily; g.textBaseline = "middle";
    const [i0, i1] = seen();
    let lo = Infinity, hi = -Infinity;
    for (let i = i0; i <= i1; i++) { lo = Math.min(lo, bars ? bars[i].l : data.p[i]); hi = Math.max(hi, bars ? bars[i].h : data.p[i]); }
    const start = from != null && zoom() < 1.01 ? from : null; if (start != null) { lo = Math.min(lo, start); hi = Math.max(hi, start); }
    const pad = Math.max((hi - lo) * 0.09, hi * 0.0008); lo = Math.max(0, lo - pad); hi += pad;
    // beside another line both are in hundredths of a percent, each counted from its own first point on screen
    const pct = !!vs && !bars, mBase = start != null ? start : val(i0), vBase = pct ? (start != null && over.vs.prev ? over.vs.prev : vs.slice(i0, i1 + 1).find((v) => v != null)) : 0, u = (v) => (pct ? (v / mBase - 1) * 1e4 : v), uv = (v) => (v / vBase - 1) * 1e4, says = (v) => (pct ? fmt.pct(Math.round(v) / 1e4, { sign: true }) : fmt.price(v));
    if (pct) { lo = 0; hi = 0; for (let i = i0; i <= i1; i++) for (const v of [u(data.p[i]), vs[i] == null ? 0 : uv(vs[i])]) { lo = Math.min(lo, v); hi = Math.max(hi, v); } const room1 = Math.max((hi - lo) * 0.09, 5); lo -= room1; hi += room1; }
    const scaleW = Math.ceil(Math.max(g.measureText(says(u(val(n - 1)))).width, g.measureText(says(Math.round(hi))).width, pct ? g.measureText(says(Math.round(lo))).width : 0)) + 14;
    const L = 0, R = W - scaleW - 4, T = 6 + (o.top ? o.top() : 0), B = H - Math.round(f * 2.2), side = 10;
    const half = bars ? 0.6 : 0, x = (i) => (n === 1 && !step ? (L + R) / 2 : L + side + ((i - a + half) / (b - a + 2 * half)) * (R - L - 2 * side)), free = Math.max(60, B - T - room[0] - room[1]), tall = room[0] ? Math.min(free, R - L) : free, foot = B - room[1] - (free - tall) / 2, per = (hi - lo) / tall, y = (v) => foot - (v - lo) / per, mid = R + 2 + scaleW / 2;
    G = { L: L + side, R: R - side, T, B, x, y, i0, i1, f };
    const base = start != null ? start : bars ? bars[i0].o : data.p[i0], up = val(i1) >= base, ink = css(up ? "--up-text" : "--down-text");
    const newest = b >= n - 1.01 && k === 1, high = f + 8, inBox = (v) => Math.max(T + high / 2, Math.min(B - high / 2, y(v))), pillAt = newest ? inBox(u(val(n - 1))) : null, on = at != null && at >= i0 && at <= i1 && !two, onX = on ? x(at) : 0, onY = on ? inBox(u(val(at))) : 0, onW = on ? g.measureText(stamp(when(at))).width / 2 + 10 : 0;
    // the grid: round prices, and the starts of days, weeks, months or years
    g.lineWidth = 1; g.strokeStyle = css("--line"); g.fillStyle = css("--muted"); g.textAlign = "center";
    const vsAt = pct && newest && vs[i1] != null ? uv(vs[i1]) : null; let vsY = vsAt == null ? null : inBox(vsAt);
    if (vsY != null && pillAt != null && Math.abs(vsY - pillAt) < high + 2) vsY = pillAt + (vsY > pillAt || (vsY === pillAt && pillAt < (T + B) / 2) ? 1 : -1) * (high + 2);      // two tags never lie on each other
    const ends = two ? [two.a, two.b].map((i) => ({ i, x: Math.max(G.L, Math.min(G.R, x(i))), w: g.measureText(time.dayYear(when(i))).width + 12 })).sort((p, q) => p.x - q.x) : [];
    if (ends.length) { const [p, q] = ends, least = (p.w + q.w) / 2 + 4; p.c = Math.max(p.w / 2 + 2, p.x); q.c = Math.min(W - q.w / 2 - 2, q.x); if (q.c - p.c < least) { const m = Math.max(p.w + 4, Math.min(W - q.w - 4, (p.c + q.c) / 2 + (p.w - q.w) / 4)); p.c = Math.max(p.w / 2 + 2, m - least / 2); q.c = p.c + least; } }
    for (const v of priceSteps(pct ? lo - (B - foot) * per : Math.max(0, lo - (B - foot) * per), hi + (foot - tall - T) * per, Math.max(3, Math.min(8, Math.floor((B - T) / (f * 3)))))) { const yy = Math.round(y(v)) + 0.5; if (yy < Math.max(T + 2, room[0]) || yy > B - 2) continue; line(L, yy, R, yy); if (yy > T + f * 0.6 && !(pillAt != null && Math.abs(yy - pillAt) < high) && !(vsY != null && Math.abs(yy - vsY) < high) && !(on && Math.abs(yy - onY) < high)) g.fillText(says(v), mid, yy); }
    const e1 = step ? Math.min(whole(), Math.round(b)) : i1;
    for (const [xx, t] of times(e1, R + scaleW * 0.4)) { line(Math.round(xx) + 0.5, Math.max(T, room[0]), Math.round(xx) + 0.5, B); const tw = g.measureText(t).width / 2; if ((!on || Math.abs(xx - onX) > onW + tw) && !ends.some((p) => Math.abs(xx - p.c) < p.w / 2 + tw + 4)) g.fillText(t, xx, B + f * 1.2); }
    g.strokeStyle = css("--edge"); line(L, B + 0.5, W, B + 0.5); line(R + 0.5, o.top ? Math.max(T, room[0]) : room[0], R + 0.5, B);
    // where the first point on screen stood; on 1D yesterday's close
    g.save(); g.strokeStyle = css("--dim"); g.globalAlpha = 0.7; g.setLineDash([3, 4]); line(L, Math.round(y(u(base))) + 0.5, R, Math.round(y(u(base))) + 0.5); g.restore();
    const avgY = over.avg && !pct ? y(over.avg) : null, avgIn = avgY != null && avgY > Math.max(T, room[0]) + 4 && avgY < B - 4;
    if (avgIn && k === 1) { g.save(); g.strokeStyle = css("--amber-text"); g.setLineDash([7, 4]); line(L, Math.round(avgY) + 0.5, R, Math.round(avgY) + 0.5); g.restore(); }
    for (const c of k === 1 ? cuts : []) if (c.i >= i0 && c.i <= i1) { g.save(); g.strokeStyle = css("--dim"); g.setLineDash([2, 3]); const cx = Math.round((x(c.i) + x(Math.max(0, c.i - 1))) / 2) + 0.5; line(cx, Math.max(T, room[0]), cx, B); g.restore(); }
    g.save(); g.beginPath(); g.rect(L, 0, (R - L) * k, B); g.clip();
    if (bars) {
      const upc = css("--up-text"), dn = css("--down-text"), w = Math.max(1.5, Math.min(14, ((R - L - 2 * side) / (b - a + 1)) * 0.64));
      for (let i = i0; i <= i1; i++) { const c = bars[i], cx = Math.round(x(i)), top = y(Math.max(c.o, c.c)), bot = y(Math.min(c.o, c.c)); g.fillStyle = c.c >= c.o ? upc : dn; g.fillRect(cx - 0.5, y(c.h), 1, Math.max(1, y(c.l) - y(c.h))); g.fillRect(cx - w / 2, top, w, Math.max(1, bot - top)); }
    } else {
      if (pct) { g.beginPath(); let pen = false; for (let i = i0; i <= i1; i++) { if (vs[i] == null) continue; if (pen) g.lineTo(x(i), y(uv(vs[i]))); else g.moveTo(x(i), y(uv(vs[i]))); pen = true; } g.strokeStyle = css("--c2"); g.lineWidth = 1.75; g.lineJoin = g.lineCap = "round"; g.stroke(); }
      g.beginPath(); for (let i = i0; i <= i1; i++) { if (i === i0 || holes.has(i)) g.moveTo(x(i), y(u(data.p[i]))); else g.lineTo(x(i), y(u(data.p[i]))); }
      g.strokeStyle = ink; g.lineWidth = 1.75; g.lineJoin = g.lineCap = "round"; g.stroke();
      if (i1 - i0 < 8 && !step) for (let i = i0; i <= i1; i++) { g.fillStyle = ink; g.beginPath(); g.arc(x(i), y(u(data.p[i])), n === 1 ? 4.5 : 3, 0, 7); g.fill(); }      // very few prices: each one is a dot
      if (!room[0] && !pct && !holes.size) { g.beginPath(); for (let i = i0; i <= i1; i++) { if (i === i0) g.moveTo(x(i), y(data.p[i])); else g.lineTo(x(i), y(data.p[i])); } g.lineTo(x(i1), B); g.lineTo(x(i0), B); g.closePath(); g.globalAlpha = 0.08; g.fillStyle = ink; g.fill(); g.globalAlpha = 1; }
    }
    g.restore();
    // the student's own buys and sells, at the price that was paid or got. Close ones of one side share a mark.
    const pr = f * 0.75; tops = [];
    if (!pct && k === 1) for (const m of marks) {
      if (m.i < i0 || m.i > i1) continue; const mx = x(m.i), my = Math.max(Math.max(T, room[0]) + pr, Math.min(B - pr, y(m.v))), same = tops.find((p) => p.side === m.side && Math.hypot(p.x - mx, p.y - my) < pr * 1.6);
      if (same) same.all.push(m); else { const lies = tops.find((p) => p.side !== m.side && Math.hypot(p.x - mx, p.y - my) < pr * 2); tops.push({ side: m.side, x: mx, y: lies ? lies.y + (my > lies.y ? 1 : -1) * Math.sqrt(Math.max(0, 4 * pr * pr - (lies.x - mx) ** 2)) : my, i: m.i, all: [m] }); }
    }
    const gap = 9 + pr + 3, boxes = tops.map((p) => [p.x - pr - 2, p.y - pr - 2 - (two ? 2 * gap : 0), p.x + pr + 2, p.y + pr + 2]);      // while measuring a mark may step up, that place stays free of words
    if (room[0]) boxes.push([W - f * 6.2 - 58, H - f * 2.5 - 50, W - f * 6.2 - 6, H]);      // the turn button
    const corner = o.corner?.() || null; if (corner) boxes.push([0, corner.top - 4, corner.right + 4, H]);      // the switch in the other corner
    const hits = (q) => boxes.some((p) => q[0] < p[2] && q[2] > p[0] && q[1] < p[3] && q[3] > p[1]);
    // the highest and the lowest price on screen, written where they were
    if ((room[0] || o.top) && !on && !two && !pct && k === 1 && i1 > i0) {
      const hv = (i) => (bars ? bars[i].h : val(i)), lv = (i) => (bars ? bars[i].l : val(i)); let hp = i0, lp = i0;
      for (let i = i0; i <= i1; i++) { if (hv(i) > hv(hp)) hp = i; if (lv(i) < lv(lp)) lp = i; }
      g.fillStyle = css("--text"); g.textAlign = "center";
      for (const [i, v, word, off] of [[hp, hv(hp), "High ", -1], [lp, lv(lp), "Low ", 1]]) { const t = word + fmt.price(v), w = g.measureText(t).width / 2; const lx = Math.max(L + side + w, Math.min(R - side - w, x(i))); let ly = y(v) + off * f * 1.15; if (hits([lx - w, ly - f * 0.6, lx + w, ly + f * 0.6])) ly += off * pr * 2; if (ly - f * 0.6 < Math.max(T, room[0]) || ly + f * 0.6 > B) continue; boxes.push([lx - w, ly - f * 0.6, lx + w, ly + f * 0.6]); g.fillText(t, lx, ly); }
    }
    const badge = (p, py) => { g.fillStyle = css("--bg"); g.beginPath(); g.arc(p.x, py, pr + 2, 0, 7); g.fill(); g.fillStyle = css(p.side === "BUY" ? "--up" : "--down"); g.beginPath(); g.arc(p.x, py, pr, 0, 7); g.fill(); g.fillStyle = css("--on-face"); g.textAlign = "center"; g.font = "700 " + f + "px " + getComputedStyle(el).fontFamily; g.fillText(p.side === "BUY" ? "B" : "S", p.x, py + 0.5); g.font = "500 " + f + "px " + getComputedStyle(el).fontFamily; };
    if (!two) for (const p of tops) badge(p, p.y);
    // small words on the ground colour, where the line leaves the most room
    const plate = (t, px, py, ink1) => { const w = g.measureText(t).width; g.fillStyle = css("--bg"); g.fillRect(px - 3, py - f * 0.65, w + 6, f * 1.3); g.fillStyle = ink1; g.textAlign = "left"; g.fillText(t, px, py); };
    const avgWords = () => {
      // Beside its line where the price leaves room for it, else at the foot of the chart, behind a short piece of that line as in a legend.
      // While measuring the foot comes first: there the words keep their place, wherever the two lines are dragged.
      const t = "Your average " + fmt.price(over.avg), low = avgY >= B - 4, tt = avgIn ? t : (low ? "\u2193 " : "\u2191 ") + t, dash = avgIn ? 24 : 0, w1 = g.measureText(tt).width;
      let w = w1, free1 = R - side - w - (L + side), best = null, far1 = false;
      const clear = (px, py) => { if (hits([px, py - f * 0.6, px + w, py + f * 0.6]) || py > B - f * 0.6 || py < Math.max(T, room[0]) + f * 0.6) return -1; let far = 1e9; for (let i = i0; i <= i1; i++) { if ((bars || i > i0) && x(i) >= px - 8 && x(bars ? i : i - 1) <= px + w + 8) { const v0 = y(bars ? bars[i].h : data.p[i - 1]), v1 = y(bars ? bars[i].l : data.p[i]), hi1 = Math.min(v0, v1), lo1 = Math.max(v0, v1); far = Math.min(far, py < hi1 ? hi1 - py : py > lo1 ? py - lo1 : 0); } } return far; };
      const wide = (lead) => { w = w1 + lead; free1 = R - side - w - (L + side); far1 = lead > 0; };
      const foot1 = () => { wide(dash); if (corner && (avgIn || low)) { const py = Math.min(B, corner.top - 4) - f * 0.8; for (let j = 0; j <= 6 && !best; j++) { const px = L + side + (free1 * j) / 6, c = clear(px, py); if (c > f * 0.7) best = [c, px, py]; } } };      // just above the switch
      if (two) { foot1(); if (!best) wide(0); }
      if (avgIn && !best) for (const off of [1, 2.1]) for (const up1 of [-1, 1]) for (let j = 0; j <= 6; j++) { const px = L + side + (free1 * j) / 6, py = avgY + up1 * off * f, c = Math.min(clear(px, py), f * 1.1) - off; if (c > f * 0.7 - off && (!best || c > best[0])) best = [c, px, py]; }
      if (!best) foot1();
      if (!best) { const top = Math.max(T, room[0]) + f; for (const [px, py] of [avgIn || low ? [L + side, B - f] : [L + side, top], [L + side, top], [R - side - w, top]]) if (!best && clear(px, py) > f * 0.7) best = [0, px, py]; }
      if (!best) return;
      const lead = far1 ? dash : 0, amber = css("--amber-text");
      if (lead) { g.fillStyle = css("--bg"); g.fillRect(best[1] - 3, best[2] - f * 0.65, lead + 3, f * 1.3); }
      plate(tt, best[1] + lead, best[2], amber);
      if (lead) { g.save(); g.strokeStyle = amber; g.lineWidth = 2; g.setLineDash([7, 4]); line(best[1], Math.round(best[2]), best[1] + 18, Math.round(best[2])); g.restore(); }
      boxes.push([best[1], best[2] - f * 0.6, best[1] + w, best[2] + f * 0.6]);
    };
    if (avgY != null && !on && !two && k === 1) avgWords();
    if (!on && !two && k === 1) for (const c of cuts) if (c.i >= i0 && c.i <= i1 && c.word) { const w = g.measureText(c.word).width, px = Math.max(L + side, Math.min(R - side - w, x(c.i) - w / 2)); const py = room[0] ? Math.max(T, room[0]) + f : B - f * 1.05; if (!hits([px, py - f * 0.6, px + w, py + f * 0.6])) plate(c.word, px, py, css("--muted")); }
    if (two) {
      const [p, q] = ends, v0 = val(Math.min(two.a, two.b)), v1 = val(Math.max(two.a, two.b)), hue = css(v1 >= v0 ? "--up-text" : "--down-text"), y0 = Math.max(T, room[0]);
      g.fillStyle = hue; g.globalAlpha = 0.12; g.fillRect(p.x, y0, q.x - p.x, B - y0); g.globalAlpha = 1; g.strokeStyle = css("--text");
      g.globalAlpha = 0.75; for (const e of [p, q]) line(Math.round(e.x) + 0.5, y0, Math.round(e.x) + 0.5, B); g.globalAlpha = 1;
      if (avgY != null && k === 1) avgWords();
      for (const e of [p, q]) { if (e.i >= i0 && e.i <= i1) { const py = y(u(val(e.i))); g.fillStyle = css("--text"); g.beginPath(); g.arc(e.x, py, 9, 0, 7); g.fill(); g.fillStyle = css("--bg"); g.beginPath(); g.arc(e.x, py, 7, 0, 7); g.fill(); g.fillStyle = hue; g.beginPath(); g.arc(e.x, py, 4, 0, 7); g.fill(); } tag(time.dayYear(when(e.i)), e.c, B + f * 1.2, css("--text"), css("--bg"), e.w); }
      // A buy or a sell under a dot steps up along the line until both are seen; down where there is no room above.
      const dots = ends.filter((e) => e.i >= i0 && e.i <= i1).map((e) => [e.x, y(u(val(e.i)))]), touch = (px, py) => dots.some((d) => Math.hypot(d[0] - px, d[1] - py) < gap - 0.5), put = [];
      for (const m of tops) {
        const taken = (v) => v < y0 + pr || v > B - pr || touch(m.x, v) || put.some((o1) => Math.hypot(o1[0] - m.x, o1[1] - v) < 2 * pr);
        let py = m.y;
        if (touch(m.x, py)) { const tries = [-1, 1].flatMap((way) => dots.filter((d) => Math.abs(d[0] - m.x) < gap).map((d) => d[1] + way * Math.sqrt(gap * gap - (d[0] - m.x) ** 2))); py = tries.find((v) => !taken(v)) ?? tries[0]; }
        put.push([m.x, py]); badge(m, py);
      }
    }
    // the last price, on its own colour, when the newest point is on screen
    if (vsY != null && !(on && Math.abs(vsY - onY) < high)) tag(says(vsAt), mid, vsY, css("--c2"), css("--on-face"), scaleW - 2);
    if (newest && !(on && Math.abs(pillAt - onY) < high)) tag(says(u(val(n - 1))), mid, pillAt, css(val(n - 1) >= base ? "--up" : "--down"), css("--on-face"), scaleW - 2);
    if (on) {
      const px = onX, py = y(u(val(at))), news = story(at);
      g.strokeStyle = css("--text"); g.globalAlpha = 0.75; line(Math.round(px) + 0.5, o.top ? Math.max(T, room[0]) : room[0], Math.round(px) + 0.5, B); g.setLineDash([3, 3]); line(L, Math.round(py) + 0.5, R, Math.round(py) + 0.5); g.setLineDash([]); g.globalAlpha = 1;
      if (!bars) { g.fillStyle = css("--bg"); g.beginPath(); g.arc(px, py, 6.5, 0, 7); g.fill(); g.fillStyle = ink; g.beginPath(); g.arc(px, py, 4.5, 0, 7); g.fill(); }
      if (pct && vs[at] != null) { g.fillStyle = css("--c2"); g.beginPath(); g.arc(px, y(uv(vs[at])), 4.5, 0, 7); g.fill(); }
      tag(says(u(val(at))), mid, inBox(u(val(at))), css("--text"), css("--bg"), scaleW - 2); tag(stamp(when(at)), px, B + f * 1.2, css("--text"), css("--bg"));
      if (news) tag(g.measureText(news[0]).width + 16 < W ? news[0] : news[1], px, Math.max(T, room[0]) + high / 2, css("--text"), css("--bg"));
    }
  }
  /** What happened at this point besides the price: an own trade, a split, a stop in trading. [the whole sentence, a short one] */
  const story = (i) => { const p = vs ? null : tops.find((q) => q.all.some((m) => m.i === i)); if (p) return p.all.length === 1 ? p.all[0].words : [(p.side === "BUY" ? "You bought " : "You sold ") + p.all.length + " times here, " + fmt.qty(p.all.reduce((s, m) => s + m.qty, 0), over.kind) + " in all", p.all.length + (p.side === "BUY" ? " buys" : " sells")]; const c = cuts.find((q) => q.i === i); return c ? c.words : null; };
  /** Finds the places of trades, splits and stops among the points, and the other line's price at each of them. */
  function place() {
    const n = count(), first = n ? when(0) : 0; marks = []; cuts = []; holes = new Map(); vs = null; if (!n) return;
    const daily1 = n > 1 && !step && when(n - 1) - when(0) > (n - 1) * DAY * 0.9, day0 = (t) => Date.parse(time.ymd(t));
    const spotOf = (t) => { if (step) { let i = 0; while (i < n - 1 && when(i + 1) <= t) i++; return i; } for (let i = 0; i < n; i++) if (daily1 || daily ? day0(when(i)) >= day0(t) : when(i) >= t) return i; return n - 1; };
    for (const m of over.trades || []) if (day0(m.t) >= day0(first)) marks.push({ ...m, i: spotOf(m.t) });
    for (const c of over.splits || []) if (c.t > first && c.t <= when(n - 1)) cuts.push({ ...c, i: spotOf(c.t) });
    if (n > 4 && !step) { const gaps = []; for (let i = 1; i < n; i++) gaps.push(when(i) - when(i - 1)); const mid = gaps.slice().sort((p, q) => p - q)[gaps.length >> 1]; gaps.forEach((d, k) => { if (d > Math.max(10 * DAY, 4 * mid)) { holes.set(k + 1, true); const w = "No trading from " + time.day(when(k)) + " to " + time.day(when(k + 1)); cuts.push({ i: k + 1, word: "No trading", words: [w, "No trading"] }); } }); }
    if (over.vs && data) { let j = -1; vs = data.t.map((t) => { while (j < over.vs.t.length - 1 && (daily1 || daily ? day0(over.vs.t[j + 1]) <= day0(t) : over.vs.t[j + 1] <= t)) j++; return j < 0 ? null : over.vs.p[j]; }); if (!vs.some((v) => v != null)) vs = null; }
  }
  const stamp = (t) => { const days = (when(count() - 1) - when(0)) / DAY; return days < 45 && !daily ? time.day(t) + ", " + time.clock(t) : time.dayYear(t); };
  function mark(i) { if (i === at) return; at = i; paint(1); if (o.onRead) o.onRead(i == null || !G ? null : { t: when(i), i, text: stamp(when(i)), v: val(i), bar: bars ? bars[i] : null, vs: both(i), news: story(i) }); if (i != null && G && o.onTick && (story(i) || special(i))) o.onTick(); }
  /** The highest and the lowest point on screen: there the phone gives a small tick, as at an own trade. */
  const special = (i) => { let hp = G.i0, lp = G.i0; for (let k = G.i0; k <= G.i1; k++) { if ((bars ? bars[k].h : val(k)) > (bars ? bars[hp].h : val(hp))) hp = k; if ((bars ? bars[k].l : val(k)) < (bars ? bars[lp].l : val(lp))) lp = k; } return i === hp || i === lp; };
  const tellTwo = () => { if (!two || !o.onMeasure) return; const [i, j] = two.a <= two.b ? [two.a, two.b] : [two.b, two.a], P = (k) => ({ t: when(k), v: val(k) }); o.onMeasure({ a: P(i), b: P(j), vs: vs && vs[i] != null && vs[j] != null ? vs[j] / vs[i] - 1 : null }); };
  /** Tells the page about the part on screen: how much it is zoomed, its first and last point, its highest and lowest. */
  const tell = () => { if (!count()) return; const [i0, i1] = seen(); let hi = i0, lo = i0; for (let i = i0; i <= i1; i++) { if ((bars ? bars[i].h : val(i)) > (bars ? bars[hi].h : val(hi))) hi = i; if ((bars ? bars[i].l : val(i)) < (bars ? bars[lo].l : val(lo))) lo = i; } if (o.onView) o.onView({ zoom: zoom(), base: from != null && zoom() < 1.01 ? from : bars ? bars[i0].o : val(i0), first: { v: bars ? bars[i0].o : val(i0), text: stamp(when(i0)) }, last: { v: val(i1), text: stamp(when(i1)), newest: i1 === count() - 1 }, points: count(), start: when(0), vs: both(i1), hi: { v: bars ? bars[hi].h : val(hi), text: stamp(when(hi)) }, lo: { v: bars ? bars[lo].l : val(lo), text: stamp(when(lo)) } }); };
  function clamp() { const s = Math.max(least(), Math.min(whole(), b - a)); if (a < 0) a = 0; if (a + s > whole()) a = whole() - s; if (step) a = Math.max(0, Math.min(a, count() - 1 - s * 0.3)); b = a + s; }
  const middle = () => (G ? (G.L + Math.min(G.R, G.x(G.i1))) / 2 : 0);      // the middle of what is drawn, not of the empty part of a day that is still running
  function zoomAt(px, factor) { if (!G || whole() <= 11) return; const s0 = b - a, s1 = Math.max(least(), Math.min(whole(), s0 / factor)), r = Math.max(0, Math.min(1, (px - G.L) / (G.R - G.L))), c = a + s0 * r; a = c - s1 * r; b = a + s1; clamp(); mark(null); paint(1); tell(); }
  const near = (px) => { const own = tops.length && !two && zoom() < 4 ? tops.find((p) => Math.abs(p.x - px) < 7) : null; if (own) return own.i; let best = G.i0, d = 1e9; for (let i = G.i0; i <= G.i1; i++) { const e = Math.abs(G.x(i) - px); if (e < d) { d = e; best = i; } } return best; };
  // where a finger is, in the chart's own left-to-right and top-to-bottom
  const spot = (e) => { const r = el.getBoundingClientRect(); return o.turned() ? { x: e.clientY - r.top, y: r.right - e.clientX } : { x: e.clientX - r.left, y: e.clientY - r.top }; };
  const pts = new Map(); let grab = null, lastTap = null;
  // Not zoomed, a finger reads the chart. Zoomed, it moves the chart; a tap or a finger held still reads it.
  const down = (e) => {
    if (!G) return; const p = spot(e); pts.set(e.pointerId, p); try { el.setPointerCapture(e.pointerId); } catch (x) { /* a made-up tap has no pointer to hold */ }
    if (grab) clearTimeout(grab.hold);
    if (pts.size === 2) { const [p1, p2] = [...pts.values()]; grab = { two: true, d: Math.max(20, Math.abs(p1.x - p2.x)), a, b, c: (p1.x + p2.x) / 2 }; mark(null); return; }
    if (two) { const end = Math.abs(G.x(two.a) - p.x) <= Math.abs(G.x(two.b) - p.x) ? "a" : "b"; two.now = end; grab = { x: p.x, a, b, end }; two[end] = near(p.x); paint(1); tellTwo(); return; }
    if (lastTap && e.timeStamp - lastTap.t < 300 && Math.abs(p.x - lastTap.x) < 20 && Math.abs(p.y - lastTap.y) < 20) { lastTap = null; grab = null; if (zoom() > 1.01) reset(); else { mark(null); zoomAt(p.x, 2.5); } return; }
    lastTap = { t: e.timeStamp, x: p.x, y: p.y };
    const g1 = grab = { x: p.x, a, b, moved: false, reads: zoom() < 1.01, was: at };
    if (g1.reads) mark(near(p.x)); else if (e.pointerType !== "mouse") g1.hold = setTimeout(() => { if (grab === g1 && !g1.moved) { g1.reads = g1.held = true; mark(near(p.x)); } }, 280);
  };
  const move = (e) => {
    if (!G) return; const p = spot(e);
    if (!pts.has(e.pointerId)) { if (e.pointerType === "mouse" && !two) mark(p.x < 0 || p.x > G.R + 10 || p.y > G.B ? null : near(p.x)); return; }
    pts.set(e.pointerId, p);
    if (grab && grab.two && pts.size === 2) { const [p1, p2] = [...pts.values()], d = Math.max(20, Math.abs(p1.x - p2.x)), s1 = Math.max(least(), Math.min(whole(), (grab.b - grab.a) / (d / grab.d))), r = Math.max(0, Math.min(1, (grab.c - G.L) / (G.R - G.L))), c = grab.a + (grab.b - grab.a) * r; a = c - s1 * r; b = a + s1; clamp(); paint(1); tell(); return; }
    if (!grab || grab.two) return;
    if (grab.end) { const i = near(p.x); if (i !== two[grab.end]) { two[grab.end] = i; paint(1); tellTwo(); } return; }
    if (grab.reads) { mark(near(p.x)); return; }
    const dx = p.x - grab.x; if (Math.abs(dx) > 4) { grab.moved = true; clearTimeout(grab.hold); } if (grab.moved) { const s = grab.b - grab.a; a = grab.a - (dx / (G.R - G.L)) * s; b = a + s; clamp(); mark(null); paint(1); tell(); }
  };
  const up = (e) => {
    const was = grab; if (was) clearTimeout(was.hold); pts.delete(e.pointerId);
    if (pts.size === 1 && was && was.two) { const p = [...pts.values()][0]; grab = two ? null : { x: p.x, a, b, moved: true }; return; }
    if (pts.size) return; grab = null; if (e.pointerType === "mouse" || !was || was.two || was.end) return;
    if (was.reads) mark(null); else if (!was.moved && e.type === "pointerup" && G) { const i = near(was.x); mark(was.was === i ? null : i); }       // zoomed: the tapped point stays until the next tap or move
  };
  const wheel = (e) => { e.preventDefault(); zoomAt(spot(e).x, Math.exp(-e.deltaY * 0.0018)); };
  const key = (e) => { const n = count(); if (!n) return; const s = { ArrowLeft: -1, ArrowRight: 1 }[e.key]; if (two && s) { e.preventDefault(); const k = two.now || "b"; two[k] = Math.max(G ? G.i0 : 0, Math.min(G ? G.i1 : n - 1, two[k] + s)); paint(1); tellTwo(); } else if (two && e.key === " ") { e.preventDefault(); two.now = two.now === "a" ? "b" : "a"; } else if (s) { e.preventDefault(); mark(Math.max(G ? G.i0 : 0, Math.min(G ? G.i1 : n - 1, (at == null ? (G ? G.i1 + 1 : n) : at) + s))); } else if (e.key === "+" || e.key === "=") zoomAt(middle(), 1.5); else if (e.key === "-") zoomAt(middle(), 1 / 1.5); else if (e.key === "0") reset(); else if (e.key === "Escape" && at != null) { e.stopPropagation(); mark(null); } };
  function reset() { a = 0; b = whole(); mark(null); paint(1); tell(); }
  el.addEventListener("pointerdown", down); el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
  el.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && !pts.size) mark(null); });
  el.addEventListener("wheel", wheel, { passive: false }); el.addEventListener("keydown", key); el.addEventListener("blur", () => mark(null));
  const look = () => { if (W) { makeRoom(); paint(shown); } };
  const themed = new MutationObserver(look); themed.observe(document.documentElement, { attributes: true, attributeFilter: ["data-theme"] });
  if (document.fonts && document.fonts.status !== "loaded") document.fonts.ready.then(() => { if (!gone) look(); });      // the first drawing can come before the letters are loaded
  const stop = () => { if (halt) halt(); halt = null; };
  const play = (still) => { stop(); if (!size()) return; makeRoom(); if (still) paint(1); else halt = animate(600, (k) => paint(ease(k))); };
  const ro = new ResizeObserver(() => { if (gone) return; const w = W, h = H; if (size() && (w !== W || h !== H)) { stop(); makeRoom(); paint(1); } });
  ro.observe(el);
  /** Two lines a quarter in from each end of what is on screen, or on the days they stood on before. */
  const setTwo = (days) => { const [i0, i1] = seen(), n = i1 - i0; if (count() < 2) { two = null; return; } two = { a: i0 + Math.round(n * 0.25), b: i0 + Math.round(n * 0.75), now: "b" }; if (days) { const at1 = (t) => { let k = 0; while (k < count() - 1 && when(k + 1) <= t) k++; return k; }, i = at1(days[0]), j = at1(days[1]); if (i !== j && days[0] >= when(0) - DAY) { two.a = i; two.b = j; } } if (two.a === two.b) { two.a = i0; two.b = i1; } };
  return {
    set(more) { const days = two ? [Math.min(two.a, two.b), Math.max(two.a, two.b)].map(when) : null; if (more.bars) { bars = more.bars; data = null; } else if (more.data) { data = more.data; bars = null; } at = null; if (o.onRead) o.onRead(null); daily = !!more.daily; from = more.from != null ? more.from : null; step = 0; last = Math.max(1, count() - 1);
      if (more.name === "1D" && count() > 2) { step = when(1) - when(0); last = Math.max(last, Math.round((time.at(time.ymd(when(0)), "15:30") - when(0)) / step)); } a = 0; b = whole(); if (more.win) { a = more.win[0] * (count() - 1); b = more.win[1] * (count() - 1); clamp(); } if (more.over) over = more.over; place(); if (days) setTwo(days); tell(); play(more.still); tellTwo();
      const n = count(); if (n) el.setAttribute("aria-label", (o.label || "Chart") + (more.name ? ", " + more.name : "") + ". From " + fmt.price(bars ? bars[0].o : data.p[0]) + " to " + fmt.price(val(n - 1)) + ". Arrow keys read a price, + and - zoom."); },
    /** A new last price: the line moves, the zoom and the finger's point stay. */
    touch(more) { if (more.bars && bars) bars = more.bars; else if (more.data && data) data = more.data; if (more.over) over = more.over; place(); if (W) paint(1); tell(); tellTwo(); },
    /** Lays things over the line, or takes them away. Zoom and finger stay. */
    more(x) { over = x; place(); if (W) { makeRoom(); paint(1); } tell(); tellTwo(); },
    measure(onoff) { mark(null); if (onoff) setTwo(); else two = null; if (W) { makeRoom(); paint(1); } tellTwo(); return !!two; },
    /** The words on the chart take another height. */
    fit() { if (W) { makeRoom(); paint(shown); } },
    reset,
    /** The part on screen, from 0 to 1 of the points drawn. */
    part() { const n = Math.max(1, count() - 1); return zoom() > 1.01 ? [a / n, b / n] : null; },
    destroy() { gone = true; stop(); if (grab) clearTimeout(grab.hold); ro.disconnect(); themed.disconnect(); el.innerHTML = ""; },
  };
}
