// =============================================================================
// STARTING-CAPITAL REVEAL ("Reality Mode")
//
// One account can be given a different starting amount on the server
// (set_starting_capital, migration 2026-12-02b). The next time that account
// opens /portfolio it sees this once: its ₹1,00,000 loses its trailing zeroes
// and becomes the new amount, and a REALITY MODE stamp lands on the card.
//
// Who sees it comes from the database, with the portfolio row the app already
// loads (no extra request):
//   portfolio.revealPending   the portfolio page shows an Enter Reality Mode
//                             button; pressing it plays this once, then
//                             mark_capital_reveal_seen(). It never starts
//                             by itself.
//   portfolio.realityMode     it was seen: the portfolio page shows the badge
// Everyone else never loads this file (app.js checks the flag first).
//
// Owner preview: ?preview=capital-reveal on any signed-in page, as often as
// wanted. Owner accounts only (is_admin() is asked again here); it writes
// nothing and changes no account. &to=250 previews another amount,
// &motion=reduce the reduced-motion version.
//
// Rules this file keeps:
//   * It counts as seen only once the final card is on screen (or the user
//     skipped to it). A page that reloads or navigates away mid-way plays it
//     again next time.
//   * Only transform and opacity are animated. Geometry is read twice (before
//     the digits break off, and once for the slide together), never per frame.
//   * The falling digits and the shards are one requestAnimationFrame loop
//     that stops itself; the canvas is a strip along the bottom edge and is
//     removed with the overlay.
//   * prefers-reduced-motion: no shake, no falling, no canvas, no vibration:
//     the old amount fades to the new one and the stamp fades in.
//   * The moving strip behind the number is plain candle shapes, never a
//     price: nothing on this card is a market figure.
// =============================================================================

import { sb } from "../db/supabase.js";
import { getState, setState } from "../state.js";
import { formatRupees } from "../money.js";
import { openLayer } from "../layers.js";
const DEFAULT_START_PAISE = 1_00_00_000;
const ON_PORTFOLIO = /^\/portfolio\/?$/;
const EASE = "cubic-bezier(0.22, 1, 0.36, 1)";
const OTHER_OVERLAYS = ".term-pop-overlay, .modal-overlay";

const COPY = {
  label: "Your starting balance has changed",
  kicker: "Your balance",
  stamp: "Reality Mode",
  // A plain statement of the fact, not a slogan (the owner threw one out).
  sub: "This is all the money in your account now.",
  go: "Start trading",
  skip: "Skip",
};

const CSS = `
.cr-overlay{position:fixed;inset:0;z-index:1100;display:grid;place-items:center;
  padding:max(16px,env(safe-area-inset-top)) 16px max(16px,env(safe-area-inset-bottom));
  background:rgba(4,6,10,.74);touch-action:none;opacity:0;-webkit-tap-highlight-color:transparent;--rm:#F03E3E}
.cr-dim{position:absolute;inset:0;background:#030406;opacity:0;pointer-events:none}
.cr-stack{position:relative;display:flex;flex-direction:column;align-items:center;width:100%;max-width:420px}
.cr-wrap{position:relative;width:100%}
/* The "armed" look, switched on after the stamp lands. Every glow here is
   built the way a real lamp shows up to an eye or a camera
   (docs/agents/starting-capital.md has the rules and their sources): a source
   that is the brightest thing and paler than its own halo, light that falls
   off fast near it with a long faint tail (stacked shadows, never one blur),
   a little of it landing on the surface beside it, dark around it, and only
   three sources: the lit sign, its LED, and the strip along the top.
   Everything else is unlit paint. */
.cr-edge{position:absolute;inset:-1px;border-radius:calc(var(--r-xl) + 1px);border:1px solid rgba(240,62,62,.5);opacity:0;pointer-events:none}
.cr-lamp{position:absolute;left:16%;right:16%;top:0;height:2px;border-radius:0 0 2px 2px;background:#FFB9A8;
  box-shadow:0 0 2px #FFB9A8,0 0 7px 1px #FF5A48,0 2px 16px 2px rgba(240,62,62,.6),0 6px 34px 4px rgba(240,62,62,.26);opacity:0;pointer-events:none}
.cr-lamp::after{content:"";position:absolute;left:-22%;right:-22%;top:2px;height:96px;
  background:radial-gradient(ellipse 58% 100% at 50% 0,rgba(240,62,62,.17),rgba(240,62,62,.05) 55%,transparent 80%)}
@keyframes crBreathe{from{opacity:1}to{opacity:.5}}
.cr-card{position:relative;width:100%;padding:26px 22px 22px;border-radius:var(--r-xl);
  background:var(--surface-elev,var(--surface));border:1px solid var(--border);box-shadow:var(--sh-lg);
  text-align:center;overflow:hidden;opacity:0;will-change:transform,opacity}
.cr-card:focus{outline:none}
.cr-tape{position:absolute;inset:0;overflow:hidden;pointer-events:none;opacity:.13}
.cr-tape svg{position:absolute;left:0;top:14%;width:200%;height:58%;animation:crTape 22s linear infinite;will-change:transform}
@keyframes crTape{to{transform:translate3d(-50%,0,0)}}
.cr-ravine{position:absolute;inset:0;background-repeat:no-repeat;background-position:left bottom,right top;opacity:0;pointer-events:none}
.cr-final .cr-ravine{opacity:1}
.cr-kicker{position:relative;font-size:var(--text-xs);font-weight:600;letter-spacing:.04em;text-transform:uppercase;color:var(--text-muted)}
.cr-num{position:relative;display:flex;justify-content:center;align-items:baseline;height:1.2em;margin-top:12px;
  font-family:var(--font-mono);font-weight:700;font-size:clamp(2.5rem,13vw,4.25rem);line-height:1.2;letter-spacing:-.02em;
  color:var(--text-strong);font-variant-numeric:tabular-nums;white-space:nowrap}
.cr-row{display:flex;justify-content:center;align-items:baseline}
.cr-ch{position:relative;display:inline-block;will-change:transform,opacity}
.cr-crack{position:absolute;left:0;top:0;width:100%;height:100%;opacity:0;transform:scaleY(0);transform-origin:50% 0;
  color:var(--surface-elev,var(--surface));pointer-events:none}
.cr-new,.cr-flash{position:absolute;inset:0;display:flex;justify-content:center;align-items:baseline;opacity:0;pointer-events:none}
.cr-flash{color:var(--rm)}
.cr-count{position:relative;height:1.5em;margin-top:6px;font-family:var(--font-mono);font-size:var(--text-md);font-weight:600;
  line-height:1.5;color:var(--text-dim);font-variant-numeric:tabular-nums;contain:layout paint}
.cr-count span{position:absolute;inset:0}
.cr-was{opacity:0}
.cr-stamp-wrap{position:relative;display:grid;place-items:center;height:46px;margin-top:14px}
.cr-stamp{position:relative;display:inline-flex;align-items:center;gap:9px;padding:6px 14px;border:2px solid rgba(240,62,62,.5);border-radius:8px;
  color:rgba(240,62,62,.72);background:rgba(240,62,62,.05);
  font-family:var(--font-mono);font-size:var(--text-md);font-weight:800;letter-spacing:.16em;text-transform:uppercase;line-height:1.3;
  transform:rotate(-5deg);opacity:0;will-change:transform,opacity}
/* The sign lands unlit: a dark lens and dull red letters. */
.cr-stamp i{flex:none;width:8px;height:8px;border-radius:50%;background:#4A1414;box-shadow:0 0 0 1px #2A0B0B,inset 0 1px 1px rgba(255,255,255,.14)}
/* Then it is switched on. The lit copy sits exactly over the unlit one, so
   switching on is one opacity change. */
.cr-on{position:absolute;inset:-2px;display:flex;align-items:center;justify-content:center;gap:9px;padding:6px 14px;
  border:2px solid #FF8A75;border-radius:8px;background:rgba(240,62,62,.14);color:#FFCDC2;
  text-shadow:0 0 1px #FFE1DA,0 0 5px #FF5A48,0 0 12px rgba(240,62,62,.75),0 0 26px rgba(240,62,62,.35);
  box-shadow:0 0 2px #FFB9A8,0 0 7px rgba(255,90,72,.9),0 0 18px rgba(240,62,62,.5),0 0 40px rgba(240,62,62,.2),
    inset 0 0 2px #FFB9A8,inset 0 0 10px rgba(240,62,62,.5);
  opacity:0;pointer-events:none}
.cr-on i{background:radial-gradient(circle at 38% 32%,#FFE9E2 0,#FF8A75 26%,#F03E3E 58%,#B01E1E 100%);
  box-shadow:0 0 0 1px #5A1010,0 0 3px 1px #FF6A55,0 0 9px 2px rgba(240,62,62,.8),0 0 20px 4px rgba(240,62,62,.35)}
.cr-was s{text-decoration-color:var(--rm);text-decoration-thickness:2px}
.cr-sub{position:relative;margin:12px 0 0;font-size:var(--text-md);line-height:1.5;color:var(--text-muted);opacity:0}
.cr-go{position:relative;width:100%;min-height:46px;margin-top:18px;opacity:0;visibility:hidden;
  transition-property:background-color,border-color,color,transform}
.cr-card .cr-go,.cr-card .cr-go:hover:not(:disabled){background:var(--rm);border-color:var(--rm);color:#fff;box-shadow:0 3px 0 #8a1f1f}
.cr-card .cr-go:hover:not(:disabled){background:#d93434}
.cr-card .cr-go:active{transform:translateY(2px);box-shadow:0 1px 0 #8a1f1f}
.cr-card .cr-go:focus-visible{outline:2px solid #fff;outline-offset:2px}
.cr-skip{min-height:40px;margin-top:10px;padding:8px 20px;background:rgba(4,6,10,.6);border:1px solid rgba(255,255,255,.2);
  border-radius:var(--r-full);color:rgba(255,255,255,.82);font:inherit;font-size:var(--text-sm);font-weight:600;cursor:pointer}
.cr-skip:hover{color:#fff;border-color:rgba(255,255,255,.4)}
.cr-skip:focus-visible,.cr-preview button:focus-visible{outline:2px solid var(--brand);outline-offset:2px}
.cr-fall{position:fixed;inset:0;overflow:hidden;pointer-events:none}
.cr-body{position:absolute;left:0;top:0;font-family:var(--font-mono);font-weight:700;text-align:center;color:var(--text-strong);
  will-change:transform;pointer-events:none}
.cr-body .cr-crack{opacity:1;transform:none}
.cr-canvas{position:fixed;left:0;right:0;bottom:0;width:100%;pointer-events:none}
.cr-preview{position:absolute;left:50%;top:max(12px,env(safe-area-inset-top));transform:translateX(-50%);display:flex;align-items:center;gap:8px;
  max-width:calc(100% - 24px);padding:6px 8px 6px 14px;border-radius:var(--r-full);background:var(--surface);border:1px solid var(--border);
  font-size:var(--text-xs);color:var(--text-muted);white-space:nowrap}
.cr-preview b{font-weight:700;text-transform:uppercase;letter-spacing:.05em;color:var(--warning,#b7791f)}
.cr-preview button{padding:4px 10px;border:1px solid var(--border-strong);border-radius:var(--r-full);background:none;color:var(--text-strong);
  font:inherit;font-weight:600;cursor:pointer}
.cr-preview button[aria-pressed="true"]{border-color:var(--brand);color:var(--brand)}
.cr-overlay.cr-final{opacity:1}
.cr-final .cr-card{opacity:1}
.cr-final .cr-row{visibility:hidden}
.cr-final .cr-new,.cr-final .cr-was,.cr-final .cr-stamp,.cr-final .cr-sub,.cr-final .cr-edge,.cr-final .cr-lamp,.cr-final .cr-on{opacity:1}
.cr-final .cr-dim{opacity:.5}
.cr-armed .cr-tape{--green:var(--rm);--red:var(--rm);opacity:.15}
.cr-final:not(.cr-reduce) .cr-on i{animation:crBreathe 2s ease-in-out infinite alternate}
.cr-final .cr-tick{opacity:0}
.cr-final .cr-go{opacity:1;visibility:visible}
.cr-final .cr-skip{visibility:hidden}
@media (max-width:480px){.cr-preview span{display:none}}
/* A phone on its side: the card fills the height and Skip fell off the bottom. */
@media (max-height:480px){.cr-skip{position:absolute;top:8px;right:8px;z-index:3;margin-top:0}}
.cr-preview.cr-dock{position:fixed;left:12px;top:auto;bottom:calc(84px + env(safe-area-inset-bottom));transform:none;z-index:1090;box-shadow:var(--sh-md)}
@media (min-width:900px){.cr-preview.cr-dock{bottom:16px}}
.cr-final .cr-tape svg,.cr-reduce .cr-tape svg{animation:none}
`;

function ensureStyle() {
  if (document.getElementById("cr-style")) return;
  const s = document.createElement("style");
  s.id = "cr-style";
  s.textContent = CSS;
  document.head.appendChild(s);
}

const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));

/**
 * Which characters of the old amount stay, which fall off and which commas
 * go, when the new amount is the old one with its last digits removed
 * (₹1,00,000 to ₹100). null when it is not that shape: the card then fades
 * from one amount to the other instead.
 */
export function planChars(fromStr, toStr) {
  const digits = (s) => s.replace(/[^0-9]/g, "");
  const a = digits(fromStr), b = digits(toStr);
  if (!/^₹[0-9]{1,3}$/.test(toStr) || b.length >= a.length || !a.startsWith(b)) return null;
  let seen = 0;
  return [...fromStr].map((ch) => {
    if (ch === ",") return { ch, role: "comma" };
    if (/[0-9]/.test(ch)) { seen += 1; return { ch, role: seen <= b.length ? "keep" : "fall" }; }
    return { ch, role: "keep" };
  });
}

// Plain candle shapes for the strip behind the number: a fixed pattern drawn
// twice, so sliding it by half its width loops without a seam.
function tapeSvg() {
  let seed = 20261202;
  const rnd = () => { seed = (seed * 1664525 + 1013904223) >>> 0; return seed / 4294967296; };
  const n = 26, step = 20;
  let y = 50, one = "";
  for (let i = 0; i < n; i++) {
    const move = (rnd() - 0.5) * 34;
    const open = y, close = Math.max(14, Math.min(86, y + move));
    const hi = Math.min(open, close) - 3 - rnd() * 9, lo = Math.max(open, close) + 3 + rnd() * 9;
    const up = close < open, x = i * step + 6;
    const c = up ? "var(--green)" : "var(--red)";
    one += `<rect x="${x + 3.4}" y="${hi.toFixed(1)}" width="1.2" height="${(lo - hi).toFixed(1)}" fill="${c}"/>`
         + `<rect x="${x}" y="${Math.min(open, close).toFixed(1)}" width="8" height="${Math.max(2, Math.abs(close - open)).toFixed(1)}" rx="1" fill="${c}"/>`;
    y = close;
  }
  const w = n * step;
  return `<svg viewBox="0 0 ${w * 2} 100" preserveAspectRatio="none" aria-hidden="true"><g>${one}</g><g transform="translate(${w} 0)">${one}</g></svg>`;
}

const CRACK = `<svg class="cr-crack" viewBox="0 0 20 40" preserveAspectRatio="none" aria-hidden="true"><path d="M11 0 L8.5 9 L12.5 15 L7.5 24 L11.5 30 L9 40" fill="none" stroke="currentColor" stroke-width="1.3" stroke-linejoin="miter" vector-effect="non-scaling-stroke"/></svg>`;

let _active = null;          // the reveal on screen: { promise, close }
let _seenThisSession = false;

// Owner preview only. When a preview run closes, this bar stays on the page
// (bottom left, above the tab bar on phones) until its × is pressed or the
// page reloads, and it survives moving to another page. Nothing here is
// reachable by an account that is not an owner: only a preview run makes it.
let _dock = null;
function showPreviewDock({ fromPaise, toPaise, reduced }) {
  _dock?.remove();
  const el = document.createElement("div");
  el.className = "cr-preview cr-dock";
  el.innerHTML = `<b>Preview</b>
    <button type="button" data-a="replay">Replay reveal</button>
    <button type="button" data-a="motion" aria-pressed="${!!reduced}">Reduced motion</button>
    <button type="button" data-a="x" aria-label="Remove the preview control">×</button>`;
  el.addEventListener("click", (e) => {
    const a = e.target.closest("button")?.dataset.a;
    if (!a) return;
    if (a === "x") { el.remove(); _dock = null; return; }
    playCapitalReveal({ fromPaise, toPaise, preview: true, reduced: a === "motion" ? !reduced : !!reduced });
  });
  document.body.appendChild(el);
  _dock = el;
}

/**
 * Play the reveal. Resolves "done" when the user closes the final card,
 * "left" if they navigated away first.
 *   fromPaise / toPaise   the old and the new starting amount
 *   preview               owner preview: nothing is saved, the bar offers a replay
 *   reduced               force the reduced-motion version on or off (null = ask the system)
 */
export function playCapitalReveal({ fromPaise = DEFAULT_START_PAISE, toPaise, preview = false, reduced = null, dock = true } = {}) {
  if (_active) return _active.promise;
  ensureStyle();
  _dock?.remove();
  _dock = null;

  let reduce = false;
  try { reduce = reduced == null ? window.matchMedia("(prefers-reduced-motion: reduce)").matches : !!reduced; } catch {}
  const fromStr = formatRupees(fromPaise), toStr = formatRupees(toPaise);
  const chars = reduce ? null : planChars(fromStr, toStr);
  const fromRupees = Math.round(fromPaise / 100), toRupees = Math.round(toPaise / 100);
  const inr = (n) => "₹" + Math.round(n).toLocaleString("en-IN");

  const overlay = document.createElement("div");
  overlay.className = `cr-overlay${reduce ? " cr-reduce" : ""}`;
  overlay.setAttribute("role", "dialog");
  overlay.setAttribute("aria-modal", "true");
  overlay.setAttribute("aria-labelledby", "cr-title");
  overlay.setAttribute("data-theme", "dark");   // a lamp needs dark around it: the card is the dark sheet on either theme
  const rowHtml = chars
    ? chars.map((c) => `<span class="cr-ch" data-role="${c.role}">${esc(c.ch)}${c.role === "fall" ? CRACK : ""}</span>`).join("")
    : `<span class="cr-ch">${esc(fromStr)}</span>`;
  overlay.innerHTML = `
    ${preview ? `<div class="cr-preview"><b>Preview</b><span>nothing is saved</span>
      <button type="button" class="cr-replay">Replay</button>
      <button type="button" class="cr-motion" aria-pressed="${reduce}">Reduced motion</button></div>` : ""}
    <div class="cr-dim" aria-hidden="true"></div>
    <div class="cr-stack">
    <div class="cr-wrap">
    <div class="cr-card" tabindex="-1">
      <div class="cr-lamp" aria-hidden="true"></div>
      <div class="cr-tape">${tapeSvg()}</div>
      <div class="cr-ravine" aria-hidden="true"></div><div class="cr-ravine cr-ravine-lit" aria-hidden="true"></div>
      <h2 class="sr-only" id="cr-title">${esc(COPY.label)}</h2>
      <div class="cr-kicker" aria-hidden="true">${esc(COPY.kicker)}</div>
      <div class="cr-num" aria-hidden="true">
        <div class="cr-row">${rowHtml}</div>
        <div class="cr-new">${esc(toStr)}</div>
        <div class="cr-flash">${esc(toStr)}</div>
      </div>
      <div class="cr-count" aria-hidden="true"><span class="cr-tick">${esc(inr(fromRupees))}</span><span class="cr-was">was <s>${esc(inr(fromRupees))}</s></span></div>
      <div class="cr-stamp-wrap" aria-hidden="true"><span class="cr-stamp"><i></i>${esc(COPY.stamp)}<span class="cr-on"><i></i>${esc(COPY.stamp)}</span></span></div>
      <p class="cr-sub">${esc(COPY.sub)}</p>
      <button type="button" class="btn btn-primary cr-go">${esc(COPY.go)}</button>
    </div>
    <div class="cr-edge" aria-hidden="true"></div>
    </div>
    <button type="button" class="cr-skip">${esc(COPY.skip)}</button>
    </div>
    <div class="sr-only" aria-live="polite"></div>`;

  const $ = (sel) => overlay.querySelector(sel);
  const card = $(".cr-card"), row = $(".cr-row"), numNew = $(".cr-new"), flash = $(".cr-flash");
  const tick = $(".cr-tick"), was = $(".cr-was"), stamp = $(".cr-stamp"), sub = $(".cr-sub"), goBtn = $(".cr-go");
  const edge = $(".cr-edge"), lamp = $(".cr-lamp"), dim = $(".cr-dim"), lit = $(".cr-on");
  const ravine = $(".cr-ravine"), ravineLit = $(".cr-ravine-lit");
  const live = overlay.querySelector("[aria-live]");
  const charEls = chars ? [...row.children].map((el, i) => ({ el, ...chars[i] })) : [];

  // ---- bookkeeping: everything started here is stopped in one place -------
  const startUrl = location.pathname + location.search;
  const prevFocus = document.activeElement;
  const timers = new Set();
  const anims = [];
  let isFinal = false, closed = false, resolvePromise;
  const promise = new Promise((r) => { resolvePromise = r; });

  const at = (ms, fn) => {
    const id = setTimeout(() => { timers.delete(id); if (!isFinal && !closed) fn(); }, ms);
    timers.add(id);
  };
  const anim = (el, frames, opts) => {
    const a = el.animate(frames, { duration: 300, easing: EASE, fill: "forwards", ...opts });
    anims.push(a);
    return a;
  };
  const buzz = (pattern) => {
    if (reduce) return;
    // Only after a tap on this page: before one the browser refuses the buzz
    // and writes a warning to the console for each try.
    try {
      if (typeof navigator.vibrate !== "function") return;
      if (navigator.userActivation && !navigator.userActivation.hasBeenActive) return;
      navigator.vibrate(pattern);
    } catch {}
  };

  // ---- falling digits, shards and the counter: one frame loop --------------
  let rafId = 0, lastT = 0, viewH = 0;
  let fallLayer = null, canvas = null, ctx = null, sprite = null, canvasH = 0, canvasW = 0;
  const bodies = [], shards = [];
  let canvasDirty = false;
  const counter = { on: false, t0: 0, ms: 1350, shown: fromRupees };
  let gravity = 2600;          // set from the drop height, so the fall takes the same time on any screen
  // The ravines the stamp splits into the card (realityCrack.js). Fetched
  // while the card slides in, long before the stamp lands.
  import("./realityCrack.js").then((m) => {
    ravine.style.backgroundImage = m.cardRavines(false);
    ravineLit.style.backgroundImage = m.cardRavines(true);
  }).catch(() => {});

  function ensureLayers() {
    if (fallLayer) return;
    fallLayer = document.createElement("div");
    fallLayer.className = "cr-fall";
    fallLayer.setAttribute("aria-hidden", "true");
    canvas = document.createElement("canvas");
    canvas.className = "cr-canvas";
    canvas.setAttribute("aria-hidden", "true");
    const dpr = Math.min(2, window.devicePixelRatio || 1);
    canvasW = overlay.clientWidth; canvasH = Math.min(260, viewH);
    canvas.width = Math.round(canvasW * dpr); canvas.height = Math.round(canvasH * dpr);
    canvas.style.height = canvasH + "px";
    ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    overlay.append(fallLayer, canvas);
    // One small "0" drawn once; every shard is a copy of it.
    const cs = getComputedStyle(card);
    sprite = document.createElement("canvas");
    sprite.width = sprite.height = 48;
    const sx = sprite.getContext("2d");
    sx.fillStyle = cs.getPropertyValue("--text-strong").trim() || cs.color;
    sx.font = `700 36px ${getComputedStyle(row).fontFamily}`;
    sx.textAlign = "center"; sx.textBaseline = "middle";
    sx.fillText("0", 24, 26);
  }

  function shatter(b) {
    b.dead = true;
    b.el.remove();
    const cx = b.x + b.w / 2;
    for (let i = 0; i < 14; i++) {
      const life = 0.5 + Math.random() * 0.4;
      shards.push({
        x: cx + (Math.random() - 0.5) * b.w * 0.6, y: canvasH - 6,
        vx: (Math.random() - 0.5) * 560, vy: -(160 + Math.random() * 430),
        rot: Math.random() * 6.28, vr: (Math.random() - 0.5) * 14,
        size: 9 + Math.random() * 9, life, life0: life,
      });
    }
  }

  function frame(now) {
    rafId = 0;
    if (closed || isFinal) return;
    const dt = Math.min(0.034, lastT ? (now - lastT) / 1000 : 0.016);
    lastT = now;
    let busy = false;

    if (counter.on) {
      const p = Math.min(1, (now - counter.t0) / counter.ms);
      // Falls like a price: fast through the big numbers, slowing into the last.
      const e = 1 - Math.pow(1 - p, 2.2);
      const v = p >= 1 ? toRupees : Math.round(fromRupees * Math.pow(toRupees / fromRupees, e));
      if (v !== counter.shown) { counter.shown = v; tick.textContent = inr(v); }
      if (p >= 1) counter.on = false; else busy = true;
    }

    for (const b of bodies) {
      if (b.dead) continue;
      b.vy += gravity * dt;
      b.x += b.vx * dt; b.y += b.vy * dt; b.rot += b.vr * dt;
      const floor = viewH - b.h * 0.9;
      if (b.y >= floor) {
        if (b.bounced) { shatter(b); continue; }
        b.y = floor; b.vy = -b.vy * 0.32; b.vx *= 0.6; b.vr *= 0.5; b.bounced = true;
      }
      b.el.style.transform = `translate3d(${b.x.toFixed(1)}px,${b.y.toFixed(1)}px,0) rotate(${b.rot.toFixed(1)}deg)`;
      busy = true;
    }

    if (ctx && (shards.length || canvasDirty)) {
      ctx.clearRect(0, 0, canvasW, canvasH);
      canvasDirty = shards.length > 0;
      for (let i = shards.length - 1; i >= 0; i--) {
        const s = shards[i];
        s.life -= dt;
        if (s.life <= 0) { shards.splice(i, 1); continue; }
        s.vy += 1900 * dt;
        s.x += s.vx * dt; s.y += s.vy * dt; s.rot += s.vr * dt;
        if (s.y > canvasH - 3 && s.vy > 0) { s.y = canvasH - 3; s.vy *= -0.3; s.vx *= 0.7; }
        ctx.globalAlpha = Math.min(1, s.life / (s.life0 * 0.5));
        ctx.save();
        ctx.translate(s.x, s.y); ctx.rotate(s.rot);
        ctx.drawImage(sprite, -s.size / 2, -s.size / 2, s.size, s.size);
        ctx.restore();
      }
      ctx.globalAlpha = 1;
      if (shards.length) busy = true;
    }

    if (busy) rafId = requestAnimationFrame(frame);
  }
  const kick = () => { if (!rafId && !closed && !isFinal) { lastT = 0; rafId = requestAnimationFrame(frame); } };

  // ---- the beats -----------------------------------------------------------
  function crackAndBreak() {
    buzz([12, 36, 12]);
    anim(card, [
      { transform: "translate3d(0,0,0)" }, { transform: "translate3d(-5px,1px,0)" }, { transform: "translate3d(4px,-2px,0)" },
      { transform: "translate3d(-3px,2px,0)" }, { transform: "translate3d(2px,-1px,0)" }, { transform: "translate3d(0,0,0)" },
    ], { duration: 280, easing: "linear", fill: "none" });
    anim(row, [{ opacity: 1 }, { opacity: 0.55 }, { opacity: 1 }, { opacity: 0.7 }, { opacity: 1 }], { duration: 280, easing: "steps(4, end)", fill: "none" });
    const falling = charEls.filter((c) => c.role === "fall");
    falling.forEach((c, i) => {
      anim(c.el.querySelector(".cr-crack"), [{ opacity: 0, transform: "scaleY(0)" }, { opacity: 1, transform: "scaleY(1)" }],
        { duration: 200, delay: 60 + i * 60, easing: "ease-out" });
    });

    at(380, () => {
      // The one read before the fall: where each digit is, and how tall the screen is.
      viewH = overlay.clientHeight;
      const rects = falling.map((c) => c.el.getBoundingClientRect());
      const fontPx = parseFloat(getComputedStyle(row).fontSize) || 48;
      // About half a second from the card to the bottom edge, tall screen or short.
      if (rects[0]) gravity = Math.max(2200, Math.min(5600, (2 * (viewH - rects[0].top)) / 0.2));
      ensureLayers();
      counter.on = true; counter.t0 = performance.now(); kick();
      falling.forEach((c, i) => at(i * 150, () => {
        const r = rects[i];
        const el = document.createElement("span");
        el.className = "cr-body";
        el.style.cssText = `width:${r.width}px;height:${r.height}px;font-size:${fontPx}px;line-height:${r.height}px;transform:translate3d(${r.left}px,${r.top}px,0)`;
        el.innerHTML = esc(c.ch) + CRACK;
        fallLayer.appendChild(el);
        c.el.style.visibility = "hidden";
        bodies.push({
          el, x: r.left, y: r.top, w: r.width, h: r.height,
          vx: (i - (falling.length - 1) / 2) * 70 + (Math.random() - 0.5) * 90,
          vy: -(170 + Math.random() * 110), rot: 0, vr: (Math.random() < 0.5 ? -1 : 1) * (220 + Math.random() * 380),
          bounced: false, dead: false,
        });
        kick();
      }));
      const afterLast = (falling.length - 1) * 150;
      at(afterLast + 380, () => {
        for (const c of charEls) if (c.role === "comma") anim(c.el, [{ opacity: 1 }, { opacity: 0 }], { duration: 200, easing: "ease-out" });
      });
      at(afterLast + 600, slideTogether);
    });
  }

  function slideTogether() {
    // FLIP: read where the kept characters are, take the gone ones out of the
    // row, read again, and play the difference back as a transform.
    const keep = charEls.filter((c) => c.role === "keep");
    const first = keep.map((c) => c.el.getBoundingClientRect().left);
    for (const c of charEls) if (c.role !== "keep") c.el.style.display = "none";
    const last = keep.map((c) => c.el.getBoundingClientRect().left);
    keep.forEach((c, i) => {
      const dx = first[i] - last[i];
      if (Math.abs(dx) > 0.5) anim(c.el, [{ transform: `translate3d(${dx}px,0,0)` }, { transform: "translate3d(0,0,0)" }], { duration: 460 });
    });
    at(470, crashFlash);
  }

  function crashFlash() {
    anim(flash, [{ opacity: 0 }, { opacity: 1, offset: 0.22 }, { opacity: 1, offset: 0.5 }, { opacity: 0 }], { duration: 560, easing: "ease-out", fill: "none" });
    at(420, stampDown);
  }

  function stampDown() {
    buzz(28);
    anim(tick, [{ opacity: 1 }, { opacity: 0 }], { duration: 220 });
    anim(was, [{ opacity: 0 }, { opacity: 1 }], { duration: 220, delay: 120 });
    anim(stamp, reduce ? [{ opacity: 0 }, { opacity: 1 }] : [
      { opacity: 0, transform: "scale(2.6) rotate(-14deg)" },
      { opacity: 1, transform: "scale(0.9) rotate(-5deg)", offset: 0.55 },
      { opacity: 1, transform: "scale(1.06) rotate(-5deg)", offset: 0.78 },
      { opacity: 1, transform: "scale(1) rotate(-5deg)" },
    ], { duration: reduce ? 260 : 440, easing: "ease-out" });
    anim(sub, [{ opacity: 0 }, { opacity: 1 }], { duration: 300, delay: 260 });
    goBtn.style.visibility = "visible";
    anim(goBtn, [{ opacity: 0 }, { opacity: 1 }], { duration: 260, delay: 420 });
    // The sign lands unlit. A beat later the room dims and the power comes
    // on: the strip along the top snaps on the way an LED does (no fade), and
    // the sign catches like a tube, dropping out twice before it holds. Only
    // the sign stutters; a real one never has every lamp flicker together.
    const armAt = reduce ? 200 : 520;
    at(armAt, () => overlay.classList.add("cr-armed"));
    // The stamp hits and the card splits at two corners: dark gaps first,
    // lit from inside when the power comes on.
    anim(ravine, [{ opacity: 0 }, { opacity: 1 }], { duration: reduce ? 260 : 40, delay: reduce ? 0 : 240, easing: "linear" });
    anim(ravineLit, [{ opacity: 0 }, { opacity: 1 }], { duration: reduce ? 260 : 30, delay: armAt, easing: "linear" });
    anim(dim, [{ opacity: 0 }, { opacity: 0.5 }], { duration: 380, delay: Math.max(0, armAt - 200), easing: "ease-out" });
    anim(edge, [{ opacity: 0 }, { opacity: 1 }], { duration: reduce ? 260 : 30, delay: armAt, easing: "linear" });
    anim(lamp, [{ opacity: 0 }, { opacity: 1 }], { duration: reduce ? 260 : 30, delay: armAt, easing: "linear" });
    if (reduce) anim(lit, [{ opacity: 0 }, { opacity: 1 }], { duration: 260, delay: armAt, easing: "linear" });
    else anim(lit, [
      { opacity: 0, offset: 0 }, { opacity: 1, offset: 0.03 },
      { opacity: 1, offset: 0.2 }, { opacity: 0.12, offset: 0.215 }, { opacity: 0.12, offset: 0.25 }, { opacity: 1, offset: 0.265 },
      { opacity: 1, offset: 0.54 }, { opacity: 0.3, offset: 0.555 }, { opacity: 0.3, offset: 0.58 }, { opacity: 1, offset: 0.595 },
      { opacity: 1, offset: 1 },
    ], { duration: 820, delay: armAt, easing: "linear" });
    at(reduce ? 800 : 1500, () => finish(false));
  }

  // No falling digits (reduced motion, or an amount that is not the old one
  // with zeroes removed): the old amount fades to the new one.
  function simpleSwap() {
    anim(row, [{ opacity: 1 }, { opacity: 0 }], { duration: 480, easing: "ease-in-out" });
    anim(numNew, [{ opacity: 0 }, { opacity: 1 }], { duration: 480, easing: "ease-in-out" });
    if (!reduce) {
      viewH = overlay.clientHeight;
      counter.on = true; counter.t0 = performance.now(); counter.ms = 900; kick();
      at(520, () => anim(flash, [{ opacity: 0 }, { opacity: 1, offset: 0.3 }, { opacity: 0 }], { duration: 520, easing: "ease-out", fill: "none" }));
    }
    at(reduce ? 620 : 980, stampDown);
  }

  // ---- the final card: reached by the last beat, or by skipping ------------
  function finish(skipped) {
    if (isFinal || closed) return;
    isFinal = true;
    for (const id of timers) clearTimeout(id);
    timers.clear();
    if (rafId) cancelAnimationFrame(rafId);
    rafId = 0;
    overlay.classList.add("cr-final", "cr-armed");
    for (const a of anims) { try { a.cancel(); } catch {} }
    anims.length = 0;
    goBtn.style.visibility = "";
    bodies.length = 0; shards.length = 0;
    fallLayer?.remove(); canvas?.remove();
    fallLayer = canvas = ctx = sprite = null;
    live.textContent = `Your balance is now ${toStr}. ${COPY.stamp} is on.`;
    try { goBtn.focus({ preventScroll: true }); } catch {}
    if (!preview) markSeen();
    overlay.dataset.state = skipped ? "skipped" : "played";
  }

  function close(result) {
    if (closed) return;
    closed = true;
    for (const id of timers) clearTimeout(id);
    timers.clear();
    if (rafId) cancelAnimationFrame(rafId);
    for (const a of anims) { try { a.cancel(); } catch {} }
    document.removeEventListener("keydown", onKey, true);
    window.removeEventListener("ss:navigate", onNav);
    outOfHistory();
    let gone = false;
    const done = () => {
      if (gone) return;
      gone = true;
      overlay.remove();
      document.documentElement.classList.remove("term-pop-open");
      document.documentElement.style.removeProperty("--term-pop-gutter");
      if (result !== "left") { try { prevFocus?.focus?.({ preventScroll: true }); } catch {} }
      _active = null;
      resolvePromise(result);
      // Owner preview: leave a small control on the page, so the next run is
      // one tap away after Start trading, Esc or a move to another page.
      if (preview && dock && !replaying) showPreviewDock({ fromPaise, toPaise, reduced: reduce });
    };
    if (result === "left" || reduce) { done(); return; }
    // A timer takes it down, not the animation's finish event: that event
    // never comes in a tab the browser is not painting, and the card would
    // sit there with the page locked behind it.
    try { overlay.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 170, easing: "ease-out", fill: "forwards" }); } catch {}
    setTimeout(done, 190);
  }

  // ---- input ---------------------------------------------------------------
  // Keys never reach the page behind (its shortcuts would act under the card).
  function onKey(e) {
    e.stopPropagation();
    if (e.key === "Escape") { e.preventDefault(); if (isFinal) close("done"); else finish(true); return; }
    if (e.key !== "Tab") return;
    const f = [...overlay.querySelectorAll("button")].filter((b) => !b.disabled && b.offsetParent !== null && getComputedStyle(b).visibility !== "hidden");
    e.preventDefault();
    if (!f.length) { card.focus({ preventScroll: true }); return; }
    const i = f.indexOf(document.activeElement);
    f[(i + (e.shiftKey ? -1 : 1) + f.length) % f.length].focus({ preventScroll: true });
  }
  // The router announces a route change: leave without a trace. (It also
  // fires for the page already open; that is not a reason to leave.)
  function onNav() { if (location.pathname + location.search !== startUrl) close("left"); }

  overlay.addEventListener("click", (e) => {
    if (e.target.closest(".cr-go")) { close("done"); return; }
    if (e.target.closest(".cr-replay")) { replay(reduce); return; }
    if (e.target.closest(".cr-motion")) { replay(!reduce); return; }
    if (!isFinal) finish(true);            // a tap anywhere skips to the final card
  });
  let replaying = false;
  function replay(nextReduced) {
    replaying = true;
    close("left");
    setTimeout(() => playCapitalReveal({ fromPaise, toPaise, preview, reduced: nextReduced, dock }), 0);
  }

  // ---- go ------------------------------------------------------------------
  const gutter = window.innerWidth - document.documentElement.clientWidth;
  if (gutter > 0) document.documentElement.style.setProperty("--term-pop-gutter", gutter + "px");
  document.documentElement.classList.add("term-pop-open");
  document.body.appendChild(overlay);
  document.addEventListener("keydown", onKey, true);
  window.addEventListener("ss:navigate", onNav);
  // Back does what Escape does: first to the final card, then it closes.
  const outOfHistory = openLayer((how) => close(how === "back" ? "done" : "left"), { alive: () => overlay.isConnected,
    hold: () => { if (isFinal) return false; finish(true); return true; } });
  card.focus({ preventScroll: true });
  _active = { promise, close };

  anim(overlay, [{ opacity: 0 }, { opacity: 1 }], { duration: 220, easing: "ease-out" });
  anim(card, reduce ? [{ opacity: 0 }, { opacity: 1 }] : [{ opacity: 0, transform: "translate3d(0,36px,0)" }, { opacity: 1, transform: "translate3d(0,0,0)" }],
    { duration: reduce ? 220 : 460, delay: 80 });
  if (chars) at(1200, crackAndBreak);
  else at(reduce ? 1100 : 1000, simpleSwap);

  return promise;
}

// The account has seen its new balance: stop asking here at once, then tell
// the server (twice at most). If the server never hears, the next visit plays
// it again, which is the safe way round.
async function markSeen() {
  _seenThisSession = true;
  try { setState((s) => ({ ...s, portfolio: { ...s.portfolio, revealPending: false, realityMode: true } })); } catch {}
  for (let i = 0; i < 2; i++) {
    try {
      const client = await sb();
      const { error } = await client.rpc("mark_capital_reveal_seen");
      if (!error) return;
    } catch {}
    await new Promise((r) => setTimeout(r, 2500));
  }
}

// The owner's Reality Mode button on the portfolio page: the reveal to ₹100,
// nothing saved. Resolves "done" when the card was closed by its button. The server is asked is_admin() first, so the tap
// does nothing on any other account.
let _ownerOk = null;
export async function ownerPreview() {
  if (_active) return null;
  try {
    if (_ownerOk === null) {
      const client = await sb();
      const { data } = client ? await client.rpc("is_admin") : { data: false };
      _ownerOk = data === true;
    }
    if (_ownerOk) return await playCapitalReveal({ toPaise: 10000, preview: true, dock: false });
  } catch (e) {
    console.warn("[reveal] preview skipped:", e?.message || e);
  }
  return null;
}

// Wait for a visible tab with no other card or sheet up (the "How did you
// hear" card, a notice, the achievements sheet). false = the moment passed.
async function clearScreen(stillWanted) {
  for (let i = 0; i < 40; i++) {
    if (!stillWanted()) return false;
    if (document.visibilityState === "visible" && !document.querySelector(OTHER_OVERLAYS)) return true;
    await new Promise((r) => setTimeout(r, 500));
  }
  return false;
}

// ---------------------------------------------------------------------------
// Boot hook (app.js): the one-time reveal on /portfolio, and the owner preview.
// ---------------------------------------------------------------------------
let _busy = false, _navs = 0, _previewedAt = null;
window.addEventListener("ss:navigate", () => { _navs += 1; });

export async function revealOnRoute() {
  if (_busy || _active) return;
  const state = getState();
  if (!state?.user?.id) return;
  // Claim the slot before any await: state changes and route events arrive in
  // bursts and must not start it twice.
  _busy = true;
  try {
    const q = new URLSearchParams(location.search);
    if (q.get("preview") === "capital-reveal") {
      // One automatic play per visit to the link; the Replay button does the rest.
      const visit = `${location.pathname}${location.search}#${_navs}`;
      if (_previewedAt === visit) return;
      _previewedAt = visit;
      if (!state.user.isAdmin) return;
      const client = await sb();
      const { data } = client ? await client.rpc("is_admin") : { data: false };
      if (data !== true) return;             // not an owner account: the parameter does nothing
      if (!(await clearScreen(() => true))) return;
      const to = Number(q.get("to"));
      const motion = q.get("motion");
      await playCapitalReveal({
        toPaise: Number.isFinite(to) && to >= 1 && to < 100000 ? Math.round(to * 100) : 10000,
        preview: true,
        reduced: motion === "reduce" ? true : motion === "full" ? false : null,
      });
      return;
    }
  } catch (e) {
    console.warn("[reveal] skipped:", e?.message || e);
  } finally {
    _busy = false;
  }
}

// The Enter Reality Mode button on the portfolio page of an account whose
// reveal is waiting (app.js click handler): the real, one-time reveal. If it
// fails or the page is left half-way, nothing is marked and the button is
// still there on the next visit.
export async function enterReality() {
  if (_busy || _active || _seenThisSession) return;
  const pf = getState().portfolio;
  if (pf?.revealPending !== true) return;
  const toPaise = Number(pf.startingCashPaise);
  if (!(toPaise > 0) || toPaise === DEFAULT_START_PAISE) return;
  _busy = true;
  try {
    await playCapitalReveal({ toPaise, preview: false });
  } catch (e) {
    console.warn("[reveal] skipped:", e?.message || e);
  } finally {
    _busy = false;
  }
}
