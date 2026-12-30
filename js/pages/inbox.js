// =============================================================================
// Inbox, new look: the bell's notices as a page on phones (/portfolio?view=inbox).
// The rows, the live updates and the push switch are the ones of
// js/features/notifications.js; wide screens keep the bell's panel.
//
// "Marked as read" can be undone, and the server cannot take a mark back. So
// the mark is sent once the Undo line is gone or the page is left.
// =============================================================================

import { getState } from "../state.js";
import { onInbox, loadInbox, inboxItems, inboxState, holdRead, pushSupported, pushState, enablePush, needsHomeScreen } from "../features/notifications.js";
import { u2View } from "../features/ui2.js";
import { heldNow } from "../data/portfolioDay.js";
import { getInstrument } from "../data/universe.js";
import { ensureUniverseLoaded, ensureMfUniverseLoaded } from "../data/universeLoader.js";
import { getQuoteBatch } from "../data/marketData.js";
import { formatPrice, deltaClass } from "../money.js";
import { icon } from "../components/icons.js";
import { morphHtml } from "../components/morph.js";
import { toast } from "../components/toast.js";
import { go } from "../navigation.js";
import { escapeHtml, escapeAttr } from "./stock/html.js";
import { pin } from "./stock/view2.js";
import { isFund, istDay, clockWords } from "./portfolio/trades.js";

const DAY = 86_400_000;
const KIND = {
  order_filled: ["check", "green"], order_allotted: ["check", "green"], order_expiring: ["hourglass", "c4"], order_expired: ["clock", ""],
  dividend: ["bank", "green"], order_cancelled: ["close", "c4"], weekly_report: ["card", "gold"], daily_recap: ["pie", "c2"], achievement: ["shield", "c4"], achievement_summary: ["shield", "c4"],
};
const CATS = { orders: "Orders", recap: "Recaps", achievements: "Pins", coach: "Saathi", account: "Account" };
const WORD = { orders: "Order", recap: "Recap", achievements: "Pin", coach: "Saathi", account: "Account" };
const symbolOf = (n) => { const m = /^\/stocks\/([^/?#]+)$/.exec(n.url || ""); try { return m ? decodeURIComponent(m[1]) : ""; } catch { return ""; } };

/** The words of a notice's buttons; the first is where a tap on the notice goes. */
function doors(n) {
  const sym = symbolOf(n);
  if (sym) return [["Stock page", n.url], ["Trade history", `/portfolio?view=trades&stock=${encodeURIComponent(sym)}`]].map((d, i) => (i === 0 && isFund(sym) ? ["Fund page", d[1]] : d));
  if ((n.url || "").startsWith("/portfolio?refund=")) return [["Take it back", n.url]];   // opens the message again (noticeModal.js)
  if (n.kind === "order_expiring") return [["See waiting orders", "/orders"]];
  if (n.kind === "dividend") return [["Trade history", n.url]];
  if (n.kind === "weekly_report") return [["Open report card", "/report-card"]];
  if (n.category === "achievements") return [["See your pins", "/report-card#achievements"]];
  if (n.url === "/portfolio" || n.url === "/orders") return [["See your portfolio", "/portfolio"]];
  return n.url ? [["Open", n.url]] : [];
}

const many = (n, one, more) => `${n} ${n === 1 ? one : more}`;
/** "4 new: 1 order filled, your weekly report card and 1 new pin." */
function saathiLine(items) {
  const fresh = items.filter((n) => !n.read_at);
  if (!fresh.length) return "Nothing new. Everything here is read.";
  const c = (f) => fresh.filter(f).length;
  const filled = c((n) => n.kind === "order_filled"), orders = c((n) => n.category === "orders") - filled, week = c((n) => n.kind === "weekly_report");
  const daily = c((n) => n.kind === "daily_recap"), pins = c((n) => n.category === "achievements");
  const rest = fresh.length - filled - orders - week - daily - pins;
  const bits = [filled && many(filled, "order filled", "orders filled"), orders && many(orders, "notice about an order", "notices about orders"), week && (week === 1 ? "your weekly report card" : `${week} weekly report cards`),
    daily && many(daily, "daily update", "daily updates"), pins && many(pins, "new pin", "new pins"), rest && many(rest, "other notice", "other notices")].filter(Boolean);
  return `${fresh.length} new: ${bits.length > 1 ? `${bits.slice(0, -1).join(", ")} and ${bits[bits.length - 1]}` : bits[0]}.`;
}

function dayHead(day) {
  const ago = Math.round((Date.parse(istDay(Date.now())) - Date.parse(day)) / DAY);
  const d = new Date(day + "T00:00:00Z").toLocaleDateString("en-GB", { weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).replace(",", "");
  return ago === 0 ? `<b>Today</b> ${d}` : ago === 1 ? `<b>Yesterday</b> ${d}` : `<b>${d}</b>`;
}

function notice(n, held, first) {
  const [ic, tone] = KIND[n.kind] || ["mail", ""];
  const sym = symbolOf(n), inst = sym ? getInstrument(sym) : null, h = sym ? held.get(sym) : null;
  const badge = `<i class="y2-ico ${tone}">${icon(ic, { size: sym ? 14 : 20 })}</i>`;
  const fresh = !n.read_at, links = doors(n);
  const now = fresh && h?.priceReady ? (() => {
    const pl = h.value - Math.round(Number(h.h.qty) * Number(h.h.avgCostPaise));
    return `<p class="now"><span>Your holding now</span><b class="u-num">${formatPrice(h.value)}</b>${Number.isFinite(pl) ? ` <i class="u-num ${deltaClass(pl)}">${formatPrice(pl, { sign: true })}</i>` : ""}</p>`;
  })() : "";
  return `<li class="i2-n${fresh ? " new" : ""}" data-id="${escapeAttr(n.id)}">
      <span class="left${sym ? " logo" : ""}">${sym ? pin(inst, sym) : ""}${badge}</span>
      <div><p class="meta">${fresh ? "<b>New</b> " : ""}${WORD[n.category] || "Notice"}, ${clockWords(Date.parse(n.created_at))}</p>
        <button type="button" class="ttl" data-open>${escapeHtml(n.title)}</button>${n.body ? `<p class="text">${escapeHtml(n.body)}</p>` : ""}${now}
        ${links.length ? `<p class="doors">${links.map(([w, url]) => `<a href="${escapeAttr(url)}" data-door>${w}</a>`).join("")}</p>` : ""}</div>
      ${fresh ? `<button type="button" class="tick" data-tick aria-label="Mark as read: ${escapeAttr(n.title)}">${icon("check", { size: 20 })}</button>` : ""}
    </li>`;
}

export function renderInbox(main) {
  let gone = false, chip = "all", keep = null, push = "", undo = null, timer = 0;
  document.documentElement.setAttribute("data-u2page", "inbox");
  main.innerHTML = `<div class="i2"></div>`;
  const page = main.firstElementChild;

  const pushCard = () => push === "off" ? (needsHomeScreen()
    ? `<div class="i2-push"><b>Get these on your iPhone</b><p>Tap Share, then "Add to Home Screen", and open StockSaathi from there. iPhones only send alerts to apps on the Home Screen.</p></div>`
    : `<div class="i2-push"><b>Get these on your phone</b><p>Know the moment an order fills, even with the app closed. Quiet between 10 pm and 7 am.</p><button type="button" class="u-pb plain" data-push data-track="inbox_push">Turn on</button></div>`)
    : push === "blocked" ? `<div class="i2-push"><p>Notifications are blocked for this site. Allow them in your browser's site settings to get alerts.</p></div>` : "";

  function draw() {
    if (gone) return;
    const all = inboxItems(), st = inboxState(), n = all.filter((x) => !x.read_at).length;
    const held = new Map(heldNow(getState()).map((h) => [h.sym, h]));
    const cats = Object.keys(CATS).filter((c) => all.some((x) => x.category === c));
    const list = all.filter((x) => (chip === "all" ? true : chip === "new" ? !x.read_at || keep?.has(x.id) : x.category === chip));
    let day = "", body = "";
    for (const x of list) {
      const d = istDay(Date.parse(x.created_at));
      if (d !== day) { body += `${day ? "</ul>" : ""}<h2>${dayHead(d)}</h2><ul>`; day = d; }
      body += notice(x, held);
    }
    if (day) body += "</ul>";
    const mid = (title, text, button = "") => `<div class="i2-mid" role="status"><b>${title}</b><p>${text}</p>${button}</div>`;
    if (!all.length) body = st === "failed" ? mid("Notifications did not load", "Something went wrong on our side, or the internet is gone.", `<button type="button" class="u-pb line" data-again>Try again</button>`)
      : st === "loading" ? `<div class="i2-wait" role="status" aria-label="Loading your notifications">${"<i class='skeleton'></i>".repeat(4)}</div>`
      : mid("You're all caught up", "Order fills, refunds and other updates show up here.");
    else if (!list.length) body = mid("Nothing here right now.", "");
    const c = (key, word) => `<button type="button" class="u-chip${chip === key ? " on" : ""}" data-chip="${key}" aria-pressed="${chip === key}">${word}</button>`;
    morphHtml(page, `<header class="t2-bar"><a class="u-tap" href="/portfolio?view=more" data-back aria-label="Back">${icon("back")}</a><h1>Inbox</h1>
        ${n ? `<button type="button" class="i2-all" data-all data-track="inbox_all_read">Mark all read</button>` : ""}
        <a class="u-tap" href="/settings#notifications" data-track="inbox_settings" aria-label="Alert settings">${icon("tune")}</a></header>
      ${pushCard()}
      ${all.length ? `<p class="i2-say"><b>Saathi</b><span>${saathiLine(all)}</span></p>
      <div class="i2-chips" role="group" aria-label="Show">${c("all", "All")}${n || chip === "new" ? c("new", `New${n ? ` ${n}` : ""}`) : ""}${cats.map((k) => c(k, CATS[k])).join("")}</div>` : ""}
      <div class="i2-list">${body}</div>
      <div class="i2-undo" role="status" data-undo-bar${undo ? "" : " hidden"}>${undo ? `<span>${undo.n === 1 ? "Marked as read." : `${undo.n} marked as read.`}</span><button type="button" data-undo>Undo</button>` : ""}</div>`);
  }
  const settle = () => { clearTimeout(timer); const u = undo; undo = null; u?.send(); };
  function read(ids, quiet) {
    settle();
    const held = holdRead(ids);
    if (!held.n) return;
    if (quiet) { held.send(); return; }
    undo = held;
    timer = setTimeout(() => { settle(); draw(); }, 5000);
    draw();
  }
  function onClick(e) {
    const row = e.target.closest(".i2-n"), item = row && inboxItems().find((x) => String(x.id) === row.dataset.id);
    const hit = (sel) => e.target.closest(sel);
    if (hit("[data-back]")) { if (window.navigation?.canGoBack) { e.preventDefault(); history.back(); } return; }
    if (hit("[data-undo]")) { clearTimeout(timer); undo?.undo(); undo = null; draw(); return; }
    if (hit("[data-all]")) { read(null); return; }
    if (hit("[data-tick]")) { read([item.id]); return; }
    if (hit("[data-again]")) { loadInbox({ force: true }); return; }
    if (hit("[data-chip]")) {
      chip = hit("[data-chip]").dataset.chip;
      keep = chip === "new" ? new Set(inboxItems().filter((x) => !x.read_at).map((x) => x.id)) : null;
      draw();
      page.querySelector(".i2-chips")?.scrollIntoView({ block: "nearest" });
      return;
    }
    if (hit("[data-push]")) {
      const b = hit("[data-push]"); b.disabled = true; b.textContent = "Turning on…";
      enablePush().then((st) => { push = st; toast({ kind: st === "on" ? "success" : "info", message: st === "on" ? "Done. You'll get alerts on this device." : st === "blocked" ? "Notifications are blocked for this site in your browser settings." : "Not turned on." }); })
        .catch((err) => toast({ kind: "error", message: `Couldn't turn on alerts: ${err?.message || err}` })).finally(draw);
      return;
    }
    if (!item || !(hit("[data-open]") || hit("[data-door]"))) return;
    if (!item.read_at) read([item.id], true);
    import("../features/openTracking.js").then((m) => m.logNotifOpen(item.id, "bell")).catch(() => {});
    if (hit("[data-open]")) { const to = doors(item)[0]?.[1]; if (to) go(to); }
  }
  page.addEventListener("click", onClick);
  if (pushSupported()) pushState().then((st) => { push = st; draw(); }).catch(() => {});
  const off = onInbox(draw);
  loadInbox();
  const syms = [...new Set([...Object.keys(getState().holdings || {}), ...inboxItems().map(symbolOf).filter(Boolean)])];
  if (syms.some((s) => !isFund(s))) ensureUniverseLoaded().then(draw).catch(() => {});
  if (syms.some(isFund)) ensureMfUniverseLoaded().then(draw).catch(() => {});
  const own = Object.keys(getState().holdings || {});
  if (own.length) getQuoteBatch(own).then(draw).catch(() => {});
  window.addEventListener("pagehide", settle);
  window.addEventListener("ss:navigate", () => {
    gone = true; off(); settle();
    window.removeEventListener("pagehide", settle);
    if (u2View() !== "inbox") document.documentElement.removeAttribute("data-u2page");
  }, { once: true });
}
