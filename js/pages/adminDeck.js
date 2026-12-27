// Admin console, December 2026 shell: the Deck (home), Machines & money,
// Replay, and the ticker that runs under every tab.
//
// Data, all read-only:
//   /api/admin-signup-stats?cached=1  saved signup snapshot (windows, daily, hourly, usage, latest)
//   /api/ai?op=admin-llm-usage        AI calls and spend
//   /api/ai?op=admin-web-analytics    visitors, from Vercel Analytics
//   /api/ai?op=admin-machines         database, scheduled jobs, price cache, Vercel, GitHub
//   /api/ai?op=admin-ops-issues       open issues
//   /api/ai?op=admin-replay           one day in quarter-hours
// Nothing here redraws a whole view on a tick: live events patch the number,
// the bar and the list row they belong to.

import { openLayer } from "../layers.js";

const DAY = 86400000;
const WD = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
const BILLS_KEY = "ss.adminBills.v1";

const int = (n) => Math.round(Number(n) || 0).toLocaleString("en-IN");
const rs = (n) => "₹" + (Number(n) || 0).toLocaleString("en-IN", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const paise = (p) => rs((Number(p) || 0) / 100);
const esc = (s) => String(s ?? "").replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]);
const sum = (a) => a.reduce((x, y) => x + (Number(y) || 0), 0);
const pad = (n) => String(n).padStart(2, "0");
const reduced = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const istParts = (t) => { const d = new Date(new Date(t).getTime() + 19800000); return { h: d.getUTCHours(), m: d.getUTCMinutes(), s: d.getUTCSeconds(), d }; };
const hm = (t) => { const p = istParts(t); return pad(p.h) + ":" + pad(p.m); };
const hms = (t) => { const p = istParts(t); return pad(p.h) + ":" + pad(p.m) + ":" + pad(p.s); };
const dayLabel = (ms) => { const d = new Date(ms); return WD[d.getUTCDay()] + " " + d.getUTCDate() + " " + MON[d.getUTCMonth()]; };
const pct = (cur, prev) => (prev > 0 ? (cur - prev) / prev * 100 : null);
const pctHtml = (cur, prev) => { const p = pct(cur, prev); return p == null ? "" : ` <small class="${p >= 0 ? "adm-up" : "adm-down"}">${p >= 0 ? "+" : ""}${p.toFixed(1)}%</small>`; };
const row = (a, b, cls = "") => `<div class="adm-row"><span>${a}</span><span class="${cls}">${b}</span></div>`;
const qty = (q) => String(Number(q) || 0);

/** Roll the digits that changed. Text of a different length is set plainly. */
export function odo(el, str) {
  if (!el) return;
  str = String(str);
  const old = el.dataset.v || "";
  if (old === str) return;
  el.dataset.v = str;
  if (!old || old.length !== str.length || reduced()) { el.textContent = str; return; }
  el.innerHTML = [...str].map((ch, i) => (ch === old[i] || !/\d/.test(ch) ? esc(ch) : `<span class="adm-roll"><i>${old[i]}</i><i>${ch}</i></span>`)).join("");
}

function spark(values, colour) {
  const v = values.length ? values : [0], max = Math.max(...v, 1), min = Math.min(...v), w = 64, h = 22;
  const pts = v.map((y, i) => `${(i / Math.max(1, v.length - 1) * w).toFixed(1)},${(h - 1 - (y - min) / Math.max(1, max - min) * (h - 2)).toFixed(1)}`).join(" ");
  return `<svg class="adm-spark ${colour}" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><polyline points="${pts}" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/></svg>`;
}

// ---------------------------------------------------------------------------
// Ticker
// ---------------------------------------------------------------------------
const tape = { el: null, track: null, x: 0, hold: false, last: 0, seen: new Set() };

export function tickerMount(el) {
  tape.el = el; tape.track = el.firstElementChild; tape.x = 0; tape.seen = new Set(); tape.last = performance.now();
  el.addEventListener("pointerenter", () => { tape.hold = true; });
  el.addEventListener("pointerleave", () => { tape.hold = false; });
  if (reduced()) return;
  const walk = (t) => {
    if (!el.isConnected) return;
    const dt = Math.min(64, t - tape.last); tape.last = t;
    if (!tape.hold && !document.hidden) {
      tape.x -= dt * 0.045;
      const f = tape.track.firstElementChild;
      // The first item leaves only while more wait behind it, so a quiet hour still shows the last events.
      if (f && -tape.x > f.offsetWidth && tape.track.scrollWidth + tape.x > el.clientWidth) { tape.x += f.offsetWidth; f.remove(); }
      if (tape.track.scrollWidth + tape.x < el.clientWidth * 0.4) tape.x = Math.min(0, el.clientWidth * 0.4 - tape.track.scrollWidth);
      tape.track.style.transform = `translateX(${tape.x.toFixed(1)}px)`;
    }
    requestAnimationFrame(walk);
  };
  requestAnimationFrame(walk);
}

function eventText(ev, who) {
  const p = ev.payload || ev.row || {};
  const u = who && who(ev.userId || p.user_id || p.id);
  const at = u ? "@" + u : "";
  if (ev.kind === "trade") return { cls: p.side === "BUY" ? "adm-up" : "adm-down", text: `${at || "Someone"} ${p.side === "BUY" ? "bought" : "sold"} ${qty(p.qty)} ${p.symbol}`, sub: "at " + paise(p.price_paise) };
  if (ev.kind === "signup") return { cls: "", text: `@${p.username || "someone"} signed up`, sub: p.display_name || "" };
  if (ev.kind === "coach") return { cls: "", text: `${at || "Someone"} ${p.event_type === "user" ? "asked the coach" : "got a coach reply"}`, sub: p.trigger_symbol || p.surface || "" };
  if (ev.kind === "order") return { cls: "", text: `${at || "Someone"}: ${String(p.order_type || "limit").toLowerCase()} order ${String(p.status || "").toLowerCase()}`, sub: `${p.side || ""} ${qty(p.qty)} ${p.symbol || ""}` };
  if (ev.kind === "admin") return { cls: "adm-amb", text: `Admin: ${p.action || "change"}`, sub: p.reason || "" };
  return { cls: "", text: ev.kind, sub: "" };
}

// The ops watcher's own test account trades every few minutes. It is not a student.
const isRobot = (ev, who) => /^ops_robot/i.test((who && who(ev.userId || ev.payload?.user_id)) || ev.payload?.username || "");

export function tickerPush(events, who) {
  if (!tape.track || !tape.el?.isConnected) return;
  for (const ev of events) {
    if (isRobot(ev, who)) continue;
    const key = ev.kind + ":" + ((ev.payload || {}).id || "") + ":" + (ev.ts || "");
    if (tape.seen.has(key)) continue;
    tape.seen.add(key);
    const t = eventText(ev, who);
    const last = tape.track.lastElementChild;
    if (last && last.dataset.line === t.text) {
      const n = (+last.dataset.n || 1) + 1;
      last.dataset.n = n;
      last.querySelector("em").textContent = n + " times";
      if (ev.ts) last.querySelector("time").textContent = hms(ev.ts);
      continue;
    }
    tape.track.insertAdjacentHTML("beforeend", `<span class="adm-ev" data-line="${esc(t.text)}"><time>${ev.ts ? hms(ev.ts) : ""}</time><span class="${t.cls}">${esc(t.text)}</span><em>${esc(t.sub)}</em></span>`);
  }
  while (tape.track.children.length > 60) { tape.x += tape.track.firstElementChild.offsetWidth; tape.track.firstElementChild.remove(); }
}

// ---------------------------------------------------------------------------
// Deck
// ---------------------------------------------------------------------------
const D = { host: null, ctx: null, data: null, err: null, loading: false, at: 0, cur: 0, range: "m", hover: -1, metrics: [], snapAt: 0, extra: { su: 0, co: 0 }, timer: 0 };
// The signup summary is a snapshot rebuilt every 10 minutes. Signups and coach
// messages that the live feed saw after it was built are counted here and
// added on top, so the Deck moves with the site without asking the database.
const countLive = (e) => !isRobot(e, D.ctx.who) && Date.parse(e.ts) > D.snapAt && (e.kind === "signup" || e.kind === "coach");
const SPAN = { h: "the last 24 hours", d: "the last 7 days", m: "the last 30 days" };

const settle = (p) => p.then((v) => v, (e) => ({ __err: e?.message || String(e) }));
const good = (x) => (x && !x.__err && !x.error ? x : null);

async function loadDeck() {
  if (D.loading) return;
  D.loading = true;
  const g = D.ctx.adminGet;
  const [stats, llm, web, mach, issues] = await Promise.all([
    settle(g("/api/admin-signup-stats?cached=1")), settle(g("/api/ai?op=admin-llm-usage&days=30")),
    settle(g("/api/ai?op=admin-web-analytics")), settle(g("/api/ai?op=admin-machines")), settle(g("/api/ai?op=admin-ops-issues")),
  ]);
  D.loading = false;
  if (!good(stats)) { D.err = stats?.__err || stats?.error || "The signup summary did not load"; if (!D.data) paintDeck(); return; }
  D.err = null;
  D.data = { stats, llm: good(llm), web: web && web.ok ? web : null, mach: good(mach), issues: good(issues) };
  D.at = Date.now();
  D.snapAt = Date.parse(stats.computedAt || "") || Date.now();
  D.extra = { su: 0, co: 0 };
  for (const e of D.ctx.events()) if (countLive(e)) D.extra[e.kind === "signup" ? "su" : "co"] += 1;
  buildMetrics();
  if (D.host?.querySelector(".adm-deck")) softPaint(); else paintDeck();
}

/** The last n values of an array that starts on a known day, with a label for each. */
function tailDays(arr, startDay, n) {
  const a = arr || [], from = Math.max(0, a.length - n), t0 = Date.parse(startDay + "T00:00:00Z");
  return { v: a.slice(from).map(Number), l: a.slice(from).map((_, i) => dayLabel(t0 + (from + i) * DAY)) };
}
const hourLabel = (ms) => { const h = new Date(ms).getUTCHours(); return pad(h) + ":00 to " + pad((h + 1) % 24) + ":00"; };

function buildMetrics() {
  const { stats: s, llm, web } = D.data;
  const cal = s.calendar || {}, act = s.activity || {};
  const su = { m: tailDays(s.daily?.n, s.daily?.start, 30), d: tailDays(s.daily?.n, s.daily?.start, 7) };
  const hn = s.hourly?.n || [], h0 = Date.parse((s.hourly?.start || "1970-01-01T00:00") + ":00Z"), hf = Math.max(0, hn.length - 24);
  su.h = { v: hn.slice(hf).map(Number), l: hn.slice(hf).map((_, i) => hourLabel(h0 + (hf + i) * 3600000)) };
  const days = (key) => ({ m: tailDays(act[key], act.start, 30), d: tailDays(act[key], act.start, 7) });
  const wd = (web?.daily || []).map((r) => ({ t: Date.parse(r[0]) + 19800000, v: r[1] }));
  const wh = (web?.hourly || []).map((r) => ({ t: Date.parse(r[0]) + 19800000, v: r[1] }));
  const cut = (rows, n, lab) => ({ v: rows.slice(-n).map((r) => r.v), l: rows.slice(-n).map((r) => lab(r.t)) });
  const vis = { m: cut(wd, 30, dayLabel), d: cut(wd, 7, dayLabel), h: cut(wh, 24, hourLabel) };
  const ad = (llm?.by_day || []).map((r) => ({ t: Date.parse(r.day + "T00:00:00Z"), v: Number(r.inr) || 0 }));
  const ai = { m: cut(ad, 30, dayLabel), d: cut(ad, 7, dayLabel) };
  const last = (x) => (x.v.length ? x.v[x.v.length - 1] : 0), before = (x) => (x.v.length > 1 ? x.v[x.v.length - 2] : 0);
  const tr = days("traders"), co = days("coach");
  const avg7 = vis.m.v.length > 1 ? sum(vis.m.v.slice(-8, -1)) / Math.min(7, vis.m.v.length - 1) : 0;
  D.metrics = [
    { name: "Students", value: () => int((s.totals?.total || 0) + D.extra.su), sub: `+${int((cal.today || 0) + D.extra.su)} today, ${int(cal.yesterdaySameTime)} by now yesterday`, tone: (cal.today || 0) + D.extra.su >= (cal.yesterdaySameTime || 0) ? "adm-up" : "adm-down", agg: "sum", verb: "joined", f: int, colour: "up", s: su },
    { name: "Visitors", value: () => (web ? int(last(vis.m)) : "no data"), sub: web ? `${int(avg7)} a day, last 7` : "Vercel Analytics did not answer", tone: "adm-muted", agg: "avg", verb: "visitors", f: int, colour: "up", s: vis },
    { name: "Traded", value: () => int(last(tr.m)), sub: `${int(before(tr.m))} the day before`, tone: last(tr.m) >= before(tr.m) ? "adm-up" : "adm-down", agg: "avg", verb: "students traded", f: int, colour: "up", s: tr },
    { name: "Coach messages", value: () => int(last(co.m)), sub: `${int(before(co.m))} the day before`, tone: last(co.m) >= before(co.m) ? "adm-up" : "adm-down", agg: "sum", verb: "coach messages", f: int, colour: "up", s: co },
    { name: "AI spend", value: () => (llm ? rs(last(ai.m)) : "no data"), sub: llm ? `${rs(sum(ai.m.v) / Math.max(1, ai.m.v.length))} a day, last 30` : "AI usage did not load", tone: "adm-muted", agg: "sum", verb: "spent on AI", f: rs, colour: "amb", s: ai },
  ];
  const add = (m, n, ranges) => { for (const r of ranges) { const v = D.metrics[m].s[r]?.v; if (v?.length) v[v.length - 1] += n; } };
  add(0, D.extra.su, ["h", "d", "m"]);
  add(3, D.extra.co, ["d", "m"]);
  if (!D.metrics[D.cur].s[D.range]) D.range = "m";
}

/** What needs a look, built only from what the calls returned. */
function needs() {
  const { mach, issues, llm } = D.data, out = [];
  const open = (issues?.issues || []).filter((i) => i.status === "needs_owner" || i.status === "regressed");
  if (open.length) out.push(["down", `${int(open.length)} ${open.length === 1 ? "issue is" : "issues are"} waiting on you`, open.slice(0, 2).map((i) => i.title).join("; "), "issues"]);
  const wf = (mach?.github?.workflows || []).filter((w) => w.failed);
  if (wf.length) out.push(["down", `${int(wf.length)} GitHub ${wf.length === 1 ? "job" : "jobs"} failed`, wf.map((w) => w.name).join(", ") + ", in the last 30 runs", "repo"]);
  const db = mach?.db && !mach.db.error ? mach.db : null;
  if (db?.cron?.failed_24h) out.push(["down", `${int(db.cron.failed_24h)} scheduled database jobs failed`, "in the last 24 hours", "machines"]);
  if (mach?.vercel?.failed) out.push(["down", `${int(mach.vercel.failed)} of the last ${int(mach.vercel.recent)} deploys failed`, "on Vercel", "deploy"]);
  if (db && db.conns / db.max_conns > 0.8) out.push(["amb", `Database connections: ${int(db.conns)} of ${int(db.max_conns)}`, "more than 80% in use", "machines"]);
  for (const [model, calls] of db?.unpriced || []) out.push(["amb", `${model} has no price set`, `${int(calls)} calls in 30 days count as ₹0.00 in AI spend`, "aicost"]);
  const t = llm?.totals;
  if (t && t.calls && (t.calls - t.ok_calls) / t.calls > 0.02) out.push(["amb", `${int(t.calls - t.ok_calls)} AI calls failed in 30 days`, `of ${int(t.calls)}`, "aicost"]);
  return out;
}

/** The Deck's markup, from D.data and the live counts. */
function deckHtml() {
  const { stats: s, llm, mach } = D.data, w = s.windows || {}, tot = s.totals || {}, t = llm?.totals;
  const db = mach?.db && !mach.db.error ? mach.db : null, gh = mach?.github?.workflows, need = needs();
  const win = (k, label) => { const n = (w[k]?.[0] || 0) + D.extra.su; return row(label, `${int(n)}${pctHtml(n, w[k]?.[1])}`); };
  const fun = [["Confirmed email", tot.confirmed], ["Finished setup", tot.onboarded], ["Used the coach", tot.coached], ["Made a trade", tot.traded], ["Came back another day", tot.returned]];
  const ghRuns = gh ? sum(gh.map((x) => x.runs)) : 0, ghFail = gh ? sum(gh.map((x) => x.failed)) : 0;
  return `<div class="adm-deck">
    <div class="adm-tiles" id="adm-tiles">${D.metrics.map((m, i) => `<button class="adm-tile" data-i="${i}"><span class="adm-tile-n">${m.name}</span><kbd>${i + 1}</kbd><span class="adm-tile-v" id="adm-tv${i}"></span><span class="adm-tile-d ${m.tone}">${esc(m.sub)}</span>${spark(m.s.m.v.slice(-14), m.colour === "amb" ? "adm-amb" : m.tone === "adm-down" ? "adm-down" : "adm-up")}</button>`).join("")}</div>
    <div class="adm-mid">
      <div class="adm-stage">
        <div class="adm-read"><div><div class="adm-big" id="adm-big"></div><div class="adm-cap" id="adm-cap"></div></div><div class="adm-ranges" id="adm-ranges"><button data-r="h">24 hours</button><button data-r="d">7 days</button><button data-r="m">30 days</button></div></div>
        <div class="adm-bars" id="adm-bars"></div><div class="adm-axis" id="adm-axis"></div>
      </div>
      <div class="adm-quad">
        <div><h2>Signups <button data-open="signups">Open</button></h2>${win("1h", "Last 60 minutes")}${win("6h", "Last 6 hours")}${win("24h", "Last 24 hours")}${win("7d", "Last 7 days")}</div>
        <div><h2>From signup to using the app <button data-open="funnel">Open</button></h2>${fun.map(([n, v]) => { const p = tot.total ? v / tot.total * 100 : 0; return `<div class="adm-fun"><span>${n}</span><b>${p.toFixed(1)}%</b><i><u data-w="${p.toFixed(1)}"></u></i></div>`; }).join("")}</div>
        <div><h2>Coach and AI <button data-open="aicost">Open</button></h2>${t ? row("AI spend today", `<span id="adm-ai-today">${rs(D.metrics[4].s.m.v.at(-1))}</span>`) + row("AI spend, 30 days", rs(t.inr)) + row("Answers served from cache", (t.calls + t.cache_hits ? t.cache_hits / (t.calls + t.cache_hits) * 100 : 0).toFixed(0) + "%") + row("Failed AI calls, 30 days", `${int(t.calls - t.ok_calls)} of ${int(t.calls)}`) : `<p class="adm-muted">AI usage did not load.</p>`}</div>
        <div><h2>Machines <button data-open="machines">Open</button></h2>${mach ? row("Vercel", mach.vercel?.live ? `Live, ${esc(mach.vercel.live.sha)}` : "no answer", mach.vercel?.live ? "adm-up" : "adm-amb") + (db ? row("Database connections", `${int(db.conns)} of ${int(db.max_conns)}`) + row("Scheduled jobs, 24 h", `${int(db.cron.failed_24h)} failed of ${int(db.cron.runs_24h)}`, db.cron.failed_24h ? "adm-down" : "adm-up") : row("Database", "no answer", "adm-amb")) + row("GitHub runs", gh ? `${int(ghFail)} failed of ${int(ghRuns)}` : "no answer", gh && !ghFail ? "adm-up" : "adm-amb") + (db ? row("Prices refreshed in 2 days", `${int(db.quotes.total - db.quotes.stale)} of ${int(db.quotes.total)}`) : "") : `<p class="adm-muted">Machine status did not load.</p>`}</div>
      </div>
    </div>
    <div class="adm-low">
      <div><h2>Latest signups <button data-open="signups">All</button></h2><div class="adm-g adm-g-su" id="adm-lsu">${(s.recent || []).slice(0, 12).map((r) => suRow(r)).join("")}</div></div>
      <div><h2>Trades, live <button data-open="activity">All</button></h2><div class="adm-g adm-g-tr" id="adm-ltr">${tradesHtml()}</div></div>
      <div><h2>Needs you <span>${need.length || ""}</span></h2><div id="adm-need">${need.map((n) => `<button class="adm-need" data-open="${n[3]}"><i class="adm-bg-${n[0]}"></i><span>${esc(n[1])}<small>${esc(n[2])}</small></span></button>`).join("") || `<p class="adm-muted">Nothing needs you right now.</p>`}</div></div>
    </div></div>`;
}

function paintDeck() {
  const host = D.host;
  if (!host?.isConnected) return;
  if (!D.data) {
    host.innerHTML = D.err
      ? `<div class="adm-empty"><p>${esc(D.err)}</p><button class="btn btn-ghost btn-sm" id="adm-deck-retry">Try again</button></div>`
      : `<div class="adm-empty"><p class="adm-muted">Loading the deck</p></div>`;
    host.querySelector("#adm-deck-retry")?.addEventListener("click", () => { D.err = null; paintDeck(); loadDeck(); });
    return;
  }
  host.innerHTML = deckHtml();
  host.querySelectorAll("u[data-w]").forEach((u) => { u.style.width = u.dataset.w + "%"; });
  D.metrics.forEach((m, i) => odo(host.querySelector("#adm-tv" + i), m.value()));
  const tiles = host.querySelector("#adm-tiles"), bars = host.querySelector("#adm-bars");
  tiles.addEventListener("click", (e) => { const b = e.target.closest(".adm-tile"); if (b) selectMetric(+b.dataset.i); });
  host.querySelector("#adm-ranges").addEventListener("click", (e) => { const b = e.target.closest("button"); if (!b || b.disabled) return; D.range = b.dataset.r; D.hover = -1; drawBars(true); });
  bars.addEventListener("pointermove", (e) => { const r = bars.getBoundingClientRect(), n = bars.children.length; setHover(Math.max(0, Math.min(n - 1, Math.floor((e.clientX - r.left) / r.width * n)))); });
  bars.addEventListener("pointerleave", () => setHover(-1));
  host.querySelector(".adm-deck").addEventListener("click", (e) => { const b = e.target.closest("[data-open]"); if (b) D.ctx.open(b.dataset.open); });
  selectMetric(D.cur, true);
}

const suRow = (r, c = "") => `<span class="adm-dim ${c}">${hm(r.ts)}</span><span class="${c}">@${esc(r.username || "")}</span><span class="adm-muted ${c}">${esc(r.school || r.city || "")}</span><span class="adm-muted ${c}">${r.provider === "google" ? "Google" : "Email"}</span>`;
function trRow(e, c = "") {
  const p = e.payload || {}, u = D.ctx.who(e.userId || p.user_id);
  return `<span class="adm-dim ${c}">${hms(e.ts)}</span><span class="${p.side === "BUY" ? "adm-up" : "adm-down"} ${c}">${esc(p.side)}</span><span class="${c}">${esc(p.symbol)}</span><span class="${c}">${qty(p.qty)}</span><span class="${c}">${paise(p.price_paise)}</span><span class="adm-muted ${c}">${u ? "@" + esc(u) : ""}</span>`;
}

const tradesHtml = () => D.ctx.events().filter((e) => e.kind === "trade" && !isRobot(e, D.ctx.who)).slice(-12).reverse().map((e) => trRow(e)).join("") || `<span class="adm-muted adm-g-none">No trades in the feed yet.</span>`;
/** The first batch of the feed arrived after the Deck was drawn: fill the trades list once. */
export function deckTrades() {
  const g = D.host?.isConnected ? D.host.querySelector("#adm-ltr") : null;
  if (g) g.innerHTML = tradesHtml();
}

function selectMetric(i, first) {
  D.cur = i; D.hover = -1;
  const m = D.metrics[i];
  if (!m.s[D.range]) D.range = "m";
  D.host.querySelectorAll(".adm-tile").forEach((t, n) => t.classList.toggle("on", n === i));
  D.host.querySelectorAll("#adm-ranges button").forEach((b) => { b.disabled = !m.s[b.dataset.r]; b.title = b.disabled ? "No hourly figures for this number" : ""; });
  drawBars(!!first);
}
function drawBars(rebuild) {
  const m = D.metrics[D.cur], ser = m.s[D.range], v = ser.v, max = Math.max(...v, 1), bars = D.host.querySelector("#adm-bars");
  bars.className = "adm-bars adm-c-" + m.colour;
  D.host.querySelectorAll("#adm-ranges button").forEach((b) => b.classList.toggle("on", b.dataset.r === D.range));
  if (rebuild || bars.children.length !== v.length) { bars.innerHTML = v.map((_, i) => `<i class="${i === v.length - 1 ? "part" : ""}"></i>`).join(""); void bars.offsetWidth; }
  [...bars.children].forEach((b, i) => { b.style.height = (v[i] / max * 100).toFixed(2) + "%"; });
  const L = ser.l, last = L.length - 1;
  D.host.querySelector("#adm-axis").innerHTML = last < 0 ? "" : [0, Math.round(last / 2), last].map((i) => `<span>${D.range === "h" ? L[i].slice(0, 5) : L[i]}</span>`).join("");
  readout();
}
function readout() {
  const m = D.metrics[D.cur], ser = m.s[D.range], v = ser.v, big = D.host.querySelector("#adm-big"), cap = D.host.querySelector("#adm-cap");
  if (!v.length) { big.textContent = "no data"; cap.textContent = ""; return; }
  if (D.hover >= 0) { odo(big, m.f(v[D.hover])); cap.textContent = `${m.verb}, ${ser.l[D.hover]}${D.hover === v.length - 1 ? " (so far)" : ""}`; return; }
  if (m.agg === "sum") { odo(big, m.f(sum(v))); cap.textContent = `${m.verb} in ${SPAN[D.range]}`; }
  else { odo(big, m.f(sum(v) / v.length)); cap.textContent = `${m.verb} ${D.range === "h" ? "an hour" : "a day"} on average, ${SPAN[D.range]}`; }
}
function setHover(i) {
  if (i === D.hover) return;
  D.hover = i;
  const bars = D.host.querySelector("#adm-bars");
  bars.classList.toggle("hov", i >= 0);
  [...bars.children].forEach((b, n) => b.classList.toggle("h", n === i));
  readout();
}

/** Live events from the tail: patch the one number, bar and row each touches. */
export function deckOnEvents(events) {
  if (!D.host?.isConnected || !D.data || !D.host.querySelector(".adm-deck")) return;
  const push = (id, html, per, keep) => { const g = D.host.querySelector(id); if (!g) return; g.querySelector(".adm-g-none")?.remove(); g.insertAdjacentHTML("afterbegin", html); while (g.children.length > keep * per) g.lastElementChild.remove(); };
  let counted = false;
  for (const e of events) {
    const p = e.payload || {};
    if (isRobot(e, D.ctx.who)) continue;
    if (countLive(e)) { D.extra[e.kind === "signup" ? "su" : "co"] += 1; counted = true; }
    if (e.kind === "signup") push("#adm-lsu", suRow({ ts: e.ts, username: p.username, school: "", provider: "" }, "new"), 4, 12);
    else if (e.kind === "trade") push("#adm-ltr", trRow(e, "new"), 6, 12);
  }
  if (counted) { buildMetrics(); softPaint(); }
}

/** Bring the painted Deck up to date without redrawing it: each part is
 *  replaced only when its markup changed, numbers roll, bars resize. */
function softPaint() {
  const host = D.host, cur = host?.querySelector(".adm-deck");
  if (!cur) return paintDeck();
  const next = document.createElement("div");
  next.innerHTML = deckHtml();
  next.querySelectorAll("u[data-w]").forEach((u) => { u.style.width = u.dataset.w + "%"; });
  const swap = (a, b) => { if (a && b && a.outerHTML !== b.outerHTML) a.replaceWith(b); };
  const oldTiles = cur.querySelectorAll(".adm-tile"), newTiles = next.querySelectorAll(".adm-tile");
  oldTiles.forEach((t, i) => {
    const n = newTiles[i];
    if (!n) return;
    [...t.children].forEach((c, k) => { if (!c.id?.startsWith("adm-tv")) swap(c, n.children[k]); });
    odo(t.querySelector("#adm-tv" + i), D.metrics[i].value());
  });
  const oldQ = cur.querySelectorAll(".adm-quad > div"), newQ = next.querySelectorAll(".adm-quad > div");
  oldQ.forEach((q, i) => { if (newQ[i] && q.innerHTML !== newQ[i].innerHTML) q.innerHTML = newQ[i].innerHTML; });
  const needOld = cur.querySelector(".adm-low > div:last-child"), needNew = next.querySelector(".adm-low > div:last-child");
  if (needOld && needNew && needOld.innerHTML !== needNew.innerHTML) needOld.innerHTML = needNew.innerHTML;
  // Latest signups: the snapshot's list, unless live rows were added since.
  const lsu = cur.querySelector("#adm-lsu");
  if (lsu && !lsu.querySelector(".new")) { const n = next.querySelector("#adm-lsu"); if (n && lsu.innerHTML !== n.innerHTML) lsu.innerHTML = n.innerHTML; }
  drawBars(false);
}

export function renderDeckTab(host, ctx) {
  D.host = host; D.ctx = ctx;
  paintDeck();
  if (!D.data || Date.now() - D.at > 2 * 60000) loadDeck();
  if (!D.timer) D.timer = setInterval(() => {
    if (document.hidden || !D.host?.isConnected || !D.host.offsetParent || Date.now() - D.at < 110000) return;
    loadDeck();
  }, 30000);
}
export function deckKey(e) {
  if (!D.host?.isConnected || !D.host.offsetParent || !D.data) return false;
  if (e.key >= "1" && e.key <= "5") { selectMetric(+e.key - 1); return true; }
  if (e.key === "ArrowRight") { selectMetric((D.cur + 1) % 5); return true; }
  if (e.key === "ArrowLeft") { selectMetric((D.cur + 4) % 5); return true; }
  return false;
}
export function deckRefresh() { D.at = 0; return loadDeck(); }

// ---------------------------------------------------------------------------
// Machines & money
// ---------------------------------------------------------------------------
const M = { host: null, ctx: null, data: null, loading: false };
const bills = () => { try { return JSON.parse(localStorage.getItem(BILLS_KEY) || "{}") || {}; } catch { return {}; } };
const mb = (b) => int(b / 1048576) + " MB";

async function loadMachines() {
  if (M.loading) return;
  M.loading = true;
  const g = M.ctx.adminGet;
  const [mach, llm, web] = await Promise.all([settle(g("/api/ai?op=admin-machines")), settle(g("/api/ai?op=admin-llm-usage&days=30")), settle(g("/api/ai?op=admin-web-analytics"))]);
  M.loading = false;
  M.data = { mach: good(mach), llm: good(llm), web: web && web.ok ? web : null, err: mach?.__err || mach?.error || null };
  paintMachines();
}

function paintMachines() {
  const host = M.host;
  if (!host?.isConnected) return;
  if (!M.data) { host.innerHTML = `<div class="adm-empty"><p class="adm-muted">Asking each service</p></div>`; return; }
  const { mach, llm, web } = M.data, db = mach?.db && !mach.db.error ? mach.db : null, ver = mach?.vercel && !mach.vercel.error ? mach.vercel : null;
  const gh = mach?.github?.workflows || null, t = llm?.totals, set = bills(), students = M.ctx.students();
  const em = mach?.email && !mach.email.error ? mach.email : null;
  const models = llm?.by_model || [];
  const cost = (pred) => sum(models.filter(pred).map((m) => m.inr || 0)), calls = (pred) => sum(models.filter(pred).map((m) => m.calls || 0));
  const isGem = (m) => /gemini/i.test(m.model || ""), gemUnpriced = models.some((m) => isGem(m) && !m.priced);
  const ghRuns = gh ? sum(gh.map((x) => x.runs)) : 0, ghFail = gh ? sum(gh.map((x) => x.failed)) : 0;
  const eod = (gh || []).filter((x) => /eod|mf-nav/.test(x.name));
  const visitors = web?.daily?.length ? web.daily[web.daily.length - 1][1] : null;
  // [id, name, what it does, right now, [percent or null, used text], cost in rupees or null, state]
  // state: ok | warn | feed (works, but its bill has no feed) | none (nothing connected)
  const SV = [
    ["ai", "Messages API", "the coach, digests, news notes", t ? `${int(calls((m) => !isGem(m)))} calls, ${(t.calls + t.cache_hits ? t.cache_hits / (t.calls + t.cache_hits) * 100 : 0).toFixed(0)}% answered from cache` : "no answer", [null, t ? `${int(t.calls - t.ok_calls)} calls failed (${(t.calls ? (t.calls - t.ok_calls) / t.calls * 100 : 0).toFixed(1)}%)` : ""], t ? cost((m) => !isGem(m)) : null, t ? "ok" : "warn"],
    ["gemini", "Gemini", "fallback when the main model fails", t ? `${int(calls(isGem))} calls in 30 days` : "no answer", [null, gemUnpriced ? "no price set, so it counts as ₹0.00" : ""], t ? cost(isGem) : null, gemUnpriced ? "warn" : "ok"],
    ["supabase", "Supabase", "database, logins, scheduled jobs", db ? `${int(db.conns)} of ${int(db.max_conns)} connections in use` : "no answer", [db ? db.conns / db.max_conns * 100 : null, db ? `${mb(db.db_bytes)} database` : ""], null, db ? "feed" : "warn"],
    ["vercel", "Vercel", "serves the site, runs the functions", ver?.live ? `Live, deploy ${esc(ver.live.sha)}${visitors != null ? `, ${int(visitors)} visitors today` : ""}` : "no answer", [null, ver ? `${int(ver.failed)} of the last ${int(ver.recent)} deploys failed` : ""], null, ver ? (ver.failed ? "warn" : "feed") : "warn"],
    ["github", "GitHub", `code and ${gh ? gh.length : ""} scheduled workflows`, gh ? `${int(ghFail)} of the last ${int(ghRuns)} runs failed` : "no answer", [gh && ghRuns ? (ghRuns - ghFail) / ghRuns * 100 : null, gh ? `${int(ghRuns - ghFail)} of ${int(ghRuns)} runs passed` : ""], 0, gh ? (ghFail ? "warn" : "ok") : "warn"],
    ["yahoo", "Yahoo Finance", "live prices", db ? `${int(db.quotes.total)} stocks have a saved price` : "no answer", [db && db.quotes.total ? (db.quotes.total - db.quotes.stale) / db.quotes.total * 100 : null, db ? `${int(db.quotes.total - db.quotes.stale)} refreshed in the last 2 days` : ""], 0, db ? "ok" : "warn"],
    ["nse", "NSE and BSE files", "end-of-day prices, every night", eod.length ? eod.map((x) => `${x.name} ${x.runs - x.failed} of ${x.runs}`).join(", ") + " passed" : "no runs in the last 30", [null, ""], 0, eod.some((x) => x.failed) ? "warn" : "ok"],
    ["resend", "Resend", "order and weekly report emails", em ? `${int(em.today)} emails sent today` : "no answer", [null, em ? `${int(em.d30)} in 30 days, ${int(em.failed_30d)} bounced` : ""], null, em ? (em.failed_30d / Math.max(1, em.d30) > 0.02 ? "warn" : "feed") : "warn"],
    ["cloudflare", "Cloudflare", "runs the ops watcher every minute", "no feed yet", [null, "needs a read-only key"], null, "none"],
    ["godaddy", "GoDaddy", "the stocksaathi.co.in name", "no feed yet", [null, "renewal date"], null, "none"],
    ["zoho", "Zoho Mail", "the business@ mailbox", "no feed yet", [null, "needs a read-only key"], null, "none"],
  ];
  let seen = 0, missing = 0;
  const lines = SV.map(([id, name, what, now, [p, used], c, state]) => {
    const typed = set[id] != null && set[id] !== "" ? Number(set[id]) : null, amount = c != null ? c : typed;
    if (amount != null) seen += amount; else missing++;
    const money = c != null ? `<span class="adm-cost">${rs(c)}</span>` : `<button class="adm-cost adm-set ${typed == null ? "adm-dim" : ""}" data-bill="${id}" title="Type what this costs a month. It is saved in this browser only.">${typed == null ? "Set amount" : rs(typed)}</button>`;
    const pill = state === "ok" || state === "feed" ? `<span class="adm-pill adm-up">Fine</span>` : state === "warn" ? `<span class="adm-pill adm-amb">Look</span>` : `<span class="adm-pill adm-dim">No feed</span>`;
    return `<div class="adm-svc"><div class="adm-svc-n"><b>${name}</b><small>${what}</small></div><span class="adm-svc-now">${now}</span><div class="adm-use">${p == null ? "" : `<i><u data-w="${Math.max(0, Math.min(100, p)).toFixed(0)}" class="${state === "warn" ? "adm-bg-amb" : ""}"></u></i>`}<small>${used}</small></div>${money}${pill}</div>`;
  }).join("");
  const feats = (llm?.by_feature || []).slice().sort((a, b) => (b.inr || 0) - (a.inr || 0)).slice(0, 6).map((f) => [String(f.feature || f.op || "").replace(/-/g, " ").replace(/^./, (c) => c.toUpperCase()), f.inr || 0]);
  const hb = (rows, f, cls) => { const max = Math.max(...rows.map((r) => r[1]), 1); return rows.map((r) => `<div class="adm-hbar"><span>${esc(r[0])}</span><b>${f(r[1])}</b><i class="${cls}" data-w="${(r[1] / max * 100).toFixed(0)}"></i></div>`).join(""); };
  const jobs = db?.cron?.jobs || [];
  host.innerHTML = `<div class="adm-mm">
    <div>
      <div class="adm-sum3"><div><b>${rs(seen)}</b><span>bills on this page, last 30 days</span></div><div><b>${students ? rs(seen / students) : "no data"}</b><span>per student signed up</span></div><div><b class="${missing ? "adm-amb" : ""}">${missing}</b><span>${missing === 1 ? "service has" : "services have"} no amount yet</span></div></div>
      <div class="adm-svc adm-svc-h"><span>Service</span><span>Right now</span><span>Used</span><span class="adm-cost">Cost, 30 days</span><span></span></div>
      ${lines}
      <p class="adm-note">AI cost is worked out from every call. The other amounts are the ones you type: press "Set amount" and enter what the service bills a month.</p>
    </div>
    <aside>
      <section><h2>AI spend by feature <span>30 days</span></h2>${feats.length ? hb(feats, rs, "adm-bg-amb") : `<p class="adm-muted">AI usage did not load.</p>`}</section>
      <section><h2>Database, biggest tables <span>${db ? mb(db.db_bytes) + " in all" : ""}</span></h2>${db ? hb(db.tables.map((r) => [r[0], r[1]]), mb, "adm-bg-edge") : `<p class="adm-muted">The database did not answer.</p>`}</section>
      <section><h2>Scheduled jobs <span>${db ? int(db.cron.active) + " running" : ""}</span></h2>${db ? row("Runs in 24 hours", int(db.cron.runs_24h)) + row("Failed", int(db.cron.failed_24h), db.cron.failed_24h ? "adm-down" : "adm-up") + jobs.slice(0, 4).map((j) => row("Slow: " + esc(j.name), `${Number(j.avg_s).toFixed(1)} s on average`, j.avg_s > 20 ? "adm-amb" : "")).join("") : ""}</section>
      <section><h2>Emails sent <span>30 days</span></h2>${em ? em.kinds.map((k) => row(esc(String(k[0]).replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase())), int(k[1]))).join("") + row("Opened a link", int(em.clicked_30d)) + row("Bounced", int(em.failed_30d), em.failed_30d ? "adm-amb" : "adm-up") : `<p class="adm-muted">The email log did not answer.</p>`}</section>
      <section><h2>GitHub workflows <span>last 30 runs</span></h2>${gh ? gh.slice().sort((a, b) => b.failed - a.failed || b.runs - a.runs).map((x) => row(esc(x.name), x.failed ? `${x.failed} of ${x.runs} failed` : `${x.runs} of ${x.runs}`, x.failed ? "adm-down" : "adm-up")).join("") : `<p class="adm-muted">GitHub did not answer.</p>`}</section>
    </aside></div>`;
  host.querySelectorAll("[data-w]").forEach((u) => { u.style.width = u.dataset.w + "%"; });
  host.querySelector(".adm-mm").addEventListener("click", (e) => {
    const b = e.target.closest("[data-bill]");
    if (!b || b.querySelector("input")) return;
    const id = b.dataset.bill, cur = bills()[id];
    b.innerHTML = `<input class="adm-bill-in" inputmode="decimal" aria-label="Rupees a month" placeholder="₹ a month" value="${cur != null ? esc(cur) : ""}">`;
    const inp = b.querySelector("input");
    inp.focus(); inp.select();
    const save = () => { const all = bills(), v = inp.value.replace(/[^0-9.]/g, ""); if (v === "") delete all[id]; else all[id] = Number(v); try { localStorage.setItem(BILLS_KEY, JSON.stringify(all)); } catch {} paintMachines(); };
    inp.addEventListener("keydown", (k) => { if (k.key === "Enter") save(); if (k.key === "Escape") paintMachines(); k.stopPropagation(); });
    inp.addEventListener("blur", save);
  });
}

export function renderMachinesTab(host, ctx) {
  M.host = host; M.ctx = ctx;
  paintMachines();
  loadMachines();
}

// ---------------------------------------------------------------------------
// Replay: one day in 96 quarter-hours
// ---------------------------------------------------------------------------
const R = { host: null, ctx: null, day: null, data: null, loading: false, pos: 95, live: true, timer: null };
const LANES = [["signups", "Signups", "up", int], ["trades", "Trades", "plain", int], ["coach", "Coach messages", "plain", int], ["failed", "Failed AI calls", "down", int], ["inr", "AI spend", "amb", rs]];
const slotTime = (s) => pad(Math.floor(s / 4)) + ":" + pad(s % 4 * 15);
const istToday = () => new Date(Date.now() + 19800000).toISOString().slice(0, 10);
const shiftDay = (d, n) => new Date(Date.parse(d + "T00:00:00Z") + n * DAY).toISOString().slice(0, 10);
const nowSlot = () => { const p = istParts(Date.now()); return p.h * 4 + Math.floor(p.m / 15); };

async function loadReplay() {
  R.loading = true; paintReplay();
  const r = await settle(R.ctx.adminGet("/api/ai?op=admin-replay&day=" + R.day));
  R.loading = false;
  R.data = good(r); R.err = r?.__err || r?.error || null;
  R.live = R.day === istToday(); R.pos = R.live ? nowSlot() : 95;
  paintReplay();
}

function paintReplay() {
  const host = R.host;
  if (!host?.isConnected) return;
  const head = `<div class="adm-rp-head"><div class="adm-rp-day"><button class="adm-btn" id="adm-rp-prev" aria-label="The day before">‹</button><b>${dayLabel(Date.parse(R.day + "T00:00:00Z"))}</b><button class="adm-btn" id="adm-rp-next" aria-label="The day after" ${R.day >= istToday() ? "disabled" : ""}>›</button></div><div><button class="adm-btn" id="adm-rp-play">Play day</button> <button class="adm-btn" id="adm-rp-now">${R.day === istToday() ? "Now" : "Today"}</button></div></div>`;
  if (!R.data) {
    host.innerHTML = `<div class="adm-rp">${head}<div class="adm-empty"><p class="${R.err ? "" : "adm-muted"}">${R.loading ? "Loading the day" : esc(R.err || "No data")}</p></div></div>`;
  } else {
    const d = R.data, end = R.day === istToday() ? nowSlot() : 95;
    host.innerHTML = `<div class="adm-rp">${head}
      <div class="adm-rp-read"><div><div class="adm-big" id="adm-rp-clock"></div><div class="adm-cap" id="adm-rp-cap"></div></div><div class="adm-rp-figs">${LANES.map((l) => `<div><span>${l[1]}</span><b id="adm-rp-${l[0]}"></b></div>`).join("")}</div></div>
      <div class="adm-rp-lanes" id="adm-rp-lanes"><div class="adm-rp-hours"><span></span><div>${[0, 3, 6, 9, 12, 15, 18, 21].map((h) => `<span>${pad(h)}:00</span>`).join("")}</div></div>
        ${LANES.map((l) => { const v = d[l[0]] || [], max = Math.max(...v.map(Number), 1); return `<div class="adm-rp-lane"><span>${l[1]}</span><div class="adm-c-${l[2]}">${v.map((x, i) => `<i data-h="${i > end ? 0 : (Number(x) / max * 100).toFixed(1)}"></i>`).join("")}</div></div>`; }).join("")}
        <div class="adm-rp-head-line" id="adm-rp-line"><b></b></div></div>
      <div class="adm-rp-low"><div><h2 id="adm-rp-evh"></h2><div id="adm-rp-ev"></div></div>
        <div><h2>Against ${dayLabel(Date.parse(d.prev_day + "T00:00:00Z"))}, same time of day</h2><div class="adm-g adm-g-cmp" id="adm-rp-cmp"></div></div></div></div>`;
    host.querySelectorAll("i[data-h]").forEach((i) => { i.style.height = i.dataset.h + "%"; });
    const lanes = host.querySelector("#adm-rp-lanes");
    const at = (e) => { const box = lanes.querySelector(".adm-rp-lane div").getBoundingClientRect(); return Math.max(0, Math.min(end, Math.floor((e.clientX - box.left) / box.width * 96))); };
    let drag = false;
    lanes.addEventListener("pointerdown", (e) => { drag = true; lanes.setPointerCapture(e.pointerId); stopPlay(); setPos(at(e)); });
    lanes.addEventListener("pointermove", (e) => { if (drag) setPos(at(e)); });
    lanes.addEventListener("pointerup", () => { drag = false; });
    setPos(Math.min(R.pos, end));
  }
  host.querySelector("#adm-rp-prev").addEventListener("click", () => { stopPlay(); R.day = shiftDay(R.day, -1); R.data = null; loadReplay(); });
  host.querySelector("#adm-rp-next").addEventListener("click", () => { stopPlay(); if (R.day < istToday()) { R.day = shiftDay(R.day, 1); R.data = null; loadReplay(); } });
  host.querySelector("#adm-rp-now").addEventListener("click", () => { stopPlay(); if (R.day !== istToday()) { R.day = istToday(); R.data = null; loadReplay(); } else setPos(nowSlot()); });
  host.querySelector("#adm-rp-play").addEventListener("click", () => {
    if (R.timer) return stopPlay();
    if (!R.data) return;
    const end = R.day === istToday() ? nowSlot() : 95;
    let p = 0; setPos(0);
    host.querySelector("#adm-rp-play").textContent = "Stop";
    R.timer = setInterval(() => { if (!host.isConnected || !host.offsetParent || p >= end) return stopPlay(); setPos(++p); }, 110);
  });
}
function stopPlay() { clearInterval(R.timer); R.timer = null; const b = R.host?.querySelector("#adm-rp-play"); if (b) b.textContent = "Play day"; }

function setPos(p) {
  const host = R.host, d = R.data;
  if (!d || !host.querySelector("#adm-rp-line")) return;
  R.pos = p;
  const atNow = R.day === istToday() && p >= nowSlot();
  const lane = host.querySelector(".adm-rp-lane div");
  host.querySelector("#adm-rp-line").style.left = (lane.offsetLeft + (p + 1) / 96 * lane.offsetWidth).toFixed(1) + "px";
  host.querySelector("#adm-rp-line").classList.toggle("end", p > 86);
  host.querySelector("#adm-rp-line b").textContent = atNow ? "Now" : slotTime(p + 1 > 95 ? 95 : p + 1);
  odo(host.querySelector("#adm-rp-clock"), atNow ? hm(Date.now()) : slotTime(Math.min(95, p + 1)));
  host.querySelector("#adm-rp-cap").textContent = atNow ? "Now. Drag left to go back through the day." : "Up to this time of day.";
  const upto = (a) => sum((a || []).slice(0, p + 1));
  for (const l of LANES) odo(host.querySelector("#adm-rp-" + l[0]), l[3](upto(d[l[0]])));
  host.querySelectorAll(".adm-rp-lane div").forEach((row) => [...row.children].forEach((b, i) => b.classList.toggle("late", i > p)));
  const t1 = Date.parse(d.t0) + (p + 1) * 900000, t0 = t1 - 3600000;
  const ev = (d.events || []).filter((e) => { const t = Date.parse(e[0]); return t >= t0 && t < t1; }).reverse().slice(0, 14);
  host.querySelector("#adm-rp-evh").textContent = "The hour before " + (atNow ? "now" : slotTime(Math.min(95, p + 1)));
  host.querySelector("#adm-rp-ev").innerHTML = ev.map((e) => row(`<time>${hm(e[0])}</time> ${e[1] === "signup" ? `@${esc(e[2])} signed up${e[3] ? " from " + esc(e[3]) : ""}` : e[1] === "fill" ? `Limit order filled: ${esc(e[3])} ${esc(e[2])}` : `AI call failed: ${esc(e[2])}, ${esc(e[3])}`}`, "", e[1] === "ai_failed" ? "adm-down" : "")).join("") || `<p class="adm-muted">No signups, fills or failed AI calls in this hour.</p>`;
  host.querySelector("#adm-rp-cmp").innerHTML = `<span class="adm-dim">By this time</span><span class="adm-dim">This day</span><span class="adm-dim">A week before</span><span class="adm-dim">Change</span>` + LANES.map((l) => { const a = upto(d[l[0]]), b = upto(d.prev?.[l[0]]), c = pct(a, b); return `<span>${l[1]}</span><span>${l[3](a)}</span><span class="adm-muted">${l[3](b)}</span><span class="${c == null ? "adm-dim" : (c >= 0) === (l[0] === "failed" || l[0] === "inr") ? "adm-down" : "adm-up"}">${c == null ? (a ? "new" : "same") : (c >= 0 ? "+" : "") + c.toFixed(1) + "%"}</span>`; }).join("");
}

export function renderReplayTab(host, ctx) {
  R.host = host; R.ctx = ctx;
  if (!R.day) R.day = istToday();
  paintReplay();
  if (!R.data) loadReplay();
}
export function replayKey(e) {
  if (!R.host?.isConnected || !R.host.offsetParent || !R.data) return false;
  const end = R.day === istToday() ? nowSlot() : 95;
  if (e.key === "ArrowLeft") { stopPlay(); setPos(Math.max(0, R.pos - 1)); return true; }
  if (e.key === "ArrowRight") { stopPlay(); setPos(Math.min(end, R.pos + 1)); return true; }
  return false;
}

// ---------------------------------------------------------------------------
// Jump box (Ctrl K)
// ---------------------------------------------------------------------------
export function openJump(items, onPick) {
  const root = document.createElement("div");
  root.className = "adm-jump-veil";
  root.innerHTML = `<div class="adm-jump" role="dialog" aria-label="Jump to a tab or a student"><input type="text" placeholder="Type a tab or a username" autocomplete="off" spellcheck="false"><div class="adm-jump-list"></div></div>`;
  document.body.appendChild(root);
  const inp = root.querySelector("input"), list = root.querySelector(".adm-jump-list");
  let shown = [], sel = 0;
  const gone = openLayer(() => close(), { alive: () => root.isConnected });
  const close = () => { gone(); root.remove(); };
  const draw = () => {
    const q = inp.value.trim().toLowerCase();
    shown = items().filter((it) => !q || it.name.toLowerCase().includes(q)).slice(0, 9);
    sel = Math.min(sel, Math.max(0, shown.length - 1));
    list.innerHTML = shown.map((it, i) => `<button class="${i === sel ? "on" : ""}" data-i="${i}"><span>${esc(it.name)}</span><small>${esc(it.hint)}</small></button>`).join("") || `<p class="adm-muted">Nothing matches.</p>`;
  };
  const pick = (i) => { const it = shown[i]; if (!it) return; close(); onPick(it); };
  inp.addEventListener("input", () => { sel = 0; draw(); });
  inp.addEventListener("keydown", (e) => {
    e.stopPropagation();
    if (e.key === "Escape") close();
    else if (e.key === "ArrowDown") { e.preventDefault(); sel = Math.min(shown.length - 1, sel + 1); draw(); }
    else if (e.key === "ArrowUp") { e.preventDefault(); sel = Math.max(0, sel - 1); draw(); }
    else if (e.key === "Enter") pick(sel);
  });
  list.addEventListener("click", (e) => { const b = e.target.closest("button"); if (b) pick(+b.dataset.i); });
  root.addEventListener("pointerdown", (e) => { if (e.target === root) close(); });
  draw(); inp.focus();
}

export { toastNote };
function toastNote(message) { import("../components/toast.js").then((m) => m.toast({ kind: "info", message })); }

// ---------------------------------------------------------------------------
// Styles. Every colour and size is a named value from css/main.css, so the
// console follows the light and dark themes. Flat fills only.
// ---------------------------------------------------------------------------
export function ensureDeckStyle() {
  if (document.getElementById("admin-deck-style")) return;
  const el = document.createElement("style");
  el.id = "admin-deck-style";
  el.textContent = `
.adm, .adm-jump-veil, html.adm-on .term-pop-overlay, html.adm-on .modal-overlay { zoom: var(--adm-zoom, 1); }
.adm { position: fixed; inset: 0; z-index: 50; background: var(--bg); color: var(--text); display: flex; flex-direction: column; font-size: var(--text-sm); }
body:has(.adm) { overflow: hidden; }
.adm-up { color: var(--positive); } .adm-down { color: var(--negative); } .adm-amb { color: var(--warning); } .adm-muted { color: var(--text-muted); } .adm-dim { color: var(--text-dim); }
.adm-bg-down { background: var(--negative); } .adm-bg-amb { background: var(--warning); } .adm-bg-edge { background: var(--border-strong); }
.adm-top { flex: none; display: flex; align-items: center; justify-content: space-between; gap: var(--sp-4); height: 48px; padding: 0 var(--sp-6); border-bottom: 1px solid var(--divider); }
.adm-top > div { display: flex; align-items: center; gap: var(--sp-4); min-width: 0; }
.adm-top h1 { font-size: var(--text-base); font-weight: 600; margin: 0; }
.adm-nav, .adm-sub { display: flex; gap: 2px; overflow-x: auto; scrollbar-width: none; }
.adm .admin-tab, .adm-grp { height: 30px; padding: 0 10px; border: 0; border-radius: var(--r-sm); background: none; color: var(--text-muted); font: inherit; font-weight: 500; white-space: nowrap; cursor: pointer; margin: 0; }
.adm .admin-tab:hover, .adm-grp:hover { color: var(--text); }
.adm .admin-tab.active, .adm-grp.active { background: var(--surface-elev); color: var(--text); border-bottom-color: transparent; }
.adm-sub { flex: none; padding: 6px var(--sp-6); border-bottom: 1px solid var(--divider); } .adm-sub:empty { display: none; }
.adm-btn { height: 30px; padding: 0 10px; border-radius: var(--r-sm); border: 1px solid var(--border); background: var(--surface); color: var(--text); font: inherit; font-weight: 500; cursor: pointer; white-space: nowrap; }
.adm-btn:hover { border-color: var(--border-strong); } .adm-btn:disabled { color: var(--text-dim); cursor: default; }
.adm-btn kbd, .adm-tile kbd { font: inherit; font-size: var(--text-xs); color: var(--text-dim); border: 1px solid var(--border); border-radius: var(--r-sm); padding: 0 5px; margin-left: 12px; }
.adm-show-s { display: none; }
.adm-live { border: 0; background: none; font: inherit; cursor: pointer; padding: 0; display: inline-flex; align-items: center; gap: 8px; color: var(--text-muted); }
.adm-live i { width: 8px; height: 8px; border-radius: var(--r-full); background: var(--text-dim); } .adm-live.live i { background: var(--positive); }
.adm-body { flex: 1; min-height: 0; position: relative; }
.adm-pane { position: absolute; inset: 0; overflow: auto; padding: var(--sp-4) var(--sp-6) var(--sp-8); display: none; } .adm-pane.on { display: block; }
.adm-pane.adm-flush { padding: 0; }
.adm-empty { padding: 12vh var(--sp-4); text-align: center; }
.adm h2 { font-size: var(--text-sm); font-weight: 600; display: flex; justify-content: space-between; align-items: baseline; gap: 12px; margin: 0 0 4px; }
.adm h2 button, .adm h2 span { border: 0; background: none; padding: 0; color: var(--text-dim); font: inherit; font-weight: 500; font-size: var(--text-xs); } .adm h2 button { cursor: pointer; } .adm h2 button:hover { color: var(--text); }
.adm-row { display: flex; justify-content: space-between; gap: 12px; padding: 4px 0; border-bottom: 1px solid var(--divider); white-space: nowrap; }
.adm-row:last-child { border-bottom: 0; } .adm-row > span:first-child { color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; } .adm-row > span:last-child { font-weight: 500; font-variant-numeric: tabular-nums; }
.adm-row time { color: var(--text-dim); font-variant-numeric: tabular-nums; margin-right: 8px; }
.adm-roll { display: inline-block; height: 1em; line-height: 1; overflow: hidden; vertical-align: -0.1em; } .adm-roll i { display: block; height: 1em; font-style: normal; animation: adm-roll .35s var(--ease) forwards; }
@keyframes adm-roll { to { transform: translateY(-100%); } }

.adm-deck { display: grid; grid-template-rows: auto minmax(0, 1.3fr) minmax(0, 1fr); height: 100%; padding: 12px var(--sp-6) 0; }
.adm-tiles { display: grid; grid-template-columns: repeat(5, 1fr); gap: 10px; padding-bottom: 5px; }
.adm-tile { text-align: left; padding: 9px 12px 8px; border-radius: var(--r-md); background: var(--surface); border: 1px solid var(--border); box-shadow: 0 3px 0 var(--border); color: var(--text); font: inherit; cursor: pointer; display: grid; grid-template-columns: 1fr auto; row-gap: 1px; transition: transform .12s var(--ease), box-shadow .12s var(--ease); }
.adm-tile:active, .adm-tile.on { transform: translateY(2px); box-shadow: 0 1px 0 var(--border-strong); } .adm-tile.on { background: var(--surface-elev); border-color: var(--border-strong); }
.adm-tile-n { color: var(--text-muted); font-weight: 500; } .adm-tile kbd { justify-self: end; margin: 0; }
.adm-tile-v { font-size: var(--text-xl); font-weight: 600; grid-column: 1; font-variant-numeric: tabular-nums; } .adm-tile-d { font-size: var(--text-xs); grid-column: 1 / 3; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; } .adm-spark { grid-row: 2; grid-column: 2; align-self: center; }
.adm-mid { display: grid; grid-template-columns: 1.2fr 1fr; gap: 28px; min-height: 0; padding: 12px 0 10px; }
.adm-stage { display: grid; grid-template-rows: auto minmax(0, 1fr) auto; min-height: 0; }
.adm-read { display: flex; justify-content: space-between; align-items: flex-end; gap: 12px; }
.adm-big { font-size: var(--text-4xl); font-weight: 600; letter-spacing: -.02em; line-height: 1.1; font-variant-numeric: tabular-nums; } .adm-cap { color: var(--text-muted); min-height: 18px; }
.adm-ranges { display: flex; gap: 2px; padding-bottom: 4px; } .adm-ranges button { height: 28px; padding: 0 10px; border: 0; border-radius: var(--r-sm); background: none; color: var(--text-muted); font: inherit; font-weight: 500; cursor: pointer; } .adm-ranges button.on { background: var(--surface-elev); color: var(--text); } .adm-ranges button:disabled { color: var(--text-faint); cursor: default; }
.adm-bars { display: flex; align-items: flex-end; justify-content: space-between; gap: 3px; min-height: 60px; padding-top: 8px; cursor: crosshair; }
.adm-bars i { flex: 1; max-width: 90px; background: var(--positive); border-radius: 2px 2px 0 0; min-height: 2px; height: 0; transition: height .5s var(--ease), opacity .15s; }
.adm-c-amb i { background: var(--warning); } .adm-c-down i { background: var(--negative); } .adm-c-plain i { background: var(--text-muted); } .adm-c-up i { background: var(--positive); }
.adm-bars i.part { opacity: .6; } .adm-bars.hov i { opacity: .35; } .adm-bars.hov i.h { opacity: 1; }
.adm-axis { display: flex; justify-content: space-between; color: var(--text-dim); font-size: var(--text-xs); padding-top: 5px; border-top: 1px solid var(--divider); }
.adm-quad { display: grid; grid-template-columns: 1fr 1fr; grid-template-rows: 1fr 1fr; min-height: 0; }
.adm-quad > div { padding: 0 0 6px 18px; border-left: 1px solid var(--divider); min-height: 0; overflow: hidden; } .adm-quad > div:nth-child(n+3) { padding-top: 8px; border-top: 1px solid var(--divider); }
.adm-fun { display: grid; grid-template-columns: 1fr 48px; align-items: center; gap: 1px 10px; padding: 2px 0; } .adm-fun span { color: var(--text-muted); } .adm-fun b { text-align: right; font-weight: 500; grid-row: 1 / 3; grid-column: 2; }
.adm-fun i { height: 4px; border-radius: 2px; display: block; } .adm-fun u { display: block; height: 100%; border-radius: 2px; background: var(--positive); width: 0; transition: width .5s var(--ease); }
.adm-low { display: grid; grid-template-columns: 1.15fr 1.25fr 1fr; border-top: 1px solid var(--divider); min-height: 0; }
.adm-low > div { padding: 10px 18px 0; border-left: 1px solid var(--divider); min-height: 0; overflow: hidden; } .adm-low > div:first-child { padding-left: 0; border-left: 0; } .adm-low > div:last-child { padding-right: 0; overflow: auto; }
.adm-g { display: grid; column-gap: 12px; white-space: nowrap; font-variant-numeric: tabular-nums; } .adm-g > span { padding: 5px 0; border-bottom: 1px solid var(--divider); overflow: hidden; text-overflow: ellipsis; }
.adm-g-su { grid-template-columns: 48px 1fr 1fr 58px; } .adm-g-tr { grid-template-columns: 66px 36px 1fr 40px 96px 1fr; } .adm-g-tr > span:nth-child(6n+4), .adm-g-tr > span:nth-child(6n+5) { text-align: right; }
.adm-g-cmp { grid-template-columns: 1.3fr 1fr 1fr 80px; } .adm-g-cmp > span:not(:nth-child(4n+1)) { text-align: right; }
.adm-g .adm-g-none { grid-column: 1 / -1; border: 0; } .adm-g .new { animation: adm-new 1.2s ease-out; } @keyframes adm-new { 0%, 25% { background: var(--surface-elev); } }
.adm-need { display: grid; grid-template-columns: 3px 1fr; gap: 10px; width: 100%; padding: 6px 0; border: 0; border-bottom: 1px solid var(--divider); background: none; color: var(--text); font: inherit; text-align: left; cursor: pointer; }
.adm-need i { border-radius: 2px; } .adm-need small { display: block; color: var(--text-dim); font-size: var(--text-xs); } .adm-need:hover span { color: var(--text-strong, var(--text)); }

/* The older tabs, drawn inside the new shell: flat sections on a hairline, quiet labels. */
.adm-pane .card { background: none; border: 0; border-top: 1px solid var(--divider); border-radius: 0; box-shadow: none; padding: var(--sp-4) 0; margin: 0; }
.adm-pane > .card:first-child, .adm-pane > div > .card:first-child { border-top: 0; padding-top: 0; }
.adm-pane .card .card { border-top: 1px solid var(--divider); }
.adm-pane .card-head h3, .adm-pane .card > h3, .adm-pane .sg-card-head h3 { font-size: var(--text-base); font-weight: 600; }
.adm-pane .stat-tile { border-radius: var(--r-md); padding: var(--sp-3) var(--sp-4); }
.adm-pane .stat-tile .l { font-size: var(--text-xs); color: var(--text-muted); text-transform: none; letter-spacing: 0; font-weight: 500; }
.adm-pane .stat-tile .v { font-family: var(--font-sans); font-weight: 600; font-variant-numeric: tabular-nums; }
.adm-pane .admin-table-wrap { margin: var(--sp-3) 0 0; padding: 0; }
.adm-pane .admin-table th { font-size: var(--text-xs); font-weight: 500; text-transform: none; letter-spacing: 0; color: var(--text-dim); padding: 8px; }
.adm-pane .admin-table td { padding: 8px; font-variant-numeric: tabular-nums; }
.adm-pane .admin-table tbody tr:hover { background: var(--surface); }

/* The other tabs share a few building blocks under different prefixes (bh- Behaviour, fn- Funnel,
   is- Issues, ac- Achievements). Each block gets the Deck's form once, here. */
.adm-pane .bh-root, .adm-pane .fn-root, .adm-pane .is-root, .adm-pane .ac-root { gap: 0; }
.adm-pane .bh-top, .adm-pane .fn-top, .adm-pane .is-top, .adm-pane .ac-top { padding-bottom: var(--sp-3); }
.adm-pane .bh-seg, .adm-pane .fn-seg, .adm-pane .is-seg, .adm-pane .ac-seg { border: 0; border-radius: 0; gap: 2px; }
.adm-pane .bh-seg button, .adm-pane .fn-seg button, .adm-pane .is-seg button, .adm-pane .ac-seg button { height: 28px; padding: 0 10px; border: 0; border-radius: var(--r-sm); background: none; color: var(--text-muted); font-size: var(--text-sm); font-weight: 500; }
.adm-pane .bh-seg button.on, .adm-pane .fn-seg button.on, .adm-pane .is-seg button.on, .adm-pane .ac-seg button.on { background: var(--surface-elev); color: var(--text); font-weight: 500; }
.adm-pane .fn-card, .adm-pane .is-card, .adm-pane .ac-card { background: none; border: 0; border-top: 1px solid var(--divider); border-radius: 0; padding: var(--sp-4) 0; }
.adm-pane .is-card.is-warn { border-top-color: var(--negative); }
.adm-pane .fn-h, .adm-pane .is-h, .adm-pane .bh-head h3 { font-size: var(--text-base); font-weight: 600; }
.adm-pane .fn-sub, .adm-pane .is-sub { font-size: var(--text-xs); text-transform: none; letter-spacing: 0; color: var(--text-muted); font-weight: 500; }
.adm-pane .bh-big { font-family: var(--font-sans); font-size: var(--text-4xl); font-weight: 600; letter-spacing: -.02em; font-variant-numeric: tabular-nums; }
.adm-pane .bh-tiles, .adm-pane .is-tiles { grid-template-columns: repeat(auto-fit, minmax(132px, 1fr)); gap: var(--sp-3) 0; margin-left: calc(var(--sp-4) * -1); overflow: hidden; }
.adm-pane .bh-tiles .stat-tile, .adm-pane .is-tile { background: none; border: 0; border-left: 1px solid var(--divider); border-radius: 0; padding: 2px var(--sp-4); }
.adm-pane .is-tv { font-size: var(--text-xl); font-variant-numeric: tabular-nums; } .adm-pane .is-tl, .adm-pane .bh-sub { font-size: var(--text-xs); color: var(--text-muted); }
.adm-pane .fn-tr, .adm-pane .is-tr, .adm-pane .ac-tr { padding: 7px 0; border-bottom: 1px solid var(--divider); font-size: var(--text-sm); font-variant-numeric: tabular-nums; }
.adm-pane .fn-tr:hover, .adm-pane .is-tr:hover { background: var(--surface); }
.adm-pane .fn-th, .adm-pane .is-th.is-tr, .adm-pane .ac-th { font-size: var(--text-xs); font-weight: 500; color: var(--text-dim); }
.adm-pane .fn-th:hover, .adm-pane .is-th.is-tr:hover { background: none; }
.adm-pane .fn-li, .adm-pane .is-li, .adm-pane .is-att { border-bottom: 1px solid var(--divider); padding: 4px 0; }
.adm-pane .fn-track { height: 4px; border-radius: 2px; background: var(--surface-elev); } .adm-pane .fn-fill { background: var(--positive); border-radius: 2px; }
.adm-pane .is-pre { border-radius: var(--r-sm); background: var(--surface); }
.adm-pane .bh-journey details, .adm-pane .bh-mapwrap canvas { border-color: var(--divider); border-radius: var(--r-sm); }
/* Buttons, pills, inputs and lists that every tab uses. */
.adm-pane .btn.btn-sm { height: 28px; padding: 0 10px; border-radius: var(--r-sm); border: 1px solid var(--border); background: var(--surface); color: var(--text); font-size: var(--text-sm); font-weight: 500; box-shadow: none; }
.adm-pane .btn.btn-sm:hover { border-color: var(--border-strong); }
.adm-pane .btn.btn-sm.btn-ghost { border-color: transparent; background: none; color: var(--text-muted); }
.adm-pane .btn.btn-sm.btn-ghost:hover { background: var(--surface-elev); color: var(--text); }
.adm-pane .btn.btn-sm.active-btn { background: var(--surface-elev) !important; border-color: transparent !important; color: var(--text) !important; }
.adm-note { align-self: center; }
.adm-pane .themed-select { border: 0; padding: 0; background: none; box-shadow: none; }
.adm-pane .themed-select .ts-trigger { min-height: 32px; padding: 4px 10px; border-radius: var(--r-sm); border: 1px solid var(--border); background: var(--surface); box-shadow: none; font-size: var(--text-sm); }
.adm-pane .admin-coach-row summary { padding: 7px 0; } .adm-pane .admin-coach-row summary strong { font-weight: 600; }
.adm-pane .card-head { align-items: center; margin-bottom: var(--sp-2); }
.adm-pane .input, .adm-pane input[type="text"], .adm-pane input[type="search"], .adm-pane textarea { border-radius: var(--r-sm); border: 1px solid var(--border); background: var(--surface); box-shadow: none; }
.adm-pane .admin-kv { padding: 5px 0; border-bottom: 1px solid var(--divider); font-size: var(--text-sm); } .adm-pane .admin-kv span:first-child { color: var(--text-muted); }
.adm-pane .admin-lb li { padding: 6px 0; border-bottom: 1px solid var(--divider); font-variant-numeric: tabular-nums; } .adm-pane .admin-lb a { font-weight: 500; color: var(--text); }
.adm-pane .admin-coach-row { border: 0; border-bottom: 1px solid var(--divider); border-radius: 0; background: none; }
.adm-pane .activity-row { padding: 6px 0; border-bottom: 1px solid var(--divider); background: none; border-radius: 0; }
.adm-pane .act-icon { display: none; }
.adm-pane .act-kind { font-size: var(--text-xs); text-transform: none; letter-spacing: 0; font-weight: 500; color: var(--text-muted); }
.adm-pane h3 .dim, .adm-pane h3 .muted { font-weight: 400; }

/* Signups, drawn the Deck way: one big number, figures in strips on a hairline, quiet controls. */
.adm-pane .sg-live { padding-bottom: var(--sp-2); }
.adm-pane .sg-big { font-family: var(--font-sans); font-size: var(--text-4xl); font-weight: 600; letter-spacing: -.02em; font-variant-numeric: tabular-nums; }
.adm-pane .sg-h { margin: var(--sp-4) 0 0; padding: var(--sp-3) 0 var(--sp-2); border-top: 1px solid var(--divider); font-size: var(--text-sm); font-weight: 600; }
.adm-pane .sg-h span { font-weight: 400; }
.adm-pane .sg-tiles { grid-template-columns: repeat(auto-fit, minmax(132px, 1fr)); gap: var(--sp-3) 0; margin-left: calc(var(--sp-4) * -1); overflow: hidden; }
.adm-pane .sg-tiles .stat-tile { background: none; border: 0; border-left: 1px solid var(--divider); border-radius: 0; padding: 2px var(--sp-4); }
.adm-pane .sg-tile .v { font-size: var(--text-xl); }
.adm-pane .sg-sub { font-size: var(--text-xs); margin-top: 2px; }
.adm-pane .sg-card { margin-top: var(--sp-4); }
.adm-pane .sg-seg { border: 0; border-radius: 0; gap: 2px; }
.adm-pane .sg-seg button, .adm-pane .sg-toggle { height: 28px; padding: 0 10px; border: 0; border-radius: var(--r-sm); font-size: var(--text-sm); font-weight: 500; color: var(--text-muted); background: none; }
.adm-pane .sg-seg button + button { border-left: 0; }
.adm-pane .sg-seg button.on, .adm-pane .sg-toggle.on { background: var(--surface-elev); color: var(--text); }
.adm-pane .sg-toggle::before { content: ""; }
.adm-pane .sg-f-track { height: 4px; border-radius: 2px; background: var(--surface-elev); }
.adm-pane .sg-f-fill { background: var(--positive); border-radius: 2px; }
.adm-pane .sg-f-num { font-family: var(--font-sans); font-variant-numeric: tabular-nums; }
.adm-pane .sg-inline-bar { height: 4px; border-radius: 2px; background: var(--text-muted); opacity: 1; }
.adm-pane .sg-tile-fc .sg-sub { font-family: var(--font-sans); }

.adm-mm { display: grid; grid-template-columns: minmax(0, 1fr) 330px; gap: 36px; align-items: start; }
.adm-sum3 { display: flex; flex-wrap: wrap; gap: 14px 44px; padding-bottom: 14px; } .adm-sum3 div { display: flex; flex-direction: column; } .adm-sum3 b { font-size: var(--text-2xl); font-weight: 600; letter-spacing: -.02em; font-variant-numeric: tabular-nums; } .adm-sum3 span { color: var(--text-muted); }
.adm-svc { display: grid; grid-template-columns: 200px minmax(0, 1fr) 190px 110px 64px; column-gap: 18px; align-items: center; padding: 8px 0; border-bottom: 1px solid var(--divider); }
.adm-svc-h { color: var(--text-dim); font-size: var(--text-xs); padding: 6px 0; } .adm-svc-n b { font-weight: 600; display: block; } .adm-svc small, .adm-use small { color: var(--text-dim); font-size: var(--text-xs); display: block; }
.adm-svc-now { color: var(--text-muted); white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
.adm-cost { text-align: right; font-weight: 500; font-variant-numeric: tabular-nums; } .adm-set { border: 0; background: none; padding: 0; font: inherit; font-weight: 500; cursor: pointer; text-decoration: underline; text-decoration-style: dotted; text-underline-offset: 3px; color: var(--text); } .adm-set.adm-dim { color: var(--text-dim); }
.adm-bill-in { width: 100%; height: 26px; padding: 0 6px; border: 1px solid var(--border-strong); border-radius: var(--r-sm); background: var(--surface); color: var(--text); font: inherit; text-align: right; }
.adm-use i { display: block; height: 4px; border-radius: 2px; background: var(--surface-elev); margin-bottom: 3px; overflow: hidden; } .adm-use u { display: block; height: 100%; background: var(--text); width: 0; transition: width .5s var(--ease); } .adm-use u.adm-bg-amb { background: var(--warning); }
.adm-pill { justify-self: end; font-size: var(--text-xs); font-weight: 500; } .adm-note { color: var(--text-dim); font-size: var(--text-xs); margin: 12px 0 0; max-width: 70ch; }
.adm-mm aside section { padding-bottom: 18px; }
.adm-hbar { display: grid; grid-template-columns: 1fr auto; gap: 2px 10px; padding: 4px 0; } .adm-hbar span { color: var(--text-muted); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; } .adm-hbar b { font-weight: 500; font-variant-numeric: tabular-nums; } .adm-hbar i { grid-column: 1 / 3; height: 4px; border-radius: 2px; display: block; width: 0; transition: width .5s var(--ease); }

.adm-rp-head, .adm-rp-read { display: flex; justify-content: space-between; align-items: flex-end; gap: 16px; flex-wrap: wrap; } .adm-rp-head { align-items: center; padding-bottom: 14px; border-bottom: 1px solid var(--divider); }
.adm-rp-day { display: flex; align-items: center; gap: 10px; } .adm-rp-read { padding: 16px 0 12px; }
.adm-rp-figs { display: flex; gap: 28px; flex-wrap: wrap; } .adm-rp-figs div { display: flex; flex-direction: column; } .adm-rp-figs span { color: var(--text-muted); font-size: var(--text-xs); } .adm-rp-figs b { font-size: var(--text-xl); font-weight: 600; font-variant-numeric: tabular-nums; }
.adm-rp-lanes { position: relative; border-top: 1px solid var(--divider); touch-action: none; cursor: ew-resize; user-select: none; }
.adm-rp-lane, .adm-rp-hours { display: grid; grid-template-columns: 140px minmax(0, 1fr); align-items: end; border-bottom: 1px solid var(--divider); } .adm-rp-lane > span { align-self: center; font-weight: 500; }
.adm-rp-lane > div { display: flex; align-items: flex-end; gap: 1px; height: 52px; padding-top: 6px; } .adm-rp-lane i { flex: 1; min-height: 0; border-radius: 1px 1px 0 0; transition: opacity .15s; } .adm-rp-lane i.late { opacity: .2; }
.adm-rp-hours > div { display: grid; grid-template-columns: repeat(8, 1fr); color: var(--text-dim); font-size: var(--text-xs); padding: 6px 0; }
.adm-rp-head-line { position: absolute; top: 0; bottom: 0; width: 1px; background: var(--text); pointer-events: none; } .adm-rp-head-line.end b { left: auto; right: 4px; } .adm-rp-head-line b { position: absolute; top: 4px; left: 4px; padding: 1px 6px; border-radius: var(--r-sm); background: var(--text); color: var(--bg); font-size: var(--text-xs); white-space: nowrap; }
.adm-rp-low { display: grid; grid-template-columns: 1fr 1fr; gap: 36px; padding-top: 18px; }

.adm-tape { flex: none; height: 38px; border-top: 1px solid var(--divider); overflow: hidden; position: relative; background: var(--bg-soft); }
.adm-track:empty::before { content: "No student activity in the latest records"; padding: 0 var(--sp-6); color: var(--text-dim); font-size: var(--text-sm); white-space: nowrap; }
.adm-track { display: flex; position: absolute; top: 0; left: 0; height: 100%; align-items: center; will-change: transform; }
.adm-ev { display: flex; gap: 8px; padding: 0 20px; white-space: nowrap; border-right: 1px solid var(--divider); height: 100%; align-items: center; }
.adm-ev time { color: var(--text-dim); font-family: var(--font-mono); font-size: var(--text-xs); } .adm-ev em { font-style: normal; color: var(--text-dim); }
.adm-jump-veil { position: fixed; inset: 0; z-index: 90; background: var(--bg-subtle); display: grid; justify-items: center; align-content: start; padding-top: 14vh; }
.adm-jump { width: min(520px, 92vw); border: 1px solid var(--border-strong); border-radius: var(--r-md); background: var(--surface); overflow: hidden; }
.adm-jump input { width: 100%; height: 46px; padding: 0 16px; border: 0; border-bottom: 1px solid var(--divider); background: none; color: var(--text); font: inherit; font-size: var(--text-base); outline: 0; }
.adm-jump-list { padding: 6px; } .adm-jump-list button { display: flex; justify-content: space-between; width: 100%; padding: 8px 10px; border: 0; border-radius: var(--r-sm); background: none; color: var(--text); font: inherit; cursor: pointer; } .adm-jump-list button.on, .adm-jump-list button:hover { background: var(--surface-elev); } .adm-jump-list small { color: var(--text-dim); } .adm-jump-list p { padding: 8px 10px; margin: 0; }
/* A short window: the Deck scrolls instead of squeezing its panes. The shell sets .adm-short from the scaled height. */
@media (min-width: 900px) {
  .adm-short .adm-deck { height: auto; grid-template-rows: auto auto auto; padding-bottom: var(--sp-4); }
  .adm-short .adm-bars { min-height: 210px; }
  .adm-short .adm-quad { grid-template-rows: auto auto; } .adm-short .adm-quad > div { overflow: visible; padding-bottom: 10px; }
  .adm-short .adm-low > div, .adm-short .adm-low > div:last-child { overflow: hidden; max-height: 330px; padding-bottom: 10px; }
}
@media (prefers-reduced-motion: reduce) { .adm-roll i, .adm-g .new { animation: none; } .adm-bars i, .adm-fun u, .adm-use u, .adm-hbar i { transition: none; } }
@media (max-width: 899px) {
  .adm-top { padding: 0 12px; gap: 8px; } .adm-top > div { gap: 8px; } .adm-top > div:first-child { flex: 1; } .adm-top > div:last-child { flex: none; } .adm-top h1, .adm-btn kbd, .adm-live span, .adm-hide-s { display: none; } .adm-show-s { display: inline; } .adm-sub { padding: 6px 12px; }
  .adm-pane { padding: 12px 14px 24px; }
  .adm-deck { display: block; height: auto; padding: 12px 14px; }
  .adm-tiles { display: flex; overflow-x: auto; scroll-snap-type: x mandatory; scrollbar-width: none; } .adm-tile { flex: 0 0 62%; scroll-snap-align: center; } .adm-tile kbd { visibility: hidden; }
  .adm-mid { display: block; } .adm-read { flex-direction: column; align-items: flex-start; gap: 6px; } .adm-bars { height: 140px; gap: 2px; }
  .adm-quad { display: block; margin-top: 16px; } .adm-quad > div, .adm-quad > div:nth-child(n+3) { border-left: 0; padding: 12px 0 6px; border-top: 1px solid var(--divider); }
  .adm-low { display: block; } .adm-low > div, .adm-low > div:first-child { border-left: 0; padding: 12px 0 6px; border-top: 1px solid var(--divider); max-height: 260px; }
  .adm-g-tr { grid-template-columns: 62px 34px 1fr 34px 92px; } .adm-g-tr > span:nth-child(6n) { display: none; } .adm-g-su { grid-template-columns: 46px 1fr 1fr; } .adm-g-su > span:nth-child(4n) { display: none; }
  .adm-mm { display: block; } .adm-svc { grid-template-columns: 1fr auto; row-gap: 4px; } .adm-svc-h, .adm-svc-now, .adm-pill { display: none; } .adm-use { grid-column: 1 / 3; grid-row: 2; } .adm-cost { grid-column: 2; grid-row: 1; } .adm-mm aside { margin-top: 20px; }
  .adm-rp-lane, .adm-rp-hours { grid-template-columns: minmax(0, 1fr); } .adm-rp-hours > span { display: none; } .adm-rp-lane > span { font-size: var(--text-xs); color: var(--text-muted); padding-top: 6px; } .adm-rp-lane > div { height: 40px; padding-top: 2px; } .adm-rp-low { display: block; } .adm-rp-low > div { padding-bottom: 18px; } .adm-rp-figs { gap: 14px 22px; }
}`;
  document.head.appendChild(el);
}
