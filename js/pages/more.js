// =============================================================================
// More, new look: the page behind the fourth tab (/portfolio?view=more), and
// "Lately", the whole list behind its "See all" (/portfolio?view=lately).
//
// Everything the menu drawer holds, as a page: it can be scrolled, it has an
// address, and Back means something. Guests keep the drawer. Drawn after the
// app's page (handover/more-and-inbox.md).
//
// The page is drawn once. What comes later (prices, the grade, pins, waiting
// orders, notices) is written into its own place.
// =============================================================================

import { yearIfOld } from "../dates.js";
import { getState, subscribe, setSettings, getPortfolioValue, pricesOnWay, accountKnown } from "../state.js";
import { PRICE_ON_ITS_WAY } from "../data/splitDay.js";
import { marketStatus } from "../data/prices.js";
import { getQuoteBatch, onQuotesUpdated } from "../data/marketData.js";
import { heldNow, dayMove, dayMoveWords, soldOut, loadFundMoves } from "../data/portfolioDay.js";
import { ensureUniverseLoaded, ensureMfUniverseLoaded } from "../data/universeLoader.js";
import { listPendingOrders, onOrdersChanged } from "../features/limitOrders.js";
import { onInbox, unreadCount, loadInbox, inboxItems } from "../features/notifications.js";
import { chooseLook, u2View } from "../features/ui2.js";
import { formatPrice, formatQty, deltaClass } from "../money.js";
import { received, rateWords, sharesWords } from "../data/dividends.js";
import { icon } from "../components/icons.js";
import { openPickSheet } from "../components/pickSheet.js";
import { askChoice } from "../components/askChoice.js";
import { logOut } from "../components/nav.js";
import { escapeHtml, escapeAttr } from "./stock/html.js";
import { tradeName, isFund, istDay, clockWords, daysSince } from "./portfolio/trades.js";

const DAY = 86_400_000;
const THEMES = [["system", "Follows device"], ["light", "Light"], ["dark", "Dark"]];
const themeNow = () => { const s = getState().settings; return !s.themeChosen ? "system" : s.theme; };
const initials = (name) => { const p = String(name || "S").trim().split(/\s+/); return ((p[0]?.[0] || "S") + (p[1]?.[0] || "")).toUpperCase(); };
const FACE = { green: "green", blue: "blue", purple: "purple", saffron: "saffron" };

/** "10:42" today, then "Yesterday", then "12 Dec". */
function shortWhen(ms) {
  const days = Math.round((Date.parse(istDay(Date.now())) - Date.parse(istDay(ms))) / DAY);
  if (days <= 0) return clockWords(ms);
  if (days === 1) return "Yesterday";
  return new Date(ms).toLocaleDateString("en-GB", { day: "numeric", month: "short", ...yearIfOld(ms), timeZone: "Asia/Kolkata" });
}

/** What happened, newest first: trades, pins earned, weekly report cards and
 *  orders that ran out of time. `pins` comes from newestPins(). */
function logItems(pins) {
  const trades = (getState().transactions || []).map((t) => ({
    kind: "trades", ts: t.ts, ic: t.side === "BUY" ? "plus" : "minus", tone: t.side === "BUY" ? "green" : "red",
    title: `${t.side === "BUY" ? "Bought" : "Sold"} ${formatQty(t.qty)} ${isFund(t.symbol) ? (Number(t.qty) === 1 ? "unit" : "units") : (Number(t.qty) === 1 ? "share" : "shares")} of ${tradeName(t.symbol)}`,
    sub: `At ${formatPrice(t.pricePaise)}, ${formatPrice(t.valuePaise ?? Math.round(t.qty * t.pricePaise))} in all`, href: `/portfolio?view=trades&stock=${encodeURIComponent(t.symbol)}`,
  }));
  const divs = received(getState().dividends).map((d) => ({
    kind: "trades", ts: d.ts, ic: "bank", tone: "green", title: `Dividend from ${tradeName(d.symbol)}`,
    sub: `${rateWords(d.rupees)} a share on ${sharesWords(d.qty)}, ${formatPrice(d.valuePaise)} in all`, href: `/portfolio?view=trades&stock=${encodeURIComponent(d.symbol)}`,
  }));
  const got = pins.map((p) => ({ kind: "pins", ts: Date.parse(p.at), ic: "shield", tone: "c4", title: `Pin earned: ${p.name}`, sub: p.why, href: "/report-card#achievements" }));
  const notes = inboxItems().filter((n) => n.kind === "weekly_report" || n.kind === "order_expiring" || n.kind === "order_expired").map((n) => ({
    kind: "notes", ts: Date.parse(n.created_at), ic: n.kind === "weekly_report" ? "card" : "hourglass", tone: n.kind === "weekly_report" ? "gold" : "", title: n.title, sub: n.body,
    href: n.kind === "weekly_report" ? "/report-card" : "/orders",
  }));
  return [...trades, ...divs, ...got, ...notes].filter((x) => x.ts > 0).sort((a, b) => b.ts - a.ts);
}
const logRows = (list, when) => `<ul>${list.map((x) => `<li><a href="${escapeAttr(x.href)}"><i class="y2-ico ${x.tone}">${icon(x.ic, { size: 20 })}</i><span><b>${escapeHtml(x.title)}</b>${x.sub ? `<span class="u-num">${escapeHtml(x.sub)}</span>` : ""}</span><time>${escapeHtml(when(x.ts))}</time></a></li>`).join("")}</ul>`;
const noLog = `<p><b>Nothing has happened yet</b>Your first trade, your pins and your weekly report card are listed here as they come.</p>`;

/** The last month of saved totals as one small line; "" with fewer than two points. */
function monthLine(state, live) {
  const from = Date.now() - 30 * DAY;
  const pts = (state.portfolioHistory || []).map((r) => ({ t: Number(r.ts), v: Number(r.valuePaise) }))
    .filter((p) => p.t >= from && p.v > 0).sort((a, b) => a.t - b.t);
  if (live > 0) pts.push({ t: Date.now(), v: live });
  if (pts.length < 2) return "";
  const lo = Math.min(...pts.map((p) => p.v)), hi = Math.max(...pts.map((p) => p.v)), t0 = pts[0].t, dt = Math.max(1, pts[pts.length - 1].t - t0);
  const d = pts.map((p) => `${(2 + ((p.t - t0) / dt) * 120).toFixed(1)},${(hi === lo ? 24 : 44 - ((p.v - lo) / (hi - lo)) * 40).toFixed(1)}`).join(" ");
  return `<svg class="y2-line ${pts[pts.length - 1].v >= pts[0].v ? "up" : "down"}" viewBox="0 0 124 48" width="124" height="48" aria-hidden="true"><polyline points="${d}"/></svg>`;
}

function marketWords() {
  const ms = marketStatus();
  if (ms.open) return ["Market open till 15:30", "on"];
  if (ms.state === "pre-open") return ["Pre-open till 09:15", ""];
  const next = String(ms.nextOpenLabel || "").replace(/\s*IST$/, "").replace(/\s+at\s+/, " ").replace(/\b(\d):(\d\d) AM\b/i, "0$1:$2").replace(/\s*AM$/i, "");
  return [next ? `Closed. ${next}` : "Closed", ""];
}

const tile = (href, ic, tone, word, slot, track) => `<a class="y2-tile" href="${href}" data-track="${track}"><span class="top"><i class="y2-ico ${tone}">${icon(ic, { size: 20 })}</i><b class="u-num" data-n="${slot}"></b></span><span>${word}</span></a>`;
const rowOf = (tag, attrs, ic, word, right = "", cls = "") => `<${tag} class="y2-row${cls}" ${attrs}>${icon(ic, { size: 22 })}<b>${word}</b>${right}${cls ? "" : icon("next", { size: 20 })}</${tag}>`;

export function renderMore(main) {
  const state = getState();
  const u = state.user || {};
  let gone = false;
  document.documentElement.setAttribute("data-u2page", "more");
  const place = [u.school, u.classCode].filter(Boolean).join(", ") || (u.username ? `@${u.username}` : "");
  main.innerHTML = `<div class="y2">
    <h1 class="sr-only">More</h1>
    <a class="y2-name" href="/settings" data-track="more_settings_name"><i class="y2-face ${FACE[u.avatarColor] || "blue"}" aria-hidden="true">${escapeHtml(initials(u.displayName || u.username))}</i>
      <span><b>${escapeHtml(u.displayName || u.username || "")}</b><span>${escapeHtml(place)}</span></span>${icon("next", { size: 20 })}</a>
    <a class="y2-card y2-pf" href="/portfolio" data-track="more_portfolio"><span class="head"><span>Portfolio</span><span data-hours></span></span>
      <span class="body"><span><b class="u-num" data-pf-value></b><span class="day u-num" data-day>&nbsp;</span></span><span data-month></span></span></a>
    <div class="y2-two">
      <a class="y2-card" href="/report-card" data-track="more_report_card" data-grade><i class="y2-ring skeleton"></i><span>Report card</span><b>&nbsp;</b><small>&nbsp;</small></a>
      <a class="y2-card" href="/report-card#achievements" data-track="more_achievements" data-pins><i class="y2-pins"></i><span>Achievements</span><b>&nbsp;</b><small>&nbsp;</small></a>
    </div>
    <nav class="y2-tiles" aria-label="Pages">
      ${tile("/portfolio?view=inbox", "bell", "c4", "Inbox", "inbox", "more_inbox")}${tile("/orders", "hourglass", "c3", "Waiting orders", "orders", "more_orders")}${tile("/portfolio?view=trades", "clock", "c1", "Trade history", "trades", "more_trades")}
      ${tile("/news", "news", "c2", "News", "", "more_news")}${tile("/crash-replay", "replay", "red", "Crash replay", "", "more_replay")}${tile("/learn", "book", "c5", "Guides", "", "more_guides")}
    </nav>
    <section class="y2-late"><div class="head"><h2>Lately</h2><a href="/portfolio?view=lately" data-track="more_lately_all" data-all hidden>See all${icon("next", { size: 16 })}</a></div><div data-late></div></section>
    <div class="y2-rows">
      ${rowOf("a", `href="/stocks" data-track="more_watchlist"`, "save", "Watchlist", `<span class="u-num">${(state.watchlist || []).length || ""}</span>`)}
      ${rowOf("a", `href="/portfolio?open=value" data-track="more_value"`, "rise", "Value over time")}
      ${rowOf("a", `href="/settings" data-track="more_settings"`, "tune", "Settings")}
      ${rowOf("button", `type="button" data-do="theme" data-track="more_theme"`, "moon", "Theme", `<span data-theme-word></span>`)}
      ${rowOf("a", `href="/contact" data-track="more_help"`, "mail", "Help and contact")}
      ${rowOf("button", `type="button" data-do="look" data-track="look_switch_more"`, "replay", "Back to the old look")}
      ${rowOf("button", `type="button" data-do="out" data-track="more_logout"`, "leave", "Log out", "", " out")}
    </div>
    <p class="y2-foot">Virtual money: no real shares are bought or sold.</p>
  </div>`;
  const page = main.firstElementChild;
  const put = (sel, html) => { const el = page.querySelector(sel); if (el && el.__html !== html) { el.innerHTML = html; el.__html = html; } };

  function money() {
    const st = getState(), held = heldNow(st), total = getPortfolioValue(st), known = accountKnown(st);
    put("[data-pf-value]", !known ? "…" : pricesOnWay(st).length ? PRICE_ON_ITS_WAY : escapeHtml(formatPrice(total)));
    const ready = held.every((h) => h.priceReady), ms = marketStatus();
    const day = ready ? dayMove(st, held) : null;
    put("[data-day]", !known ? "&nbsp;" : day ? `<b class="${deltaClass(day.paise)}">${formatPrice(day.paise, { sign: true })}</b> ${ms.open ? "today" : "last session"}${day.sold || day.funds ? `, ${dayMoveWords(day)}` : ""}`
      : held.length ? "&nbsp;" : st.transactions?.length ? "All of it is cash." : "Nothing bought yet. All of it is cash.");
    put("[data-month]", monthLine(st, known && ready ? total : 0));
    const [words, on] = marketWords();
    put("[data-hours]", `<i class="${on}"></i>${escapeHtml(words)}`);
    put('[data-n="trades"]', st.transactions?.length ? st.transactions.length.toLocaleString("en-IN") : "");
    put("[data-theme-word]", THEMES.find(([k]) => k === themeNow())[1]);
  }
  let pins = [];
  function lately() {
    const all = logItems(pins);
    put("[data-late]", all.length ? logRows(all.slice(0, 3), shortWhen) : !accountKnown(getState()) ? "" : noLog);
    page.querySelector("[data-all]").hidden = all.length < 4;
  }
  async function grade() {
    let g = null;
    try { g = await (await import("./reportCardV4.js")).gradeNow(); } catch { /* said below */ }
    if (gone) return;
    const ring = (share, word) => `<svg class="y2-ring" viewBox="0 0 64 64" width="64" height="64" aria-hidden="true"><circle cx="32" cy="32" r="28"/><circle class="on" cx="32" cy="32" r="28" pathLength="100" stroke-dasharray="${share} 100" transform="rotate(-90 32 32)"/><text x="32" y="33" text-anchor="middle" dominant-baseline="central">${escapeHtml(word)}</text></svg>`;
    put("[data-grade]", !g ? `<i class="y2-ring">${icon("card", { size: 28 })}</i><span>Report card</span><b>Did not load</b><small>Open it to try again</small>`
      : g.graded ? `${ring(g.score, g.grade)}<span>Report card</span><b>${g.score} marks</b><small>Grade ${escapeHtml(g.grade)}, ${escapeHtml(g.title)}${g.best ? `<br>Best: ${escapeHtml(g.best)}` : ""}</small>`
      : `${ring((g.have / g.need) * 100, `${g.have}/${g.need}`)}<span>Report card</span><b>${g.have} of ${g.need} trades</b><small>Your first grade comes after ${g.need} trades</small>`);
  }
  async function board() {
    let p = null;
    try { p = await (await import("../achievements/ui.js")).newestPins(3); } catch { /* the card says nothing false */ }
    if (gone) return;
    if (!p) { put("[data-pins]", `<i class="y2-pins">${icon("shield", { size: 28 })}</i><span>Achievements</span><b>Your pins</b><small>Open the board</small>`); return; }
    pins = p.pins;
    put("[data-pins]", `<i class="y2-pins">${p.pins.length ? p.pins.map((x) => x.svg).join("") : icon("shield", { size: 28 })}</i><span>Achievements</span><b>${p.have} of ${p.of} pins</b><small>${p.pins.length ? `Latest: ${escapeHtml(p.pins[0].name)}` : "Your first one comes from a trade, a crash replay or a question to Saathi"}</small>`);
    lately();
  }
  const orders = () => listPendingOrders().then((list) => { if (!gone && list) put('[data-n="orders"]', list.length ? String(list.length) : ""); }).catch(() => {});

  page.addEventListener("click", async (e) => {
    const b = e.target.closest("[data-do]");
    if (!b) return;
    if (b.dataset.do === "look") { chooseLook(false); return; }
    if (b.dataset.do === "theme") {
      const v = await openPickSheet({ title: "Theme", options: THEMES.map(([value, label]) => ({ value, label })), value: themeNow() });
      if (v) { setSettings(v === "system" ? { themeChosen: false } : { theme: v, themeChosen: true }); money(); }
      return;
    }
    if (b.dataset.busy) return;
    if ((await askChoice({ title: "Log out?", body: "Your portfolio is saved. You need your username and password to come back.", okLabel: "Log out", cancelLabel: "Stay" })) !== "ok") return;
    b.dataset.busy = "1";
    b.querySelector("b").textContent = "Logging out…";
    await logOut();
  });

  money(); lately(); grade(); board(); orders(); loadInbox();
  const syms = [...new Set([...Object.keys(state.holdings || {}), ...soldOut(state)])];
  loadFundMoves(state, () => { if (!gone) money(); }).catch(() => {});
  if (syms.length) getQuoteBatch(syms).then(() => { if (!gone) money(); }).catch(() => {});
  const names = [...new Set((state.transactions || []).map((t) => t.symbol))];
  if (names.some((s) => !isFund(s))) ensureUniverseLoaded().then(() => { if (!gone) { money(); lately(); } }).catch(() => {});
  if (names.some(isFund)) ensureMfUniverseLoaded().then(() => { if (!gone) { money(); lately(); } }).catch(() => {});
  let queued = false;
  const soon = () => { if (queued || gone) return; queued = true; setTimeout(() => { queued = false; if (!gone) { money(); lately(); } }, 60); };
  const off = [subscribe(soon), onQuotesUpdated(soon), onOrdersChanged(orders), onInbox(() => {
    const n = unreadCount();
    put('[data-n="inbox"]', n ? `<i class="new">${n > 99 ? "99+" : n}</i><span class="sr-only"> new</span>` : "");
    lately();
  })];
  window.addEventListener("ss:navigate", () => {
    gone = true;
    off.forEach((f) => f?.());
    if (u2View() !== "more") document.documentElement.removeAttribute("data-u2page");
  }, { once: true });
}

const KINDS = [["all", "All"], ["trades", "Trades"], ["pins", "Pins"], ["notes", "Notices"]];
const PAGE = 100;
function dayWord(ms) {
  const d = daysSince(ms);
  return d <= 0 ? "Today" : d === 1 ? "Yesterday" : new Date(ms).toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "Asia/Kolkata", ...(istDay(ms).slice(0, 4) === istDay(Date.now()).slice(0, 4) ? {} : { year: "numeric" }) });
}

/** Everything that happened, day by day, with a filter. */
export function renderLately(main) {
  let gone = false, pins = [], kind = "all", shown = PAGE, html = "";
  document.documentElement.setAttribute("data-u2page", "lately");
  main.innerHTML = `<div class="i2 y2-all"><header class="t2-bar"><a class="u-tap" href="/portfolio?view=more" data-back aria-label="Back">${icon("back")}</a><h1>Lately</h1></header>
    <div class="i2-chips" role="group" aria-label="What to show">${KINDS.map(([key, word]) => `<button type="button" class="u-chip${key === kind ? " on" : ""}" data-chip="${key}" aria-pressed="${key === kind}">${word}</button>`).join("")}</div>
    <div class="y2-late" data-log></div></div>`;
  const page = main.firstElementChild, log = page.querySelector("[data-log]");
  function draw() {
    if (gone) return;
    const every = logItems(pins), all = kind === "all" ? every : every.filter((x) => x.kind === kind);
    const days = [];
    for (const x of all.slice(0, shown)) { const d = istDay(x.ts); if (days[days.length - 1]?.d !== d) days.push({ d, list: [] }); days[days.length - 1].list.push(x); }
    page.querySelector(".i2-chips").hidden = !every.length;
    const now = all.length ? days.map((g) => `<h2>${dayWord(g.list[0].ts)}</h2>${logRows(g.list, clockWords)}`).join("") + (all.length > shown ? `<button type="button" class="u-pb line" data-next>Show ${Math.min(PAGE, all.length - shown)} more</button>` : "")
      : every.length ? `<p>Nothing here right now.</p>` : accountKnown(getState()) ? noLog : "";
    if (now !== html) { log.innerHTML = now; html = now; }
  }
  page.addEventListener("click", (e) => {
    if (e.target.closest("[data-back]")) { if (window.navigation?.canGoBack) { e.preventDefault(); history.back(); } return; }
    const c = e.target.closest("[data-chip]");
    if (c) {
      kind = c.dataset.chip; shown = PAGE;
      page.querySelectorAll("[data-chip]").forEach((b) => { b.classList.toggle("on", b === c); b.setAttribute("aria-pressed", String(b === c)); });
      draw();
    } else if (e.target.closest("[data-next]")) { shown += PAGE; draw(); }
  });
  draw();
  import("../achievements/ui.js").then((m) => m.newestPins(999)).then((p) => { if (p) { pins = p.pins; draw(); } }).catch(() => {});
  const names = [...new Set((getState().transactions || []).map((t) => t.symbol))];
  if (names.some((s) => !isFund(s))) ensureUniverseLoaded().then(draw).catch(() => {});
  if (names.some(isFund)) ensureMfUniverseLoaded().then(draw).catch(() => {});
  let queued = false;
  const off = [subscribe(() => { if (queued) return; queued = true; setTimeout(() => { queued = false; draw(); }, 60); }), onInbox(draw)];
  loadInbox();
  window.addEventListener("ss:navigate", () => {
    gone = true;
    off.forEach((f) => f?.());
    if (u2View() !== "lately") document.documentElement.removeAttribute("data-u2page");
  }, { once: true });
}
