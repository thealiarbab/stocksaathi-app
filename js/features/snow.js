// Christmas 2026: snow, lights, a hat on the logo and the closed shops card.
//
// One line in js/app.js loads this file; no other file knows about it. It draws
// on two canvases that let every tap through, adds one card to Home and one
// small off switch, and changes nothing else on the page. Drawing: our own.
//
// Any of the snow can be rolled into a ball, thrown and stacked; two or three balls on one another
// are a snowman (block B).
//
// It shows from 25 December 2026 until Ali takes it out: then remove its line in
// js/app.js. Only the closed shops card ends by itself, when 28 December 2026 begins
// in India by the site's own server clock: the market opens that day.
// If anything here throws, die() takes it all off the page.
import { serverNow, syncServerTime } from "../data/serverTime.js";

// Each part can be switched off here without touching the rest.
// snowman: rolling, the snowballs and the snowman (block B at the end); needs snow, the snowman also the card.
// wideFlakes: falling flakes on wide windows too. Off: there the snow only lies.
const PART = { card: true, hat: true, lights: true, snow: true, wideFlakes: true, snowman: true };

const FROM = Date.parse("2026-12-25T00:00:00+05:30");
const CARD_UNTIL = Date.parse("2026-12-28T00:00:00+05:30");
const KEY = "xmas.snow.v1";            // { off }: a choice for this device, nothing about a person
const GROWN = "xmas.snow.grown";       // seconds of snowfall in this tab
const GROW_S = 30;                     // the pile is full after this many seconds
const REACH = 76, LIM = 150, TALL = 330;     // px above a card: the highest a heap may get, how high a single ball may stand, and how far up the words are read for a snowman
const IDLE_MS = 120000;                // nobody touched anything: stop
const MAX_PIXELS = 3e6;
const PACE = "xmas.snow.pace3";        // how far the snow has stepped down in this tab
// A window behind another one gets one frame a second from the browser: that says nothing about the PC.
const covered = (lap) => lap > 400 && !document.hasFocus();

const root = document.documentElement;
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
// Wide windows: the flakes are drawn at 1x, in strips that take turns.
const wide = matchMedia("(min-width: 901px)");
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
// Boxes where a student buys or sells, in both looks: nothing falls or lies there.
const PRESS = "a,button,input,select,textarea,label,summary,[role=button],[role=tab],[tabindex='0'],[onclick]";
const KNOB = "a,button,[role=button],[role=tab],summary", TRADE = /^\W*(buy|sell|invest|redeem|place|confirm)\b/i;      // small things to press; those that trade carry no snow either
const ORDER = ".trade-box, .o2, .s2-side, .s2-sheet, .s2-dock, #event-marquee-root";
const rnd = (a, b) => a + Math.random() * (b - a);
const inTime = () => { const n = +serverNow(); return n >= FROM; };

let theme = null;                      // AbortController of the hat, card and switch
let snow = null;                       // everything that moves; null while it is off
let dead = false;
const timers = new Set();

const read = (store, key) => { try { return JSON.parse(store.getItem(key) || "null"); } catch { return null; } };
const write = (store, key, v) => { try { store.setItem(key, JSON.stringify(v)); } catch {} };
let saved = read(localStorage, KEY) || {};

// Every callback the browser calls goes through here.
const safe = (fn) => (...a) => { if (dead) return; try { return fn(...a); } catch (e) { die(e); } };
function every(ms, fn) { const id = setInterval(safe(fn), ms); timers.add(id); return id; }
function die(e) {
  if (dead) return;
  dead = true;
  try { stopAll(); } catch {}
  if (e) console.warn("[snow] switched itself off:", e);
}

// ---- where --------------------------------------------------------------
// none: admin. lights: legal pages, so the text reads well. full: the rest.
function pageMode() {
  const p = location.pathname;
  if (/^\/(a|vault)(\/|$)/.test(p) || root.classList.contains("adm-on")) return "none";
  if (/^\/(privacy|terms|grievance)\/?$/.test(p)) return "lights";
  return "full";
}
const isHome = () => /^\/portfolio\/?$/.test(location.pathname);

// ---- the hat, by style alone, so no redraw of the top bar can lose it -----
const HAT = "%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 28 24'%3E%3Cpath d='M4 17C5 8 10 2.500 16 2.500c4.500 0 7.500 2.500 8.500 7.500l-3.300 1.200C20.500 9 19.500 8 18.200 7.700 20 10.500 21 13.500 21.300 17Z' fill='%23E5484D'/%3E%3Cg fill='%23fff' stroke='%23C3CDE0' stroke-width='.8'%3E%3Crect x='1.500' y='15' width='22.500' height='6.500' rx='3.250'/%3E%3Ccircle cx='23.300' cy='11.300' r='3.100'/%3E%3C/g%3E%3C/svg%3E";
const PAGE_CSS = `
html:not(.adm-on) .brand-logo .logo-mark{position:relative;overflow:visible}
html:not(.adm-on) .brand-logo .logo-mark::after{content:"";position:absolute;left:38%;top:-42%;width:92%;height:80%;transform:rotate(16deg);background:url("data:image/svg+xml,${HAT}") center/contain no-repeat;pointer-events:none}`;
const LAYER_CSS = `
#xmas-snow{position:absolute;left:0;top:0;width:100%;overflow:hidden;pointer-events:none;z-index:6}
#xmas-snow canvas{position:absolute;left:0;top:0;pointer-events:none}
#xmas-snow .air{z-index:1}
#xmas-bar{position:fixed;left:0;pointer-events:none;z-index:41}
#xmas-switch{position:absolute;z-index:7;width:40px;height:40px;padding:0;border:0;background:none;color:var(--text-muted);display:grid;place-items:center;cursor:pointer;-webkit-tap-highlight-color:transparent}
#xmas-switch svg{width:18px;height:18px;fill:none;stroke:currentColor;stroke-width:1.75;stroke-linecap:round}
#xmas-switch[hidden],#xmas-switch:not(.off) .x{display:none}
#xmas-switch:hover{color:var(--text)}
#xmas-switch:focus-visible{outline:2px solid var(--brand);outline-offset:-6px;border-radius:10px}
.cc-head #xmas-switch{position:static;flex:none;width:44px;height:44px;margin:-4px -6px}
html[data-ui="2"] .cc-head #xmas-switch{margin:-4px 0}
@media not all and (min-width:900px){html[data-ui="2"] .cc-head #xmas-switch{order:1}}
@media (min-width:901px){.event-marquee{white-space:normal;height:auto;min-height:32px;text-align:center;padding:0 12px}.event-marquee-track{padding-left:0;animation:none}.event-marquee-again{display:none}}
@media print{#xmas-snow,#xmas-bar,#xmas-dock,#xmas-switch,xmas-shops{display:none!important}}`;

// ---- the closed shops card (Home) -----------------------------------------
const INK = { navy: "#1C2340", wall: "#2B3560", shut: "#7D88B5", slat: "#66709C", wire: "#4A5480", cream: "#FFF4DC", red: "#E5484D", mint: "#1FD1A1", green: "#00B386", pink: "#FF7EB6", mari: "#FFC93C", snow: "#FFFFFF", shade: "#C9D6EE" };
const LAMPS = [INK.mari, INK.pink, INK.mint, INK.cream];
const SCENE_H = 156, SCENE_W = 1760, MID = SCENE_W / 2;

function sceneSvg() {
  const G = SCENE_H - 14;                                         // the street
  let s = `<rect width="${SCENE_W}" height="${SCENE_H}" fill="${INK.navy}"/>`;
  const shop = (x, w, awn, sign) => {
    let o = `<rect x="${x}" y="${G - 80}" width="${w}" height="80" fill="${INK.wall}"/><rect x="${x + 8}" y="${G - 56}" width="${w - 16}" height="56" fill="${INK.shut}"/>`;
    for (let y = G - 49; y < G - 4; y += 7) o += `<rect x="${x + 8}" y="${y}" width="${w - 16}" height="1.6" fill="${INK.slat}"/>`;
    const n = Math.max(4, Math.round(w / 16)), b = w / n;
    for (let i = 0; i < n; i++) o += `<path d="M${(x + i * b).toFixed(1)} ${G - 72}h${b.toFixed(1)}v13a${(b / 2).toFixed(1)} ${(b / 2.4).toFixed(1)} 0 0 1-${b.toFixed(1)} 0z" fill="${i % 2 ? INK.cream : awn}"/>`;
    // snow on the roof
    o += `<path d="M${x - 3} ${G - 77}q-1-7 7-8q${w * .2}-5 ${w * .45}-1t${w * .4}-1q9 1 ${w * .15 - 1} 10q-5 4-10 0t-12 1t-14-1t-13 1t-${w - 62} -1q-6 3-13-1z" fill="${INK.snow}"/>`;
    if (sign) {
      const c = x + w / 2;
      o += `<path d="M${c - 34} ${G - 54}v14M${c + 34} ${G - 54}v14" stroke="${INK.navy}" stroke-width="1.6"/><rect x="${c - 55}" y="${G - 42}" width="110" height="34" rx="4" fill="${INK.cream}"/><text x="${c}" y="${G - 28}" font-size="11" font-weight="600">Opens Monday</text><text x="${c}" y="${G - 14}" font-size="12" font-weight="800">9:15 am</text>`;
    }
    return o;
  };
  const tree = (x, h) => {
    let o = `<rect x="${x - 2}" y="${G - 8}" width="4" height="9" fill="${INK.wire}"/>`;
    for (let i = 0; i < 3; i++) {
      const w = h * (.3 - i * .06), y = G - 7 - i * h * .25;
      o += `<path d="M${x - w} ${y}L${x} ${y - h * .42}L${x + w} ${y}z" fill="#0F5A46"/><path d="M${x} ${y - h * .42}l${w * .42} ${h * .176}q-${w * .2} ${h * .05}-${w * .4} 0t-${w * .44} 0z" fill="${INK.snow}"/>`;
    }
    return o;
  };
  const awn = [INK.green, INK.mari, INK.red];
  for (let k = 0; k < 6; k++) {
    const far = 77 + k * 146;
    if (k % 3 === 2) { s += tree(MID + far + 34, 74) + tree(MID + far + 92, 60) + tree(MID - far - 40, 66) + tree(MID - far - 96, 78); continue; }
    s += shop(MID + far, 118, awn[(k + 1) % 3]) + shop(MID - far - 118, 118, awn[k % 3]);
  }
  s += shop(MID - 69, 138, INK.red, true);
  s += `<path d="M0 ${SCENE_H}V${G + 2}`;
  for (let x = 0; x < SCENE_W; x += 110) s += `q28-7 55-1t55 0`;
  s += `V${SCENE_H}z" fill="${INK.snow}"/>`;
  // lamps on a wire; two groups take turns being dim
  const g = ["", ""];
  let wire = "";
  for (let x = MID - 960; x < MID + 960; x += 160) {
    wire += `M${x} 8Q${x + 80} 28 ${x + 160} 8`;
    for (let i = 0; i < 6; i++) {
      const t = (i + .5) / 6, X = x + 160 * t, Y = 8 + 40 * t * (1 - t) + 7, c = LAMPS[(i + x / 80) & 3];
      g[i & 1] += `<g fill="${c}"><circle cx="${X}" cy="${Y}" r="13" opacity=".1"/><circle cx="${X}" cy="${Y}" r="8.500" opacity=".2"/><rect x="${X - 2}" y="${Y - 7}" width="4" height="4" fill="${INK.wire}"/><circle cx="${X}" cy="${Y}" r="4.200"/></g><circle cx="${X}" cy="${Y}" r="1.900" fill="#FFFDF5"/>`;
    }
  }
  return `<svg viewBox="0 0 ${SCENE_W} ${SCENE_H}" width="${SCENE_W}" height="${SCENE_H}" role="img" aria-label="A row of shops with their shutters down, in the snow. The sign says: opens Monday, 9:15 am.">${s}<path d="${wire}" fill="none" stroke="${INK.wire}" stroke-width="1.6"/><g class="a">${g[0]}</g><g class="b">${g[1]}</g></svg>`;
}

const CARD_CSS = `
:host{display:block;margin:0 0 var(--sp-4,16px);text-align:left}
:host(.in){margin:20px 0 0}
section{overflow:hidden;border:1px solid var(--border);border-radius:var(--r-lg,16px);background:var(--surface)}
.scene{position:relative;height:${SCENE_H}px;overflow:hidden;background:${INK.navy}}
svg{position:absolute;left:50%;top:0;margin-left:-${MID}px}
text{font-family:var(--font-sans);text-anchor:middle;fill:${INK.navy}}
.body{padding:14px 16px 6px}
h3{margin:0;font:700 var(--text-lg,17px)/1.3 var(--font-sans);color:var(--text-strong,var(--text))}
p{margin:6px 0 0;font:400 var(--text-md,14px)/1.5 var(--font-sans);color:var(--text-muted)}
button{min-height:44px;margin:0 0 0 -8px;padding:0 8px;border:0;background:none;font:600 var(--text-sm,13px)/1 var(--font-sans);color:var(--text-muted);cursor:pointer}
button:hover{color:var(--text)}
button:focus-visible{outline:2px solid var(--brand);outline-offset:-4px;border-radius:10px}
.b{opacity:.45}
@media (prefers-reduced-motion:no-preference){.on .a{animation:l 3.600s steps(1) infinite}.on .b{animation:l 3.600s steps(1) -1.800s infinite}}
@keyframes l{0%{opacity:1}50%{opacity:.45}}`;

let card = null, cardFocus = false;
function buildCard() {
  card = document.createElement("xmas-shops");
  card.setAttribute("data-track", "xmas_card");      // the site's tap counts see the card, not its inside
  card.addEventListener("focusin", () => { cardFocus = true; });
  card.addEventListener("focusout", () => setTimeout(() => { if (card?.isConnected && document.activeElement !== card) cardFocus = false; }, 0));
  card.attachShadow({ mode: "open" }).innerHTML = `<style>${CARD_CSS}</style><section aria-labelledby="t"><div class="scene on">${sceneSvg()}</div><div class="body"><h3 id="t"></h3><p>It opens on Monday 28 December at 9:15 am. Share orders you place before then wait until it opens.</p><button type="button"></button></div></section>`;
  card.shadowRoot.querySelector("button").addEventListener("click", safe(toggle), { signal: theme.signal });
  wordCard();
}
function wordCard() {
  if (!card) return;
  const day = new Date(+serverNow() + 5.5 * 36e5).getUTCDate();
  const put = (sel, text) => { const el = card.shadowRoot.querySelector(sel); if (el.textContent !== text) el.textContent = text; };
  put("h3", day <= 25 ? "The market is closed for Christmas" : day < 28 ? "The market is closed for the weekend" : "The market opens today at 9:15 am");
  put("button", saved.off ? "Turn snow on" : "Turn snow off");
}
// Home redraws itself on price updates and drops nodes it did not make. This
// runs in the same moment as that change (MutationObserver, before the screen is
// painted), so the card never blinks and never stands there twice.
function placeCard() {
  if (!PART.card) return;
  if (+serverNow() >= CARD_UNTIL) { cardFocus = false; card?.remove(); card = null; return; }
  const main = document.getElementById("main");
  const spot = isHome() && main?.querySelector(".portfolio-hero, .p2-total");
  if (!spot) { cardFocus = false; if (card?.isConnected) card.remove(); return; }
  // The new look sets the order of its blocks by style, so there the card goes inside the block with the total.
  const inside = spot.matches(".p2-total");
  if (card?.isConnected && (inside ? card.parentNode === spot && !card.nextElementSibling : card.previousElementSibling === spot)) return;
  if (!card) buildCard();
  card.classList.toggle("in", inside);
  spot.insertAdjacentElement(inside ? "beforeend" : "afterend", card);
  if (cardFocus && document.activeElement === document.body) card.shadowRoot.querySelector("button").focus({ preventScroll: true });     // a redraw must not lose the keyboard's place
}

// ---- the off switch ---------------------------------------------------------
let sw = null, stir = 0;              // the button, and when the page last changed
function buildSwitch() {
  sw = document.createElement("button");
  sw.id = "xmas-switch";
  sw.type = "button";
  sw.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v18M4.200 7.500l15.600 9M19.800 7.500l-15.600 9M9.500 4.500L12 7l2.500-2.500M9.500 19.500L12 17l2.500 2.500"/><path class="x" d="M4 20L20 4"/></svg>`;
  sw.addEventListener("click", safe(toggle), { signal: theme.signal });
  sw.hidden = true;
  document.body.appendChild(sw);
  wordSwitch();
}
function wordSwitch() {
  if (!sw) return;
  sw.setAttribute("aria-label", saved.off ? "Turn snow on" : "Turn snow off");
  sw.title = saved.off ? "Turn snow on" : "Turn snow off";
  sw.classList.toggle("off", !!saved.off);
}
// Under the top bar, at the end of the lights, else in the first empty place: down both edges,
// then anywhere in the window. It stays where it is as long as that place is empty.
// With the card there it does not search: Home has the button in the card.
const bare = document.createRange();
let spot = null, lastLong = { at: "", t: 0 }, longAgain = 0;
const written = (el, x, y) => [...el.childNodes].some((n) => {
  if (n.nodeType !== 3 || !/\S/.test(n.data)) return false;
  bare.selectNodeContents(n);
  return [...bare.getClientRects()].some((q) => q.left < x + 40 && q.right > x && q.top < y + 40 && q.bottom > y);
});
/** x and top in the window. Puts the button there when nothing else is, and nothing lies over it. */
function fits(x, top) {
  const free = [[12, 14], [28, 14], [12, 30], [28, 30]].every(([dx, dy]) => {
    const el = document.elementsFromPoint(x + dx, top + dy).find((e) => e !== sw && !sw.contains(e));
    if (!el || el.closest("xmas-shops")) return false;
    return el === document.body || el === root || (!el.closest("a,button,input,select,textarea,label,[role=button],svg,table") && !written(el, x, top));
  });
  if (!free) return false;
  sw.style.left = x + "px"; sw.style.top = top + scrollY + "px";
  // Under the bars of a page, so that it slides away beneath them. Only when its place is in such a bar it lies on top.
  for (const z of ["", 21]) {
    sw.style.zIndex = z;
    if (sw.contains(document.elementFromPoint(x + 20, top + 20))) return true;
  }
  return false;
}
function findPlace(y, w, at) {
  const edges = [w - 44, 4], end = card ? y : innerHeight - 48;
  for (let top = y; top <= end; top += 14) for (const x of edges) if (fits(x, top)) return { x, top };
  if (card) return null;
  // The long search runs at most every 10 seconds. A change in between gets one later look.
  // It takes a few milliseconds at a time and goes on where it stopped.
  const go = lastLong.at === at && lastLong.next, wait = lastLong.at === at && !go ? lastLong.t + 10000 - performance.now() : 0;
  const later = (ms) => { if (!longAgain) longAgain = setTimeout(safe(() => { longAgain = 0; if (theme) placeSwitch(); }), ms); return null; };
  if (wait > 0) return later(wait);
  const began = performance.now();
  if (!go) lastLong = { at, t: began };
  lastLong.next = null;
  let x = go ? go.x : w - 60;
  for (let top = go ? go.top : y; top <= end; top += 14, x = w - 60) for (; x > 4; x -= 16) {
    if (performance.now() - began > 6) { lastLong.next = { x, top }; return later(60); }
    if (fits(x, top)) return { x, top };
  }
  return null;
}
// Does something lie over the whole window: a box with a question, a sheet, a chart as large as the screen?
// Then no place is free, and looking for one stopped the page for seconds (28 December 2026).
function boxOver() {
  const w = root.clientWidth, h = innerHeight, seen = new Set();
  return [[w / 2, h * .3], [w / 2, h - 4], [4, h * .7]].every(([x, y]) => {
    for (let el = document.elementFromPoint(x, y); el && el !== document.body && el !== root; el = el.parentElement) {
      if (seen.has(el)) return true;
      const q = el.getBoundingClientRect();
      if (q.left <= 1 && q.top <= 1 && q.right >= w - 1 && q.bottom >= h - 1 && getComputedStyle(el).position === "fixed") { seen.add(el); return true; }
    }
    return false;
  });
}
// Saathi's page scrolls its own list: there the button stands in the bar above that list, beside
// Share, and never over it. The page draws the bar anew at times; the button goes back in at once.
function intoBar() {
  const head = document.querySelector("#main .cc-head");
  if (head && sw.parentNode !== head) {
    head.insertBefore(sw, head.querySelector("#cc-share")?.nextSibling || null);
    sw.removeAttribute("style"); spot = null;
  } else if (!head && sw.parentNode !== document.body) { sw.hidden = true; document.body.append(sw); }
  if (head) sw.hidden = false;
  return !!head;
}
function placeSwitch() {
  if (!sw || intoBar()) return;
  const main = document.getElementById("main");
  const mode = pageMode();
  if (sw.hidden && performance.now() - stir < 600) return;      // the page is still being built: wait until its places are known
  if (!main || mode === "none") { sw.hidden = true; return; }
  if (scrollY > 40) { sw.hidden = true; return; }   // out of sight, and nobody checked the place: not shown
  if (boxOver()) return;
  sw.hidden = false;
  const y = main.getBoundingClientRect().top, w = root.clientWidth, at = location.pathname + w;
  if (!spot || spot.at !== at || !fits(spot.x, spot.top - scrollY)) {
    const found = findPlace(y, w, at);
    spot = found && { at, x: found.x, top: found.top + scrollY };
  }
  sw.hidden = !spot;
}
function toggle() {
  saved = { ...saved, off: !saved.off };
  write(localStorage, KEY, saved);
  wordCard(); wordSwitch();
  if (saved.off) stopSnow(); else startSnow();
}

// ---- snow -----------------------------------------------------------------
// The big canvas belongs to the page, not to the window, so it scrolls with the
// cards without a frame of delay. It covers the window plus a margin and is
// moved when the margin runs out. The small canvas holds the snow on the
// bottom bar and on Saathi's button, which stay in the window.
function startSnow() {
  if (snow || saved.off || dead || !theme) return;
  const ac = new AbortController(), on = (t, type, fn, o) => t.addEventListener(type, safe(fn), { passive: true, signal: ac.signal, ...o });
  const host = document.createElement("div");
  host.id = "xmas-snow";
  host.setAttribute("aria-hidden", "true");
  const cv = document.createElement("canvas"), bar = document.createElement("canvas");
  bar.id = "xmas-bar";
  bar.style.display = "none";                     // shown once its place is known: appearing is no jump, moving there is
  bar.setAttribute("aria-hidden", "true");
  const c = cv.getContext("2d"), b = bar.getContext("2d");
  if (!c || !b) return;
  host.appendChild(cv);
  document.body.append(host, bar);

  const s = snow = { ac, host, bar, raf: 0, late: 0 };
  let W = 0, H = 0, VH = 0, top = 0, docH = 0, scale = 1, mode = "full", dark = true;
  let flakes = [], puffs = [], edges = [], fixed = [], lamps = [], wire = null, lightsAt = 0, wireY = 0, head = 0, scene = null;
  let cells = new Uint8Array(0), cols = 0, rows = 0, busyText = 0, live = [];
  let limbo = [];                                 // ledges whose element was drawn anew: they hold until the next reading
  let ledges = [], words = [];                    // all that snow lies on, the bottom bar too; and where something is written
  let grown = Number(read(sessionStorage, GROWN)) || 0;
  let quality = (navigator.deviceMemory || 4) <= 2 || (navigator.hardwareConcurrency || 4) <= 2 || navigator.connection?.saveData ? .5 : 1;
  // How far the snow has stepped down in this visit: 1 half the flakes, 2 only the snow that lies.
  // From 2 it comes back to 1 after a minute, then later and later: a page that was slow once must not stay without falling snow.
  let step = Number(read(sessionStorage, PACE)) || 0;
  // The air: one canvas, on wide screens four strips that take turns, so that one frame never repaints the whole window.
  const lies = () => reduced.matches || step > 1 || (wide.matches && !PART.wideFlakes);
  let air = [], strip = 0, turn = 0;
  let downAt = performance.now(), again = 60000;      // each new try waits three times as long
  let paceT = 0, paceN = 0, pace = 0, lapAt = 0, hold = false, probe = false, strikes = 0, span = 3000, idle = 0, crawlT = 0, crawlN = 0, crawlMax = 0;
  const born = performance.now();
  let barY = 0;
  let still = lies(), blocked = false, typing = false, fade = 0;
  let last = 0, lastInput = performance.now(), t = 0, dirty = true, scanAt = 0, warm = 0;
  let work = 0, n = 0, pathSeen = "";
  const known = new WeakMap(), knownRows = new WeakMap(), lists = new WeakMap();      // element -> its snow, so a redraw keeps it; the list it scrolls in

  const level = () => (reduced.matches ? .75 : .45 + .55 * Math.min(1, grown / GROW_S));

  function size() {
    W = root.clientWidth; VH = innerHeight;
    docH = Math.max(VH, Math.ceil(document.body.getBoundingClientRect().bottom + scrollY));
    H = Math.min(docH, Math.round(VH * 1.4));
    host.style.height = docH + "px";
    scale = Math.min(devicePixelRatio || 1, 2, Math.sqrt(MAX_PIXELS / (W * H)));
    const pw = Math.round(W * scale), ph = Math.round(H * scale);
    if (cv.width !== pw || cv.height !== ph) { cv.width = pw; cv.height = ph; cv.style.width = W + "px"; cv.style.height = H + "px"; }
    const k = wide.matches && PART.wideFlakes ? 4 : 1, sc = k > 1 ? Math.min(1, scale) : scale;
    strip = Math.ceil(H / k);
    while (air.length > k) { const a = air.pop(); a.el.remove(); a.el.width = a.el.height = 0; }
    while (air.length < k) { const el = document.createElement("canvas"); el.className = "air"; air.push({ el, g: el.getContext("2d"), sc: 1, full: false }); host.append(el); }
    air.forEach((a, i) => {
      const w = Math.round(W * sc), h = Math.round(strip * sc);
      if (a.el.width !== w || a.el.height !== h) { a.el.width = w; a.el.height = h; }
      a.sc = sc; a.el.style.width = W + "px"; a.el.style.height = strip + "px"; a.el.style.top = i * strip + "px";
    });
    dark = root.dataset.theme === "dark";
    for (const h of [...hots]) cool(h);
    place(true);
    draw();                                       // a new size empties the canvas: fill it in the same moment
  }
  function place(force) {
    const want = clamp(Math.round(scrollY - (H - VH) / 2), 0, Math.max(0, docH - H));
    const seen = scrollY >= top - .5 && scrollY + VH <= top + H + .5;
    if (!force && (seen || want === top)) return;
    top = want;
    for (const el of [cv, ...air.map((q) => q.el)]) el.style.transform = `translateY(${top}px)`;
    dirty = true;
    soonScan(0);
  }

  // ---- reading the page: where text is, and which boxes snow can lie on ----
  let scanTimer = 0, walk = 0, cellsTop = 0, cellsPath = "", moving = [], cost = 0, readAt = 0, newsAt = 0;
  function soonScan(ms) {
    if (scanTimer) return;
    scanTimer = setTimeout(safe(() => { scanTimer = 0; if (snow === s) { if (walk) soonScan(60); else scan(); } }), ms && Math.max(ms, Math.min(1200, cost * 6)));       // a slow phone reads less often
  }
  // The page is read in slices of 10 ms. Until a reading is whole, the last one counts; where that
  // one says nothing (another page, a part not seen yet) there are no flakes.
  function scan() {
    const main = document.getElementById("main"), h = Math.max(VH, Math.ceil(document.body.getBoundingClientRect().bottom + scrollY));
    scanAt = performance.now();                    // after the browser has done its layout
    if (Math.abs(h - docH) > 1 || W !== root.clientWidth || VH !== innerHeight) return size();
    dark = root.dataset.theme === "dark";
    mode = pageMode();
    const path = location.pathname, at = top, w = W, nc = Math.ceil(W / 8), nr = Math.ceil(H / 8), grid = new Uint8Array(nc * nr);
    if (path !== cellsPath) { lamps = []; wire = null; dirty = true; }
    const text = [], found = [], pads = [], solid = [], lines = [], knobs = [], over = [], moves = [], stood = new Map(), panes = [], hid = (q) => !!q[4] && (q[3] <= q[4][0] || q[1] >= q[4][1]), R0 = top, R1 = top + H, range = document.createRange();
    let shop = null, bar0 = 0, spent = 0;
    const began = scanAt;
    const mark = (x0, y0, x1, y1, v = 1) => {                 // 1: words, 2: a box to buy or sell in
      const a = clamp(Math.floor((x0 - 4) / 8), 0, nc), z = clamp(Math.ceil((x1 + 4) / 8), 0, nc);
      for (let r = clamp(Math.floor((y0 - at - 4) / 8), 0, nr), e = clamp(Math.ceil((y1 - at + 4) / 8), 0, nr); r < e; r++) for (let i = r * nc + a; i < r * nc + z; i++) if (grid[i] < v) grid[i] = v;
    };
    const stack = [];
    const push = (el, inside, box) => { for (let k = el.lastElementChild; k; k = k.previousElementSibling) stack.push([k, inside, box]); };
    if (mode !== "none" && main) stack.push(...[main, ...document.querySelectorAll("body > footer, #event-marquee-root")].map((el) => [el, 0]));
    const slice = () => {
      walk = 0;
      if (at !== top || w !== W || path !== location.pathname) return scan();        // the page went on meanwhile
      const t0 = performance.now(), sy = scrollY;
      while (stack.length) {
        if (performance.now() - t0 > 10) { spent += performance.now() - t0; walk = setTimeout(safe(() => { if (snow === s) slice(); }), 0); return; }
        let [el, inside, box] = stack.pop();          // box: from where to where the list around it shows
        const r = el.getBoundingClientRect(), y0 = r.top + sy, y1 = r.bottom + sy, gone = (a, z) => !!box && (z < box[0] || a > box[1]);
        if (r.width === 0 && r.height === 0) { if (el.firstElementChild && getComputedStyle(el).display !== "none") push(el, inside, box); continue; }
        const own = box ? box[2] : 0;                  // how far beyond its view the list has snow
        if ((own ? y1 < box[0] - own - 40 || y0 > box[1] + own : y1 < R0 - TALL || y0 > R1) || r.right < 0 || r.left > W) continue;
        const tag = el.localName;
        if (tag === "xmas-shops") {
          if (y1 < R0) { text.push([r.left, y0, r.right, y1]); continue; }
          const q = el.shadowRoot.querySelector(".scene").getBoundingClientRect();
          shop = { x: q.left, y: q.top + sy, w: q.width, h: q.height, el: el.shadowRoot.querySelector(".scene") };
          text.push([q.left + q.width / 2 - 58, shop.y + SCENE_H - 58, q.left + q.width / 2 + 58, shop.y + SCENE_H - 20]);
          text.push([r.left, shop.y + shop.h, r.right, y1]);
          mark(r.left, shop.y + shop.h, r.right, y1);
          mark(q.left + q.width / 2 - 56, shop.y + SCENE_H - 58, q.left + q.width / 2 + 56, shop.y + SCENE_H - 20);
          found.push([el, r.left, y0, r.width, 16, 15, r.height]);
          for (const k of el.shadowRoot.querySelectorAll("button")) { const z = k.getBoundingClientRect(); knobs.push([z.left, z.top + sy, z.right, z.bottom + sy]); }
          continue;
        }
        if (el.matches(ORDER)) { moves.push([el, y0, true]); text.push([r.left, y0, r.right, y1]); mark(r.left - 6, y0 - 6, r.right + 6, y1 + 6, 2); continue; }
        if (el.matches("a,button,input,select,[role=button]") && r.height > 14 && !gone(y0, y1)) knobs.push([r.left, y0, r.right, y1]);
        if (tag === "table" && !gone(y0, y1)) mark(r.left, y0, r.right, y1);
        if (/^(svg|canvas|img|video|iframe|input|textarea|select)$/.test(tag)) {
          text.push([r.left, y0, r.right, y1, box]); if (!gone(y0, y1)) mark(r.left, y0, r.right, y1);
          if (!/^(input|textarea|select)$/.test(tag)) continue;
        }
        if (tag === "hr" && !inside && r.width >= 120) { lines.push([el, r.left, y0, r.width, 0]); continue; }
        // inside: 1 in a box, where only what one can press gets a ledge of its own; 2 nothing
        const knob = inside < 2 && (own || y1 > R0) && r.height >= 22 && r.height <= 64 && r.width >= 28 && r.width <= 420 && el.matches(KNOB);
        if ((own || y1 > R0) && ((!inside && r.width >= 38 && r.height >= 26) || knob) && !/skeleton/.test(el.className)) {
          const st = getComputedStyle(el), rad = parseFloat(st.borderTopLeftRadius) || 0, was = inside;
          if ((st.position === "sticky" || +st.zIndex > 6) && r.height < 90) {        // a page with its own top bar: the lights go under it, or stay away
            if (r.width > W * .8) bar0 = Math.max(bar0, r.height); else text.push([r.left, y0 - 12, r.right, y1]);
          }
          if (st.position === "sticky" && r.height >= 90) moves.push([el, y0, false]);
          if ((st.position === "fixed" && !(el.parentElement === main && r.height > VH * .6)) || st.position === "sticky" || st.visibility === "hidden" || +st.opacity < .3) inside = 2;
          else if ((rad >= 4 || knob) && (!/^(transparent|rgba\(.*, 0\))$/.test(st.backgroundColor) || (parseFloat(st.borderTopWidth) > 0 && (!knob || !/, 0\)$|^transparent$/.test(st.borderTopColor))) || st.boxShadow !== "none" || st.backgroundImage !== "none")) {
            inside = 1;
            if (knob && r.height <= 48 && r.width <= 260) solid.push([r.left, y0, r.right, y1, box]);
            if (knob && st.position === "absolute") over.push([el, rad]);
            if (was || r.width <= r.height * 1.25) { if (knob && !TRADE.test(el.textContent) && (!was || !el.checkVisibility || el.checkVisibility({ opacityProperty: true, visibilityProperty: true }))) pads.push([el, r.left, y0, r.width, Math.min(rad, r.height / 2), r.height < 32 ? 3 : 4, r.height]); }
            if (!was && (r.width > r.height * 1.25 || r.height >= 64)) found.push([el, r.left, y0, r.width, Math.min(rad, r.height / 2), r.height < 40 ? 4 : r.height < 56 ? 5 : r.width < 100 ? 8 : 15, r.height]);
          } else if (!was && r.width >= 120) {                       // the line between two rows: a little snow lies on it too
            const cell = tag === "tr" && el.firstElementChild ? getComputedStyle(el.firstElementChild) : st, seen = (w, c, k) => parseFloat(w) > 0 && k !== "none" && !/, 0\)$/.test(c);
            if (seen(cell.borderTopWidth, cell.borderTopColor, cell.borderTopStyle)) lines.push([el, r.left, y0, r.width, 0]);
            if (seen(cell.borderBottomWidth, cell.borderBottomColor, cell.borderBottomStyle)) lines.push([el, r.left, y1 - 1, r.width, r.height - 1]);
            else if (el.className && el.previousElementSibling?.className === el.className) {      // drawn before the row
              const b = getComputedStyle(el, "::before");
              if (b.position === "absolute" && b.content !== "none" && b.height === "1px" && b.top === "0px") { const l = parseFloat(b.left) || 0; if (r.width - l > 120) { const wd = r.width - l - (parseFloat(b.right) || 0); lines.push([el, r.left + l, y0, wd, 0, l, r.width - wd]); } }
            }
          }
        }
        for (let k = el.firstChild; k; k = k.nextSibling) {
          if (k.nodeType !== 3 || !/\S/.test(k.data)) continue;
          range.selectNodeContents(k);
          for (const q of range.getClientRects()) { text.push([q.left, q.top + sy, q.right, q.bottom + sy, box]); if (!gone(q.top + sy, q.bottom + sy)) mark(q.left, q.top + sy, q.right, q.bottom + sy); }
        }
        if (scrolls(el)) { box = [Math.max(y0, box ? box[0] : y0), Math.min(y1, box ? box[1] : y1), sheetOf(el) ? Math.round(el.clientHeight * BEYOND) : 0]; stood.set(el, el.scrollTop); panes.push([r.left, box[0], r.right, box[1]]); }
        push(el, inside, box);
      }
      let full = 0;
      for (let i = 0; i < grid.length; i++) full += grid[i] ? 1 : 0;
      busyText = full / (grid.length || 1);
      cells = grid; cols = nc; rows = nr; cellsTop = at; cellsPath = path; scene = shop; head = bar0; moving = moves; readAt = began;
      cost = spent + performance.now() - t0;
      before = edges.concat(limbo).filter((e) => !e.el.isConnected && t0 - (e.lost = e.lost || t0) < 1500); limbo = [];
      floats = over; lists0 = stood;
      // Next to a list the list itself is what the snow keeps free of, whatever scrolls in it: so it does not grow and shrink with every line that passes.
      const taken = text.concat(solid), own = (q) => !q[4], text1 = text.filter(own), taken1 = taken.filter(own).concat(panes), found1 = found.filter((q) => !pane(q[0]));
      // In a list with its own sheet only what scrolls along counts, not the bar above it or a button that floats over it.
      const near = new Map(), around = (list) => { if (!list) return [taken1, found1, text1]; if (!sheetOf(list)) return [taken, found, text]; let a = near.get(list); if (!a) near.set(list, a = [taken.filter((q) => q[4]), found.filter((q) => pane(q[0]) === list), text.filter((q) => q[4])]); return a; };
      edges = []; words = taken.filter((q) => !hid(q));
      if (mode === "full") {
        const boxes = found.slice(0, 60), first = boxes.length;
        for (const q of pads) if (boxes.length < first + 44 && (q[2] > R0 || pane(q[0]))) boxes.push(q);
        for (const [i, [el, x, y, w, rad, most, h]] of boxes.entries()) {
          const list = pane(el), [t1, f1, x1] = around(list), shut = x1.some((q) => q[1] > y - 2 && q[1] < y + (i >= first ? 4 : h < 64 ? 5 : 9) && q[0] < x + w && q[2] > x);
          if (cutOff(el, y, h, sheetOf(list) && list)) continue;
          const p = slides(el);                        // half out of its list: no snow beside the list
          if (p) { const q = p.getBoundingClientRect(); if (x < q.left - 2 || x + w > q.right + 2) continue; }
          const e = rooms(el, x, y, w, most, t1, f1, R0, h);
          e.pane = list; e.tall = h;
          // No room for snow: the box is still there, and a ball that comes down on it does not fall through.
          if (shut || e.max < 2) { e.cap.fill(0); e.max = 0; e.wide = e.thick = false; e.bare = true; }
          e.pad = i >= first || h < 40;
          edges.push(edge(el, x, y, w, rad, e));
        }
        const rows = [];
        for (const [el, x, y, w, off, dx = 0, dw = 0] of lines) {
          if (rows.length > 24) break;
          const list = pane(el), [t1, f1, x1] = around(list);
          if (rows.some((q) => Math.abs(q[1] - y) < 12 && q[0] < x + w && q[0] + q[2] > x) || f1.some((q) => Math.abs(q[2] - y) < 14 && q[1] < x + w && q[1] + q[3] > x) || x1.some((q) => q[1] > y - 2 && q[1] < y + 6 && q[0] < x + w && q[2] > x)) continue;
          const e = rooms(el, x, y, w, 6, t1, f1, R0);        // a whole row can be pressed: only its words count
          e.pane = list;
          if (e.max >= 2) { rows.push([x, y, w]); const q = edge(el, x, y, w, 0, e, false, off, true); q.dx = dx; q.dw = dw; edges.push(q); }
        }
        for (const e of before) if (!edges.some((q) => q === e || (Math.abs(q.y - e.y) < 40 && Math.min(q.x + q.w, e.x + e.w) - Math.max(q.x, e.x) > e.w * .5))) limbo.push(e);
        if (shop && shop.y + shop.h < R1 && PART.snowman) edges.push(edge(shop.el, shop.x, shop.y + SCENE_H - 2, shop.w, 0, rooms(shop.el, shop.x, shop.y + SCENE_H - 2, shop.w, 12, taken, [], R0), true));
        const sc = edges.find((e) => e.scene);
        if (sc) { sc.open = TALL; for (const q of text) if (q[3] < sc.y - 60 && q[3] > sc.y - TALL && q[0] < sc.x + sc.w && q[2] > sc.x) sc.open = Math.min(sc.open, sc.y - q[3] - 3); }
      } else limbo = [];
      before = [];
      hangLights(main, text.filter((q) => !hid(q)).concat(knobs), found1);      // what a list hides takes no lamp away
      scanFixed(); ledges = lie();
      fill();
      if (stood.size) follow();                     // the list went on while it was read
      dirty = true;
      if (still || !s.raf) draw(); else if (stood.size) ground();
      s.play?.check();
    };
    slice();
  }
  // What is right above a box decides how high its snow may lie (cap) and how high a ball may stand (lim), place by place.
  // Snow stays in the gap to the box above; a ball may stand before that box, but never before a word, a picture or a button.
  let before = [];                                // ledges of the last reading that lost their element
  function rooms(el, x, y, w, most, taken, found, R0, h = 0) {
    const wide = most > 6, k = Math.max(5, Math.round(w / 4) + 1), g = w / (k - 1), cap = new Float32Array(k).fill(most), lim = new Float32Array(k).fill(LIM), words = new Float32Array(k).fill(TALL);
    const cut = (list, x0, x1, v) => { for (let i = Math.max(0, Math.floor((x0 - 5 - x) / g)), z = Math.min(k - 1, Math.ceil((x1 + 5 - x) / g)); i <= z; i++) if (list[i] > v) list[i] = Math.max(0, v); };
    for (const q of taken) if (q[1] < y - .5 && q[3] > y - TALL && q[0] < x + w + 5 && q[2] > x - 5) { cut(words, q[0], q[2], y - q[3] - 2); cut(cap, q[0], q[2], y - q[3] - 2); }
    for (const q of found) if (q[0] !== el && !(h && q[2] + q[6] >= y + h - 1 && q[1] <= x + 1 && q[1] + q[3] >= x + w - 1) && q[2] < y - 1 && q[2] + q[6] > y - 40 && q[1] < x + w - 4 && q[1] + q[3] > x + 4) cut(cap, q[1], q[1] + q[3], (y - q[2] - q[6]) * (wide ? .8 : 1) - (wide ? 0 : 2));
    const ease = (list, by) => { for (let i = 1; i < k; i++) list[i] = Math.min(list[i], list[i - 1] + by); for (let i = k - 2; i >= 0; i--) list[i] = Math.min(list[i], list[i + 1] + by); };
    ease(cap, .16 * g); ease(words, .8 * g);          // words: the free room up to what is written, also where the canvas ends
    for (let i = 0; i < k; i++) lim[i] = Math.min(words[i], clamp(y - R0, 0, LIM));
    if (!wide && h) cap.fill(Math.max(Math.min(...cap), Math.min(2.4, Math.max(...cap))));         // a button: one height all along
    const max = Math.max(...cap);
    return { cap, lim, words, max, thick: wide && max >= 5, wide: max >= 2 && w >= 28 };
  }
  // Inside a list that scrolls by itself a finger is for the list.
  function slides(el) {
    let list = lists.get(el);
    if (list !== undefined) return list;
    list = null;
    for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) {
      const st = getComputedStyle(p);
      if ((/auto|scroll/.test(st.overflowX) && p.scrollWidth > p.clientWidth + 2) || (/auto|scroll/.test(st.overflowY) && p.scrollHeight > p.clientHeight + 2)) { list = p; break; }
    }
    lists.set(el, list);
    return list;
  }
  // A list that scrolls up and down by itself (Saathi's chat): its snow is seen only where the list is, and behind the buttons that float over it.
  const scrolls = (el) => el.clientHeight > 160 && el.scrollHeight > el.clientHeight + 2 && /auto|scroll/.test(getComputedStyle(el).overflowY);
  let floats = [], lists0 = new Map();            // those buttons; and where each list stood when the page was read
  function pane(el) { for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (scrolls(p)) return p; return null; }
  // Such a list gets a sheet of its own for its snow, inside of it: the browser scrolls the two as one. Until 30 December 2026
  // the snow was painted on the sheet of the page and came after: on a busy phone it hung up to 25 px off its box.
  // The sheet stands in a shadow root, so no redraw of the list meets it, and it adds nothing to what can be scrolled (contain).
  const sheets = new Map(), BEYOND = .8;           // it reaches this many views of the list above and below what is seen
  function sheetOf(list) {
    if (!list?.matches(".chat-messages, .cc-list")) return null;
    let l = sheets.get(list);
    if (l) return l;
    const from = list.shadowRoot || list.attachShadow({ mode: "open" });
    if (!from.firstChild) from.innerHTML = `<style>:host{position:relative}div{position:absolute;left:0;top:0;width:0;height:0;contain:layout;pointer-events:none;overflow-anchor:none}canvas{position:absolute;left:0;top:0;pointer-events:none}@media print{div{display:none}}</style><slot></slot><div aria-hidden="true"></div>`;
    const el = document.createElement("canvas"), box = from.querySelector("div");
    box.replaceChildren(el);
    l = { list, box, el, g: el.getContext("2d"), at: 0, h: 0, x: 0, y: 0, sc: 1, stale: true };
    sheets.set(list, l);
    return l;
  }
  const lie = () => edges.filter((e) => !e.out).concat(limbo, fixed);          // a box that its list hides carries nothing
  const outOf = (list, y, h) => { const q = list.getBoundingClientRect(); return q.top + scrollY > y + 2 || q.bottom + scrollY < y + Math.min(14, h * .6); };
  // Every sheet that no longer reaches far enough, or whose snow has changed, is painted anew.
  function drawSheets(all) {
    for (const [list, l] of sheets) {
      if (!list.isConnected) { l.el.width = l.el.height = 0; sheets.delete(list); continue; }
      const mine = edges.filter((e) => e.sheet === l && e.cy === e.cy), view = list.clientHeight, w = list.offsetWidth;
      if (!view || (!mine.length && !l.h)) continue;
      const seen = list.getBoundingClientRect().top - l.box.getBoundingClientRect().top, far = Math.round(view * BEYOND), h = view + 2 * far, short = far * .5;
      const fits = l.h === h && l.w === w && (l.at <= seen - short || l.at === 0) && l.at + h >= seen + view + short;
      if (fits && !all && !l.stale && mine.every((e) => e.hot || (e.path && e.at === l.at))) continue;
      if (!fits) {
        l.at = Math.max(0, Math.round(seen - far)); l.h = h; l.w = w; l.sc = Math.min(devicePixelRatio || 1, 2, Math.sqrt(MAX_PIXELS / (w * h)));
        const pw = Math.round(w * l.sc), ph = Math.round(h * l.sc);
        if (l.el.width !== pw || l.el.height !== ph) { l.el.width = pw; l.el.height = ph; l.el.style.width = w + "px"; l.el.style.height = h + "px"; }
        l.el.style.transform = `translateY(${l.at}px)`;
      }
      l.stale = false;
      l.g.setTransform(l.sc, 0, 0, l.sc, 0, 0); l.g.clearRect(0, 0, w, h);
      for (const e of mine) {
        if (e.hot || e.cy < l.at - 20 || e.cy > l.at + h + 20) { if (!e.hot) { e.path = e.path || new Path2D(); e.at = l.at; } continue; }
        if (!e.path || e.at !== l.at) { outline(e, e.cx - e.x, e.cy - l.at - e.y); e.at = l.at; }
        if (!e.bare) paintSnow(l.g, e);
      }
    }
  }
  function paneShape(p, ox, oy) {
    const q = p.getBoundingClientRect(), shape = new Path2D();
    shape.rect(q.left + ox, q.top + scrollY + oy, q.width, q.height);
    for (const [el, rad] of floats) { const z = el.getBoundingClientRect(); if (z.width && !p.contains(el) && z.bottom > q.top && z.top < q.bottom) round(shape, z.left + ox, z.top + scrollY + oy, z.width, z.height, Math.min(rad, z.width / 2, z.height / 2)); }
    return shape;
  }
  function round(p, x, y, w, h, r) { p.moveTo(x + r, y); p.arcTo(x + w, y, x + w, y + h, r); p.arcTo(x + w, y + h, x, y + h, r); p.arcTo(x, y + h, x, y, r); p.arcTo(x, y, x + w, y, r); p.closePath(); }
  // Is the upper edge of a box cut off by something around it, or all but that edge?
  const cutters = new WeakMap();
  function cutOff(el, y, h, but = null) {
    let list = cutters.get(el);
    if (!list) {
      list = [];
      for (let p = el.parentElement; p && p !== document.body; p = p.parentElement) if (getComputedStyle(p).overflowY !== "visible") list.push(p);
      cutters.set(el, list);
    }
    if (but) list = list.slice(0, list.indexOf(but));          // a list with its own sheet: what is around it does not count, it is read further than it shows
    return list.some((p) => outOf(p, y, h));
  }
  // Snow on one box: a height every 4 px, the shape it grows into, and what a rolled ball leaves behind.
  // wide: it can be rolled. thick: a card, not a button or a line. off: px from the top of the element to this ledge.
  function edge(el, x, y, w, rad, { cap, lim, words = lim, max, wide, thick, pad = false, bare = false, pane: within = null, tall = 28 }, scene, off = 0, row = false) {
    const known2 = row && off ? knownRows : known;
    let e = known2.get(el);
    if (!e && before.length) {                      // the page drew this box anew: the same ledge, with its snow and all that stands on it
      e = before.find((q) => !q.scene === !scene && q.row === row && q.h.length === cap.length && Math.abs(q.x - x) < 5 && Math.abs(q.w - w) < 5 && Math.abs(q.y - y) < 90 && !edges.includes(q));
      if (e) { known2.set(el, e); e.lost = 0; e.path = null; }
    }
    const k = cap.length, fresh = !e;
    if (!e || e.h.length !== k) {
      const a = rnd(0, 9), bb = rnd(0, 9), q = rnd(0, 9), gap = w / (k - 1), was = e;
      e = e || { owed: 0, path: null, hot: null, dx: 0, dw: 0 };
      Object.assign(e, { shape: new Float32Array(k), h: new Float32Array(k), lip: new Float32Array(k), rest: new Float32Array(k), path: null });
      for (let i = 0; i < k; i++) {
        const X = i * gap, bump = Math.sin(X / 13 + a) * Math.sin(X / 5.3 + bb);
        e.shape[i] = thick ? .86 + .09 * Math.sin(X / 61 + a) + .04 * Math.sin(X / 23 + bb) + .01 * Math.sin(X / 9 + q) : .62 + .2 * Math.sin(X / 47 + a) + .12 * Math.sin(X / 19 + bb) + .06 * Math.sin(X / 9 + q);
        e.lip[i] = 2.2 + 1.1 * Math.sin(X / 21 + bb) + .7 * Math.sin(X / 9.5 + a);
        e.rest[i] = .55 + (bump > .5 ? (bump - .5) * 5 : 0);
        e.h[i] = e.shape[i] * cap[i] * level();
      }
      if (was && was.w) e.w = was.w;
      known2.set(el, e);
    }
    if (e.max !== max || e.w !== w || e.rad !== rad || e.x !== x || e.y !== y) e.path = null;
    if (!fresh && s.play && (Math.abs(e.x - x) > .01 || Math.abs(e.y - y) > .01 || Math.abs(e.w - w) > .5)) s.play.moved(e, x - e.x, y - e.y, w / e.w);
    e.gone = false; e.el = el; e.x = x; e.y = y; e.w = w; e.rad = rad; e.max = max; e.cap = cap; e.lim = lim; e.words = words; e.wide = wide; e.thick = thick; e.pad = pad; e.bare = bare; e.row = row; e.scene = !!scene; e.off = scene ? SCENE_H - 2 : off; e.slides = !!slides(el); e.pane = within; e.tall = tall;
    e.sheet = within && sheetOf(within); e.out = !!e.sheet && outOf(within, y, tall); e.cx = NaN;
    // Words that have just come above the box: the snow makes room at once.
    for (let i = 0, g = w / (k - 1); i < k; i++) if (e.h[i] > words[i]) { e.owed += (e.h[i] - words[i]) * g; e.h[i] = words[i]; e.path = null; if (e.hot) e.hot.stale = true; }
    // Pressed into a ball snow takes less room, deep snow more so.
    e.pack = 1 + .085 * max;
    return e;
  }
  // When the page moves its boxes (a price arrives, a list opens), the snow goes with them in the same frame.
  function follow() {
    let hit = false, turned = false;
    const views = new Map();
    for (const e of edges) {
      const l = e.sheet;
      if (l && !views.has(l)) views.set(l, [l.box.getBoundingClientRect(), l.list.getBoundingClientRect()]);
      if (!l && (e.y < scrollY - 200 || e.y > scrollY + VH + 200)) continue;
      const q = e.el.getBoundingClientRect(), y = q.top + scrollY + e.off;
      if (!e.el.isConnected || Math.abs(q.width - e.dw - e.w) > 1) { soonScan(0); if (!e.el.isConnected) { e.gone = true; e.lost = e.lost || performance.now(); limbo.push(e); } continue; }
      if (l) {                                        // where it lies in the list: the same, however far the list has gone
        const [o, v] = views.get(l), cx = q.left + e.dx - o.left, cy = y - scrollY - o.top, dx = q.left + e.dx - e.x, dy = y - e.y;
        if (!(Math.abs(cx - e.cx) <= .4 && Math.abs(cy - e.cy) <= .4)) { if (e.cx === e.cx) soonScan(90); e.cx = cx; e.cy = cy; e.path = null; }
        if (Math.abs(dy) > .01 || Math.abs(dx) > .01) { s.play?.moved(e, dx, dy); e.y = y; e.x += dx; if (e.hot) e.path = null; }
        const out = v.top > y - scrollY + 2 || v.bottom < y - scrollY + Math.min(14, e.tall * .6);
        if (out !== e.out) { e.out = out; turned = true; }
        continue;
      }
      if (Math.abs(y - e.y) > .4 || Math.abs(q.left + e.dx - e.x) > .4) { const dx = q.left + e.dx - e.x, dy = y - e.y; s.play?.moved(e, dx, dy); e.y = y; e.x += dx; e.path = null; soonScan(90); }
    }
    if (edges.some((e) => e.gone)) { edges = edges.filter((e) => !e.gone); ledges = lie(); dirty = true; }
    else if (turned) ledges = lie();
    if (clearLive()) hit = true;
    const main = lightsAt && document.getElementById("main");
    if (main && Math.abs(main.getBoundingClientRect().top + scrollY - lightsAt) > .4) { if (wire) hit = true; lamps = []; wire = null; soonScan(0); }
    return hit;
  }
  // An order box or side panel that stays while the page scrolls: nothing over where it is now.
  function clearLive() {
    live = [];
    for (const [el, y0, order] of moving) {
      const q = el.getBoundingClientRect(), y = q.top + scrollY;
      if (q.width && (order || Math.abs(y - y0) > 1)) live.push([q.left - 4, y - 4, q.right + 4, y + q.height + 4]);
    }
    let hit = false;
    for (const q of live) for (const f of flakes) if (f.a > .03 && f.x > q[0] && f.x < q[2] && f.y > q[1] && f.y < q[3]) { f.a = 0; hit = true; }
    return hit;
  }
  function grow(e, dt) {
    const l = level(), up = e.max / (e.thick ? 20 : 30) * dt, g = e.w / (e.h.length - 1);
    let moved = e.landed, low = 0;                  // what fell since then shows once a second
    e.landed = false;
    const want = (i) => Math.max(e.shape[i] * e.cap[i] * l, e.rest[i] * Math.min(1, e.cap[i])) - e.h[i];
    for (let i = 0; i < e.h.length; i++) if (want(i) > .3) low++;
    // Snow that came back from a ball fills the low places first. What finds none stays a second or two and settles.
    const back = low ? Math.min(1.5 * dt, e.owed * .4 / (low * g)) : 0;
    e.owed = low ? e.owed - back * low * g : e.owed * .7;
    for (let i = 0; i < e.h.length; i++) {
      const d = want(i);
      if (d > .03) { e.h[i] += Math.min(d, up + (d > .3 ? back : 0)); moved = true; } else if (d < -.6) { const q = Math.min(-d, Math.max(up * .35, -d * .035 * dt)); e.h[i] -= q; e.owed += q * g; moved = true; }
    }
    if (moved) { e.path = null; if (e.hot) e.hot.stale = true; }
  }
  // ---- what block B does with the snow: every px it takes comes back -------
  const span4 = (e) => e.w / (e.h.length - 1);
  function at(e, x) {
    const q = clamp((x - e.x) / span4(e), 0, e.h.length - 1), i = Math.min(e.h.length - 2, Math.floor(q));
    return e.h[i] + (e.h[i + 1] - e.h[i]) * (q - i);
  }
  function touch(e) { e.path = null; if (e.fix) barStale = true; else heat(e).stale = true; }
  let barStale = false;
  // Snow off the pile between two places, down to a thin line with a crumb left here and there; a small ball takes only
  // a layer (deep), a full one only a part. m: px of pile, a: what it is in a ball.
  function take(e, x0, x1, keep, deep = 99, part = 1) {
    const g = span4(e);
    let m = 0;
    for (let i = Math.max(0, Math.ceil((x0 - e.x) / g)), z = Math.min(e.h.length - 1, Math.floor((x1 - e.x) / g)); i <= z; i++) {
      let to = keep ? Math.max(e.rest[i], e.h[i] * keep) : Math.max(e.rest[i], e.h[i] - deep);
      if (e.h[i] > 5 && Math.random() < .16) to += rnd(.5, 2);
      if (part < 1) to = e.h[i] - (e.h[i] - to) * part;
      if (e.h[i] > to) { m += (e.h[i] - to) * g; e.h[i] = to; }
    }
    if (m) touch(e);
    return { m, a: m / e.pack };
  }
  // A round heap of this size. Where there is no room above, it gets wider. Gives back what found no place at all.
  function pour(e, x, area, least = e.wide ? 14 : 0) {
    const g = span4(e), z = e.h.length - 1, roof = (i) => Math.max(e.cap[i], e.fix ? 9 : e.wide ? Math.min(e.lim[i] - 3, e.pad ? 16 : REACH - 8) : 0);
    x = clamp(x, e.x, e.x + e.w);
    for (let n = 0, w = Math.max(least, 1.6 * Math.sqrt(area / 3.14) + 3); n < 9 && area > .5; n++, w *= 1.3) {
      const a = Math.max(0, Math.ceil((x - w - e.x) / g)), b = Math.min(z, Math.floor((x + w - e.x) / g)), f = (i) => Math.sqrt(Math.max(0, 1 - ((e.x + i * g - x) / w) ** 2));
      let sum = 0;
      for (let i = a; i <= b; i++) sum += f(i);
      if (!sum) continue;
      const k = area / (sum * g), mid = clamp(Math.round((x - e.x) / g), 0, z);
      if (n < 7 && k > roof(mid) - e.h[mid] + .5) continue;          // too steep for the room here: a wider one stays round
      for (let i = a; i <= b; i++) { const q = clamp(k * f(i), 0, Math.max(0, roof(i) - e.h[i])); e.h[i] += q; area -= q * g; }
      // steep places slip a little: from place to place, so that no snow is lost
      if (least <= 14) for (let m = 0; m < 10; m++) for (let i = Math.max(0, a - 4) + m % 2; i < Math.min(z, b + 4); i += 2) { const d = (e.h[i + 1] - e.h[i]) * .3, to = d > 0 ? i : i + 1, q = Math.sign(d) * Math.min(Math.abs(d), Math.max(0, roof(to) - e.h[to])); e.h[i] += q; e.h[i + 1] -= q; }
    }
    touch(e);
    return Math.max(0, area);
  }
  // Too much on the end of a ledge: a slab breaks off there and falls beside it.
  function slab(e, side) {
    const g = span4(e), n = Math.min(Math.floor(e.h.length / 4), Math.round(rnd(15, 28) / g)), z = e.h.length - 1, end = side > 0 ? e.x + e.w : e.x;
    let top = 0;
    for (let i = 0; i < n; i++) top += e.h[side > 0 ? z - i : i];
    top /= n || 1;
    if (n < 2 || top < Math.max(9, e.cap[side > 0 ? z - 1 : 1] * 1.3) || (side > 0 ? end > W - 8 : end < 8)) return false;
    const wide = n * g, got = take(e, side > 0 ? end - wide : end - 1, side > 0 ? end + 1 : end + wide, .15);
    const c = Math.max(2, Math.round(wide / 5)), q = Math.max(2, Math.round(top / 5)), v = rnd(35, 75), fall = rnd(-15, 10);
    for (let i = 0; i < c; i++) for (let j = 0; j < q; j++) { crumb(end - side * ((i + .5) * wide / c - 5), e.y - (j + .4) * top / q, side * (v + rnd(0, 14) + j * 5), fall + rnd(0, 12), rnd(2.1, 3.5), got.a / c / q, got.m / c / q); if (puffs.length) puffs[puffs.length - 1].skip = e; }
    return true;
  }
  // A box whose snow is being played with gets a small canvas of its own, so that the big one is not painted at every step.
  const hots = [], spare = [];
  function heat(e) {
    let h = e.hot;
    if (!h) {
      if (hots.length > 3) cool(hots.reduce((p, q) => (p.t < q.t ? p : q)));
      h = spare.pop();
      if (!h) { const el = document.createElement("canvas"); h = { el, g: el.getContext("2d") }; host.insertBefore(el, air[0].el); }
      h.e = e; h.stale = true; e.hot = h; hots.push(h);
      h.el.style.display = "";
      if (e.sheet) e.sheet.stale = true; else if (!dirty) drawGround(e);
      h.now = true;
    }
    h.t = performance.now();
    return h;
  }
  function cool(h) {
    hots.splice(hots.indexOf(h), 1); spare.push(h);
    h.e.hot = null; h.e.path = null; h.el.style.display = "none";
    if (h.e.sheet) h.e.sheet.stale = true; else if (!dirty) drawGround(h.e);
  }
  function drawHots() {
    for (const h of hots) {
      const e = h.e, sc = Math.min(devicePixelRatio || 1, 2), x = Math.round(e.x) - 12, y = Math.round(e.y) - REACH, w = Math.round((Math.ceil(e.w) + 24) * sc), k = Math.round((REACH + 18) * sc);
      if (!h.stale && e.path && h.x === x && h.y === y) continue;
      if (h.el.width !== w || h.el.height !== k) { h.el.width = w; h.el.height = k; h.el.style.width = w / sc + "px"; h.el.style.height = k / sc + "px"; }
      if (h.x !== x || h.y !== y) h.el.style.transform = `translate(${x}px,${y}px)`;
      h.x = x; h.y = y; h.stale = false;
      h.g.setTransform(sc, 0, 0, sc, 0, 0); h.g.clearRect(0, 0, w, k);
      outline(e, -x, -y); e.at = NaN; paintEdge(h.g, e, -x, -y);
    }
  }
  // The outline: round ends that hug the corner of the box, a soft top, and a
  // wavy lip that hangs a little over the edge.
  function outline(e, ox, oy) {
    const cut = Math.min(e.rad * .5, 9), rad = e.rad;
    const inset = rad ? rad - Math.sqrt(rad * rad - (rad - cut) ** 2) : 0;
    const over = e.scene || e.row || e.fix ? 0 : e.thick ? 2.5 : 1.5, x0 = e.x + inset - over, x1 = e.x + e.w - inset + over, last = e.h.length - 1, gap = e.w / last;
    const drop = (x) => { const d = Math.min(x - e.x, e.x + e.w - x); return d >= rad ? 0 : Math.min(cut, rad - Math.sqrt(Math.max(0, rad * rad - (rad - Math.max(0, d)) ** 2))); };
    const at = (list, x) => { const q = clamp((x - e.x) / gap, 0, last), i = Math.min(last - 1, Math.floor(q)); return list[i] + (list[i + 1] - list[i]) * (q - i); };
    const top = (x) => { const d = Math.min(x - x0, x1 - x), h = at(e.h, x), m = e.scene ? .1 : Math.max(3, h * 1.1); return e.y + drop(x) - h * (d >= m ? 1 : Math.sqrt(Math.max(0, 1 - (1 - d / m) ** 2))); };
    const low = (x, more) => { const d = Math.min(x - x0, x1 - x); return e.y + drop(x) + (at(e.lip, x) * (e.row ? .45 : 1) + more) * Math.min(1, (at(e.h, x) + .3) / 2.5) * Math.min(1, .35 + d / 9); };
    const xs = [x0, x0 + .7, x0 + 2.2, x0 + 4.5];
    for (let x = x0 + 9; x < x1 - 8; x += 4) xs.push(x);
    xs.push(x1 - 4.5, x1 - 2.2, x1 - .7, x1);
    const p = new Path2D(), under = new Path2D(), line = new Path2D(), n = xs.length;
    const curve = (paths, y, from, to, step, start) => {
      let px = xs[from], py = y(px);
      for (const q of paths) start ? q.moveTo(ox + px, oy + py) : q.lineTo(ox + px, oy + py);
      for (let i = from + step; i !== to + step; i += step) {
        const x = xs[i], yy = y(x);
        for (const q of paths) q.quadraticCurveTo(ox + px, oy + py, ox + (px + x) / 2, oy + (py + yy) / 2);
        px = x; py = yy;
      }
      for (const q of paths) q.lineTo(ox + px, oy + py);
    };
    curve([p, under, line], top, 0, n - 1, 1, true);
    curve([p], (x) => low(x, 0), n - 1, 0, -1, false);
    curve([under], (x) => low(x, 1.8), n - 1, 0, -1, false);
    p.closePath(); under.closePath();
    e.path = p; e.under = under; e.line = line;
  }
  function paintEdge(g, e, ox = 0, oy = 0) {
    if (e.pane) { g.save(); g.clip(paneShape(e.pane, ox, oy), "evenodd"); paintSnow(g, e); g.restore(); } else paintSnow(g, e);
  }
  function paintSnow(g, e) {
    g.fillStyle = dark ? "#A9B9DC" : "#A9BDE4"; g.fill(e.under);
    g.fillStyle = dark ? "#EEF3FF" : "#E4ECFB"; g.fill(e.path);
    if (e.thick) { g.fillStyle = grain(g); g.fill(e.path); }
    if (!dark) { g.strokeStyle = "#B7C8E9"; g.lineWidth = 1; g.stroke(e.line); }
  }

  // Fine grain: a few hundred specks on a small tile.
  let speck = null;
  function grain(g) {
    if (speck?.dark === dark && speck.on.has(g)) return speck.on.get(g);
    if (speck?.dark !== dark) {
      const el = document.createElement("canvas"), q = el.getContext("2d");
      el.width = el.height = 120;
      for (let i = 0; i < 620; i++) { q.fillStyle = i % 3 ? (dark ? "#8FA3CC" : "#8AA2D2") : "#FFFFFF"; q.globalAlpha = i % 3 ? rnd(.1, .3) : rnd(.3, .8); const d = rnd(.6, 1.5); q.fillRect(rnd(0, 119), rnd(0, 119), d, d); }
      speck = { dark, el, on: new Map() };
    }
    const p = g.createPattern(speck.el, "repeat");
    speck.on.set(g, p);
    return p;
  }

  // ---- lights from one end of the page to the other, under the top bar -----
  function hangLights(main, text, found) {
    lamps = []; wire = null;
    if (!PART.lights || !main || mode === "none") return;
    const at = main.getBoundingClientRect().top + scrollY, y = at + (at < 60 ? head : 0);
    lightsAt = at;                                 // also when the lights are out of sight: else the page is read again and again
    if (y < top - 1 || y > top + H - 40) return;
    const key = sw && !sw.hidden ? parseFloat(sw.style.left) + 20 : -99;
    const span = W / Math.max(2, Math.round(W / 190)), path = new Path2D();
    const below = (x0, x1) => {
      let room = 60;
      for (const q of text) if (q[3] > y && q[0] < x1 && q[2] > x0) room = Math.min(room, q[1] - y);
      for (const q of found) if (q[2] >= y - 2 && q[1] < x1 && q[1] + q[3] > x0) room = Math.min(room, q[2] - y - q[5]);
      return room;
    };
    for (let i = 0, x = 0; i * span < W - 1; i++, x += span) {
      const sag = clamp(below(x, x + span) - 13, 0, 11);
      path.moveTo(x, .5); path.quadraticCurveTo(x + span / 2, 1 + sag * 2, x + span, .5);
      const k = Math.round(span / 34);
      for (let j = 0; j < k; j++) {
        const u = (j + .5) / k, lx = x + span * u, ly = y + 1 + 4 * sag * u * (1 - u);
        if (below(lx - 5, lx + 5) < ly - y + 9 || Math.abs(lx - key) < 17) continue;
        lamps.push([lx, ly + 5, LAMPS[(i * 3 + j) & 3], (i * 7 + j * 5) % 11]);
      }
    }
    lightsAt = at; wireY = y;
    if (lamps.length < W / 34 * .55) lamps = []; else wire = path;      // no room on this page: no string at all
  }
  function paintLights(g) {
    if (!wire) return;
    g.strokeStyle = dark ? "#4A5480" : "#8E99B8"; g.lineWidth = 1.3; g.save(); g.translate(0, wireY - top); g.stroke(wire); g.restore();
    for (const [x, y, col, ph] of lamps) {
      const lit = still || ((t / 1.7 + ph) % 5) > 1.4, Y = y - top;
      g.fillStyle = dark ? "#4A5480" : "#8E99B8"; g.fillRect(x - 1.4, Y - 5, 2.8, 3);
      g.fillStyle = col === INK.cream && !dark ? "#FF8A2A" : col;
      if (lit) {
        g.globalAlpha = dark ? .12 : .16; disc(g, x, Y, 9);
        g.globalAlpha = dark ? .22 : .2; disc(g, x, Y, 6);
      }
      g.globalAlpha = lit ? 1 : .5; disc(g, x, Y, 3.1);
      if (lit) { g.fillStyle = "#FFFDF5"; g.globalAlpha = .9; disc(g, x, Y, 1.2); }
      g.globalAlpha = 1;
    }
  }
  function disc(g, x, y, r) { g.beginPath(); g.arc(x, y, r, 0, 6.2832); g.fill(); }

  // ---- the bottom bar and Saathi's button ---------------------------------
  function scanFixed() {
    fixed = [];
    let foot = VH;
    if (mode === "full" && !blocked) {
      for (const el of document.querySelectorAll(".mobile-bottom-nav, .coach-fab")) {
        const r = el.getBoundingClientRect(), st = getComputedStyle(el);
        if (!r.width || st.display === "none" || st.visibility === "hidden" || +st.opacity < .3 || r.top > VH || r.bottom < 0 || st.position !== "fixed") continue;
        const fab = el.classList.contains("coach-fab");
        if (fab && location.pathname.startsWith("/stocks/")) continue;                                      // the order button is close there
        if (fab && (el.classList.contains("is-dragging") || el.classList.contains("is-placed"))) continue;      // moved by hand it hangs from the top
        if (!fab) foot = r.bottom;
        const e = edge(el, r.left, r.top + scrollY, r.width, fab ? Math.min(parseFloat(st.borderTopLeftRadius) || 0, r.width / 2) : 0, even(r.width, 4, !fab));                  // low: headings may stand right above the bar
        e.fix = true; e.top = r.top; fixed.push(e);
      }
    }
    ledges = lie();
    const y0 = Math.min(...fixed.map((e) => e.top - 16)), y1 = Math.max(...fixed.map((e) => e.top + (e.rad ? 12 : 6)));
    if (!fixed.length) { bar.style.display = "none"; return; }
    const h = Math.ceil(y1 - y0), sc = Math.min(devicePixelRatio || 1, 2);
    if (bar.width !== Math.round(W * sc) || bar.height !== Math.round(h * sc)) { bar.width = Math.round(W * sc); bar.height = Math.round(h * sc); bar.style.width = W + "px"; bar.style.height = h + "px"; }
    // Measured from the bottom, like the bar itself: it goes along when the browser's address bar slides.
    barY = y0;
    bar.style.display = ""; bar.style.bottom = Math.round((foot - y0 - h) * 100) / 100 + "px";
    drawFixed();
  }
  const even = (w, h, wide) => { const k = Math.max(3, Math.round(w / 5) + 1), cap = new Float32Array(k).fill(h); return { cap, lim: cap, max: h, wide, thick: false }; };
  // It stays in the window: on the page, where the balls are counted, it moves along with every scroll.
  function sail() { for (const e of fixed) { const d = e.top + scrollY - e.y; if (d) { s.play?.moved(e, 0, d); e.y += d; } } }
  function drawFixed() {
    barStale = false;
    if (!fixed.length) return;
    const sc = bar.width / W, y0 = barY;
    b.setTransform(sc, 0, 0, sc, 0, 0); b.clearRect(0, 0, W, bar.height);
    for (const e of fixed) { outline(e, 0, e.top - e.y - y0); paintEdge(b, e); e.path = null; }
  }

  // ---- flakes -------------------------------------------------------------
  function fill() {
    const want = mode !== "full" ? 0 : Math.round(clamp((wide.matches ? 150 : 80) / (1 - .3 * Math.min(1, busyText)), 80, 190) * quality * (step ? .5 : 1));       // about 50 in sight, the ones over text are not
    while (flakes.length < want) flakes.push(flake(rnd(-40, VH + 40)));
    flakes.length = Math.min(flakes.length, want);
  }
  function flake(y) {
    const u = Math.random(), z = u < .4 ? 0 : u < .8 ? .6 : 1;          // 0 far away, 1 close: larger, faster, moved more by the wind
    return { x: rnd(0, W), y: y + scrollY, z, r: rnd(.9, 1.3) + 2.1 * z, v: rnd(14, 20) + 22 * z, q: Math.random() < .5 ? rnd(.5, .8) : 1, w: rnd(-1, 1), p: rnd(0, 6.3), a: 0, u: 0, n: 0 };
  }
  // The air near something that moves (vx, vy in px a second) goes along with it, and the flakes in it; u and n are what they got.
  function gust(x, y, vx, vy, far) {
    for (const f of flakes) {
      const dx = f.x - x, dy = f.y - y;
      if (Math.abs(dx) > far || Math.abs(dy) > far) continue;
      const k = (1 - Math.min(1, Math.hypot(dx, dy) / far)) * (.75 - .25 * f.z);          // the large ones are slower to follow
      f.u += (vx - f.u) * k; f.n += (vy - f.n) * k;
    }
  }
  function moveFlakes(dt) {
    const lo = scrollY - 40, hi = scrollY + VH + 40, wind = 5 * Math.sin(t / 19) + 3 * Math.sin(t / 7.3) + 34 * Math.max(0, Math.sin(t / 9)) ** 8, still = Math.exp(-dt * 1.9), slips = [];
    for (const [p, was] of lists0) if (Math.abs(p.scrollTop - was) > 1) { const q = p.getBoundingClientRect(); slips.push([q.left, q.top + scrollY, q.right, q.bottom + scrollY, p.scrollTop - was]); }
    for (const f of flakes) {
      const y0 = f.y;
      f.u *= still; f.n *= still;
      f.y += (f.v + f.n) * dt;
      f.x += (f.u + wind * (.4 + f.z) + Math.sin(t * .7 + f.p) * (3 + 5 * f.z)) * dt;
      if (f.x < -4) { f.x += W + 8; f.a = 0; } else if (f.x > W + 4) { f.x -= W + 8; f.a = 0; }
      if (f.y > hi) { f.y -= hi - lo; f.x = rnd(0, W); f.a = 0; } else if (f.y < lo) { f.y += hi - lo; f.a = 0; }
      else if (f.z > .35) {
        for (const e of edges) {
          if (e.bare || e.out || f.x < e.x || f.x > e.x + e.w || f.y < e.y - 14 || y0 > e.y + 2) continue;
          const i = clamp(Math.round((f.x - e.x) / e.w * (e.h.length - 1)), 0, e.h.length - 1), at = e.y - e.h[i];
          if (y0 <= at + 1 && f.y > at) {
            if (e.h[i] < e.cap[i] * .95) { e.h[i] += .5; e.landed = true; }
            f.y = lo - rnd(0, 30); f.x = rnd(0, W); f.a = 0;
            break;
          }
        }
      }
      let slid = 0;
      for (const q of slips) if (f.x > q[0] && f.x < q[2] && f.y > q[1] && f.y < q[3]) slid = q[4];
      const row = Math.floor((f.y + slid - cellsTop) / 8), cell = (newsAt > readAt && cost > 12) || cellsPath !== location.pathname || row < 0 || row >= rows || cells[row * cols + clamp(Math.floor(f.x / 8), 0, cols - 1)];
      const see = !cell ? 1 : cell === 1 ? .34 : 0;           // in front of words it passes faintly, over an order box or a page not read yet not at all
      f.a += (see - f.a) * (see < f.a ? (dt && dt < .05 ? dt * 12 : 1) : Math.min(1, dt * 3));
      for (const q of live) if (f.x > q[0] && f.x < q[2] && f.y > q[1] && f.y < q[3]) f.a = 0;
    }
  }
  const inScene = (x, y) => scene && x > scene.x && x < scene.x + scene.w && y > scene.y && y < scene.y + scene.h;
  function paintFlakes(g, y0) {
    for (const f of flakes) {
      const y = f.y - top, a = f.a * fade;
      if (a < .03 || y < y0 - 4 || y > y0 + strip + 4) continue;
      const night = dark || inScene(f.x, f.y);
      g.globalAlpha = a * (night ? .5 + .45 * f.z : .55 + .4 * f.z);
      g.fillStyle = night ? "#F4F7FF" : "#8DA6DA";
      g.beginPath(); g.ellipse(f.x, y, f.r, f.r * f.q, f.p + t * f.w, 0, 6.2832); g.fill();
    }
    g.globalAlpha = 1;
  }

  // ---- brushing it away -----------------------------------------------------
  let px = 0, py = 0, pt = 0;
  function brush(x, cy, now) {
    const rolls = s.play && !s.play.calm();        // on wide cards the snow rolls (block B); here it is only brushed off buttons
    const y = cy + scrollY, dt = Math.max(8, now - pt), vx = clamp((x - px) / dt * 1000, -900, 900), vy = clamp((y - py) / dt * 1000, -900, 900);
    const fresh = now - pt > 120;
    px = x; py = y; pt = now;
    if (!fresh && !still) gust(x, y, vx * .4, vy * .35, 95);
    let hit = 0;
    const wipe = (e, yy) => {
      if (x < e.x - 8 || x > e.x + e.w + 8 || yy < e.y - e.max - 9 || yy > e.y + 9) return 0;
      let gone = 0;
      for (let i = 0; i < e.h.length; i++) {
        const d = Math.abs(e.x + i / (e.h.length - 1) * e.w - x);
        if (d < 26) { const keep = d < 14 ? .08 : .08 + .92 * (d - 14) / 12, was = e.h[i]; e.h[i] = Math.min(was, e.shape[i] * e.cap[i] * keep); gone += was - e.h[i]; }
      }
      if (gone > .5) e.path = null;
      return gone;
    };
    for (const e of edges) {
      if (e.bare || e.out || (e.wide && rolls)) continue;
      const g = wipe(e, y);
      if (g > 2) { hit += g; for (let k = Math.min(7, Math.ceil(g / 5)); k--;) puff(x + rnd(-14, 14), e.y - rnd(0, e.max), fresh ? 0 : vx * .3, fresh ? 0 : vy * .2); }
    }
    let low = 0;
    for (const e of fixed) if (!(e.wide && rolls)) low += wipe(e, y);
    if (low > .5) barStale = true;
    if (barStale) drawFixed();
    if (hit) { dirty = true; wake(); if (!s.raf) draw(); }
  }
  // Boxes where one buys or sells: nothing of ours goes over them, not even in flight.
  let orders = [];
  const readOrders = () => { orders = []; for (const [el, , order] of moving) if (order) { const q = el.getBoundingClientRect(); if (q.width && q.height && q.bottom > -300 && q.top < VH + 300) orders.push([q.left, q.top + scrollY, q.right, q.bottom + scrollY]); } return orders; };
  const inOrder = (x, y) => orders.some((q) => x > q[0] - 4 && x < q[2] + 4 && y > q[1] - 4 && y < q[3] + 4);
  function puff(x, y, vx, vy) {
    if (still || puffs.length > 70) return;
    puffs.push({ x, y, vx: vx + rnd(-40, 40), vy: vy - rnd(20, 90), r: rnd(1, 2.6), l: rnd(.35, .8) });
  }
  // A crumb of snow from block B: it falls back, and what is in it goes into the pile where it lands.
  function crumb(x, y, vx, vy, r, area, m) {
    if (puffs.length > 110) { const e = ledges.find((q) => q.wide && x > q.x && x < q.x + q.w && Math.abs(q.y - y) < 90); if (e) e.owed += m; return; }
    puffs.push({ x, y, vx, vy, r, l: 3, area, m, real: true });
    wake();
  }
  function movePuffs(dt) {
    for (const p of puffs) {
      const y0 = p.y;
      p.vy += (p.real ? 1350 : 420) * dt; p.vx *= 1 - 1.5 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.l -= dt;
      if (!p.real || p.vy < 0) continue;
      if (orders.length && inOrder(p.x, p.y)) { p.l = 0; continue; }
      for (const e of ledges) {
        if (p.skip === e || e.bare || p.x < e.x - 2 || p.x > e.x + e.w + 2) continue;
        const s0 = e.y - at(e, p.x);
        if (y0 > s0 + 2 || p.y < s0) continue;
        p.l = 0;
        if (p.m) e.owed += p.m - p.area + pour(e, p.x, p.area);
        break;
      }
    }
    puffs = puffs.filter((p) => p.l > 0);
  }

  // ---- drawing --------------------------------------------------------------
  // The snow that lies: painted only when it has changed.
  const lying = () => dirty || edges.some((e) => !e.hot && !e.sheet && (!e.path || e.at !== top) && e.y > top - 20 && e.y < top + H + 20);
  const stale = () => lying() || edges.some((e) => e.sheet && !e.hot && !e.path) || hots.some((h) => h.stale || !h.e.path);
  function drawGround(only) {                       // all of it, or the place of one box
    c.setTransform(scale, 0, 0, scale, 0, 0);
    if (only) { c.save(); c.beginPath(); c.rect(only.x - 12, only.y - top - REACH, only.w + 24, REACH + 18); c.clip(); }
    c.clearRect(0, 0, W, H);
    for (const e of edges) {
      if (e.hot || e.sheet || e.y - top > H + 20 || e.y - top < -20 || (only && (Math.abs(e.y - only.y) > REACH + 20 || e.x > only.x + only.w + 14 || e.x + e.w < only.x - 14))) continue;
      if (!e.path || e.at !== top) { outline(e, 0, -top); e.at = top; }
      if (!e.bare) paintEdge(c, e, 0, -top);
    }
    if (only) c.restore(); else dirty = false;
  }
  // What moves: lights, flakes, brushed snow. A strip out of sight is only emptied.
  function drawAir(i) {
    const a = air[i], g = a.g, y0 = i * strip, seen = top + y0 < scrollY + VH + 2 && top + y0 + strip > scrollY - 2;
    if (!seen && !a.full) return false;
    g.setTransform(a.sc, 0, 0, a.sc, 0, 0);
    g.clearRect(0, 0, W, strip + 1);
    a.full = seen;
    if (!seen) return false;
    g.translate(0, -y0);
    if (wire && wireY - top < y0 + strip + 30 && wireY - top > y0 - 40) paintLights(g);
    if (fade > .02) paintFlakes(g, y0);
    for (const p of puffs) {
      g.globalAlpha = Math.min(1, p.l * 3); g.fillStyle = dark || inScene(p.x, p.y) ? "#EEF3FF" : "#A9BBDD";
      disc(g, p.x, p.y - top, p.r);
    }
    g.globalAlpha = 1;
    return true;
  }
  function ground() { const all = dirty; if (lying()) drawGround(); drawSheets(all); drawHots(); if (barStale) drawFixed(); }
  // Strips with crumbs in them are drawn at every frame, the others take turns.
  function crumbs() {
    const here = new Set(puffs.map((p) => clamp(Math.floor((p.y - top) / strip), 0, air.length - 1)));
    for (let i = 0; i < air.length; i++) if (here.has(i) || air[i].fx) { drawAir(i); air[i].fx = here.has(i); }
  }
  function draw() {
    ground();
    for (let i = 0; i < air.length; i++) drawAir(i);
  }
  // One step down, kept for this visit: half the flakes, then none and no frames asked for.
  function down() {
    step++; downAt = performance.now();
    write(sessionStorage, PACE, step);
    fill();
  }
  // Fewer than 27 frames a second for about 2.4 seconds: the snow steps down, whoever is to blame. The longest wait is
  // left out, so one hiccup is no reason. A wait of over 5 seconds was a PC that slept, or the window lay behind another.
  function crawls(lap) {
    if (lap > 5000 || covered(lap)) { crawlT = crawlN = crawlMax = 0; return 0; }
    lap = Math.min(lap, 800); crawlT += lap; crawlN++; crawlMax = Math.max(crawlMax, lap);
    if (crawlT < 2400) return 0;
    const mean = (crawlT - crawlMax) / (crawlN - 1);
    crawlT = crawlN = crawlMax = 0;
    return mean > 37 ? mean : 0;
  }
  // Does the snow slow the page down? Its pace is looked at every few seconds; if it is slow, the snow holds its breath
  // for a moment, and if the page is then clearly faster, the snow was the reason. True: do not draw now.
  function slows(lap, now, quiet) {
    if (step > 1) return false;
    if (quiet || lap > 400 || now < warm || puffs.length || s.play?.busy()) { paceT = paceN = 0; return probe = false; }
    paceT += lap; paceN++;
    const bad = paceN > 7 && paceT / paceN > 40;                                       // under 25 frames a second: look at once
    if (paceT < (probe ? (pace > 40 ? 450 : 700) : bad ? 800 : span)) return probe;
    const mean = paceT / paceN, much = (k) => pace - Math.max(mean, 17) * k;      // 60 a second is as fast as it needs to be
    paceT = paceN = 0;
    if (!probe) { pace = mean; return probe = mean > 19; }
    probe = false;
    // Twice in a row a tenth slower, or once much slower: the snow steps down.
    if (much(1.4) > 0 || (!step && much(1.1) > 0 && ++strikes > 1)) { strikes = 0; if (!step && pace > 66) step = 1; down(); }      // under 15: nothing falls
    else if (much(1.1) < 0) { strikes = 0; span = Math.min(60000, span * 2); }
    return false;
  }
  function frame(now) {
    s.raf = 0;
    if (document.hidden || blocked || !snow) return;
    const gap = now - last, quiet = still || typing || step > 1 || now - lastInput > IDLE_MS;
    const crawl = step < 2 && !quiet && now >= warm ? crawls(now - lapAt) : (crawlT = crawlN = crawlMax = 0);
    if (crawl) { if (!step && crawl > 66) step = 1; down(); warm = now + 1500; }      // under 15 a second: nothing falls
    hold = slows(now - lapAt, now, quiet);
    lapAt = now;
    if (gap < (step ? 45 : air.length > 1 ? 14 : 30)) { s.raf = requestAnimationFrame(tick); return; }        // 30 a second is enough for slow snow
    last = now;
    const dt = Math.min(gap, 80) / 1000, t0 = performance.now();
    place();
    const hit = follow();
    if (hold) {
      const seen = () => flakes.reduce((q, f) => q + (f.a > .03), 0), was = seen();
      moveFlakes(0);                                  // they hang still, but none on a text that has just come
      if (hit || stale() || seen() !== was) draw();
    }
    else {
      t += dt;
      fade = clamp(fade + (quiet ? -dt * 2 : dt), 0, 1);
      if (fade > 0) moveFlakes(dt);
      movePuffs(dt);
      if (hit || air.length === 1) draw();
      else { ground(); crumbs(); }
      if (air.length > 1 && !hit) for (let k = 0; k < air.length; k++) { turn = (turn + 1) % air.length; if (drawAir(turn)) break; }
      // Our own part takes too long: a step down as well.
      if (now > warm && gap < 400 && step < 2) {
        work += performance.now() - t0;
        if (++n === 40 || (n > 9 && work / n > 16)) { if (work / n > 9) { down(); warm = now + 1500; } s.ms = work / n; n = work = 0; }
      }
    }
    if (!(quiet && fade <= 0 && !puffs.length)) s.raf = requestAnimationFrame(tick);
    else { if (step > 1) still = true; draw(); }
  }
  const tick = safe(frame);
  function wake() {
    if (s.raf || document.hidden || blocked || (still && !puffs.length)) return;
    lapAt = performance.now(); last = lapAt - 33; warm = last + 1200; n = work = paceT = paceN = 0; probe = false;
    s.raf = requestAnimationFrame(tick);
  }
  function rest() { cancelAnimationFrame(s.raf); s.raf = 0; }

  // Any open sheet, box or menu: the snow behind it stands still.
  function look() {
    let now = root.classList.contains("u2-sheet-open");
    for (const el of document.querySelectorAll('[aria-modal="true"], .modal-overlay, dialog[open], .nav-drawer.open, .nav-drawer.is-open')) {
      if (el.getClientRects().length && getComputedStyle(el).visibility !== "hidden" && getComputedStyle(el).pointerEvents !== "none") { now = true; break; }
    }
    if (now === blocked) return;
    blocked = now;
    if (blocked) { rest(); bar.style.display = "none"; } else { scanFixed(); wake(); }
    s.play?.check();
  }
  s.second = () => {
    if (document.hidden) return;
    look();
    if (blocked) return;
    if (location.pathname !== pathSeen) { pathSeen = location.pathname; soonScan(60); }
    if (limbo.some((e) => performance.now() - e.lost > 1500)) { limbo = limbo.filter((e) => performance.now() - e.lost <= 1500); ledges = lie(); s.play?.check(); }
    if (dark !== (root.dataset.theme === "dark")) soonScan(0);
    const resting = performance.now() - lastInput > IDLE_MS;
    if (!resting && !reduced.matches) { grown = Math.min(GROW_S, grown + 1); if (grown % 10 === 0) write(sessionStorage, GROWN, grown); }
    if (mode === "full" && !resting) {
      const secs = still ? 8 : 1;                    // where nothing falls, the snow is painted again only now and then
      if (++idle % secs === 0) { for (const e of edges) grow(e, secs); for (const e of fixed) grow(e, secs); }
      // Things move when a page loads or a list opens. A cheap look, once a second.
      if (performance.now() - scanAt > 5000) soonScan(0); else if (fixed.length) scanFixed();
    }
    for (const h of [...hots]) if (performance.now() - h.t > 1600 && !s.play?.busy()) cool(h);
    if (step > 1 && !resting && !reduced.matches && performance.now() - downAt > again) { again = Math.min(again * 3, 1800000); step = 1; write(sessionStorage, PACE, step); still = lies(); fill(); }
    if (!s.raf && !still && !resting && !typing) wake();
    if ((still || !s.raf) && (follow() || stale())) draw();
  };
  s.changed = () => {
    newsAt = performance.now();                    // where reading takes long, no flakes until the changed page has been read
    if (!s.raf) soonScan(40); else soonScan(180);
    if (!s.raf && !s.peek) s.peek = requestAnimationFrame(safe(() => { s.peek = 0; if (snow === s) settle(); }));
  };

  const field = (el) => el && (el.matches?.("input:not([type=checkbox]):not([type=radio]):not([type=button]):not([type=range]), textarea, select") || el.isContentEditable);
  const active = () => { lastInput = performance.now(); if (!s.raf) wake(); };
  on(window, "scroll", () => { active(); sail(); if (moving.length && clearLive()) draw(); if (!s.raf) { place(); if (dirty) draw(); } });
  on(document, "scroll", (e) => { if (e.target === document) return; if (!s.play?.busy()) for (const h of [...hots]) if (h.e.sheet) cool(h); if (!blocked && !document.hidden) { if (follow()) draw(); else ground(); } soonScan(120); }, { capture: true });        // a list that scrolls inside the page
  on(window, "resize", () => { clearTimeout(s.late); s.late = setTimeout(safe(() => { if (snow === s) size(); }), 120); });
  on(document, "pointerdown", (e) => { active(); pt = 0; brush(e.clientX, e.clientY, performance.now()); setTimeout(safe(() => { if (snow === s) look(); }), 60); });
  on(document, "pointermove", (e) => { active(); if (e.pointerType === "mouse") brush(e.clientX, e.clientY, performance.now()); });
  on(document, "touchmove", (e) => { active(); const q = e.touches[0]; if (q) brush(q.clientX, q.clientY, performance.now()); });
  on(document, "click", () => setTimeout(safe(() => { if (snow === s) look(); }), 60));
  on(document, "keydown", active);
  on(document, "input", (e) => { if (field(e.target)) { typing = true; active(); } });
  on(document, "focusin", (e) => { if (field(e.target) && e.target.matches("textarea,input")) typing = matchMedia("(pointer: coarse)").matches; });
  on(document, "focusout", () => { typing = false; wake(); });
  on(document, "visibilitychange", () => { if (document.hidden) { rest(); write(sessionStorage, GROWN, grown); } else active(); });
  for (const q of [reduced, wide]) if (q.addEventListener) on(q, "change", () => {
    still = lies();
    if (still) { rest(); puffs = []; } else wake(); fade = 0; dirty = true; draw(); });

  // The snow moves with its box in the very frame in which the page moves.
  const settle = () => { if (!blocked && !document.hidden && (follow() || stale())) draw(); };
  // What block B may ask for.
  s.world = {
    edges: () => ledges, all: () => ledges, at, take, pour, crumb, slab, gust, sail, words: () => words, orders: readOrders,
    owe(e, m) { if (m > 0) e.owed += m; },
    lim: (e, x) => { const g = span4(e), i = clamp((x - e.x) / g, 0, e.lim.length - 1); return Math.min(e.lim[Math.floor(i)], e.lim[Math.ceil(i)]); },
    free4: (e, x) => { const q = clamp((x - e.x) / span4(e), 0, e.words.length - 1); return Math.min(e.words[Math.floor(q)], e.words[Math.ceil(q)]); },      // px up to the next word, picture or button
    shown: () => pageMode() === "full",
    free: () => !blocked && !typing,
    day: () => !dark,
    end: () => docH,
    read: (e) => { if (e.fix) return true; const y = e.el.getBoundingClientRect().top + scrollY + e.off; return y > top + 4 && y < top + H - 4 && !walk; },
    paint: ground,
  };

  const ro = new ResizeObserver(safe(() => { soonScan(120); settle(); }));
  ro.observe(document.body);
  s.stop = () => { s.play?.stop(); ac.abort(); ro.disconnect(); rest(); cancelAnimationFrame(s.peek); clearTimeout(scanTimer); clearTimeout(walk); clearTimeout(s.late); host.remove(); bar.remove(); for (const a of [...air, ...hots, ...spare]) a.el.width = a.el.height = 0; cv.width = cv.height = bar.width = bar.height = 0; for (const l of sheets.values()) { l.el.remove(); l.el.width = l.el.height = 0; } sheets.clear(); };

  size();
  scan();
  warm = performance.now() + 2500;                 // the page is still loading: do not judge the phone yet
  wake();
  if (PART.snowman) startPlay(s);
}
function stopSnow() { if (snow) { const s = snow; snow = null; s.stop(); } }

// ==== block B: rolling, snowballs and the snowman ====================================
// Snow on any ledge (card, button, line, bottom bar) can be rolled into a ball: a mouse that moves
// along it (no button), a finger that drags sideways on it. Balls are taken, thrown, stacked. Two or
// three that rest on one another become a snowman.
//
// Nothing is a fixed animation. A ball has mass, speed and turn. The hand pushes it with a limited
// force; the ground turns it by friction; snow in front brakes it and sticks to it; heaps are slopes;
// at the end of a ledge it rolls around the corner until its speed or its weight takes it off.
//
// While it moves a ball may pass in front of words. At rest a small one may not (covers, settle): it rolls
// to a free place, drops to the next ledge or crumbles, within two seconds. A big one was made on purpose:
// it stays, a tap goes through it, and boxes for buying and selling stay free in any case.
// Taps never meet anything of ours but a ball itself, and that one hands them on. A finger is told
// apart by the direction of its drag: only one that came down on snow and goes clearly sideways is
// kept from the browser (ask), every other one scrolls the page as always. The clock runs in fixed steps while something moves and stops when all is at
// rest. An error in here takes only this block off the page.
const STEP = 1 / 120, FALL = 1350, FASTEST = 1900, PI = Math.PI;
const SWIPE = 600;                     // faster along the snow: it sprays, no ball
const GRIP = .55;                      // friction between a ball and the ground, as a part of its weight
const PUSH = 11000;                    // the most a hand can push; a ball of 10 px radius weighs 1
const SMALL = 20;                      // up to this radius a ball gives way to words; a larger one was made on purpose and stays where it was put
const ROLL = 125, PLOUGH = 540;        // px/s2 that brake a ball: on a cleared track, and more in snow as deep as its radius

const PLAY_CSS = `
#xmas-dock{position:fixed;left:0;top:0;width:100%;height:0;pointer-events:none;z-index:41}
#xmas-play{position:absolute;left:0;top:0;width:100%;height:0;pointer-events:none;z-index:2}
.xmas-b{--a:#EEF3FF;--b:#D9E2F5;--c:#D3DDF1}
.xmas-b.day{--a:#E4ECFB;--b:#CFDBF2;--c:#A9BDE4}
#xmas-play b,#xmas-dock b{position:absolute;left:0;top:0;border-radius:50%;pointer-events:auto;touch-action:none;cursor:grab;-webkit-user-select:none;user-select:none;-webkit-touch-callout:none;-webkit-tap-highlight-color:transparent}
#xmas-play.busy b,#xmas-play.busy+#xmas-dock b{will-change:transform}
#xmas-play.calm b,#xmas-dock.calm b{pointer-events:none}
#xmas-play b.xl{touch-action:pan-y}
#xmas-play b.held{cursor:grabbing}
#xmas-play svg,#xmas-dock svg{position:absolute;left:0;top:0;overflow:visible;pointer-events:none}
#xmas-play .zz,#xmas-play .sq,#xmas-play .oh,#xmas-play .gasp .sm{opacity:0}
#xmas-play .op,#xmas-play .zz{transition:opacity .18s}
#xmas-play .op{transform-box:fill-box;transform-origin:50% 50%}
#xmas-play .naps .op,#xmas-play .ouch .op{opacity:0}
#xmas-play .naps .zz,#xmas-play .ouch .sq,#xmas-play .gasp .oh{opacity:1}`;

// Drawn in a circle of radius 40. The shade stays below, the rest turns with the ball. A ball has a radius for each of
// RIM directions: snow sticks where it touches the ground, the ground presses it round again.
const RIM = 18, COS = [], SIN = [];
for (let i = 0; i < RIM; i++) { COS.push(Math.cos(i / RIM * 2 * PI)); SIN.push(Math.sin(i / RIM * 2 * PI)); }
const outlineOf = (rim) => {
  const X = [], Y = [];
  for (let i = 0; i < RIM; i++) { X.push(39 * rim[i] * COS[i]); Y.push(39 * rim[i] * SIN[i]); }
  let d = `M${((X[RIM - 1] + X[0]) / 2).toFixed(1)} ${((Y[RIM - 1] + Y[0]) / 2).toFixed(1)}`;
  for (let i = 0; i < RIM; i++) { const k = (i + 1) % RIM; d += `Q${X[i].toFixed(1)} ${Y[i].toFixed(1)} ${((X[i] + X[k]) / 2).toFixed(1)} ${((Y[i] + Y[k]) / 2).toFixed(1)}`; }
  return d + "Z";
};
const lump = (rim) => `<path d="${outlineOf(rim)}" fill="var(--a)" stroke="var(--c)" stroke-width="2"/>`;
const SHADE = `<path d="M36 9A37 37 0 0 1-30 22Q8 34 36 9Z" fill="var(--b)" opacity=".75"/>`;
const LOOKS = {
  ball: `<g fill="var(--b)"><path d="M-22-10q5-6 11-3l-2 3q-5-1-8 2z M10-22q6 1 7 7l-3 0q-1-4-5-5z M-6 12q6 4 12 0l1 3q-7 4-14 0z"/><circle cx="-24" cy="6" r="2"/><circle cx="18" cy="2" r="1.800"/><circle cx="4" cy="-6" r="1.600"/><circle cx="-8" cy="25" r="2"/><circle cx="22" cy="20" r="1.600"/><circle cx="-4" cy="-28" r="1.800"/><circle cx="-14" cy="-22" r="1.400"/><circle cx="28" cy="-10" r="1.500"/></g>`,
};
// What a snowman wears. All of it is drawn around a circle of radius 40, by hand, in flat colours.
const COAL = "#1C2340", WOOD = "#94683F", CARROT = "#F28A2E";
const WOOLS = [["#00B386", "#008A68"], ["#E5484D", "#BC3439"], ["#FFC93C", "#DDA31F"], ["#FF7EB6", "#DB5C95"]];
const HATS = [
  () => `<path d="M-30-24C-27-55-7-75 14-73C30-71 39-59 41-45L28-42C27-49 23-52 19-53C25-44 29-34 30-24Z" fill="#E5484D"/><path d="M19-53C25-44 29-34 30-24L17-24C17-38 14-48 5-59Q13-58 19-53Z" fill="#BC3439"/><path d="M-36-27C-37-34-31-36-26-34C-10-38 12-38 27-33C34-35 39-31 37-24C36-18 31-17 27-19C10-23-10-23-26-19C-32-16-36-21-36-27Z" fill="#fff" stroke="#C3CDE0" stroke-width="2"/><path d="M27-41C27-48 34-50 39-47C45-45 45-36 40-33C34-30 27-34 27-41Z" fill="#fff" stroke="#C3CDE0" stroke-width="2"/>`,
  (c) => `<path d="M-31-22C-35-50-17-65 1-65C19-65 34-49 31-22Z" fill="${c[0]}"/><path d="M-18-30Q-17-50-7-62M-1-30Q0-46 1-63M16-30Q17-49 9-62" fill="none" stroke="${c[1]}" stroke-width="3.500" stroke-linecap="round"/><path d="M-35-27C-35-34-30-36-24-34Q0-40 25-34C32-36 35-32 35-26C35-19 31-17 26-19Q0-25-26-19C-32-17-35-20-35-27Z" fill="${c[1]}"/><path d="M-9-66l-3-6l7 1l2-7l5 6l7-4l0 8l6 4l-7 3l-1 6l-7-3l-7 3l0-7z" fill="#FFF4DC" stroke="#E3D3AC" stroke-width="1.500" stroke-linejoin="round"/>`,
  (c) => `<path d="M-24-30L-28-70C-12-76 13-75 28-69L25-29C9-25-9-25-24-30Z" fill="#46538A" stroke="#6472AE" stroke-width="2"/><path d="M-26-44C-9-39 10-39 27-43L25-29C9-25-9-25-24-30Z" fill="${c[0]}"/><path d="M-43-29C-43-35-36-35-32-32C-12-26 13-26 33-32C38-35 44-34 43-28C40-21 19-19 0-19C-20-19-40-22-43-29Z" fill="#46538A" stroke="#6472AE" stroke-width="2"/><path d="M-27-70C-18-78 16-77 27-69C21-64 14-69 8-66C1-63-5-70-12-67C-18-64-23-66-27-70Z" fill="#fff"/>`,
  () => `<path d="M-23-67C-9-71 10-71 24-66L33-27C13-20-14-20-32-28Z" fill="#8F9FC8"/><path d="M8-69Q17-68 24-66L33-27Q25-24 15-23Z" fill="#7486B6"/><path d="M-27-51Q0-45 28-50M-30-39Q0-32 31-38" fill="none" stroke="#66779F" stroke-width="2"/><path d="M-34-29C-14-20 13-20 35-28L35-22C14-14-14-14-34-23Z" fill="#B4C1E0"/><path d="M-23-67C-9-71 10-71 24-66C10-62-10-62-23-67Z" fill="#66779F"/><path d="M-28-46C-46-44-46-20-33-25" fill="none" stroke="#66779F" stroke-width="3" stroke-linecap="round"/>`,
];
const TWIGS = ["M0 0Q16-5 40-4M26-5l9-11M31-4l11 6", "M0 0Q14 5 25-2T42-8M27-3l12 7M23-1l5-12", "M0 0L20-2L41-9M20-2l10 9M31-6l1-12"];
const pebble = (x, y, r) => { let d = ""; for (let i = 0, p = rnd(0, 6); i < 7; i++) { const a = i / 7 * 6.28319, q = r * (1 + .13 * Math.sin(3 * a + p)); d += `${i ? "L" : "M"}${(x + q * Math.cos(a)).toFixed(1)} ${(y + q * Math.sin(a)).toFixed(1)}`; } return `<path d="${d}Z" stroke-linejoin="round" stroke-width="${(r * .5).toFixed(1)}"/>`; };
const COALS = `fill="${COAL}" stroke="${COAL}"`;
const NOSE = `<path d="M0-6C9-6 20-1 31 6C19 9 9 9 1 7C-6 5-6-5 0-6Z" fill="${CARROT}"/><path d="M9-4.500l-1.500 5M17-1l-1.500 5" stroke="#CF6A17" stroke-width="2" stroke-linecap="round"/>`;
const MITT = (c) => `<path d="M1-7C11-10 21-6 20 1C19 9 9 9 1 7Z" fill="${c[0]}"/><path d="M4-6C2-14 11-17 12-9L12-4Z" fill="${c[0]}"/><path d="M-5-8Q-1-9 3-8L3 8Q-1 9-5 8Z" fill="#FFF4DC"/>`;
const TAIL = (c) => `<path d="M-5-3L8-5L13 25L-1 28Z" fill="${c[0]}"/><path d="M-1 28L-2 33M4 27L4 32M9 26L10 31" stroke="${c[1]}" stroke-width="3" stroke-linecap="round"/><path d="M-3 9L10 7M-2 17L11 15" stroke="${c[1]}" stroke-width="3.500"/>`;
// k scales and turns all of it; what blinks, looks about, swings and pops on has a group of its own.
const headArt = (t) => `<g class="k"><g class="s"><g class="tl">${TAIL(t.wool)}</g><path d="M-32 21C-19 33 19 33 32 21L36 32C23 47-23 47-36 32Z" fill="${t.wool[0]}"/><path d="M-22 28l-4 11M-10 31l-2 12M3 31l1 12M27 25l4 10" stroke="${t.wool[1]}" stroke-width="3.500"/><path d="M10 31C14 27 23 27 24 33C25 41 14 44 10 40Z" fill="${t.wool[1]}"/></g><g class="c" fill="#F9B4BE"><ellipse cx="-24" cy="8" rx="6" ry="4"/><ellipse cx="24" cy="8" rx="6" ry="4"/></g><g class="m"><g class="sm" ${COALS}>${t.mouth.map(([x, y]) => pebble(x, y, 2.300)).join("")}</g><path class="oh" d="M-5 17C-5 11 6 11 6 17C6 25-5 25-5 17Z" fill="${COAL}"/></g><g class="e"><g class="op"><g fill="${COAL}"><path d="M-19-9C-19-17-8-18-7.500-9C-7-0-18 1-19-9Z"/><path d="M7.500-9C8-18 19-17 19-9C19 1 7-0 7.500-9Z"/></g><g fill="#fff"><circle cx="-15" cy="-12" r="2.200"/><circle cx="11.500" cy="-12" r="2.200"/></g></g><path class="zz" d="M-19-8Q-13-1-7-8M7-8Q13-1 19-8" fill="none" stroke="${COAL}" stroke-width="3.500" stroke-linecap="round"/><path class="sq" d="M-19-14L-9-8L-19-3M19-14L9-8L19-3" fill="none" stroke="${COAL}" stroke-width="3.500" stroke-linecap="round" stroke-linejoin="round"/></g><g class="n">${NOSE}</g><g class="h"></g></g>`;
const bodyArt = (t) => `<g class="k"><path d="M-27-25Q0-3 27-25Q0-17-27-25Z" fill="var(--b)"/><g class="b1" ${COALS}>${pebble(0, -2, 3.600)}${pebble(1, 14, 3.600)}</g><g class="b2" ${COALS}>${pebble(0, -12, 3.600)}${pebble(1, 6, 3.600)}</g>${["L", "R"].map((s, i) => `<g transform="translate(${i ? 33 : -33},-5) scale(${i ? 1 : -1},1)"><g class="${s}"><path d="${TWIGS[(t.arm + i) % 3]}" fill="none" stroke="${WOOD}" stroke-width="4.600" stroke-linecap="round" stroke-linejoin="round"/><g class="mt" transform="translate(37,-5) rotate(-8)">${MITT(t.wool)}</g></g></g>`).join("")}</g>`;

function startPlay(s) {
  const w = s.world;
  const guard = (fn) => (...a) => { if (!s.play) return; try { return fn(...a); } catch (e) { drop(e); } };
  const ac = new AbortController(), on = (t, type, fn, o) => t.addEventListener(type, guard(fn), { signal: ac.signal, ...o });
  const layer = document.createElement("div"), dock = document.createElement("div"), style = document.createElement("style");      // dock: for balls on the bottom bar, which stays in the window
  const coarse = matchMedia("(any-pointer: coarse)"), weak = (navigator.deviceMemory || 4) <= 2 || (navigator.hardwareConcurrency || 4) <= 2;
  let raf = 0, all = [], sc = null, hidden = true, busy = false;
  function stop() {
    if (!s.play) return;
    s.play = null; ac.abort(); cancelAnimationFrame(raf); if (S) clearTimeout(S.wait); layer.remove(); dock.remove(); style.remove();
  }
  function drop(e) { stop(); console.warn("[snow] snowballs switched themselves off:", e); }

  let orders = [], last = 0, owed = 0, restFor = 0, lastBurst = 0, slow = 0, swallow = -99, touched = 0, front = 0, work = 0, gaps = 0, n = 0;
  let R = null, S = null;                // the rolling that goes on; the finger on a strip
  const held = new Map();                // pointer id -> what it holds
  const ofEl = new WeakMap(), hers = (e) => ofEl.get(e.target.closest?.("b"));

  // ---- balls ----------------------------------------------------------------
  // area is what the eye sees, m the snow in it, counted in px of pile. Pressed into a ball, snow takes less room.
  function make(kind, r, x, y, m, art) {
    const el = document.createElement("b"), own = [], p1 = rnd(0, 6), p2 = rnd(0, 6);
    for (let i = 0; i < RIM; i++) { const a = i / RIM * 2 * PI; own.push(1 + .022 * Math.sin(2 * a + p1) + .016 * Math.sin(5 * a + p2)); }
    el.innerHTML = kind === "ball" ? `<svg viewBox="-40 -40 80 80"><g>${lump(own)}</g>${SHADE}<g>${LOOKS.ball}</g></svg>` : `<svg viewBox="-32 -32 64 64"><g><g transform="translate(0,46)">${art}</g></g></svg>`;
    const g = el.firstChild.children;
    const o = { kind, r, x, y, vx: 0, vy: 0, rot: 0, spin: 0, up: null, on: null, th: 0, om: 0, ax: 0, hold: null, roll: null, g: null, lift: 0, area: PI * r * r, m: m ?? PI * r * r * 3, melt: 0, melted: 0, placed: false, ready: false, born: 0, at: performance.now(), el, svg: el.firstChild, turn: art ? [g[0]] : [g[0], g[2]], art, man: null, face: null, no: false, knocked: 0, slip: 0, tilt: 0, tapped: false, seen: 0, own, rim: own.slice(), rough: false, tip: null, goal: null, cov: 0, look: 0, rests: 0, sq: 0, sv: 0, off: null, part: false, docked: false, leap: null, full: 0, dx: 0, wx: 0, wy: 0, tx: x, tb: y + r, tc: y };
    ofEl.set(el, o);
    size(o);
    layer.appendChild(el);
    all.push(o);
    return o;
  }
  function size(o) {                     // the finger gets a few pixels more than the eye sees
    const pad = isBall(o) ? (coarse.matches ? 6 : 3) : 3, d = 2 * (o.r + pad);
    if (o.r > 40 !== !!o.xl) o.el.classList.toggle("xl", o.xl = o.r > 40);
    o.d = d; o.seen = o.r; o.el.style.width = o.el.style.height = d.toFixed(2) + "px"; o.svg.style.left = o.svg.style.top = pad + "px"; o.svg.style.width = o.svg.style.height = (2 * o.r).toFixed(2) + "px";
  }
  const widest = () => PI * (root.clientWidth / 2 - 20) ** 2;     // no limit but the window itself: a hand must still find room beside it
  const mass = (o) => Math.max(.1, o.area / 314);                 // what is in it: it grows with the snow it took
  function isBall(o) { return o.kind === "ball"; }
  const root0 = (o) => { while (o.on) o = o.on; return o; };
  const top0 = (o) => { while (o.up) o = o.up; return o; };
  const balls = () => all.filter(isBall);
  function remove(o) { if (R?.ball === o) drops(); if (o.face) undress(o.face); loosen(o); if (o.up) loosen(o.up); all = all.filter((q) => q !== o); o.el.remove(); }
  function snow(o, got) {                // more snow on the ball
    if (!got.m) return;
    o.m += got.m; o.area += got.a; o.at = performance.now(); o.ready = false;
  }
  // A new ball needs a place among the others: one out of sight goes first, then the one that lay longest.
  function makeRoom() {
    const cap = slow || weak ? 12 : 40, free = balls().filter((o) => !o.man), now = free.filter((o) => !o.hold && !o.melt && R?.ball !== o);
    if (free.length > cap + 1) { const o = free.filter((q) => q.melt).sort((p, q) => q.melted - p.melted)[0]; if (o) { w.owe(o.g, o.m); remove(o); } }
    if (now.length >= cap) { const o = now.sort((a, b) => (seen(a) ? 1 : 0) - (seen(b) ? 1 : 0) || (a.up || a.on ? 1 : 0) - (b.up || b.on ? 1 : 0) || a.at - b.at)[0]; if (o.g && !o.up) o.melt = 1.5; else remove(o); }
  }
  const drops = () => { if (R) { R.ball = null; R.run = 0; } };
  // Free room: how high a ball may stand here without touching a word or a button.
  const height = (o) => o.g ? o.g.y - (top0(o).y - top0(o).r) : 0;
  const fits = (o) => !o.g || (o.up && o.man ? stands(o.man) : o.up ? o.r > SMALL || height(o) <= Math.max(w.lim(o.g, o.x), roomAt(o.g, o.x)) + .6 : true);
  // Does it stand before something written? Lines of text are a little smaller than their boxes.
  function covers(o, x = o.x, y = o.y) {
    const r = o.r - 1.5;
    for (const q of w.words()) {
      if (q[0] > x + r || q[2] < x - r || q[1] > y + r || q[3] < y - r) continue;
      const cut = q[3] - q[1] < 60 ? (q[3] - q[1]) * .16 : 0, dx = x - clamp(x, q[0], q[2]), dy = y - clamp(y, q[1] + cut, q[3] - cut);
      if (dx * dx + dy * dy < r * r) return true;
    }
    return false;
  }

  // ---- one on the other: a joint that bends, wobbles and gives way ----------
  const reach = (a, o) => (a.r + o.r) * (a.man && a.man === o.man ? PRESSED : .9);
  function stick(o, a) { o.on = a; a.up = o; for (const q of stackOf(a)) q.no = false; o.g = null; o.tip = o.goal = null; if (R?.ball === o) drops(); o.th = Math.asin(clamp((o.x - a.x) / reach(a, o), -.8, .8)) - lean(a); o.set = performance.now(); o.om = 0; o.placed = false; o.spin = 0; o.slip = Math.hypot(o.x - a.x, o.y - a.y) - reach(a, o); }
  function loosen(o, kick) {
    const a = o.on;
    if (!a) return;
    const L = reach(a, o);
    o.vx = a.vx + o.om * L * .8; o.vy = Math.min(0, a.vy) - (kick ? 60 : 0); o.spin = o.om;
    a.up = null; o.on = null; o.th = o.om = 0; o.at = performance.now();
    if (kick) o.knocked = o.at;
    mark(o);
    if (o.up) loosen(o.up, kick);
  }
  const lean = (o) => { let t = 0; for (; o.on; o = o.on) t += o.th; return t; };
  function swell(o, dt) { const r = Math.sqrt(o.area / PI); o.r += (r - o.r) * Math.min(1, dt * (o.man ? 9 : r < o.r ? 30 : 16)); if (Math.abs(r - o.r) < .02) o.r = r; }
  function follow(o, dt) {               // the ones on top go where the one below goes
    for (let a = o, q = o.up; q; a = q, q = q.up) {
      swell(q, dt);
      const L = reach(a, q) + q.slip, t = lean(q);
      const m = q.man, bends = -150 * (q.th - (m ? m.bend : 0)) - (m ? 4 : 5.5) * q.om + 34 * Math.sin(t);
      q.slip *= 1 - (m ? 10 : 16) * dt; q.pulls = bends;
      q.om += (bends - (m ? clamp(.26 * a.ax / L, -90, 90) : .26 * a.ax / L)) * dt;
      q.th += q.om * dt;
      const x = a.x + Math.sin(t) * L, y = a.y - Math.cos(t) * L;
      q.ax = a.ax * .7; q.vx = clamp((x - q.x) / dt, -FASTEST, FASTEST); q.vy = clamp((y - q.y) / dt, -FASTEST, FASTEST); q.x = x; q.y = y;
      q.rot += q.om * dt;
      if (Math.abs(q.th) > (m ? 1.05 : performance.now() - q.set < 700 ? 1.2 : .66)) { q.vx = clamp(q.vx, -500, 500); loosen(q, false); return; }
    }
  }
  const turnTo = (rot, want) => want + Math.round((rot - want) / 6.28319) * 6.28319;
  // Is there something under this ball that it may stand on? Three balls at most. Laid on by hand it need not be the exact
  // middle: the joint brings it there. Whether a snowman has room is seen to later (place).
  function seat(o, loose) {
    let best = null;
    const near = loose ? .92 : o.placed ? .8 : .62;
    for (const a of all) {
      if (a === o || !isBall(a) || a.up || a.hold || a.melt || a.dead || root0(a) === root0(o) || Math.max(a.r, Math.sqrt(a.full / PI)) < o.r * .42 || !root0(a).g || (a.face && (!a.on || stackOf(o).some((q) => q.man)))) continue;
      const L = reach(a, o), dx = Math.abs(o.x - a.x), dy = a.y - o.y;
      if (stackOf(a).length + stackOf(o).length > 3) continue;
      if (dx < L * near && dy > L * .25 && dy < L * (loose ? 2.3 : 1.25)) if (!best || a.y < best.y) best = a;
    }
    return best;
  }

  // ---- falling apart ----------------------------------------------------------
  // On snow most of it stays there as a round heap, the rest jumps up as crumbs and falls back.
  // On snow most of it stays there as a round heap, the rest jumps up and falls back. After a hard hit (vn, against the
  // vb it can take) there are also bigger pieces that roll and bounce on. How many, how big and where to: by the hit.
  function burst(o, e, soft, vn = 0, vb = 1) {
    if (!isBall(o) || o.dead) return;
    o.dead = true; lastBurst = performance.now();
    if (R?.ball === o) drops();
    const small = o.r < 8, over = vn / vb;
    let a = o.area, m = o.m;
    if (!soft && !small && !slow && over && all.length < 60) {
      let n = over < 1.25 ? 1 + (Math.random() < .6) : Math.random() < .35 ? 0 : 1 + Math.floor(rnd(0, 2.5));
      for (let part = over < 1.25 ? rnd(.4, .62) : rnd(.14, .34); n-- > 0; part *= rnd(.3, .7)) {
        const q = o.area * part, r = Math.sqrt(q / PI);
        if (r < 4 || q > a * .8) break;
        const p = make("ball", r, o.x + rnd(-.5, .5) * o.r, o.y + o.r - r - 1, o.m * part);
        a -= q; m -= o.m * part;
        p.part = true; p.knocked = lastBurst; p.vx = o.vx * rnd(.55, .95) + (n % 2 ? 1 : -1) * rnd(.15, 1) * vn * .42; p.vy = -vn * rnd(.12, .36) * (e ? 1 : -.4); p.spin = p.vx / r * rnd(.5, 1); p.rot = rnd(0, 6);
        for (let i = 0; i < RIM; i++) p.rim[i] = p.own[i] * rnd(.88, 1.1);
        p.rough = true;
      }
    }
    const k = slow ? 4 : small ? 4 : Math.round(clamp(5 + o.r * .35 + vn / 120, 6, 16)), part = small ? .1 : clamp(.1 + vn / 4500, .12, .3), all0 = a;
    if (e) { const left = w.pour(e, o.x, all0 * (1 - part)); a = all0 * part + left; m -= all0 * (1 - part) - left; }
    const y = e ? e.y - w.at(e, o.x) - 1 : o.y, size = [];
    let sum = 0;
    for (let i = 0; i < k; i++) { const q = rnd(.25, 1) ** 2; size.push(q); sum += q; }
    for (let i = 0; i < k; i++) {
      const u = rnd(-1, 1), x = o.x + u * o.r * (e ? 1.1 : .8), r = clamp(Math.sqrt(size[i]) * (small ? 1.7 : 3.1), .9, 3.1);
      w.crumb(x, e ? e.y - w.at(e, x) - 2 : y + rnd(-.8, .8) * o.r, o.vx * rnd(.15, .6) + u * (45 + vn * .28), e ? -rnd(.35, 1) * (soft ? 110 : 120 + vn * .24) * (1.15 - Math.abs(u) * .5) : o.vy * .25 + rnd(-110, 70), r, a * size[i] / sum, m * size[i] / sum);
    }
    if (e && vn > 200) w.slab(e, o.x > e.x + e.w / 2 ? 1 : -1);
  }
  function hit(a, b) {
    if (!isBall(a) || !isBall(b)) return;                     // a hat is light
    const dx = b.x - a.x, dy = b.y - a.y, d = Math.hypot(dx, dy) || .01, sum = (a.r + b.r) * (a.on || b.on || a.up || b.up ? .96 : 1);
    if (d >= sum) return;
    const ra = root0(a), rb = root0(b);
    if (ra === rb || ra.leap || rb.leap) return;
    const nx = dx / d, ny = dy / d, vn = (b.vx - a.vx) * nx + (b.vy - a.vy) * ny;
    const fixedA = a.hold || a.on || a.up, fixedB = b.hold || b.on || b.up;
    if (vn < 0) {
      // a hand that moves slowly may bring a ball near without pushing anything
      if ((a.hold || b.hold) && vn > -Math.max(a.man || b.man ? 700 : 160, Math.min(a.r, b.r) > SMALL ? 22 * Math.min(a.r, b.r) : 0)) return;      // a head in the hand must not knock the body over
      // laid on top by hand and slow enough: it stays there. What was knocked off falls to the floor.
      for (const [o, q] of [[b, a], [a, b]]) if (!o.hold && !o.on && !o.g && vn > (o.placed ? -760 : -520 - 4 * o.r) && performance.now() - o.knocked > 900 && seat(o) === q) { stick(o, q); o.om = clamp(o.vx / 60, -3, 3); o.sv += Math.min(3, -vn * .004); q.sv += Math.min(3, -vn * .004); return; }
      const ma = a.hold ? 1e9 : mass(a), mb = b.hold ? 1e9 : mass(b), give = .22 + .3 * (1 - Math.min(ma, mb) / Math.max(ma, mb)), j = ((a.hold || b.hold) && (a.man || b.man) ? -.6 : -1 - give * clamp(-vn / 300, 0, 1)) * vn / (1 / ma + 1 / mb);
      push(a, -j / ma * nx, -j / ma * ny); push(b, j / mb * nx, j / mb * ny);
      if (vn < -400) { const whole = (o) => o.man && (o.on || o.up || performance.now() - o.knocked < 150), A = whole(a), B = whole(b); if (!a.hold && !A && (B || a.r <= b.r)) burst(a, null, false, -vn, 400); if (!b.hold && !B && !a.dead) burst(b, null, false, -vn, 400); }
      // friction where they touch: their skins rub, one turns the other
      if (!fixedA && !fixedB) { const t = clamp(((b.vx - a.vx) * -ny + (b.vy - a.vy) * nx - a.spin * a.r - b.spin * b.r) * .12, vn * .5, -vn * .5) / (1 / ma + 1 / mb) * 2; a.vx += t / ma * -ny; a.vy += a.g ? 0 : t / ma * nx; b.vx -= t / mb * -ny; b.vy -= b.g ? 0 : t / mb * nx; a.spin += t / ma / a.r; b.spin += t / mb / b.r; a.goal = b.goal = null; if (vn < -90) for (let i = 0; i < 2; i++) w.crumb(a.x + nx * a.r, a.y + ny * a.r, rnd(-60, 60), -rnd(20, 90), rnd(.8, 1.6), 0, 0); }
    }
    if (a.hold || b.hold) return;
    const gap = sum - d - .3;
    if (gap > 0) {
      const p = ra === a && a.g && a.g === b.g && rb === b && !a.tip && !b.tip;
      if (p) {                                                 // both on the same snow: they can only make room sideways
        const [big, small] = mass(a) > mass(b) ? [a, b] : [b, a];
        // a giant rolls over a small one: it is pressed into the snow, and he takes that up
        if (small.r < big.r * .4 && !small.man && !small.up && Math.abs(big.vx) > 60 && (small.x - big.x) * big.vx > 0) { big.vx *= mass(big) / (mass(big) + mass(small)); return burst(small, small.g, true); }
        const side = dx || (a.x > innerWidth / 2 ? -.01 : .01), need = Math.sqrt(Math.max(0, sum * sum - dy * dy)) - Math.abs(dx), wa = 1 / mass(ra), wb = 1 / mass(rb), t = Math.sign(side) * Math.min(4, Math.max(0, need) * .25) / (wa + wb);
        a.x -= t * wa; b.x += t * wb;
        return;
      }
      // a little at a time: where somebody lands on a ball, it is seen to give way and does not jump
      const wa = a.on ? 0 : 1 / mass(root0(a)), wb = b.on ? 0 : 1 / mass(root0(b)), t = Math.min(gap * .5, 4) / (wa + wb || 1);
      a.x -= nx * wa * t; a.y -= ny * wa * t; b.x += nx * wb * t; b.y += ny * wb * t;
      // one that hangs on a corner gives way round that corner
      for (const o of [a, b]) if (o.g && o.tip) { const e = o.g, c = round0(e); o.tip.a = Math.atan2(o.x - (o.tip.s > 0 ? e.x + e.w - c : e.x + c), e.y + c - o.y); o.tip.wedge = false; }
    }
  }
  function push(o, dvx, dvy) {
    if (o.hold) return;
    if (o.man && (o.on || o.up)) return struck(o, dvx, dvy);
    if (!o.on) { o.vx += dvx; if (!o.g) o.vy += dvy; else if (dvy < -120) { mark(o); o.g = o.tip = null; o.vy = dvy * (o.up ? .3 : 1); } if (o.up) o.ax += dvx * 9; return; }
    const L = reach(o.on, o), v = Math.hypot(dvx, dvy);
    o.om += dvx / L * .5;
    if (v > 150) { const vx = dvx, vy = Math.min(dvy, -v * .25); loosen(o, true); o.vx += vx; o.vy += vy; o.spin = vx / o.r * .6; } else { const b = root0(o); b.vx += dvx * mass(o) / mass(b) * .4; }
  }

  // ---- one step of the clock --------------------------------------------------
  let ticks = 0;
  const asleep = (o) => o.g && !o.hold && !o.leap && !o.tip && !o.melt && !o.part && !o.look && !o.cov && o.goal === null && !o.vx && Math.abs(o.spin) < .02 && !o.sq && !o.sv && R?.ball !== o && !o.born
    && (isBall(o) || Math.abs(o.tilt) < .02) && (!o.up || (!!o.man?.rest && Math.abs(o.up.om) < .01 && !(Math.abs(o.up.up?.om) >= .01)));
  function step(dt) {
    ticks++;
    if (R) { const was = R.px; R.px += (R.x - R.px) * Math.min(1, dt * 48); R.hv += ((R.px - was) / dt - R.hv) * Math.min(1, dt * 60); }      // the hand between two of its messages
    for (const o of all) {
      if (o.on || o.dead) continue;
      o.nap = asleep(o);
      if (o.nap && ticks % 6) { o.ax = 0; continue; }
      const vx0 = o.vx;
      if (o.hold) inHand(o, dt); else if (o.leap) leaping(o, dt); else if (o.g) onSnow(o, dt); else inAir(o, dt);
      if (isBall(o)) swell(o, dt);
      o.ax = o.ax * .5 + (o.vx - vx0) / dt * .5;
      if (o.up) follow(o, dt);
      if (o.sq || o.sv) { o.sv -= (o.sq * 700 + o.sv * 24) * dt; o.sq = clamp(o.sq + o.sv * dt, -.08, .2); if (Math.abs(o.sq) < .002 && Math.abs(o.sv) < .02) o.sq = o.sv = 0; }
    }
    for (const o of all) if (o.on) o.nap = root0(o).nap;
    const up = all.filter((o) => !o.nap && !o.dead), down = all.filter((o) => o.nap && !o.dead);
    for (let i = 0; i < up.length; i++) { for (let k = i + 1; k < up.length; k++) if (!up[i].dead && !up[k].dead) hit(up[i], up[k]); for (const q of down) if (!up[i].dead && !q.dead) hit(up[i], q); }
    for (const o of all) {
      if (o.hold || o.g || o.on || o.leap) mark(o);
      o.wx += (o.vx - o.wx) * Math.min(1, dt * 20); o.wy += (o.vy - o.wy) * Math.min(1, dt * 20);      // its speed without the shaking of a hand
    }
    for (const o of [...all]) if (!Number.isFinite(o.x + o.y + o.r + o.vx + o.vy + o.m + o.spin + o.rot)) remove(o);      // should never happen
    for (const m of men) { if (m.rest && m.parts[0].nap && ticks % 6) continue; if (Number.isFinite(m.a + m.look[0] + m.sq.a + m.L.a + m.R.a + m.tail.a + m.cap.a + m.hy + m.dread.a + m.sway.a)) alive(m, dt); else undress(m, true); }
    if (bits.length) moveBits(dt);
    if (all.some((o) => o.dead)) for (const o of all.filter((q) => q.dead)) remove(o);
  }
  // Where a ball was when its way was last looked at: whatever moves it, the next look begins there (its lowest point, its middle).
  function mark(o) { o.tx = o.x; o.tb = o.y + o.r; o.tc = o.y; }
  // The hand pulls the point where it took the ball, with a soft delay; the ball hangs and swings below that point.
  function inHand(o, dt) {
    const h = o.hold, x0 = o.x, y0 = o.y;
    if (!h.moved) return;
    o.past = null;
    const ax = clamp((h.x - h.px) * 1111 - h.vx * 66, -9000, 9000), ay = clamp((h.y + scrollY - h.py) * 1111 - h.vy * 66, -9000, 9000);
    h.vx += ax * dt; h.vy += ay * dt; h.px += h.vx * dt; h.py += h.vy * dt;
    if (h.L > 1) {
      const I = o.r * o.r * .5 + h.L * h.L;
      h.om += (h.L * (-clamp(ax, -2500, 2500) * Math.cos(h.a) - (FALL - clamp(ay, -2500, 1000)) * Math.sin(h.a)) / I - 5 * h.om) * dt;
      h.a += h.om * dt; o.rot = h.rot - (h.a - h.a0);
    }
    if (!isBall(o)) o.rot += (turnTo(o.rot, 0) - o.rot) * Math.min(1, dt * 10);
    o.x = room(o, h.px + Math.sin(h.a) * h.L); o.y = h.py + Math.cos(h.a) * h.L;
    o.vx = (o.x - x0) / dt; o.vy = (o.y - y0) / dt;
    if (orders.length) keepOut(o);
    // pulled through snow it picks some up
    if (isBall(o) && !o.man && Math.hypot(o.vx, o.vy) > 40) for (const e of w.edges()) {
      if (o.area > widest() || !e.wide || o.x < e.x - o.r || o.x > e.x + e.w + o.r || o.y - o.r > e.y || o.y + o.r < e.y - 1 - w.at(e, o.x)) continue;
      const got = w.take(e, o.x - o.r * .7, o.x + o.r * .7, 0, Math.max(0, o.y + o.r - e.y + w.at(e, o.x)));
      snow(o, got); clump(o, got.a, PI / 2);
    }
  }
  // ---- on a ledge -------------------------------------------------------------
  // Snow sticks where the ball touches the ground (angle a, seen from outside); the rest of the rim is pressed round.
  function clump(o, area, a) {
    if (o.face || !area) return;
    const at = (((a - o.rot) / (2 * PI) * RIM) % RIM + RIM) % RIM, add = Math.min(.05, area / (o.r * o.r) * .5), i = Math.floor(at), f = at - i;
    o.rim[i] = Math.min(1.15, o.rim[i] + add * (1 - f)); o.rim[(i + 1) % RIM] = Math.min(1.15, o.rim[(i + 1) % RIM] + add * f);
    o.rough = true;
  }
  function round(o, turned) {
    const k = Math.min(.5, Math.abs(turned) * .16), was = o.rim[RIM - 1], first = o.rim[0];
    if (k < .0004) return;
    let mean = 0, off = 0, prev = was;
    for (let i = 0; i < RIM; i++) { const q = o.rim[i], next = i < RIM - 1 ? o.rim[i + 1] : first; o.rim[i] = q + ((prev + next) / 2 - q) * k * 2 + (o.own[i] - q) * k; prev = q; mean += o.rim[i]; }
    mean /= RIM;
    for (let i = 0; i < RIM; i++) { o.rim[i] /= mean; off = Math.max(off, Math.abs(o.rim[i] - o.own[i])); }
    if (off > .004) o.rough = true;
  }
  const rimAt = (o, a) => { const q = (((a - o.rot) / (2 * PI) * RIM) % RIM + RIM) % RIM, i = Math.floor(q); return o.rim[i] + (o.rim[(i + 1) % RIM] - o.rim[i]) * (q - i); };
  // The hand (or, for a ball that stands before words, the way to a free place): the force on it, sideways.
  function hand(o) {
    const M = mass(o);
    if (R?.ball === o) {
      const d = R.dir, pen = d * (R.px - o.x) + o.r * .8 + (R.finger ? 10 : 1), rel = d * (R.hv - o.vx);
      if (pen > o.r * 1.7 + 24 || d * R.hv < -40) { drops(); return 0; }              // too heavy, too fast: the hand passes over it
      return pen > 0 ? d * clamp(M * (pen * 620 + rel * 40), 0, Math.min(PUSH * Math.max(1, (M / 13) ** .9), M * 6500)) : 0;
    }
    if (o.goal !== null) return M * clamp((clamp((o.goal - o.x) * 5, -190, 190) - o.vx) * 11, -1500, 1500);
    return 0;
  }
  const round0 = (e) => (e.fix || e.scene ? 0 : Math.min(e.rad, 14));      // the corner of its box
  function onSnow(o, dt) {
    const e = o.g, x0 = o.x;
    if (!isBall(o)) {                          // the hat lies on the snow
      const F = 620 * dt; o.vx -= clamp(o.vx, -F, F); o.x += o.vx * dt; o.vy = 0;
      o.tilt = (turnTo(o.rot, .18) - o.rot); o.rot += o.tilt * Math.min(1, dt * 9);
      if (o.x < e.x - 1 || o.x > e.x + e.w + 1 || !(e.wide || e.scene)) { o.g = null; o.vy = 30; return; }
      o.y = e.y - w.at(e, o.x) * .7 - o.r * .75; o.lift = 0;
      if (e.scene) { o.x = clamp(o.x, e.x + o.r, e.x + e.w - o.r); if (!roomAt(e, o.x)) o.vx = o.x < e.x + e.w / 2 ? -90 : 90; }
      else if (Math.min(w.free4(e, o.x - o.r), w.free4(e, o.x), w.free4(e, o.x + o.r)) < w.at(e, o.x) * .7 + o.r * 1.9) o.dead = true;
      return;
    }
    if (o.tip) { overEdge(o, dt); return settle(o, dt); }
    const M = mass(o), stack = !!o.up, load = stack ? stackOf(o).reduce((a, q) => a + mass(q), 0) : M;
    const F = hand(o), way = Math.sign(o.vx) || Math.sign(F), q = Math.max(4, o.r * .55), base = o.lift + 1.5;
    // what lies in front of it brakes it: deep snow and small balls more
    const front = way ? Math.max(0, w.at(e, o.x + way * (o.r * .75 + 3)) - o.lift) : 0;
    const brake = (o.part ? 520 : ROLL) + PLOUGH * Math.min(1.4, front / o.r) * (stack ? .4 : 1) + (stack ? 700 : 0) + Math.abs(o.vx) * .25;
    // it stands on a slope: the higher side counts only as far as it leans on it
    const slope = (Math.min(w.at(e, o.x + q), base + q * .3) - Math.min(w.at(e, o.x - q), base + q * .3)) / (2 * q);
    const a = F / load - (stack || o.melt ? 0 : FALL * .62 * clamp(slope, -1, 1));
    if (Math.abs(o.vx) < 7 && Math.abs(a) < Math.max(230, brake)) { o.vx = 0; o.spin *= 1 - Math.min(1, dt * 20); }
    else {
      o.vx += a * dt;
      const b = Math.min(Math.abs(o.vx), brake * dt); o.vx -= Math.sign(o.vx) * b; o.spin -= clamp(o.spin, -b / o.r, b / o.r);
      const j = clamp((o.vx - o.spin * o.r) / 3, -GRIP * FALL * dt, GRIP * FALL * dt); o.vx -= j; o.spin += 2 * j / o.r;      // the ground turns it; pushed too hard it slips
    }
    o.vy = 0;
    o.x += o.vx * dt;
    const x1 = root.clientWidth - o.r - 1;
    if (o.x < o.r || o.x > x1) { o.x = clamp(o.x, o.r, x1); o.vx *= -.3; o.spin *= .4; }
    const turned = o.spin * dt;
    o.rot += turned; round(o, turned);
    if (Math.abs(o.vx) > 5 && e.wide && !stack && !o.melt) {
      const full = o.area / widest();
      if (o.goal === null && full < 1) {                 // it takes the snow it rolls over; the nearer it is to its size, the more stays
        const got = w.take(e, Math.min(x0, o.x) - o.r * (way < 0 ? .5 : .25), Math.max(x0, o.x) + o.r * (way > 0 ? .5 : .25), 0, 4 + o.r * 1.1, 1 - full ** 4), thin = o.r * .25 * Math.abs(o.x - x0) * (1 - full ** 4);
        got.a += thin; got.m += thin;                    // it keeps growing on a track that is already bare: about 4 px for every 100 it rolls
        if (got.m) {
          if (o.face) o.m += got.m; else { snow(o, got); clump(o, got.a, PI / 2 - way * .5); o.vx *= o.area / (o.area + got.a); }
          if (Math.abs(o.vx) > 230 && front > 3 && !slow && Math.random() < Math.abs(o.vx) * dt * .035) w.crumb(o.x + way * o.r * rnd(.6, 1), e.y - w.at(e, o.x + way * o.r) - 1, o.vx * rnd(.5, 1.05), -rnd(.12, .42) * Math.abs(o.vx), rnd(.8, 2), 0, 0);
        }
      }
    }
    if (o.melt) {                              // it sinks back into the pile
      o.melted = Math.min(1, o.melted + dt * o.melt);
      const a = o.area * Math.min(1, dt * o.melt / Math.max(.01, 1 - o.melted + dt * o.melt)), m = o.m * a / o.area;
      w.owe(e, m - a + w.pour(e, o.x, a, o.r + 15)); o.area -= a; o.m -= m;
      if (o.melted >= 1 || o.area < 9) { w.owe(e, o.m); o.dead = true; return; }
      o.lift += (0 - o.lift) * Math.min(1, dt * 9);
    } else {
      const up = sink(e, o.x, o.r);
      o.lift += (up - o.lift) * Math.min(1, dt * 14);
    }      // the heavier, the deeper it stands
    o.y = e.y - o.r * (o.man ? 1 : .5 + .5 * rimAt(o, PI / 2)) - o.lift;
    // past the corner: from here it hangs on the edge
    const c = round0(e), s = o.x > e.x + e.w - c ? 1 : o.x < e.x + c ? -1 : 0;
    if (s && !o.melt) {
      if (stack) { if (o.x < e.x || o.x > e.x + e.w || Math.abs(o.ax) > 1500) loosen(o.up, true); else o.vx = -s * 70; }
      else { o.tip = { s, a: Math.asin(clamp((o.x - (s > 0 ? e.x + e.w - c : e.x + c)) / (o.r + c + o.lift), -.9, .9)), v: o.vx, wedge: false }; }
    }
    beside(o);
    settle(o, dt);
  }
  const sink = (e, x, r) => w.at(e, x) * clamp(1 - .024 * r, .35, .85);
  // Around the corner of a ledge. Its middle goes round the middle of the corner; its weight pulls it over, friction holds
  // it while it is slow. It comes off when it is too fast for the bend, and takes speed and turn with it.
  function overEdge(o, dt) {
    const e = o.g, t = o.tip, c = round0(e), cx = t.s > 0 ? e.x + e.w - c : e.x + c, cy = e.y + c, F = hand(o) / mass(o);
    o.lift -= o.lift * Math.min(1, dt * 8);
    const L = o.r + c + o.lift, pull = FALL * Math.sin(t.a) / 1.5;
    if (t.wedge && Math.abs(F) < 60) { t.v = o.vx = o.vy = o.spin = 0; return; }
    t.wedge = false;
    if (Math.abs(t.v) < 9 && Math.abs(pull + F * Math.cos(t.a) / 1.5) < 190) t.v = 0;
    else { t.v += (pull + F * Math.cos(t.a) / 1.5) * dt; t.v -= clamp(t.v, -ROLL * .7 * dt, ROLL * .7 * dt); }
    t.a += t.v / L * dt;
    o.spin += (t.v / o.r - o.spin) * Math.min(1, dt * 40);
    o.rot += o.spin * dt; round(o, o.spin * dt);
    const sin = Math.sin(t.a), cos = Math.cos(t.a);
    o.x = cx + L * sin; o.y = cy - L * cos; o.vx = t.v * cos; o.vy = t.v * sin;
    if (orders.length && orders.some((q) => Math.hypot(o.x - clamp(o.x, q[0], q[2]), o.y - clamp(o.y, q[1], q[3])) < o.r + 2)) { t.a -= t.v / L * dt; t.v = 0; t.a -= t.s * .02; }
    if (e.wide && Math.abs(t.v) > 4 && o.area < widest()) { const got = w.take(e, o.x - 4, o.x + 4, 0, 4 + o.r); if (got.m) { snow(o, got); clump(o, got.a, PI / 2 + t.a); } }
    if (t.s * t.a <= 0) { o.tip = null; o.vx = t.v; o.vy = 0; return; }
    // close beside it stands another ledge: it touches that one too
    for (const q of w.edges()) {
      if (q === e || !q.wide || q.scene || Math.abs(q.y - e.y) > o.r) continue;
      const k = round0(q), qx = t.s > 0 ? q.x + k : q.x + q.w - k, dx = o.x - qx, dy = o.y - q.y - k;
      if (t.s * (qx - cx) <= 0 || dx * dx + dy * dy > (o.r + k) ** 2) continue;
      const b = Math.atan2(dx, -dy), v = o.vx * Math.cos(b) + o.vy * Math.sin(b);
      if (Math.abs(v) < 22) { t.v = o.vx = o.vy = o.spin = 0; t.wedge = true; if (t.s * F > 0) { o.g = q; o.tip = { s: -t.s, a: b, v: 0, wedge: false }; } return; }
      o.g = q; o.lift = 0; o.tip = { s: -t.s, a: b, v: v * .94, wedge: false };
      if (R?.ball === o) R.e = q;
      return;
    }
    if (cos * FALL * L <= t.v * t.v || Math.abs(t.a) > 1.45) {
      o.g = o.tip = o.goal = null; o.off = e; mark(o);
      if (R?.ball === o) drops();
      w.slab(e, t.s);
    }
  }
  // At rest a small one must not stand before words. It gets a moment, then it rolls to the nearest free place, over the end if
  // that is nearer; if there is none, or it takes too long, it falls to snow.
  function settle(o, dt) {
    if (o.up && !o.man && !o.hold && Math.abs(o.vx) < 25) {
      if (o.r > SMALL) return;                  // two that are no snowman: they come apart
      if ((o.tick = ((o.tick || 0) + 1) % 8)) return;
      o.cov = stackOf(o).some((q) => covers(q)) ? o.cov + dt * 8 * real : 0;
      if (o.cov > .7) { o.cov = 0; loosen(o.up, true); }
      return;
    }
    if (o.dead || o.hold || !o.g || o.up || o.melt) return;
    if (R?.ball === o && (Math.abs(R.hv) > 8 || S || Math.abs(o.vx) > 20)) { if (Math.abs(o.vx) > 8) o.cov = 0; o.look = 1; return; }
    if (Math.abs(o.vx) > 25 && o.goal === null && !o.cov) { o.look = 1; return; }
    o.rests += dt;
    if (o.part && o.r < 8.5 && o.rests > .8) { o.part = false; if (!o.face) return burst(o, o.g, true); }      // a piece sinks into the snow
    else if (o.part && o.rests > .8) o.part = false;
    if (o.r > SMALL && !o.part) { o.look = o.cov = 0; o.goal = null; return; }
    if (o.cov) o.cov += dt * real;
    if (o.look > 0 || o.cov) {
      if ((o.tick = ((o.tick || 0) + 1) % 8) && o.look !== 2) return;
      o.look = 0;
      if (!covers(o)) { if (o.goal === null || Math.abs(o.goal - o.x) < 5 || o.cov > 1.3) { o.goal = null; o.cov = 0; } return; }
      if (!o.cov) { o.cov = dt; o.goal = null; return; }
      if (o.cov > 1.65) return o.face ? undress(o.face, true) : burst(o, o.g, true);
      if (o.cov > .3 && o.goal === null) { o.goal = freeNear(o); if (o.goal === null) { if (o.face) undress(o.face, true); burst(o, o.g, true); } }
    }
  }
  function freeNear(o) {
    const e = o.g, c = round0(e), x0 = Math.max(e.x + c, o.r + 1), x1 = Math.min(e.x + e.w - c, root.clientWidth - o.r - 2);
    const ok = (x) => x >= x0 && x <= x1 && !all.some((q) => q !== o && !q.hold && Math.abs(q.x - x) < q.r + o.r && Math.abs(q.y - o.y) < q.r + o.r) && !covers(o, x, e.y - o.r - o.lift);
    let best = null;
    for (let d = 6; d < 190 && best === null; d += 6) for (const s of o.vx < 0 ? [-1, 1] : [1, -1]) if (ok(o.x + s * d)) { best = o.x + s * (d + 3); break; }
    const far = best === null ? 170 : Math.abs(best - o.x);
    for (const [end, s] of [[e.x, -1], [e.x + e.w, 1]]) { const d = Math.abs(end - o.x) + 24; if (d < far && end + s * (o.r + 14) > o.r && end + s * (o.r + 14) < root.clientWidth - o.r) best = end + s * (o.r + 30); }
    return best;
  }
  function beside(o) {
    for (const b of orders) for (const p of stackOf(o)) {
      const dy = p.y - clamp(p.y, b[1], b[3]), k = p.r + 2;
      if (Math.abs(dy) >= k) continue;
      const h = Math.sqrt(k * k - dy * dy), l = b[0] - h, r = b[2] + h;
      if (p.x <= l || p.x >= r) continue;
      const by = p.x - l < r - p.x ? l - p.x : r - p.x;
      if (p.x + by < p.r || p.x + by > root.clientWidth - p.r) continue;
      o.x += by; if (o.vx * by < 0) o.vx *= -.3;
    }
  }
  // Boxes where one buys and sells are walls.
  function keepOut(o) {
    for (const q of orders) {
      const x = clamp(o.x, q[0], q[2]), y = clamp(o.y, q[1], q[3]), dx = o.x - x, dy = o.y - y, d = Math.hypot(dx, dy);
      if (d >= o.r + 2) continue;
      if (d > .01) { const nx = dx / d, ny = dy / d, vn = o.vx * nx + o.vy * ny; o.x = x + nx * (o.r + 2); o.y = y + ny * (o.r + 2); if (vn < 0) { o.vx -= 1.25 * vn * nx; o.vy -= 1.25 * vn * ny; } if (!o.hold && ny < -.7 && vn < 0) return true; }
      else { const up = o.y - q[1], l = o.x - q[0], r = q[2] - o.x; if (up < Math.min(l, r)) o.y = q[1] - o.r - 2; else o.x = l < r ? q[0] - o.r - 2 : q[2] + o.r + 2; o.vx = o.vy = 0; if (!o.hold) return true; }
    }
    return false;
  }

  // ---- in the air, and coming down ---------------------------------------------
  const strong = (o, d) => (o.man ? 760 : o.r > SMALL ? Math.min(760 + 5 * (o.r - SMALL) + 10 * d, 1400) : clamp((660 + 10 * d) * Math.sqrt(16 / Math.max(6, o.r)), 540, 1150));      // px a second it can take, falling on snow d deep
  function inAir(o, dt) {
    o.vy += FALL * dt;
    const v = Math.hypot(o.vx, o.vy);
    if (v > FASTEST) { o.vx *= FASTEST / v; o.vy *= FASTEST / v; }
    o.x += o.vx * dt; o.y += o.vy * dt; o.rot += o.spin * dt; o.cov = 0; o.rests = 0;
    // caught between others: it settles on one of them, or they make room; if they cannot, it falls to snow
    if (!(Math.hypot(o.x - o.hx, o.y - o.hy) < 6)) { o.hx = o.x; o.hy = o.y; o.hung = o.tried = 0; }
    else if ((o.hung += dt) > 1.6 && isBall(o) && !o.face) { if (o.up) { loosen(o.up, true); o.hung = .6; } else return burst(o, null, true); }
    else if (o.hung > .5 && o.hung > o.tried + .5) {
      const q = isBall(o) && seat(o, true);
      o.tried = o.hung;
      if (q) { stick(o, q); return; }
      for (const a of all) if (a !== o && isBall(a) && !a.hold && Math.hypot(a.x - o.x, a.y - o.y) < a.r + o.r + 2) push(a, a.x < o.x ? -90 : 90, 0);
    }
    const ball = isBall(o);
    const x0 = o.r, x1 = root.clientWidth - o.r - 1;
    if (o.x < x0 || o.x > x1) { const sp = Math.abs(o.vx); o.x = clamp(o.x, x0, x1); o.vx *= -.35; o.spin *= .5; if (sp > 720 && ball && !o.man) return burst(o, null, false, sp, 560); }
    if (o.y < scrollY - 1200) { o.y = scrollY - 1200; o.vy = 0; }
    if (o.y - o.r > Math.min(scrollY + innerHeight + 80, w.end())) { o.dead = true; return; }              // out of sight
    if (orders.length && keepOut(o)) { if (ball) burst(o, null, false, 60, 400); else o.dead = true; return; }
    if (!ball && o.vy > 0 && wear(o)) return;
    if (o.vy <= 0 && o.y + o.r <= o.tb) return mark(o);
    const h = meets(o, ball);
    if (!h) return mark(o);
    if (h.side) return corner(o, h);
    o.x = h.x;
    land(o, h.e, h.y, h.deep);
  }
  // The way from the last look to now, against every ledge: the first one it comes to. A ledge holds from above only; a ball
  // whose middle is already over it but which is a little inside is brought up, one whose middle is below passes in front.
  function meets(o, ball) {
    const r = o.r, x0 = o.tx, x1 = o.x, b0 = o.tb, b1 = o.y + r, lo = Math.min(x0, x1) - r - 1, hi = Math.max(x0, x1) + r + 1;
    let hit = null, first = 2;
    for (const e of w.edges()) {
      if (e === o.past || e.x > hi || e.x + e.w < lo || b1 < e.y - 90 || Math.min(o.tc, b0 - r) > e.y + 16) continue;
      const c = ball && !o.up ? round0(e) : 0, xl = e.x + c - 1, xr = e.x + e.w - c + 1, inside = e.el === card && o.inside;      // inside: let go in the picture, it falls back into it
      const y = e.y - w.at(e, clamp(x1, e.x, e.x + e.w)) * .85;
      if (b0 <= y + 3 && b1 >= y) {
        const t = b1 > b0 ? clamp((y - b0) / (b1 - b0), 0, 1) : 0, x = x0 + (x1 - x0) * t;
        if (x >= xl && x <= xr) { if (t < first || (t === first && y < hit.y)) { first = t; hit = { e, y, x: clamp(x1, xl, xr), deep: false }; } continue; }
      } else if (o.tc < e.y - 1 && b1 >= y && x1 >= xl && x1 <= xr && !inside) { if (first > 0) { first = 0; hit = { e, y: Math.min(b1, e.y + r), x: x1, deep: true }; } continue; }
      if (!ball || o.up || e.scene || inside) continue;
      const n = Math.ceil(Math.hypot(x1 - x0, b1 - b0) / (r * .4 + 2)) || 1, L = r + c;
      for (let i = 1; i <= n && i / n < first; i++) {                                              // beside it, but near enough to touch the corner
        const X = x0 + (x1 - x0) * i / n, Y = b0 + (b1 - b0) * i / n - r, cx = X < xl ? xl + 1 : X > xr ? xr - 1 : NaN, dx = X - cx, dy = Y - e.y - c, d = Math.hypot(dx, dy);
        if (!(d < L) || dy >= 0 || Math.abs(dx) > L * .97 || cx + Math.sign(dx) * L < 2 || cx + Math.sign(dx) * L > root.clientWidth - 2) continue;
        const vn = -(o.vx * dx + o.vy * dy) / d;
        if (vn <= (e === o.off ? 40 : 0)) continue;
        first = i / n; hit = { e, side: Math.sign(dx), X, Y, cx, c, dx, dy, d, L, vn };
      }
    }
    return hit;
  }
  function corner(o, { e, side, X, Y, cx, c, dx, dy, d, L, vn }) {
    const b = Math.atan2(dx, -dy), vt = o.vx * Math.cos(b) + o.vy * Math.sin(b);
    o.at = performance.now(); o.x = X; o.y = Y;
    if (vn > strong(o, 2)) { o.vx = vt * Math.cos(b); return burst(o, null, false, vn, strong(o, 2)); }
    o.sv += vn * .006;
    if (vn > 170) { const up = vn * .2; o.vx = vt * Math.cos(b) + dx / d * up; o.vy = vt * Math.sin(b) + dy / d * up; o.spin += (vt / o.r - o.spin) * .5; mark(o); for (let i = 0; i < 3; i++) w.crumb(cx, e.y, rnd(-70, 70), -rnd(20, 90), rnd(.8, 1.9), 0, 0); return; }
    o.g = e; o.lift = d - L; o.off = null; o.tip = { s: side, a: b, v: vt, wedge: false };
  }
  function land(o, e, y, inside) {
    const sp = Math.max(0, o.vy);
    o.y = y - o.r; o.off = o.past = null; if (e.el !== card) o.inside = !!e.scene;
    if (isBall(o)) {
      const deep = w.at(e, o.x), m = o.man, vb = strong(o, deep), hard = Math.hypot(sp, o.vx * .45);
      if (o.up && m && sp > 760) loosen(o.up, true);                    // he falls apart; what is left bursts or lies
      if (hard > vb) return burst(o, e, false, hard, vb);
      if (m) { m.sq.v += Math.min(4, sp / 130); m.rest = false; if (o.up) o.up.om += clamp(o.vx / 90, -3, 3); }
      // friction with the ground: speed becomes turn, or turn becomes speed
      const back = deep > o.r * .6 ? 0 : .3 * (1 - deep / (o.r + deep)) * sp, j = clamp((o.vx - o.spin * o.r) / 3, -GRIP * (sp + back), GRIP * (sp + back));
      o.vx -= j; o.spin += 2 * j / o.r;
      o.placed = false; o.at = performance.now(); o.look = 2; o.sv += Math.min(3.4, sp * .0062);
      // it presses the snow under it aside: a hollow, with a low wall on both sides
      if (sp > 130 && deep > 2.5 && !o.up) {
        const got = w.take(e, o.x - o.r * .6, o.x + o.r * .6, 0, Math.min(deep, sp * .018)), n = slow ? 2 : Math.round(clamp(sp / 70, 2, 7));
        const t = clamp(.5 + o.vx / 700, .2, .8);
        w.owe(e, got.m * .3 + w.pour(e, o.x - o.r, got.m * .7 * (1 - t), 5) + w.pour(e, o.x + o.r, got.m * .7 * t, 5));
        for (let i = 0; i < n; i++) { const s = Math.random() < t ? 1 : -1; w.crumb(o.x + s * o.r * rnd(.5, 1), e.y - deep, s * rnd(20, 40 + sp * .2) + o.vx * .2, -rnd(.12, .38) * sp, rnd(.8, 2.1), 0, 0); }
      }
      if (m) m.again = true;
      if (back > 48 && !m && !o.up && !inside) { o.vy = -back; mark(o); return; }
      o.lift = clamp(e.y - y, -o.r, Math.max(0, w.at(e, o.x))); o.g = e; o.vy = 0;
      return;
    }
    if (sp > 120) { o.vy = -sp * .25; o.vx *= .7; o.spin *= .5; } else { o.vy = 0; o.g = e; }
    mark(o); o.placed = false; o.at = performance.now();
  }

  // ---- rolling along the snow -----------------------------------------------
  const near = (e, x, y) => x > e.x - 12 && x < e.x + e.w + 12 && y < e.y + 9 && y > e.y - 8 - Math.max(6, w.at(e, x), R?.e === e && R.ball ? 2 * R.ball.r : 0);
  // The ledge a finger came down on: a few px more on all sides. Lists that scroll by themselves keep their finger.
  function under(x, y) {
    let e = null, best = 99;
    for (const q of w.edges()) {
      if (!q.wide || q.slides || x < q.x - 14 || x > q.x + q.w + 14 || y > q.y + (q.pad ? 7 : 15) || y < q.y - 15 - Math.max(5, w.at(q, x))) continue;
      const d = Math.abs(y - q.y + w.at(q, x) / 2) + (x < q.x || x > q.x + q.w ? 8 : 0);
      if (d < best) { best = d; e = q; }
    }
    return e;
  }
  // It goes on to a ledge beside this one, at the same height, or to another that it comes close to.
  function fingerAt(x, y) {
    const e = R?.e || S.e, now = performance.now();
    if (x < e.x - 6 || x > e.x + e.w + 6 || Math.abs(y - e.y) > 46) {
      let to = null, best = 34;
      for (const q of w.edges()) if (q !== e && q.wide && !q.slides && x > q.x - 4 && x < q.x + q.w + 4 && Math.abs(q.y - y) < best && Math.abs(q.y - y) < Math.abs(e.y - y) + (x > e.x && x < e.x + e.w ? 0 : 40)) { best = Math.abs(q.y - y); to = q; }
      if (to) { const o = R?.ball; if (o && Math.abs(to.y - e.y) < o.r) { sweep(x, 0, now, e); S.e = to; return; } leave(); S.e = to; }
      else if (Math.abs(y - e.y) > 120) return leave();
    }
    sweep(x, 0, now, R?.e || S.e);
  }
  function leave() {
    const q = R;
    R = null;
    if (!q) return;
    if (q.ball) { q.ball.at = performance.now(); q.ball.look = 1; } else w.owe(q.e, q.m);              // the ball rolls on by itself
  }
  function sweep(x, y, now, only) {
    let e = only || null, best = 99;
    if (!e) for (const q of w.edges()) if (q.wide && near(q, x, y) && Math.abs(q.y - y) < best) { e = q; best = Math.abs(q.y - y); }
    if (R && R.e !== e) leave();
    if (!e) return;
    if (!R) { R = { e, x, px: x, hv: 0, t: now, dir: 0, run: 0, a: 0, m: 0, v: 0, ball: null, turn: 0, finger: !!only }; return; }
    const dx = x - R.x, dt = Math.max(1, now - R.t), dir = Math.sign(dx), had = R.ball;
    if (!dir) return;
    R.v += (Math.abs(dx) / dt * 1000 - R.v) * (1 - Math.exp(-dt / 45));
    if (dir !== R.dir) {
      if (R.dir && R.ball && (R.turn += Math.abs(dx)) < 6) return;                // a hand shakes a little
      if (R.ball) { R.ball.at = now; R.ball.look = 1; R.ball = null; }
      R.dir = dir; R.run = 0;
    }
    R.turn = 0; R.run += Math.abs(dx);
    const lead = R.finger ? 18 : 7;
    const lo = Math.max(e.x - 9, Math.min(R.x, x + dir * lead)), hi = Math.min(e.x + e.w + 9, Math.max(R.x, x + dir * lead));
    if (!R.ball) {
      const o = balls().find((q) => q.g === e && !q.up && !q.melt && dir * (q.x - x) > -q.r * .5 && dir * (q.x - x) < q.r * .8 + Math.abs(dx) + 10);      // one that lies in the way goes along
      if (o) { R.ball = o; o.ready = o.part = false; o.goal = null; if (R.m) { snow(o, R); R.a = R.m = 0; } }
      else if (R.v > (R.finger ? SWIPE * 1.5 : SWIPE)) {                                  // a quick swipe: it sprays
        const got = w.take(e, lo, hi, .22), k = Math.min(slow ? 4 : 10, Math.ceil(got.m / 24));
        for (let i = 0; i < k; i++) { const u = x + dir * rnd(-4, 14) - dx * Math.random(); w.crumb(u, e.y - rnd(2, 4 + w.at(e, u)), dir * Math.min(R.v, 1500) * rnd(.15, .6), -rnd(30, 200), rnd(1, 2.5), (got.a + R.a) / k, (got.m + R.m) / k); }
        if (k) R.a = R.m = 0;
        R.run = 0;
      } else {                                                                      // first the hand gathers a little, then there is a ball
        const got = w.take(e, lo, hi);
        R.a += got.a; R.m += got.m;
        if (R.run >= clamp(e.w * .1, 12, 34) && R.a > 42) {
          makeRoom();
          const r = Math.min(6.5, Math.sqrt(R.a / PI)), o = make("ball", r, clamp(x + dir * (lead - 1), e.x, e.x + e.w), e.y - r, R.m);
          o.area = R.a; o.g = e; o.vx = dir * Math.min(R.v, 260); o.spin = o.vx / r; R.ball = o; R.a = R.m = 0;
          for (let i = 0; i < RIM; i++) o.rim[i] *= rnd(.86, 1.12);
          o.rough = true;
        }
      }
    }
    R.x = x; R.t = now;
    if (R.ball && !had) { R.px = x - dx; R.hv = dir * Math.min(R.v, 700); }
    go();
  }

  // ---- the hand -------------------------------------------------------------
  function grab(o, e) {
    if (o.hold || o.dead || hidden || still() || (e.pointerType === "mouse" && e.button !== 0)) return;
    leave();
    take(o, e.pointerId, e.clientX, e.clientY);
    o.hold.asks = !!o.xl && e.pointerType !== "mouse";
    try { o.el.setPointerCapture(e.pointerId); } catch {}
  }
  function take(o, id, x, y) {
    if (held.has(id)) letGo({ pointerId: id }, true);        // its end got lost
    if (o.dx) { o.x += o.dx; o.dx = 0; }
    o.leap = null;
    const dx = o.x - x, dy = o.y - scrollY - y, L = Math.min(Math.hypot(dx, dy), o.r), a = Math.atan2(dx, dy);
    o.hold = { x, y, sx: x, sy: y, px: x, py: y + scrollY, vx: 0, vy: 0, L, a, a0: a, om: 0, rot: o.rot, moved: false, trail: [[performance.now(), x, y]] };
    o.vx = o.vy = o.spin = 0; o.g = o.tip = o.goal = null; o.cov = o.rests = 0; o.melt = o.melted = 0; o.lift = 0; o.placed = false; o.ready = false; o.at = performance.now();
    touched = performance.now(); held.set(id, o); o.el.classList.add("held");
    for (let q = o; q; q = q.up) q.el.style.zIndex = ++front;             // the one in the hand is in front
    if (o.man) { order(o.man); o.man.rest = false; o.man.awake = true; o.man.near = touched; }
    go();
  }
  const room = (o, x) => clamp(x, o.r, root.clientWidth - o.r - 1);
  function drag(e) {
    const o = held.get(e.pointerId);
    if (!o) return;
    if (e.pointerType === "mouse" && !e.buttons) return letGo(e, true);
    const h = o.hold, now = performance.now();
    touched = now;
    if (h.asks) { const dx = Math.abs(e.clientX - h.sx), dy = Math.abs(e.clientY - h.sy); if (now - h.trail[0][0] < 220 && !(dx > 8 && dx > dy * 1.2)) return; h.asks = false; }
    if (!h.moved && Math.hypot(e.clientX - h.sx, e.clientY - h.sy) > 4) {
      h.moved = true;
      if (o.on) { const r = root0(o); o.on.up = null; o.on = null; o.th = o.om = 0; h.py = e.clientY + scrollY; o.full = 0; if (!r.up) r.ax = 0; }      // pulled off the one below; a tap leaves it there
    }
    if (!h.moved) return;
    h.x = e.clientX; h.y = e.clientY;
    h.trail.push([now, e.clientX, e.clientY]);
    while (h.trail.length > 2 && now - h.trail[0][0] > 90) h.trail.shift();
    go();
  }
  function letGo(e, lost) {
    const o = held.get(e.pointerId);
    if (!o) return;
    held.delete(e.pointerId);
    const h = o.hold, now = performance.now(), a = h.trail[0], z = h.trail[h.trail.length - 1], t = clamp(z[0] - a[0], 16, 90);
    o.hold = null; o.el.classList.remove("held"); o.at = now; o.knocked = 0;
    if (o.on) { o.tapped = !lost; return go(); }
    // The throw is the hand's own speed over its last tenth of a second. A hand that stopped first just lets go.
    const live = h.moved && !lost && now - z[0] < 70 && h.trail.length > 1;
    o.vx = live ? clamp((z[1] - a[1]) / t * 1000, -FASTEST, FASTEST) : 0;
    o.vy = live ? clamp((z[2] - a[2]) / t * 1000, -FASTEST, FASTEST) : 0;
    o.spin = clamp(h.om * -.6 + o.vx * .006, -9, 9);
    o.placed = Math.hypot(o.vx, o.vy) < 420;
    if (!isBall(o)) { if (wear(o)) { remove(o); return go(); } }
    else if (o.placed) { const q = seat(o, true); if (q) { stick(o, q); if (h.moved) o.om = clamp((o.vx || rnd(-1, 1) * 30) / 45, -3, 3); } }
    // put down on a pile, or never lifted off it
    if (!o.on && o.placed) for (const g of w.edges()) {
      if (o.x > g.x && o.x < g.x + g.w && o.y < g.y + 4 && o.y + o.r > g.y - w.at(g, o.x) - 2) { o.g = g; o.vy = 0; o.lift = isBall(o) ? g.y - o.y - o.r : 0; if (o.man) o.man.again = true; break; }
    }
    mark(o);
    o.inside = !!sc && o.x > sc.x && o.x < sc.x + sc.w && o.y < sc.y && o.y > sc.y - SCENE_H;
    o.tapped = !h.moved && !lost;
    if (h.scoop && Math.hypot(z[1] - h.sx, z[2] - h.sy) > 4) swallow = now;             // a plain click on snow is still a click for the page
    go();
  }
  // A tap is for the page: it goes to whatever is under the ball. If that is nothing to press, the snowman hops.
  function tapThrough(e, o) {
    layer.classList.add("calm"); dock.classList.add("calm");                          // for a moment nothing here takes the pointer
    let el = document.elementFromPoint(e.clientX, e.clientY);
    for (let q; el?.shadowRoot && (q = el.shadowRoot.elementFromPoint(e.clientX, e.clientY)) && q !== el;) el = q;
    layer.classList.toggle("calm", calm()); dock.classList.toggle("calm", calm());
    if (el && el !== document.body && el !== root && (o || el.closest(PRESS))) {
      if (el.matches("input,textarea,select")) el.focus();
      el.dispatchEvent(new MouseEvent("click", { bubbles: true, cancelable: true, composed: true, view: window, clientX: e.clientX, clientY: e.clientY, detail: 1 }));
      if (el.closest(PRESS)) return;
      // he stands on a button and the finger met his feet: it meant the button
      const g = o && root0(o).g, b = g?.pad && g.el.isConnected && e.clientY + scrollY > g.y - 9 ? g.el : null;
      if (b) return b.click();
    }
    if (!o) return;
    if (o.man) return hop(o.man);
    for (let q = root0(o).up; q; q = q.up) q.om += 2.4;
    if (!o.on && !o.up && o.g) { o.g = null; o.vy = -170; o.vx = rnd(-30, 30); }
    go();
  }
  // A press on snow: a small ball is in the hand at once.
  function scoop(id, x, y, lay) {
    if (hidden || still()) return null;
    const Y = y + scrollY;
    leave();
    let e = null;
    for (const q of w.edges()) if (q.wide && near(q, x, Y) && w.at(q, x) > 1.5 && (!lay || !q.slides)) e = q;
    if (!e) return null;
    const got = w.take(e, x - 9, x + 9);
    if (got.m < 30) { w.owe(e, got.m); return null; }
    makeRoom();
    const o = make("ball", 5, x, Y, got.m);
    if (lay) { o.g = e; o.y = e.y - w.at(e, x) - 5; o.lift = w.at(e, x); o.sv = 2; go(); return o; }          // a finger that rests on snow: a ball lies there and can be taken
    take(o, id, x, y); o.hold.moved = o.hold.scoop = true;
    return o;
  }

  // ---- when and where it shows --------------------------------------------------
  const still = () => reduced.matches || slow > 2;
  const calm = () => hidden || still() || !w.free();
  const there = (el) => el.isConnected && el.getClientRects().length > 0;
  // The browser waits for our answer before it scrolls, and gets a no only for a finger that rolls snow.
  const asked = new WeakSet();
  function ask() {
    if (!still()) for (const el of document.querySelectorAll("#main,.mobile-bottom-nav,.bottom-nav")) if (!asked.has(el)) {
      asked.add(el);
      on(el, "touchmove", (e) => { if (S?.roll && e.cancelable) e.preventDefault(); }, { passive: false });
    }
  }
  function check() {
    hidden = !w.shown();
    ask();
    if (layer.parentNode !== s.host) { s.host.append(style, layer); document.body.append(dock); }
    for (const el of [layer, dock]) { el.style.display = hidden ? "none" : ""; el.classList.toggle("day", w.day()); el.classList.toggle("calm", calm()); }
    if (!w.free()) dock.style.display = "none";                      // a sheet or box is open: nothing on the bottom bar
    if (calm()) { for (const [id] of held) letGo({ pointerId: id }, true); leave(); if (S) { clearTimeout(S.wait); S = null; } cancelAnimationFrame(raf); raf = 0; }
    const edges = w.edges();
    sc = edges.find((e) => e.scene) || (sc && there(sc.el) ? sc : null);
    if (path !== location.pathname) {                        // another page: he stays behind
      path = location.pathname;
      for (const m of [...men]) undress(m, true);
      for (const p of bits.splice(0)) p.el.remove();
      for (const o of [...all]) remove(o);
      gone = 0;
    }
    floor0 = (document.getElementById("main")?.getBoundingClientRect().top ?? 0) + scrollY;
    if (!sc) { for (const m of men.filter((q) => q.home)) { const st = m.parts; undress(m, true); for (const o of st) remove(o); } gone = 0; }
    else if (!gone && !men.some((m) => m.home)) build();
    for (const o of [...all]) {
      const g = root0(o).g;
      if (!g || o.on) continue;
      if (g.el.isConnected && !there(g.el)) { for (const q of stackOf(o)) { if (q.face) undress(q.face, true); q.dead = true; } continue; }      // another view lies over the page
      if (!g.el.isConnected) {                              // Home draws its cards anew now and then: he stands on the new one
        const e = edges.find((q) => q.el.isConnected && Math.abs(q.x - g.x) < 5 && Math.abs(q.y - g.y) < 9 && Math.abs(q.w - g.w) < 5);
        if (e) { o.g = e; if (R?.e === g) R.e = e; } else if (!edges.includes(g) || performance.now() - (g.lost = g.lost || performance.now()) > 1500) drop4(o);
      }
      else if (!edges.includes(g) && w.read(g)) drop4(o);      // its snow is gone from the page
    }
    for (const o of all.filter((q) => q.dead)) remove(o);
    orders = w.orders();
    paint();
    if (!hidden && w.free() && (!quiet() || all.some((o) => o.g && (!fits(o) || (!o.up && isBall(o) && o.r <= SMALL && covers(o)))))) { for (const o of all) if (isBall(o) && o.g && !o.up) o.look = 1; go(); }
  }
  // What it lay on is no longer there: it falls.
  function drop4(o) { mark(o); o.g = o.tip = o.goal = null; o.lift = 0; o.vy = Math.max(0, o.vy); go(); }
  // The page moved a box: what lies on it goes along, and what falls towards it is not overtaken by it.
  function moved(e, dx, dy, k) {
    for (const o of all) {
      if (root0(o).g !== e) {
        if (dy < 0 && !o.g && o.past !== e && !o.on && !o.hold && !o.leap && o.x > e.x + dx && o.x < e.x + dx + e.w * (k || 1)) { const y = e.y - w.at(e, o.x), b = Math.max(o.tb, o.y + o.r); if (o.tb <= y + 1 && b > y + dy) { o.y = y + dy - o.r - 1; mark(o); } }
        continue;
      }
      o.x = k && k !== 1 ? e.x + dx + (o.x - e.x) * k : o.x + dx; o.y += dy; if (o.goal !== null) o.goal += dx;
      mark(o);
    }
    if (e.pane && dy) edgeOfList(e, e.y + dy);
    if (!raf) paint();
  }
  // Its box slides out of the list: what lies on it is pushed off by the bar above, or comes down on what is below.
  function edgeOfList(e, y) {
    const q = e.pane.getBoundingClientRect();
    for (const o of all) {
      if (o.g !== e || o.hold) continue;
      const st = stackOf(o), up = q.top + scrollY - Math.min(...st.map((p) => p.y - p.r));
      if (up <= 0 && y <= q.bottom + scrollY) continue;
      if (up > 0) for (const p of st) p.y += up;
      drop4(o);
      o.past = e;                                   // and does not come down on that box again
    }
  }

  // ---- drawing and the clock ------------------------------------------------------
  function paint() {
    for (const o of all) {
      if (o.nap && !o.docked && o.lx === o.x && o.ly === o.y && o.lr === o.r && o.lt === o.rot) continue;
      o.lx = o.x; o.ly = o.y; o.lr = o.r; o.lt = o.rot;
      if (Math.abs(o.r - o.seen) > .12) size(o);
      const grow = o.born ? Math.min(1, (performance.now() - o.born) / 350) : 1;
      // pressed flat and up again; a heavy ball on the ground is always a little flat
      const sq = o.man ? o.man.sq.a + o.man.low4 : o.sq + (o.g && !o.tip && isBall(o) ? clamp((o.r - 9) * .003, 0, .06) : 0), foot = sq ? (o.man ? o.man.parts[0].y + o.man.parts[0].r : o.y + o.r) : 0;
      const bar = !!root0(o).g?.fix && !o.hold;
      if (o.docked !== bar) { o.docked = bar; (bar ? dock : layer).append(o.el); o.at0 = ""; }
      if (o.rough) { o.rough = false; o.turn[0].firstChild.setAttribute("d", outlineOf(o.rim)); }
      const at = `translate(${(o.x + o.dx - o.d / 2).toFixed(2)}px,${(o.y + (foot - o.y) * sq - o.d / 2 - (bar ? scrollY : 0)).toFixed(2)}px)${grow < 1 ? ` scale(${grow.toFixed(3)})` : sq ? ` scale(${(1 + sq * .6).toFixed(3)},${(1 - sq).toFixed(3)})` : ""}`;
      if (o.at0 !== at) o.el.style.transform = o.at0 = at;
      if (grow >= 1) o.born = 0;
      const t = o.rot.toFixed(2);
      if (o.turned !== t) { o.turned = t; for (const g of o.turn) g.style.transform = `rotate(${t}rad)`; }
    }
    dressAll();
  }
  const quiet = () => !held.size && !bits.length && men.every((m) => m.rest) && all.every((o) => !o.born && !o.melt && (o.on ? Math.abs(o.om) < .03 && (o.man ? Math.abs(o.pulls || 0) < 1 : Math.abs(o.th) < .006) : !!o.g && Math.abs(o.vx) < 4 && Math.abs(o.vy) < 4 && o.goal === null && !o.cov && (!o.look || o.up || o.melt) && !o.sq && !o.part && Math.abs(o.tilt) < .02 && Math.abs(o.r - Math.sqrt(o.area / PI)) < .05));
  let real = 1;                                             // seconds of the clock for a second of steps
  const run = guard((now) => {
    raf = 0;
    if (document.hidden || calm()) return;
    const gap = Math.max(0, now - last), t0 = performance.now();
    last = now;
    w.sail(); orders = w.orders();
    for (const o of all) if (!o.on && Math.hypot(o.vx, o.vy) > 140) w.gust(o.x, o.y, o.vx * .35, o.vy * .35, o.r + 46);
    const dt = slow ? 2 * STEP : STEP;                       // a slow PC or phone gets half the steps
    owed = Math.min(owed + Math.min(gap, 70) / 1000, 9 * STEP);
    real = owed >= dt ? clamp(gap / 1000 / (Math.floor(owed / dt + 1e-6) * dt), 1, 12) : 1;
    for (; owed >= dt; owed -= dt) step(dt);
    census();
    w.paint(); paint();
    if (gap < 400) {
      work += performance.now() - t0; gaps += gap;
      if (++n === 40) { if (work / n > 9 || (gaps / n > 58 && !slow)) { slow++; if (slow > 2) stand(); } n = work = gaps = 0; }
    }
    if (quiet() || (!held.size && now - Math.max(touched, lively) > 10000 && all.every((o) => o.on || o.g) && !all.some((o) => o.melt || o.cov || o.goal !== null || R?.ball === o))) restFor++; else restFor = 0;     // nothing rolls about for ever
    if (restFor < 14) raf = requestAnimationFrame(run);
    else { for (const o of all) { o.vx = o.vy = o.spin = o.om = o.ax = 0; } for (const m of men) m.rest = true; layer.classList.toggle("busy", busy = false); }
  });
  function go() {
    restFor = 0; touched = Math.max(touched, R ? R.t : 0);
    if (raf || document.hidden || calm()) return;
    if (!busy) layer.classList.toggle("busy", busy = true);
    last = performance.now() - 16; owed = 0;
    raf = requestAnimationFrame(run);
  }

  // ---- snowmen ------------------------------------------------------------------
  // Two or three balls that rest on one another are a snowman. He is no new body: his balls keep their weight, their
  // joints and their snow. m holds who belongs to him, what he wears and what he is up to; who is on whom is read
  // from the balls themselves once a frame (census), so nothing that happens to a ball can leave him half there.
  let men = [], bits = [], path = location.pathname, floor0 = 0, lively = 0, gone = 0;
  const P = { x: -9999, y: -9999, t: -1e9 };                      // the mouse or finger, for his eyes
  const LEAST = [0, 0, 6, 7], NEAR = 230;                          // the smallest lowest ball of two and of three: his face can still be read
  const HAT_H = 1.02, PRESSED = .8;
  const spring = (a = 0) => ({ a, v: 0 }), pull = (s, want, k, c, dt, kick = 0) => { s.v += ((want - s.a) * k - s.v * c + kick) * dt; s.a += s.v * dt; };
  const pop = (t) => (t <= 0 ? 0 : t > .8 ? 1 : 1 - Math.exp(-7 * t) * Math.cos(17 * t));
  const put = (o, key, el, v) => { if (o.was[key] !== v) { o.was[key] = v; el.setAttribute("transform", v); } };
  const svgOf = (html) => { const q = document.createElement("div"); q.innerHTML = `<svg width="1" height="1">${html}</svg>`; return q.firstChild; };
  const stackOf = (o) => { const st = []; for (let q = root0(o); q; q = q.up) st.push(q); return st; };
  const seen = (o) => o.y > scrollY - 40 && o.y < scrollY + innerHeight + 40;
  // Free height for a snowman at this place. In the picture he may stand before the shops, but not before the sign.
  function roomAt(e, x) {
    if (e.scene) { const d = Math.abs(x - e.x - e.w / 2) - 60; return d < 14 ? 0 : Math.min(e.open || 118, d * 1.9); }
    return Math.min(w.free4(e, x - 9), w.free4(e, x), w.free4(e, x + 9), e.y - floor0 - 6);
  }
  const tallR = (r) => { let h = r[0] + r[r.length - 1] * (1 + HAT_H); for (let i = 1; i < r.length; i++) h += PRESSED * (r[i - 1] + r[i]); return h; };
  const tall = (st) => tallR(st.map((o) => Math.sqrt(o.area / PI)));
  const joints = (st) => { for (const q of st) if (q.on) q.slip = Math.hypot(q.x - q.on.x, q.y - q.on.y) - reach(q.on, q); };
  // His measures: as much snow as was there, in good proportion. A very small one has a larger head.
  const relOf = (m, n, r) => { const k = clamp((13 - r) / 6, 0, 1), rel = [1]; for (let i = 1; i < n; i++) rel.push(rel[i - 1] * (m.t.slim[i - 1] + (.9 - m.t.slim[i - 1]) * k)); return rel; };
  const sum2 = (rel) => rel.reduce((a, v) => a + v * v, 0);
  function built(m) {                       // the radius of his lowest ball, as he was built
    const n = m.parts.length, a = m.parts.reduce((q, o) => q + (o.full || o.area), 0) / PI;
    let r = Math.sqrt(a / sum2(relOf(m, n, 20)));
    for (let i = 0; i < 3; i++) r = Math.sqrt(a / sum2(relOf(m, n, r)));
    return Math.max(r, LEAST[n]);
  }
  function shape(m, r = built(m)) {
    const st = m.parts, n = st.length;
    if (n < 2) return;
    const whole = built(m), rel = relOf(m, n, r), big = relOf(m, n, whole);
    st.forEach((o, i) => { o.area = PI * (r * rel[i]) ** 2; o.full = PI * (whole * big[i]) ** 2; o.ready = false; });
    m.key = null;
  }
  // Does he stand clear of everything written, from his foot to the tip of his hat? L: the words near him; arms: how long, 0 to 1.
  function clear(L, x, foot, rs, arms, more = 0) {
    const n = rs.length, on = (cx, cy, q) => L.some((b) => { const h = b[3] - b[1], c = h < 60 ? h * .16 : 0, dx = cx - clamp(cx, b[0], b[2]), dy = cy - clamp(cy, b[1] + c, b[3] - c); return dx * dx + dy * dy < q * q; });
    let y = foot - rs[0];
    const tilt = more ? rs[0] * .13 : 0;            // when he looks for a place: he never stands quite straight
    for (let i = 0; i < n; i++) {
      if (i) y -= PRESSED * (rs[i - 1] + rs[i]);
      if (on(x, y, rs[i] - 1 + more + (i ? tilt : 0))) return false;
      if (i === n - 1) more += tilt;
      if (arms && i === n - 2) for (const s of [-1, 1]) for (const f of [.5, .95]) if (on(x + s * (.82 + 1.05 * arms * f) * rs[i], y - (.1 + .5 * arms * f) * rs[i], (.1 + .14 * arms) * rs[i] + more)) return false;
    }
    const h = rs[n - 1];                    // the hat: its top, and its brim or bobble to the side
    return !on(x, y - 1.5 * h, .6 * h + more) && !on(x - .9 * h, y - 1.1 * h, .5 * h + more) && !on(x + .9 * h, y - 1.1 * h, .5 * h + more) && y - 2.02 * h > floor0 + 3;
  }
  const nearWords = (y, x0, x1) => w.words().filter((q) => q[3] > y - TALL && q[1] < y + 2 && q[2] > x0 && q[0] < x1);
  function stands(m) {                      // looked at again only when he, his size or the page changed
    const b = m.parts[0], e = b.g, key = `${b.x.toFixed(0)} ${b.area.toFixed(0)} ${m.parts.length} ${m.arm}`;
    if (!e || (m.key === key && m.words === w.words())) return m.ok;
    m.key = key; m.words = w.words();
    const rs = m.parts.map((o) => Math.sqrt(o.area / PI)), L = nearWords(e.y, b.x - 3 * rs[0], b.x + 3 * rs[0]);
    m.now = `${b.x.toFixed(0)} ${m.parts.length} ${L.map((q) => q.slice(0, 4).map((v) => Math.round(v / 4)))}`;      // what stood around him when he found no free place
    return m.ok = m.stays === m.now || clear(L, b.x, e.y - sink(e, b.x, rs[0]), rs, m.arm > .4 ? m.arm : 0);
  }
  // Where he can stand, always at the size he was built: as near as possible on his own ledge, a small one also on another
  // ledge in the window. He leaps over no box to buy in; the strip of news at the top is none. Is there no free place, he
  // stays where he was built.
  function place(m) {
    const b = m.parts[0], n = m.parts.length, r = built(m), rs = relOf(m, n, r).map((v) => v * r), others = all.filter((q) => isBall(q) && !q.hold && !m.parts.includes(q));
    let best = null, cost = 9;
    const look = (e, more, far) => {
      if (more >= cost || r > Math.max(LEAST[n], e.w * .5)) return;
      const c = round0(e), mid = e.x + e.w / 2, L = nearWords(e.y, e.x - 120, e.x + e.w + 120);
      const xa = Math.min(mid, Math.max(e.x + c, r * 1.4 + 2)), xb = Math.max(mid, Math.min(e.x + e.w - c, root.clientWidth - r * 1.4 - 2)), x0 = clamp(b.x, xa, xb);
      if (xa < r + 1 || xb > root.clientWidth - r - 1) return;
      for (let d = 0, ends = 0; d <= far && ends < 2 && more + d / 900 < cost; d += d < 24 ? 3 : 6) {
        ends = 0;
        for (const side of d ? [m.t.nose, -m.t.nose] : [1]) {
          const x = x0 + side * d, foot = e.y - sink(e, x, r);
          if (x < xa || x > xb) { ends++; continue; }
          if ((x !== b.x || e !== b.g) && others.some((q) => Math.abs(q.x - x) < q.r + r * 1.15 && Math.abs(q.y - foot + r) < q.r + 2 * r)) continue;
          if (more && foot - scrollY < 78 + tallR(rs)) continue;                  // not behind the bar at the top
          if (!clear(L, x, foot, rs, 0, 1)) continue;
          const arm = [1, .62].find((v) => clear(L, x, foot, rs, v, 1)) || .35, k = more + (d + Math.abs(x0 - b.x)) / 900 + (1 - arm) * .2;
          if (k < cost && !(Math.abs(x - b.x) + Math.abs(e.y - b.y) > 30 && orders.some((q) => q[3] - q[1] > 60 && q[0] < Math.max(x, b.x) + r && q[2] > Math.min(x, b.x) - r && q[1] < Math.max(e.y, b.y) && q[3] > Math.min(e.y, b.y) - 90 - 4 * r))) { cost = k; best = { e, x, r, arm }; }
        }
      }
    };
    look(b.g, 0, r > SMALL ? 160 : 2000);
    if (!best && r <= SMALL) for (const e of w.edges()) if (e !== b.g && !e.fix && !e.slides && e.y - scrollY > 90 && e.y - scrollY < innerHeight - 8) look(e, .2 + Math.abs(e.y - b.y) / 700, 2000);
    return best || { e: b.g, x: b.x, r, arm: 1, stay: true };
  }
  // He takes the place that was found, or leaps over to it.
  function settleMan(m, wait) {
    const b = m.parts[0], p = place(m), same = p.stay && m.arm === p.arm && !m.again;
    m.again = false; m.move = null; m.stays = "";
    if (!same) { m.arm = p.arm; shape(m, p.r); lively = performance.now(); m.rest = false; }
    if (p.stay) { m.key = null; stands(m); m.stays = m.now; m.ok = true; }
    else if (p.e !== b.g || Math.abs(p.x - b.x) > 1.5) { m.move = p; if (!wait) leap(m); }
  }
  function leap(m) {
    const p = m.move, b = m.parts[0], d = Math.hypot(p.x - b.x, p.e.y - b.g.y);
    m.move = null; m.near = lively = performance.now(); m.awake = true; m.rest = false;
    b.leap = { e: p.e, at: p.x - p.e.x, x: b.x, y: b.y, t: -.12, T: clamp(.32 + d / 640, .34, 1), h: clamp(d * .2, 3, 60) };
    b.g = b.tip = b.goal = null; b.vx = b.vy = b.spin = 0; m.sq.v += 1.5;
    go();
  }
  // One jump in one curve; the ledge may move meanwhile.
  function leaping(o, dt) {
    const q = o.leap, e = q.e, x0 = o.x, y0 = o.y;
    if (!w.edges().includes(e)) { o.leap = null; mark(o); return; }
    q.t += dt;
    const u = clamp(q.t / q.T, 0, 1), k = u * u * (3 - 2 * u), x = e.x + q.at, lift = sink(e, x, o.r);
    o.x = q.x + (x - q.x) * k; o.y = q.y + (e.y - o.r - lift - q.y) * u - 4 * q.h * u * (1 - u);
    o.vx = (o.x - x0) / dt; o.vy = (o.y - y0) / dt;
    if (u < 1) return;
    o.leap = null; o.g = e; o.lift = lift; o.vx = o.vy = 0; o.look = 1; o.at = performance.now();
    if (o.man) { o.man.sq.v += 1.4; o.man.key = null; for (let i = 0; i < 5; i++) { const s = i % 2 ? 1 : -1; w.crumb(o.x + s * o.r * rnd(.4, 1), e.y - w.at(e, o.x) - 1, s * rnd(20, 90), -rnd(20, 90), rnd(.8, 1.8), 0, 0); } }
  }
  function order(m) { for (const o of m.parts) { o.el.style.zIndex = ++front; if (o === m.torso) m.bd.style.zIndex = ++front; } m.hd.style.zIndex = ++front; }
  function newMan(home) {
    const used = men.map((q) => q.t.wool), pickOf = (l) => { const f = l.filter((c) => !used.includes(c)), g = f.length ? f : l; return g[Math.floor(Math.random() * g.length)]; };
    const curve = rnd(-1.5, 2.5), t = { wool: home ? WOOLS[0] : pickOf(WOOLS), hat: home ? 0 : men.some((q) => q.t.hat === 0) ? 1 + Math.floor(Math.random() * 3) : Math.floor(Math.random() * 4), arm: Math.floor(Math.random() * 3), tilt: rnd(-.07, .07), hatTilt: rnd(-.16, .12), slim: [rnd(.74, .82), rnd(.76, .84)], rest: [rnd(-.5, -.1), rnd(-.5, -.1)], nose: Math.random() < .5 ? -1 : 1, mouth: [-13, -6.500, 0, 6.500, 13].map((x, i) => [x, 19 - Math.abs(x) ** 1.5 / 9 + (i - 2) * curve * .6]) };
    const m = { t, home, parts: [], head: null, torso: null, left: null, age: home ? 99 : 0, tB: home ? 0 : 1.15, tG: 99, hat: t.hat, hatTop: 0, hy: home ? 0 : 26, hv: 0, noseAt: .6, bend: 0, a: 0, va: 0, look: [0, 0], sq: spring(), L: spring(t.rest[0]), R: spring(t.rest[1]), tail: spring(), cap: spring(), hurt: 0, dread: spring(), sway: spring(), side: 0, alarm: 0, sigh: 0, breath: 0, see: null, foe: null, eye: 0, turn: [0, 0], low4: 0, front: false, arm: 1, len: 1, move: null, again: false, key: null, ok: true, words: null, act: null, gaze: null, lift: null, awake: true, near: performance.now(), rest: !!home, was: {}, puffed: !!home, greeted: !!home };
    m.hd = svgOf(headArt(t)); m.bd = svgOf(bodyArt(t));
    m.q = {}; for (const el of [m.hd, m.bd]) for (const g of el.querySelectorAll("[class]")) m.q[g.getAttribute("class")] = g;
    m.hk = m.hd.firstChild; m.bk = m.bd.firstChild;
    m.q.h.innerHTML = HATS[t.hat](t.wool);
    layer.append(m.bd, m.hd);
    men.push(m);
    return m;
  }
  function birth(st) {
    const cap = slow || weak ? 4 : 12, own = men.filter((m) => !m.home);
    if (own.length >= cap) { const old = own.filter((m) => !held.size || !m.parts.some((o) => o.hold)).sort((a, b) => (seen(a.head) ? 1 : 0) - (seen(b.head) ? 1 : 0) || a.near - b.near)[0]; if (!old) return; crumble(old); }
    const m = newMan(false);
    adopt(m, st);
    settleMan(m, true);
    m.hy = Math.min(26, Math.max(0, spare(m) - 2));                 // the hat falls from no higher than the free room
    m.low = m.hy < 8;
    m.sq.v = 2.4; lively = performance.now();
  }
  // He falls to snow, whole.
  function crumble(m) { const st = m.parts; undress(m, true); for (const o of [...st].reverse()) { const e = root0(o).g; loosen(o); if (e) burst(o, e, true); else o.dead = true; } }
  function adopt(m, st) {
    const same = st.length === m.parts.length && st.every((o, i) => o === m.parts[i]);
    if (same) return;
    const had = m.parts;
    m.parts = [...st]; m.head = st[st.length - 1]; m.head.face = m;
    for (const o of had) if (!st.includes(o)) { o.man = null; o.no = true; o.dx = 0; }
    for (const o of had) if (!st.includes(o) && o.on) joints(stackOf(o));
    for (const o of st) { o.man = m; o.no = false; o.melt = o.melted = 0; }
    if (st.length > 1) {
      const b = st[st.length - 2];
      if (m.torso !== b) { if (m.left?.o !== b && had.length) m.tB = m.age + (m.lift ? .5 : 0); m.torso = b; }
      m.left = null;
      if (st.length === 3 && m.tG === 99) m.tG = m.age < .5 ? 1.9 : m.age + .85;
      if (st.length < 3) m.tG = 99;
      shape(m); joints(st); m.again = true;
      m.near = performance.now();
      if (had.length === 1) { m.act = { k: "cheer", t: -.3 }; m.sq.v = 1.6; }
    } else { if (m.torso) m.left = { o: m.torso, t: 0 }; m.torso = null; m.act = null; m.lift = null; }
    m.rest = false;
    order(m);
  }
  function census() {
    const roots = all.filter((o) => isBall(o) && !o.on && !o.dead).map(stackOf);
    for (const st of roots) {                      // first those who are somebody, then new ones
      const f = st.find((q) => q.face), top = st[st.length - 1];
      if (f) {
        const m = f.face;
        if (f !== top && f.up === top) { f.face = null; m.lift = { o: f, t: 0 }; top.face = m; lively = performance.now(); for (let i = 0; i < 6; i++) w.crumb(f.x + rnd(-1, 1) * f.r, f.y - f.r, rnd(-80, 80), -rnd(40, 120), rnd(.8, 1.8), 0, 0); }
        adopt(m, st);
      }
    }
    for (const st of roots) {
      const o = st[0];
      if (st.length > 1 && !o.hold && o.g && !st.some((q) => q.no || q.man) && !still() && st.every((q) => !q.on || Math.abs(q.om) < 4)) birth(st);
    }
  }
  // His things come off: small pieces that fall and are gone after two seconds. The hat stays.
  function shed(html, x, y, s, vx = rnd(-90, 90), vy = -rnd(60, 190)) {
    if (still() || bits.length > 16) return;
    const el = svgOf(`<g>${html}</g>`);
    el.style.zIndex = ++front; layer.append(el);
    bits.push({ el, g: el.firstChild, x, y, s, vx, vy, a: rnd(-.5, .5), spin: rnd(-9, 9), t: 0, on: false });
  }
  function arms(m, o) {
    const s = o.r / 40;
    for (const i of [-1, 1]) shed(`<path d="${TWIGS[(m.t.arm + (i > 0)) % 3]}" transform="scale(${i},1)" fill="none" stroke="${WOOD}" stroke-width="4.600" stroke-linecap="round"/>`, o.x + i * o.r, o.y, s, i * rnd(30, 90));
    for (const y of [-2, 14]) shed(`<g ${COALS}>${pebble(0, 0, 3.600)}</g>`, o.x, o.y + y * s, s);
    m.left = null;
  }
  function undress(m, quietly) {
    const h = m.head, s = h.r / 40;
    if (!quietly) {
      if (m.torso || m.left) arms(m, m.torso || m.left.o);
      if (m.hat !== null) doff(m, h.vx * .5 + rnd(-60, 60), -rnd(150, 230));
      if (m.age > 1) { shed(NOSE, h.x, h.y, s); for (const x of [-13, 13]) shed(`<g ${COALS}>${pebble(0, 0, 5)}</g>`, h.x + x * s, h.y - 6 * s, s); shed(TAIL(m.t.wool), h.x, h.y + h.r, s); }
    }
    for (const o of m.parts) { o.man = null; o.no = true; o.dx = 0; }
    h.face = null; m.hd.remove(); m.bd.remove();
    if (m.home) gone = performance.now();
    men = men.filter((q) => q !== m);
  }
  // The hat is a thing of its own: it falls, lies about, can be taken and put on any head that has none.
  function doff(m, vx, vy) {
    const h = m.head, o = make("hat", Math.max(6, h.r * .8), h.x, h.y - h.r * 1.1 - m.hy, 0, m.q.h.innerHTML);
    o.hat = m.hat; o.wool = m.t.wool; o.vx = vx; o.vy = vy; o.spin = clamp(vx * .03, -7, 7); o.rot = m.a; o.inside = !!(root0(h).g?.scene || h.inside); o.off = performance.now(); o.el.style.zIndex = ++front;
    m.hat = null; m.q.h.innerHTML = "";
  }
  function wear(o) {
    for (const m of men) {
      const h = m.head;
      if (m.hat !== null || m.lift || performance.now() - o.off < 500 || Math.abs(o.x - h.x) > h.r * (o.placed ? 1.3 : .8) || o.y < h.y - h.r * 3 || o.y > h.y - h.r * .5) continue;
      m.hat = o.hat; m.q.h.innerHTML = o.art; m.hatTop = -99; m.hy = Math.max(0, h.y - h.r * 1.1 - o.y); m.hv = 0; o.dead = true; m.rest = false;
      if (h.on) m.act = { k: "cheer", t: 0 };
      wakeUp(m); return true;
    }
  }

  // ---- what he feels and does -------------------------------------------------
  function wakeUp(m) {
    const now = performance.now(), away = now - m.near;
    m.near = now;
    if (m.awake && away < 6000) return;
    m.awake = true; m.rest = false; lively = now;
    if (!m.act && m.torso && m.age > 3 && away > 5000 && !m.foe) { m.act = { k: "wave", t: 0 }; const o = other(m); if (o && Math.random() < .6) greet(m, o); }
    go();
  }
  const other = (m) => men.filter((o) => o !== m && o.torso && seen(o.head) && Math.abs(o.head.x - m.head.x) < 900 && Math.abs(o.head.y - m.head.y) < 420).sort((a, b) => Math.abs(a.head.x - m.head.x) - Math.abs(b.head.x - m.head.x))[0];
  function greet(a, b) {
    for (const [p, q, t] of [[a, b, 0], [b, a, -.55]]) { p.gaze = { m: q, t: 2.8 }; if (!p.act && p.age > 2) p.act = { k: "wave", t, side: q.head.x > p.head.x ? "R" : "L" }; p.awake = true; p.near = performance.now(); p.rest = false; }
    lively = performance.now(); go();
  }
  function nearby(x, y) {                     // the hand moved: who sees it?
    const now = performance.now();
    P.x = x; P.y = y + scrollY; P.t = now;
    for (const m of men) if (Math.hypot(m.head.x - x, m.head.y - P.y) < NEAR && seen(m.head)) { wakeUp(m); if (m.rest) { const [a, b] = aim(m); if (Math.hypot(a - m.look[0], b - m.look[1]) > .06) { m.rest = false; lively = now; go(); } } }
  }
  const toward = (m, x, y) => { const dx = x - m.head.x, dy = y - m.head.y, d = Math.hypot(dx, dy) + 36; return [dx / d, dy / d]; };
  function aim(m) {
    const o = m.foe && !m.foe.dead ? m.foe : m.see;
    if (o) return toward(m, o.x, o.y);
    if (m.act?.k === "sneeze" && m.act.t > .95 && m.act.nose) return toward(m, m.act.nose.x, m.act.nose.y);
    if (m.gaze) return toward(m, m.gaze.m.head.x, m.gaze.m.head.y);
    if (m.age < 1.7) return m.age < .75 ? [-.75, .1] : m.age < 1.15 ? [.75, .1] : [0, -.2];
    if (m.awake && performance.now() - P.t < 7000 && Math.hypot(m.head.x - P.x, m.head.y - P.y) < NEAR * 1.4) return toward(m, P.x, P.y);
    return [0, 0];
  }
  const spare = (m) => { const b = m.parts[0]; return b.g && m.torso ? Math.max(0, roomAt(b.g, b.x) - tall(m.parts)) : 99; };
  function hop(m) {
    const b = m.parts[0];
    if (!b.g || m.age < 1.6) return;
    m.pokes = (m.pokes || 0) + 1; m.near = lively = performance.now(); m.awake = true; m.rest = false;
    if (m.torso && m.age > 4 && !m.act && (m.pokes % 6 === 0 || Math.random() < .08)) { m.act = { k: "sneeze", t: 0, dir: m.look[0] < 0 ? -1 : 1 }; return go(); }
    b.lift = Math.max(0, b.lift); b.vy = -Math.sqrt(2 * FALL * clamp(spare(m), 4, 15)); b.y -= 1; b.g0 = b.g; b.g = null; b.vx = rnd(-14, 14);
    m.sq.v = -2.2; m.hv = 60; for (let q = b.up; q; q = q.up) q.om += rnd(-1, 1) * 1.6;
    flakesOff(m, 7);
    go();
  }
  const flakesOff = (m, k) => { if (slow) k = 3; for (let i = 0; i < k; i++) { const o = m.parts[i % m.parts.length], a = rnd(-2.8, -.35); w.crumb(o.x + Math.cos(a) * o.r, o.y + Math.sin(a) * o.r, Math.cos(a) * rnd(40, 120), -rnd(30, 130), rnd(.8, 1.9), 0, 0); } };
  // A ball hits one of his parts. Light: he wobbles. Harder: the hat. Hardest: the head.
  function struck(o, dvx, dvy) {
    const m = o.man, h = m.head, v = Math.hypot(dvx, dvy);
    if (v < 25) return;
    m.rest = false; m.awake = true; m.near = lively = performance.now();
    if (v > 90) { m.hurt = .55; m.act = null; m.hv = Math.max(m.hv, Math.min(110, v * .25)); m.sq.v += v * .003; flakesOff(m, 4); }
    if (o === h) {
      if (m.hat !== null && v > 230) doff(m, clamp(dvx * .55, -330, 330), -rnd(150, 230));
      if (v > 430 && h.on) { loosen(h, true); h.vx = clamp(dvx * .45, -300, 300); h.vy = -rnd(90, 150); h.spin = h.vx / h.r; h.knocked = performance.now(); return; }
    } else if (v > 640 && h.on) { loosen(h, true); h.vx = clamp(-dvx * .15, -120, 120); h.vy = -120; h.knocked = performance.now(); }
    if (o.on) o.om = clamp(o.om + dvx / reach(o.on, o) * .5, -7.5, 7.5); else { o.vx += dvx * .35; if (o.up) o.ax += dvx * 9; }
    if (o !== h && h.on) h.om = clamp(h.om - dvx / 60, -6, 6);
  }
  // Who is near, and does anything come fast towards him? What counts is the time until it is there and how close it will
  // pass, not how near it is: a ball that is held still or put down gently only makes him curious.
  function watch(m, dt) {
    const h = m.head, foot = m.parts[0].y;
    let see = null, near = NEAR + 50, foe = null, soon = m.foe ? .62 : .5;
    if (m.age > 1.2 && !m.parts[0].hold && !h.hold) for (const o of all) {
      if (o.man === m || !isBall(o) || o.dead || (o.hold ? !o.hold.moved : o.g ? Math.abs(o.wx) < 90 : false) || root0(o).leap || (o.on && root0(o).g)) continue;
      const dx = o.x - h.x, dy = o.y - h.y, d = Math.hypot(dx, dy);
      if (d < near) { near = d; see = o; }
      const vx = o.wx - h.wx, vy = o.wy - h.wy, v2 = vx * vx + vy * vy;
      if (v2 < 260 * 260 || d > 700) continue;
      const t = clamp(-(dx * vx + dy * vy) / v2, 0, 2), y = o.y + vy * t + (o.hold || o.g ? 0 : FALL / 2 * t * t), miss = Math.hypot(dx + vx * t, y - clamp(y, h.y, foot)) - o.r;
      if (t > .02 && t < soon && miss < h.r * 2.6 + 6) { soon = t; foe = o; }
    }
    m.see = see;
    m.eye = foe ? m.eye + dt : 0;                                           // a moment until he has understood
    if (foe && (m.eye > .035 || m.foe)) {
      if (!m.side) { const dx = foe.x - h.x; m.side = Math.abs(dx) > h.r * .7 ? -Math.sign(dx) : -Math.sign(foe.wx) || m.t.nose; }      // away from it, and he stays with that side
      m.foe = foe; m.alarm = .3; m.sigh = .6; m.breath = 0; m.near = lively = performance.now(); m.awake = true;
      if (m.act?.k !== "sneeze" || m.act.t < .95) m.act = null;               // the fright takes his sneeze away, unless the nose already flies
    } else if (m.alarm > 0) m.alarm -= dt;
    else if (m.sigh > 0) { if ((m.sigh -= dt) <= 0) m.breath = 1; }
    const want = m.alarm > 0 ? 1 : m.sigh > 0 ? .34 : 0;
    if (want > m.dread.a) pull(m.dread, want, 210, 27, dt); else pull(m.dread, want, 42, 13, dt);
    pull(m.sway, m.side * want, want === 1 ? 150 : 42, want === 1 ? 23 : 13, dt);
    if (!want && Math.abs(m.dread.a) < .012 && Math.abs(m.sway.a) < .012 && Math.abs(m.dread.v) + Math.abs(m.sway.v) < .06) { m.dread.a = m.dread.v = m.sway.a = m.sway.v = 0; m.side = 0; m.foe = null; }
    if (m.breath > 0) m.breath = Math.max(0, m.breath - dt / 1.1);
    const u = 1 - m.breath;
    m.low4 = .13 * m.dread.a - (m.breath > 0 ? .045 * Math.sin(u * 2 * PI) * (1 - u) : 0);
    // the drawing leans, more the higher up; his balls and joints stay where they are
    const top = Math.max(1, foot + m.parts[0].r - h.y);
    for (const o of m.parts) { const q = (foot + m.parts[0].r - o.y) / top; o.dx = m.sway.a * .3 * top * q * (.45 + .55 * q); }
  }
  function alive(m, dt) {
    const h = m.head, b = m.torso, base = m.parts[0], held0 = !!base.hold && base.hold.moved, up = !!b;
    m.age += dt;
    if (m.hurt > 0) m.hurt -= dt;
    if (m.gaze && ((m.gaze.t -= dt) < 0 || !men.includes(m.gaze.m))) m.gaze = null;
    if (b) watch(m, dt); else { m.see = m.foe = null; m.dread.a = m.dread.v = m.sway.a = m.sway.v = m.low4 = m.alarm = m.sigh = m.breath = m.side = 0; m.again = false; m.move = null; h.dx = 0; }
    const fear = clamp(m.dread.a, 0, 1), curious = m.see && !m.foe ? clamp((m.see.x - h.x) / 60, -1, 1) : 0;
    if (m.see) { m.near = performance.now(); m.awake = true; }
    // he has to go somewhere else, or has got more room
    if (b && base.g && !base.hold && Math.abs(base.vx) < 20 && m.age > .5 && !still()) {
      if (m.move) { if (m.age > 1.25) leap(m); }
      else if (m.again ? (m.wait = (m.wait || 0) + dt) > .25 && m.age > 1.25 : !stands(m) && (m.wait = (m.wait || 0) + dt) > .2) { m.wait = 0; settleMan(m, false); }
    }
    let bend = m.t.tilt / Math.max(1, m.parts.length - 1) + (m.awake ? 0 : .05 * m.t.nose), nod = m.t.tilt * .6 + (m.awake ? 0 : .12 * m.t.nose);
    const J = Math.max(1, m.parts.length - 1);
    nod += curious * .09;
    // what he is up to
    const A = [m.t.rest[0], m.t.rest[1]], a = m.act;
    if (!m.awake) A[0] = A[1] = .55;
    if (a) {
      a.t += dt;
      if (a.k === "wave" && a.t > 0) { const i = (a.side || (m.t.nose > 0 ? "R" : "L")) === "R" ? 1 : 0; A[i] = -1.05 + .42 * Math.sin(a.t * 12.5); nod += (i ? 1 : -1) * .09; if (a.t > 1.6) m.act = null; }
      else if (a.k === "cheer" && a.t > 0) { A[0] = -1.15 + .22 * Math.sin(a.t * 14); A[1] = -1.15 + .22 * Math.sin(a.t * 14 + 1.4); if (a.t > 1.15) m.act = null; }
      else if (a.k === "sneeze") {
        if (a.t < .95) { bend -= a.dir * .24 / J * Math.min(1, a.t * 1.6) * (a.t % .4 < .27 ? 1 : .72); A[0] = A[1] = -.9 * a.t; }
        else if (!a.done) {
          a.done = true; m.sq.v = 2; m.hv = 130; m.hurt = .3;
          for (let q = base.up; q; q = q.up) q.om += a.dir * 6.5;
          for (let i = 0; i < 9; i++) w.crumb(h.x + a.dir * h.r, h.y + rnd(-3, 5), a.dir * rnd(90, 330), rnd(-130, 30), rnd(.8, 2), 0, 0);
          shed(NOSE, h.x + a.dir * h.r * .6, h.y, h.r / 40, a.dir * rnd(190, 260), -rnd(150, 200)); a.nose = bits[bits.length - 1]; m.noseAt = 1e9;
        } else if (a.t > 2.7) { m.act = null; m.noseAt = m.age; }
      }
    }
    if (fear > .02) { const q = Math.min(1, fear * 1.15); A[0] += (-2.05 - A[0]) * q; A[1] += (-1.95 - A[1]) * q; }      // the twigs come up before his face
    if (base.leap) A[0] = A[1] = -.85;
    else if (held0 || m.left || (up && !base.g)) { A[0] = -.75 + .75 * Math.sin(m.age * 19); A[1] = -.75 + .75 * Math.sin(m.age * 21 + 2); }
    m.bend = bend;
    const src = b || h, kick = clamp(src.ax || 0, -5000, 5000) * .012;
    pull(m.L, A[0], 190, 13, dt, kick); pull(m.R, A[1], 190, 13, dt, -kick);
    for (const s of [m.L, m.R]) if (s.a < -2.3 || s.a > .9) { s.a = clamp(s.a, -2.3, .9); s.v *= -.3; }
    const la = lean(h);
    pull(m.tail, -.8 * (m.a - turnTo(m.a, 0)), 90, 5, dt, -(h.on ? h.om * 14 : 0) - kick * 1.5); if (Math.abs(m.tail.a) > 1.1) { m.tail.a = clamp(m.tail.a, -1.1, 1.1); m.tail.v *= .5; }
    pull(m.cap, 0, 210, 10, dt, (h.on ? h.om * 16 : 0)); m.cap.a = clamp(m.cap.a, -.35, .35);
    pull(m.sq, 0, 420, 15, dt); m.sq.a = clamp(m.sq.a, -.16, .16);
    // the hat flies a little and falls back
    if (m.age > 1 && (m.hy > 0 || m.hv > 0)) { m.hv -= 1000 * dt; m.hy += m.hv * dt; if (m.hy <= 0) { m.hy = 0; if (m.hv < -70) { m.hv *= -.28; m.sq.v += .5; } else m.hv = 0; } if (h.on && m.hv > 0 && m.age > 2) { const top = Math.max(3, spare(m)); if (m.hy > top) { m.hy = top; m.hv = 0; } } }
    // the face: upright on his shoulders; alone it swings, flies and rolls with the head
    if (h.on) { const want = turnTo(m.a, la + nod + m.t.tilt + m.sway.a * .24); m.va += ((want - m.a) * 230 - m.va * 17) * dt; }
    else if (h.hold) { const want = turnTo(m.a, clamp(-h.hold.a, -.8, .8)); m.va += ((want - m.a) * 90 - m.va * 9) * dt; }
    else if (h.g) { if (Math.abs(h.vx) > 55) m.va = h.vx / h.r; else { const want = turnTo(m.a, .16 * m.t.nose); m.va += ((want - m.a) * 60 - m.va * 7) * dt; h.vx = clamp(h.vx + (want - m.a) * -30 * dt, -55, 55); } }
    else m.va += (h.spin - m.va) * Math.min(1, dt * 20);
    m.a += m.va * dt;
    const [gx, gy] = m.awake ? aim(m) : [0, .25], k = Math.min(1, dt * (m.foe || m.see ? 16 : 9)), k2 = Math.min(1, dt * 7);
    m.look[0] += (gx - m.look[0]) * k; m.look[1] += (gy - m.look[1]) * k;                      // the eyes first
    m.turn[0] += (m.look[0] - m.turn[0]) * k2; m.turn[1] += (m.look[1] - m.turn[1]) * k2;      // then the head
    if (m.lift && (m.lift.t += dt) > .62) { m.lift = null; m.act = { k: "cheer", t: -.5 }; m.sq.v = 1.5; }
    if (m.left && ((m.left.t += dt) > 2.3 || m.left.o.dead || m.left.o.hold)) arms(m, m.left.o);
    if (!m.puffed && m.age > .16) {
      m.puffed = true;
      for (const o of m.parts) for (let i = 0, n = slow ? 3 : 6; i < n; i++) { const s = i % 2 ? 1 : -1; w.crumb(o.x + s * o.r * rnd(.6, 1), o.y + o.r * rnd(.2, .8), s * rnd(50, 190), -rnd(20, 150), rnd(.9, 2.3), 0, 0); }
    }
    if (!m.greeted && m.age > 1.75) { m.greeted = true; m.act = { k: "cheer", t: 0 }; }
    if (m.greeted === true && m.age > 3.1 && m.age < 90 && !m.act) { m.greeted = 2; const o = other(m); if (o) greet(m, o); else m.act = { k: "wave", t: 0 }; }
    const calmed = (s, x) => Math.abs(s.v) < .05 && Math.abs(s.a - x) < .02;
    m.rest = m.age > Math.max(3.2, m.tB + 1.5, m.tG === 99 ? 0 : m.tG + 1) && (m.noseAt > 1e8 || m.age > m.noseAt + 1) && !m.act && !m.gaze && !m.lift && !m.left && !m.hy && !m.hv && m.hurt <= 0 && !m.dread.a && !m.foe && !m.breath && !m.move && !m.again && !base.leap && Math.abs(m.turn[0] - m.look[0]) + Math.abs(m.turn[1] - m.look[1]) < .03 && calmed(m.L, A[0]) && calmed(m.R, A[1]) && Math.abs(m.sq.a) < .003 && Math.abs(m.sq.v) < .05 && Math.abs(m.va) < .03 && Math.abs(gx - m.look[0]) + Math.abs(gy - m.look[1]) < .03 && Math.abs(m.tail.v) < .06 && Math.abs(m.cap.v) < .06;
  }
  function moveBits(dt) {
    for (const p of bits) {
      p.t += dt;
      if (p.on) continue;
      const y0 = p.y;
      p.vy += FALL * dt; p.vx *= 1 - .8 * dt; p.x += p.vx * dt; p.y += p.vy * dt; p.a += p.spin * dt;
      if (p.vy > 0) for (const e of w.edges()) { if (!e.wide || p.x < e.x || p.x > e.x + e.w) continue; const s0 = e.y - w.at(e, p.x) * .8 - 2; if (y0 <= s0 + 3 && p.y >= s0) { p.y = s0; p.on = true; break; } }
    }
    if (bits.some((p) => p.t > 2.6)) bits = bits.filter((p) => p.t <= 2.6 || p.el.remove());
  }
  function dress(m) {
    const h = m.head, q = m.q, s = m.sq.a + m.low4, b = m.torso || m.left?.o, foot = m.parts[0].y + m.parts[0].r;
    let x = h.x + h.dx, y = h.y, r = h.r;
    if (m.lift) { const t = m.lift.t / .62, u = t * t * (3 - 2 * t), o = m.lift.o; x = o.x + (h.x - o.x) * u; y = o.y + (h.y - o.y) * u - Math.sin(t * PI) * 5; r = o.r + (h.r - o.r) * u; }
    y += (foot - y) * s;
    const at = `translate(${x.toFixed(1)}px,${y.toFixed(1)}px)`, [ex, ey] = m.look, [lx, ly] = m.turn, T = m.age, big = r < 7.5 ? 1.45 : r < 12 ? 1.22 : 1.06, wide = 1 + .2 * m.dread.a, D = m.dread.a;
    if (m.was.hd !== at) m.hd.style.transform = m.was.hd = at;
    put(m, "hk", m.hk, `rotate(${(m.a * 57.3).toFixed(1)}) scale(${(r / 40 * (1 + s * .6)).toFixed(3)} ${(r / 40 * (1 - s * .6)).toFixed(3)})`);
    put(m, "e", q.e, `translate(${(ex * 8).toFixed(1)} ${(ey * 6 - 6 * (big - 1)).toFixed(1)}) scale(${(pop(T - .36) * big * wide).toFixed(2)})`);
    put(m, "c", q.c, `translate(${(lx * 6).toFixed(1)} ${(ly * 4).toFixed(1)}) scale(${pop(T - .5).toFixed(2)})`);
    m.nx = m.nx ?? m.t.nose; m.nx += ((Math.abs(lx) > .12 ? Math.sign(lx) : m.nx < 0 ? -1 : 1) * (.62 + .38 * Math.abs(lx)) - m.nx) * .3;
    const np = pop(T - m.noseAt);
    put(m, "n", q.n, `translate(${(lx * 11).toFixed(1)} ${(ly * 7 - 2).toFixed(1)}) rotate(${(ly * 24 * Math.sign(m.nx)).toFixed(1)}) scale(${(np * .92 * big * m.nx).toFixed(2)} ${(np * .92 * big).toFixed(2)})`);
    put(m, "m", q.m, `translate(${(lx * 7).toFixed(1)} ${(ly * 4).toFixed(1)}) scale(${(pop(T - .76) * (big * .5 + .5)).toFixed(2)})`);
    const sp = pop(T - .92);
    put(m, "s", q.s, `translate(0 ${(29 - 29 * sp).toFixed(1)}) scale(${sp.toFixed(2)})`);
    put(m, "tl", q.tl, `translate(16,37) rotate(${(m.tail.a * 57.3).toFixed(1)}) scale(1 ${m.parts.length > 2 ? 1.35 : 1})`);
    if (m.hat !== null) put(m, "h", q.h, `translate(${(-lx * 1.5).toFixed(1)} ${(-m.hy * 40 / r).toFixed(1)}) rotate(${((m.t.hatTilt + m.cap.a + Math.min(.2, m.hy * .008)) * 57.3).toFixed(1)} 0 -26) translate(0 -3) scale(${T < 1 ? 0 : m.low ? Math.min(1, .3 + (m.age - 1) * 5).toFixed(2) : 1})`);
    if (b) {
      const bt = `translate(${(b.x + b.dx).toFixed(1)}px,${(b.y + (foot - b.y) * s).toFixed(1)}px)`, tb = T - m.tB, low = m.parts.length > 2 ? m.parts[m.parts.length - 3] : null, reachA = (m.len += (m.arm - m.len) * .2) + (1.2 - m.arm) * D;
      if (m.was.bd !== bt) m.bd.style.transform = m.was.bd = bt;
      put(m, "bk", m.bk, `rotate(${(((b.on ? lean(b) : 0) + m.sway.a * .16) * 57.3).toFixed(1)}) scale(${(b.r / 40).toFixed(3)})`);
      put(m, "L", q.L, `rotate(${(m.L.a * 57.3).toFixed(1)}) scale(${(pop(tb) * reachA).toFixed(2)})`);
      put(m, "R", q.R, `rotate(${(m.R.a * 57.3).toFixed(1)}) scale(${(pop(tb - .13) * reachA).toFixed(2)})`);
      put(m, "b1", q.b1, `scale(${pop(tb - .3).toFixed(2)})`);
      put(m, "b2", q.b2, low ? `translate(${((low.x + low.dx - b.x - b.dx) * 40 / b.r).toFixed(1)} ${((low.y - b.y) * 40 / b.r).toFixed(1)}) scale(${(pop(T - m.tG - .2) * low.r / b.r).toFixed(2)})` : "scale(0)");
      const g = pop(T - m.tG).toFixed(2);
      if (m.was.mt !== g) { m.was.mt = g; for (const el of m.bd.querySelectorAll(".mt")) el.setAttribute("transform", `translate(37,-5) rotate(-8) scale(${g})`); }
    }
    if (b && m.front !== D > (m.front ? .3 : .5)) { m.front = !m.front; if (m.front) m.bd.style.zIndex = ++front; else order(m); }      // before the face, and behind it again
    const bs = b ? "" : "none";
    if (m.was.bs !== bs) m.bd.style.display = m.was.bs = bs;
    const pre = m.act?.k === "sneeze" && m.act.t < .95, face = `${m.hurt > 0 || pre ? "ouch" : m.awake ? "" : "naps"}${m.hurt > 0 || (m.gasp = D > (m.gasp ? .2 : .4)) || pre || (m.left && T % .6 < .4) || (m.torso && !m.parts[0].g && !m.parts[0].leap) ? " gasp" : ""}`;
    if (m.was.face !== face) m.hd.setAttribute("class", m.was.face = face);
  }
  function dressAll() {
    for (const m of men) dress(m);
    for (const p of bits) { p.el.style.transform = `translate(${p.x.toFixed(1)}px,${p.y.toFixed(1)}px)`; p.g.setAttribute("transform", `rotate(${(p.a * 57.3).toFixed(0)}) scale(${p.s.toFixed(3)})`); if (p.t > 2.1) p.el.style.opacity = Math.max(0, (2.6 - p.t) * 2).toFixed(2); }
  }
  const blink = (m) => { if (m.awake && !reduced.matches) m.q.op.animate?.([{ transform: "scaleY(1)" }, { transform: "scaleY(.08)" }, { transform: "scaleY(1)" }], { duration: 190, iterations: Math.random() < .25 ? 2 : 1 }); };
  function manSecond(now) {
    for (const m of men) {
      if (!seen(m.head)) { if (m.awake && now - m.near > 7000) m.awake = false; continue; }
      if (m.awake && now - m.near > 7000 && !m.act && m.age > 3) { m.awake = false; m.rest = false; lively = now; go(); }
      else if (m.awake && m.age > 2) {
        if (Math.random() < .34) blink(m);
        if (m.rest && m.torso && Math.random() < .024 / Math.max(2, men.length)) { m.act = { k: "sneeze", t: 0, dir: m.t.nose }; m.rest = false; lively = now; go(); }
        else if (m.rest && m.torso && Math.random() < .1 / Math.max(2, men.length)) { const o = other(m); if (o?.awake) greet(m, o); }
      }
    }
    // the one in the picture was taken apart and left alone: after a while there is a new one
    if (sc && !men.some((m) => m.home) && men.length < (slow || weak ? 4 : 12) && now - gone > 45000 && now - touched > 20000 && !held.size && !men.some((m) => m.parts[0].g === sc) && w.edges().includes(sc) && !all.some((o) => root0(o).g === sc && Math.abs(o.x - homeX()) < 44)) { build(true); go(); }
  }

  // ---- the one in the picture on Home, and what lies ready there ---------------------
  const homeX = () => sc.x + 36;
  function build(born) {
    const now = performance.now(), st = [];
    for (const r of [17.5, 13.6, 11]) {
      const a = st[st.length - 1], o = make("ball", r, homeX(), 0);
      o.inside = true; o.rot = rnd(0, 6); o.y = a ? a.y - reach(a, o) : sc.y - r - 1;
      if (a) { stick(o, a); o.slip = 0; } else { o.g = sc; o.lift = 1; }
      if (born) o.born = now;
      st.push(o);
    }
    if (born) return;                                          // the clock makes him, like any other
    const m = newMan(true);
    adopt(m, st);
    for (const o of st) { o.r = Math.sqrt(o.area / PI); if (o.on) { o.y = o.on.y - reach(o.on, o); o.slip = 0; } else o.y = sc.y - o.r - 1; }
    m.a = m.t.tilt; m.near = now; m.tB = m.tG = 0;
    if (!still()) { for (let i = 0; i < 3; i++) { lastBurst = -1e9; supply(true); } setTimeout(guard(() => { if (men.includes(m) && m.torso && !m.act && !calm() && seen(m.head)) { m.near = lively = performance.now(); m.awake = true; m.act = { k: "wave", t: 0 }; m.rest = false; go(); } }), 1500); }
  }
  function stand() { for (const m of [...men]) undress(m, true); for (const p of bits.splice(0)) p.el.remove(); for (const o of [...all]) remove(o); gone = 0; if (sc) build(); paint(); }
  // Balls lie ready beside him, big, middle and small: put one on the other and there are two of him.
  const READY = [15.5, 12.5, 10];
  function supply(first) {
    if (!sc || still() || held.size || !w.edges().includes(sc)) return;
    const want = sc.w < 700 ? 2 : 3, free = balls().filter((o) => !o.man), have = free.filter((o) => root0(o).g === sc), now = performance.now();
    if (have.length >= want || free.length > 5 || now - lastBurst < 1500) return;
    const r = READY.slice(0, want).find((v) => !have.some((o) => Math.abs(o.r - v) < 1.4)) || READY[1], x0 = homeX();
    for (let k = 0; k < 40; k++) {
      const x = x0 + 82 + k * 13;
      if (x > sc.x + sc.w - r - 3) break;
      if (w.lim(sc, x) < 2 * r + 4 || all.some((o) => Math.abs(o.x - x) < (o.man ? o.r * 1.9 : o.r) + r + 3 && o.y > sc.y - 130 && o.y < sc.y + 9)) continue;
      const o = make("ball", r, x, sc.y - r); o.inside = true; o.g = sc; o.lift = Math.min(3, w.at(sc, x) * .5); o.y -= o.lift; o.rot = rnd(0, 6); o.ready = true; if (!first) { o.born = now; go(); }
      return;
    }
  }
  function second() {
    if (calm() || document.hidden) return;
    const now = performance.now();
    if (R && now - R.t > 4000 && !R.finger) leave();
    for (const o of balls()) if (o.g && !o.ready && !o.man && o.r <= SMALL && R?.ball !== o && !o.melt && now - o.at > 30000) { if (o.up) { if (o.no) loosen(o.up, true); } else o.melt = .4; go(); }
    for (const m of [...men]) if (!m.torso && m.head.g && R?.ball !== m.head && now - m.head.at > 60000) { m.head.at = now; undress(m); go(); }      // a head nobody puts back
    for (const o of all) if (!isBall(o) && o.g && !o.hold && now - o.at > 40000) { o.at = now; o.el.style.transition = "opacity .6s"; o.el.style.opacity = 0; setTimeout(guard(() => { if (all.includes(o) && !o.hold) remove(o); }), 700); }
    // two that lost their head: after a while they are a smaller snowman
    for (const o of balls()) if (o.no && !o.on && o.up && o.g && !o.hold) { if ((o.alone = (o.alone || 0) + 1) > 5) { for (const q of stackOf(o)) q.no = false; o.alone = 0; go(); } } else o.alone = 0;
    manSecond(now);
    supply();
  }

  s.play = { stop, moved, check: guard(check), second: guard(second), calm, busy: () => busy };
  guard(() => {
    style.textContent = PLAY_CSS;
    layer.id = "xmas-play"; dock.id = "xmas-dock";
    for (const el of [layer, dock]) { el.className = "xmas-b"; el.setAttribute("aria-hidden", "true"); }
    try { localStorage.removeItem("xmas.man.v1"); } catch {}      // kept by the version before
    check();
    on(layer, "pointerdown", (e) => {
      const o = hers(e);
      if (o) return grab(o, e);
    });
    for (const el of [dock]) on(el, "pointerdown", (e) => { const o = hers(e); if (o) grab(o, e); });
    on(dock, "contextmenu", (e) => e.preventDefault());
    for (const el of [layer, dock]) on(el, "click", (e) => {
      const o = hers(e);
      if (!e.isTrusted || !o) return;
      e.stopPropagation();
      if (!o.tapped) return;
      o.tapped = false;
      if (performance.now() - swallow > 60) tapThrough(e, o);
    });
    on(layer, "contextmenu", (e) => e.preventDefault());
    on(layer, "touchmove", (e) => { const o = hers(e), h = o?.hold; if (o?.xl && h && (!h.asks || performance.now() - h.trail[0][0] >= 220) && e.cancelable) e.preventDefault(); }, { passive: false });
    on(document, "pointermove", (e) => {
      if (men.length && !calm()) nearby(e.clientX, e.clientY);
      if (held.size) return drag(e);
      if (S && e.pointerId === S.id) {                       // a finger that came down on snow: sideways it rolls, up and down the browser scrolls
        const dx = e.clientX - S.x, dy = e.clientY - S.y;
        if (!S.roll && S.back === undefined && Math.hypot(dx, dy) > 6) {
          clearTimeout(S.wait);
          if (Math.abs(dx) <= 2 * Math.abs(dy)) { S = null; return; }
          S.roll = true; leave(); sweep(S.x, 0, performance.now() - 16, S.e);
        }
        S.far = Math.max(S.far || 0, Math.abs(dx));
        if (S.roll && Math.abs(dy) > 20 && Math.abs(dy) > S.far) { S.roll = false; S.back = S.y; leave(); go(); }      // it was the bow of a thumb that scrolls
        if (S.back !== undefined) { scrollBy(0, S.back - e.clientY); S.back = e.clientY; }       // until the browser takes over
        if (S.roll) fingerAt(e.clientX, e.clientY + scrollY);
        return;
      }
      if (e.pointerType === "mouse" && !e.buttons && !calm()) sweep(e.clientX, e.clientY + scrollY, performance.now());
    }, { passive: true });
    const end = (e, lost) => { if (S && e.pointerId === S.id) { clearTimeout(S.wait); if (S.roll) { leave(); go(); } S = null; } letGo(e, lost); };
    on(window, "pointerup", (e) => end(e));
    on(window, "pointercancel", (e) => end(e, true));
    on(layer, "lostpointercapture", (e) => letGo(e, true));
    on(window, "blur", () => { for (const [id] of held) letGo({ pointerId: id }, true); });
    on(document, "selectstart", (e) => { if (held.size) e.preventDefault(); });
    on(document, "dragstart", (e) => { if (held.size) e.preventDefault(); });
    on(document, "pointerdown", (e) => {
      if (men.length && !calm()) nearby(e.clientX, e.clientY);
      if (e.pointerType !== "mouse" && !S && !held.size && !calm() && !hers(e)) {
        if (e.target.closest?.("input,textarea,select,[role=slider]")) return;
        const x = e.clientX, y = e.clientY, g = under(x, y + scrollY);
        if (g) S = { id: e.pointerId, x, y, e: g, roll: false, wait: setTimeout(guard(() => { if (S && !S.roll && !e.target.closest?.(PRESS) && e.composedPath()[0]?.localName !== "button") scoop(S.id, x, y, true); }), 450) };
        return;
      }
      if (e.pointerType !== "mouse" || e.button !== 0 || held.size || calm() || hers(e) || !e.target?.closest || e.target.closest(PRESS) || e.composedPath()[0].localName === "button") return;
      scoop(e.pointerId, e.clientX, e.clientY);
    });
    on(document, "click", (e) => {
      if (performance.now() - swallow < 60 && e.isTrusted) { swallow = 0; e.stopPropagation(); e.preventDefault(); }   // the end of a drag is no click
    }, { capture: true });
    on(document, "focusin", () => setTimeout(guard(check), 30));
    on(document, "focusout", () => setTimeout(guard(check), 60));
    on(document, "visibilitychange", () => { if (document.hidden) { for (const [id] of held) letGo({ pointerId: id }, true); leave(); cancelAnimationFrame(raf); raf = 0; } else go(); });
    if (reduced.addEventListener) on(reduced, "change", () => { leave(); stand(); check(); });
  })();
}

// ---- putting it on and taking it off ------------------------------------------
const styles = [];
function addStyle(css) { const el = document.createElement("style"); el.textContent = css; document.head.appendChild(el); styles.push(el); }

function start() {
  if (theme || dead) return;
  theme = new AbortController();
  addStyle((PART.hat ? PAGE_CSS : "") + LAYER_CSS);
  placeCard();
  let later = 0;
  const recheck = () => { if (!later) later = setTimeout(safe(() => { later = 0; if (theme) placeSwitch(); }), 700); };
  addEventListener("scroll", safe(() => { if (sw?.parentNode === document.body && scrollY > 40) sw.hidden = true; else if (sw?.hidden) recheck(); }), { passive: true, signal: theme.signal });
  const watch = new MutationObserver(safe(() => { placeCard(); snow?.changed(); stir = performance.now(); if (sw && (!sw.hidden || sw.parentNode !== document.body || document.querySelector("#main .cc-head"))) placeSwitch(); else recheck(); }));
  watch.observe(document.getElementById("main") || document.body, { childList: true, subtree: true });
  theme.signal.addEventListener("abort", () => watch.disconnect());
  buildSwitch();
  let at = "";
  every(1000, () => {
    if (!inTime()) { stopAll(); return; }
    if (at !== location.pathname || (card && +serverNow() >= CARD_UNTIL)) { at = location.pathname; placeCard(); }
    wordCard(); placeSwitch();
    snow?.second();
    snow?.play?.second();
  });
  addEventListener("ss:navigate", safe(() => setTimeout(safe(() => { placeCard(); stir = performance.now(); if (sw && !intoBar()) sw.hidden = true; snow?.changed(); }), 0)), { signal: theme.signal });
  addEventListener("storage", safe((e) => {          // switched in another tab
    if (e.key !== KEY) return;
    saved = read(localStorage, KEY) || {};
    wordCard(); wordSwitch();
    if (saved.off) stopSnow(); else startSnow();
  }), { signal: theme.signal });
  // A phone's counter stands still while it sleeps: after a pause ask the server for the time again.
  let away = 0;
  document.addEventListener("visibilitychange", safe(() => { if (document.hidden) away = Date.now(); else if (Date.now() - away > 60000) syncServerTime(); }), { signal: theme.signal });
  if (!PART.snow) return;
  // The moving part waits until the page is there and the browser has a free moment.
  const go = safe(() => { if (theme) { startSnow(); placeSwitch(); } });
  const soon = () => ("requestIdleCallback" in window ? requestIdleCallback(go, { timeout: 2500 }) : setTimeout(go, 600));
  // On a phone 8 s later: most taps come in the first seconds, and the snow then doubled
  // the time the phone was busy (slow taps went from 26 to 39 in 100 on 25 December).
  const begin = () => { if (wide.matches) soon(); else setTimeout(safe(soon), 8000); };
  if (document.readyState === "complete") begin(); else addEventListener("load", begin, { once: true, signal: theme.signal });
}
function stopAll() {
  stopSnow();
  for (const id of timers) clearInterval(id);
  timers.clear();
  theme?.abort(); theme = null;
  card?.remove(); card = null;
  sw?.remove(); sw = null;
  styles.splice(0).forEach((el) => el.remove());
}

safe(() => {
  if (inTime()) return start();
  // The device clock may be wrong until the server's time arrives: look again for a while.
  let left = 12;
  const id = every(2500, () => {
    if (inTime()) { clearInterval(id); timers.delete(id); start(); } else if (--left <= 0) { clearInterval(id); timers.delete(id); }
  });
})();
