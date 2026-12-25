// New look: the way into the guides (/learn): a road past the next few guides
// in an order, then a signpost with the six topics. And /learn?topic=all:
// every guide, topic by topic.
import { icon } from "../../components/icons.js";
import { go } from "../../navigation.js";
import { GUIDES, GUIDE_TOPICS } from "../../data/guideList.js";
import { guideArt, guideObject, topicArt } from "./art.js";
import { aria, askCard, askSelf, bar, booklet, dress, esc, findLink, goBack, halves, keptRow, keptSheet, nowOf, pinRow, plural, questions, steps, thumb } from "./parts.js";
import { begun, doneIn, half, hrefOf, inTopic, isRead, lately, minutes, nextStone, stopped, stretch } from "./store.js";

/** Where he stopped, as one booklet lying flat on a board. */
function onBar(g) {
  const at = stopped(g);
  return `<a class="n-lie n-t${g.cat}" href="${hrefOf(g.slug)}" aria-label="Carry on reading: ${aria(g)}" data-track="guide_carry_on"><span class="n-liepic">${guideArt(g.slug, true)}</span><span class="n-liet"><span class="n-eye">Carry on reading</span><b>${esc(halves(g.title)[0])}</b><span class="n-liem">${at.part ? `Part ${at.part} of ${at.of}, ` : ""}<span class="n-whole">${nowOf(g)}</span></span>${at.part ? steps(at.part - 1, at.of, "n-ink") : ""}</span><i class="n-play">${icon("next", { size: 24 })}</i></a>`;
}

/** A kilometre stone, as they stand beside Indian highways: a coloured head, white below, a number. */
const stone = (n, done, now) => `<svg class="n-stone${now ? " n-now" : ""}" viewBox="0 0 48 56" aria-hidden="true" focusable="false"><path class="n-st-w" d="M6 56V24a18 18 0 0 1 36 0v32z"/><path class="n-st-f" d="M6 53V22a18 18 0 0 1 36 0v31z"/><path class="${done ? "n-st-ok" : "n-st-h"}" d="M6 25v-3a18 18 0 0 1 36 0v3z"/>${done ? `<path class="n-st-t" d="M17 15l5 5 9-10"/>` : ""}<text x="24" y="45" text-anchor="middle">${n}</text></svg>`;
function stop(g, i, flag) {
  const done = isRead(g);
  return `<li class="n-stop${i % 2 ? " n-odd" : ""}${done ? " n-past" : ""}"><a href="${hrefOf(g.slug)}" aria-label="${i + 1}. ${aria(g)}${flag ? `. ${flag}` : ""}" data-track="guide_road"><span class="n-at">${stone(i + 1, done, flag)}</span><span class="n-sight">${done ? "" : thumb(g)}<span class="n-sightt">${flag ? `<i class="n-flag${half(g) ? " n-begun" : ""}">${flag}</i>` : ""}<b>${esc(halves(g.title)[0])}</b><span>${nowOf(g)}</span></span></span></a></li>`;
}
const read = (all) => { const n = doneIn(all); return n ? `${n} of ${all.length} read` : plural(all.length, "guide"); };
const board = (name, i) => `<li><a class="n-board n-t${i}${i % 2 ? " n-odd" : ""}" href="/learn?topic=${i}" data-track="guide_topic"><span class="n-boardf"><span class="n-boardp">${guideArt(topicArt(i), true)}</span><span class="n-boardt"><b>${esc(name)}</b><span>${read(inTopic(i))}</span></span></span></a></li>`;
const country = `<svg class="n-hills" viewBox="0 0 360 70" preserveAspectRatio="none" aria-hidden="true" focusable="false"><path class="n-hl1" d="M0 34Q60 2 130 28T260 20T360 30V70H0Z"/><path class="n-hl2" d="M0 52Q80 28 170 48T360 44V70H0Z"/><path class="n-hl3" d="M0 64Q90 52 180 60T360 58V70H0Z"/></svg>`;

/** The road itself: one line past all stones, so it has no joints. It comes over the front hill and ends behind the signboard. Drawn again only when the stops change their height. */
function pave(page) {
  const lane = page.querySelector(".n-lane");
  if (!lane) return () => {};
  const svg = lane.querySelector(".n-way"), sign = page.querySelector(".n-post h2"), r1 = (v) => Math.round(v * 10) / 10;
  let was = "";
  const draw = () => {
    const w = lane.offsetWidth, box = lane.getBoundingClientRect();
    if (!w) return;
    const at = [...lane.querySelectorAll(".n-stop")].map((li) => { const r = li.getBoundingClientRect(); return [r.top - box.top, r.height]; });
    const c = w / 2, end = r1(sign.getBoundingClientRect().top - box.top + sign.offsetHeight / 2);
    let d = "";
    at.forEach(([y, h], i) => {
      const x = w * (i % 2 ? 0.86 : 0.14), p = (px, k) => `${r1(px)} ${r1(y + h * k)}`;
      d += i ? `C${p(x, 0)} ${p(x, 0.22)} ${p(x, 0.5)}` : `M${r1(c)} -14C${p(c, 0.18)} ${p(x, 0.02)} ${p(x, 0.5)}`;
      d += i < at.length - 1 ? `C${p(x, 0.78)} ${p(x, 1)} ${p(c, 1)}` : `C${p(x, 0.9)} ${p(c, 0.82)} ${r1(c)} ${end}`;
    });
    if (d === was) return;
    was = d;
    const k = w / 360;
    svg.style.clipPath = `path("M0 -5Q${r1(90 * k)} -17 ${r1(180 * k)} -9T${w} -11V${end}H0Z")`;   // the crest of the front hill, as in country
    svg.innerHTML = ["e", "f", "d"].map((x) => `<path class="n-way-${x}" d="${d}"/>`).join("");
  };
  draw();
  const eye = new ResizeObserver(draw);
  eye.observe(lane);
  return () => eye.disconnect();
}

/** What stands under the road: his questions, his pin, his kept lines. They come when they are ready and move nothing above them. */
function lower(page, text) {
  const $ = (s) => page.querySelector(s);
  let gone = false, ready = [];
  const kept = () => { $("[data-kept]").innerHTML = keptRow(); $(".n-group").hidden = !$(".n-group").textContent.trim(); };
  const ask = () => questions(text).then((q) => { if (!gone) { ready = q; $("[data-ask]").innerHTML = askCard(q); } }).catch(() => {});
  kept();
  ask();
  pinRow().then((html) => { if (!gone && html) { $("[data-pin]").innerHTML = html; kept(); } });
  const acts = { back: () => goBack(go, "/"), asks: () => askSelf(ready).then(ask), kept: () => keptSheet(go).then(() => { if (!gone) kept(); }) };
  const onClick = (e) => { const b = e.target.closest("[data-gd]"); if (b) acts[b.dataset.gd]?.(b); };
  page.addEventListener("click", onClick);
  return () => { gone = true; page.removeEventListener("click", onClick); };
}

export function mountRoad(page, text) {
  const r = stretch(), on = begun(), list = r ? r.list : [], n = doneIn(list), next = nextStone(list, isRead, on), rest = list.filter((g) => !isRead(g)), any = lately().length > 0;
  const head = !r ? ["You have read every guide", `${GUIDES.length} guides, ${minutes(GUIDES)} minutes in all`]
    : r.basics ? [any ? "The first 8 guides" : "Start with these 8", n ? `${n} read, ${minutes(rest)} minutes to go` : `${minutes(list)} minutes in all`]
    : [GUIDE_TOPICS[r.cat], `${plural(r.more, "guide")} left here, ${minutes(rest)} minutes${r.more > rest.length ? ` for the next ${rest.length}` : ""}`];
  page.innerHTML = `<div class="gd"><div class="gd-top">${bar("Guides", findLink)}</div>
    <div class="n-page n-rd"><section class="n-sky"><i class="n-sun" aria-hidden="true"></i><h1>${esc(head[0])}</h1><p>${head[1]}</p>${on ? `<div class="n-bill">${onBar(on)}</div>` : `<span class="n-town" aria-hidden="true">${guideObject(r ? "nse-and-bse-explained" : "how-to-invest-as-a-student-india")}</span>`}${country}</section>
      <section class="n-land1">${r ? `<div class="n-lane"><svg class="n-way" aria-hidden="true" focusable="false"></svg><ol class="n-stops">${list.map((g, i) => stop(g, i, g === on ? "You are here" : i === next ? (any ? "Next" : "Start here") : "")).join("")}</ol></div>` : ""}
        <div class="n-post"><h2>${r ? "Or pick a topic" : "All six topics"}</h2><ul>${GUIDE_TOPICS.map(board).join("")}</ul></div>
        <a class="n-allof" href="/learn?topic=all" data-track="guide_all"><span>See all ${GUIDES.length} guides</span>${icon("next", { size: 20 })}</a></section>
      <div data-ask></div><div class="n-group" hidden><div data-pin></div><div data-kept></div></div><p class="n-end n-pad">The guides explain how things work. They never say what to buy.</p></div></div>`;
  dress(page);
  const a = pave(page), b = lower(page, text);
  return () => { a(); b(); };
}

/** Every guide on its topic's shelf. */
export function mountAll(page) {
  page.innerHTML = `<div class="gd"><div class="gd-top">${bar("All guides", findLink)}</div><div class="n-page"><h1 class="gd-hid">All guides</h1>${GUIDE_TOPICS.map((name, i) => { const all = inTopic(i); return `<section class="n-wallpart n-t${i}"><header><h2>${esc(name)}</h2><span>${read(all)}</span></header><div class="n-grid">${all.map(booklet).join("")}</div></section>`; }).join("")}</div></div>`;
  dress(page);
  const onClick = (e) => { if (e.target.closest('[data-gd="back"]')) goBack(go); };
  page.addEventListener("click", onClick);
  return () => page.removeEventListener("click", onClick);
}
