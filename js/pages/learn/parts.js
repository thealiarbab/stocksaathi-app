// New look: what the guide pages share: covers, rows, the sheets for asking
// Saathi, for asking yourself, and for the lines a student kept.
import { icon } from "../../components/icons.js";
import { openSheet } from "../../components/pickSheet.js";
import { toast } from "../../components/toast.js";
import { getState } from "../../state.js";
import { escapeHtml, escapeAttr } from "../stock/html.js";
import { guideArt } from "./art.js";
import { get, half, hrefOf, isDue, isRead, keep, lately, left, own, place, said, topicName } from "./store.js";

export const esc = escapeHtml, attr = escapeAttr;
export const plural = (n, one, many) => `${n} ${n === 1 ? one : many || one + "s"}`;
/** Sets the worked-out widths and places (data-fx) right after new markup went in, before anything is painted. */
export function dress(root) { for (const el of root.querySelectorAll("[data-fx]")) { el.style.cssText = el.dataset.fx; el.removeAttribute("data-fx"); } }
export const short = (s, n) => (s.length > n ? s.slice(0, n).replace(/\s\S*$/, "") + " ..." : s);
/** "The 2008 crash in India: why selling early won" in two parts: a big first line and the rest under it. */
export const halves = (t) => { const m = /^(.*?\?) (.+)$/.exec(t) || /^(.*?): (.+)$/.exec(t); return m ? [m[1], m[2]] : [t, ""]; };
export const big = (t, tag) => `<${tag} class="n-h${t.length > 38 ? " n-hl" : ""}">${esc(t)}</${tag}>`;

const ribbon = (g) => (isRead(g) ? `<i class="n-ribbon" aria-hidden="true">${icon("check", { size: 14 })}</i>` : half(g) ? `<i class="n-far" aria-hidden="true"><i data-fx="transform:scaleX(${place(g).toFixed(2)})"></i></i>` : "");
const cover = (g) => `<span class="n-cover n-t${g.cat}${isRead(g) ? " n-got" : ""}"><b>${esc(halves(g.title)[0])}</b>${guideArt(g.slug)}${ribbon(g)}</span>`;
export const thumb = (g) => `<span class="n-cover n-small n-t${g.cat}" aria-hidden="true">${guideArt(g.slug, true)}${ribbon(g)}</span>`;
export const nowOf = (g) => (isRead(g) ? "Read" : half(g) ? `${left(g)} min left` : `${g.min} min`);
export const aria = (g) => attr(`${g.title}. ${isRead(g) ? `Read, ${g.min} minutes` : half(g) ? `${left(g)} minutes left` : `${g.min} minutes`}`);
/** One booklet standing on a shelf. */
export const booklet = (g) => `<a class="n-book" href="${hrefOf(g.slug)}" aria-label="${aria(g)}" data-track="guide_open">${cover(g)}<span class="n-under">${isRead(g) ? `<span class="n-ok">Read</span>` : nowOf(g)}</span></a>`;
/** One guide in a list. o.a and o.line: its name and line as ready markup (search marks the words). */
export function item(g, o = {}) {
  const [a, b] = halves(g.title), line = o.line != null ? o.line : b ? "" : esc(g.sum.split(/; |: (?=\D)/)[0].replace(/\.?$/, "."));
  return `<li><a class="n-item" href="${hrefOf(g.slug)}" data-track="guide_open">${thumb(g)}<span class="n-item-t"><b>${o.a || esc(a)}</b>${b && !o.a ? `<span class="n-tail">${esc(b)}</span>` : ""}${line ? `<span class="n-line">${line}</span>` : ""}<span class="n-min">${isRead(g) ? `<span class="n-ok">Read</span>` : nowOf(g)}${o.topic ? `, ${esc(topicName(g.cat))}` : ""}</span></span></a></li>`;
}
export const items = (list, o) => `<ol class="n-items">${list.map((g) => item(g, o)).join("")}</ol>`;
export const steps = (n, of, cls = "") => `<span class="n-steps ${cls}" aria-hidden="true">${Array.from({ length: of }, (_, i) => `<i class="${i < n ? "n-full" : ""}"></i>`).join("")}</span>`;
export const sec = (title, html) => `<section class="n-sec1"><h2 class="n-pad">${esc(title)}</h2>${html}</section>`;
export const note = (ic, title, text, more = "") => `<div class="n-note">${icon(ic, { size: 32 })}<h2>${esc(title)}</h2><p>${esc(text)}</p>${more}</div>`;
export const pb = (kind, label, gd, data = "") => `<button type="button" class="u-pb ${kind}" data-gd="${gd}" ${data}>${label}</button>`;
/** The bar at the top of a guide page: back, the name, and what stands at the right. */
export const bar = (title, right = "", late = false) => `<div class="gd-bar${late ? " gd-late" : ""}"><button type="button" class="u-tap" data-gd="back" aria-label="Back">${icon("back")}</button><div class="gd-name">${title}</div>${right}</div>`;
export const findLink = `<a class="u-tap" href="/learn?find=" aria-label="Search guides" data-track="guide_find">${icon("search")}</a>`;

/** Back inside the site when there is a page to go back to, else the guides (or the page it names). */
export function goBack(go, to = "/learn") { if (window.navigation?.canGoBack) history.back(); else go(to); }

// ---- ask Saathi -------------------------------------------------------------------------------------------
const offline = () => navigator.onLine === false;
export async function askSaathi(text) {
  if (offline()) return void toast({ message: "No internet. Saathi can answer when you are back online." });
  (await import("../../components/tradeNote.js")).askSaathiText(text);
}
/** What he can ask about a part or a paragraph. The words land in Saathi's box, so he sees them before he sends them. */
export function askSheet(g, what, isPart) {
  if (offline()) return void askSaathi("");
  const has = Object.keys(getState().holdings || {}).length > 0;
  const it = isPart ? `the part "${short(what, 110)}"` : `this: "${short(what, 240)}"`, from = ` It is from the guide "${g.title}".`;
  const Q = [
    ["Explain it in simpler words", `Explain ${it} in simpler words.${from}`],
    [has ? "Show it on something I hold" : "Show it on an Indian company", `Show me ${it} on ${has ? "something I hold" : "an Indian company"}.${from}`],
    ["Ask me a question about it", `Ask me one question about ${it}, to check that I understood it.${from}`],
    ["Something else", `About ${it}: `],
  ];
  openSheet({
    title: "Ask Saathi about this", className: "gd-sheet",
    html: `<div class="gd n-asks n-t${g.cat}"><p class="n-quote">${esc(short(what, 190))}</p>${Q.map(([l], i) => `<button type="button" class="n-row" data-q="${i}" data-track="guide_ask">${icon(i < 3 ? "saathi" : "plus", { size: 20 })}<span>${esc(l)}</span>${icon("next", { size: 20 })}</button>`).join("")}<p class="n-line">Saathi is an AI and can make mistakes. It explains and never says what to buy.</p></div>`,
    onMount(card, close) { card.addEventListener("click", (e) => { const b = e.target.closest("[data-q]"); if (b) { close(null); askSaathi(Q[b.dataset.q][1]); } }); },
  });
}

// ---- ask yourself -------------------------------------------------------------------------------------------
const HINGLISH = /\b(kya|kaise|kitn[aei]|mein|kab|kaunsa|karein|kyun)\b/i;
// For a student about the market: not the guides for parents and teachers, and not what the starting page says about the site itself.
const isForHim = (g) => topicName(g.cat) !== "For parents and teachers";
const isAboutUs = (g, q) => g.slug === "learn-stock-market" && /StockSaathi/.test(q);
/** The guides' own questions, from the guides he opened, one from each guide in turn. text: slug -> the guide's text. */
export async function questions(text, only = null) {
  const by = [];
  for (const g of lately().filter((x) => isForHim(x) && (!only || only(x))).slice(0, 8)) {
    const t = await text(g.slug).catch(() => null);
    const list = (t?.faq || []).map((x, i) => ({ ...x, key: `${g.slug}:${i}`, g })).filter((x) => x.a && !x.lang && !HINGLISH.test(x.q) && !isAboutUs(g, x.q) && isDue(x.key));
    if (list.length) by.push(list);
  }
  const out = [];
  for (let i = 0; by.some((l) => l[i]); i++) for (const l of by) if (l[i]) out.push(l[i]);
  return out;
}
export const askCard = (list) => (list.length ? sec("Ask yourself", `<div class="n-pad"><button type="button" class="n-quiz n-t${list[0].g.cat}" data-gd="asks" data-track="guide_quiz"><span class="n-from">${esc(halves(list[0].g.title)[0])}</span><b>${esc(list[0].q)}</b><span class="n-go">${plural(list.length, "question")} ready${icon("next", { size: 20 })}</span></button></div>`) : "");
/** How far the Bookworm pin is; nothing for someone signed out. Drawn when the count is there. */
export async function pinRow() {
  if (!getState().isAuthed) return "";
  const w = await (await import("../../achievements/ui.js")).familyNow("bookworm").catch(() => null);
  if (!w) return "";
  const { have, next, medal } = w, to = next ? Number(next.threshold) : 8;
  return `<a class="n-pinrow" href="/report-card#achievements" data-track="guide_pin"><span class="n-pin" aria-hidden="true">${w.svg}</span><span class="n-item-t"><b>${have ? `${plural(have, "guide or explainer", "guides and explainers")} read` : "Nothing read yet"}</b><span class="n-line">${next ? `${have ? `${Math.max(1, to - have)} more` : "Read one"} for the ${medal} Bookworm pin` : "You have every Bookworm pin"}</span>${steps(Math.min(have, to), to)}</span>${icon("next", { size: 20 })}</a>`;
}
/** Think, open the answer, say if he knew it. Up to 5 at a time. */
export function askSelf(all) {
  const list = all.slice(0, 5), got = { yes: 0, no: 0 };
  let i = 0;
  const page = () => {
    if (i >= list.length) return `<div class="gd n-ask n-ask-end"><span class="n-tickbig" aria-hidden="true">${icon("check", { size: 32 })}</span><h3 tabindex="-1">${plural(list.length, "question")} done</h3><p>${got.yes} known. ${got.no ? `${plural(got.no, "comes", "come")} back tomorrow.` : "They come back in 7 days."}</p>${pb("buy", "Done", "", "data-end")}</div>`;
    const x = list[i];
    return `<div class="gd n-ask n-t${x.g.cat}">${steps(i + 1, list.length)}<p class="n-from">${esc(halves(x.g.title)[0])}</p><h3 tabindex="-1">${esc(x.q)}</h3>
      <div class="n-answer" hidden><p>${x.a}</p><a class="n-lk" href="${hrefOf(x.g.slug)}">Open the guide${icon("next", { size: 18 })}</a></div>
      <div class="n-two" data-a>${pb("plain", "Show the answer", "", "data-show")}</div><div class="n-two" data-b hidden>${pb("line", "Not yet", "", `data-said="no"`)}${pb("buy", "Knew it", "", `data-said="yes"`)}</div></div>`;
  };
  return openSheet({
    title: "Ask yourself", className: "gd-sheet", html: page(),
    onMount(card, close) {
      const body = card.querySelector(".ps-body");
      body.addEventListener("click", (e) => {
        const b = e.target.closest("button, a");
        if (!b) return;
        if (b.matches("a") || b.hasAttribute("data-end")) return void close(null);
        if (b.hasAttribute("data-show")) {
          body.querySelector(".n-answer").hidden = false; body.querySelector("[data-a]").hidden = true;
          const next = body.querySelector("[data-b]"); next.hidden = false; next.querySelector("button").focus({ preventScroll: true });
        } else if (b.dataset.said) {
          said(list[i].key, b.dataset.said); got[b.dataset.said]++; i++;
          body.innerHTML = page(); body.querySelector("h3")?.focus({ preventScroll: true });
        }
      });
    },
  }).closed;
}

// ---- the lines he kept ----------------------------------------------------------------------------------------
export const keptRow = () => (own().kept.length ? `<button type="button" class="n-row" data-gd="kept" data-track="guide_kept">${icon("save", { size: 22 })}<span>Lines you kept</span><b class="u-num">${own().kept.length}</b>${icon("next", { size: 20 })}</button>` : "");
export function keptSheet(go) {
  let undo = null;
  const body = () => `<div class="gd">${undo ? `<div class="n-undo"><span>Taken out</span><button type="button" class="n-lk" data-undo>Undo</button></div>` : ""}${own().kept.length ? `<ol class="n-kept">${own().kept.map((k, i) => {
    const g = get(k.slug);
    return g ? `<li class="n-t${g.cat}"><button type="button" class="n-kept-b" data-to="${i}"><span>${esc(k.text)}</span><small>${esc(halves(g.title)[0])}</small></button><button type="button" class="u-tap" data-off="${i}" aria-label="Take this line out">${icon("close", { size: 20 })}</button></li>` : "";
  }).join("")}</ol>` : note("save", "No lines kept", "Tap a paragraph in a guide, then Keep.")}</div>`;
  return openSheet({
    title: "Lines you kept", className: "gd-sheet gd-flush", html: body(),
    onMount(card, close) {
      const box = card.querySelector(".ps-body");
      box.addEventListener("click", (e) => {
        const b = e.target.closest("button");
        if (!b) return;
        if (b.dataset.to) { const k = own().kept[b.dataset.to]; close(null); jumpTo = k; go(hrefOf(k.slug)); return; }
        if (b.dataset.off) { const i = Number(b.dataset.off), k = own().kept[i]; keep(k.slug, k.text); undo = { ...k, i }; }
        else if (b.hasAttribute("data-undo")) { keep(undo.slug, undo.text, undo.i); undo = null; }
        box.innerHTML = body();
      });
    },
  }).closed;
}
/** The kept line a tap in the sheet leads to; the reading page picks it up once. */
let jumpTo = null;
export function takeJump(slug) { const k = jumpTo; jumpTo = null; return k && k.slug === slug ? k.text : ""; }
