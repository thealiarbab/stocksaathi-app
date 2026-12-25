// New look: one topic of guides (/learn?topic=2): its cover, then its booklets.
import { icon } from "../../components/icons.js";
import { go } from "../../navigation.js";
import { guideArt, topicArt } from "./art.js";
import { askCard, askSelf, bar, dress, esc, findLink, goBack, items, keptRow, keptSheet, note, pb, plural, questions, steps } from "./parts.js";
import { crashLine } from "./guide.js";
import { doneIn, half, inTopic, isRead, topicName } from "./store.js";

const FILTERS = [["all", "All", () => true], ["new", "Not read", (g) => !isRead(g)], ["short", "5 min or less", (g) => g.min <= 5]];

export function mountTopic(page, i, text) {
  const all = inTopic(i), n = doneIn(all), counts = FILTERS.map((f) => all.filter(f[2]).length);
  const chips = counts[2] && counts[2] < all.length ? FILTERS : FILTERS.slice(0, 2);
  const list = (key) => {
    const got = all.filter(FILTERS.find((f) => f[0] === key)[2]).sort((a, b) => half(b) - half(a));
    return got.length ? items(got) : note("check", "Nothing left here", "You have read every guide in this topic.", pb("line", `See all ${all.length}`, "every"));
  };
  page.innerHTML = `<div class="gd gd-topic n-t${i}"><div class="gd-top">${bar(esc(topicName(i)), findLink, true)}</div>
    <div class="n-page n-in"><div class="n-pad"><header class="n-hero n-topic n-t${i}"><h1 class="n-h">${esc(topicName(i))}</h1><span class="n-b">${plural(all.length, "guide")}, ${all.reduce((s, g) => s + g.min, 0)} minutes in all</span><span class="n-pic">${guideArt(topicArt(i))}</span><span class="n-foot">${steps(n, all.length, "n-dark")}<b>${n} of ${all.length} read</b></span></header></div>
      ${i === 2 ? `<div class="n-pad n-gap"><a class="l-try l-card" href="/crash-replay" data-track="guide_replay"><span class="l-row-t"><b>Go through one of these falls</b><span class="l-sub">₹1,00,000.00 of virtual money, day by day</span></span><span data-line="COVID_2020"></span>${icon("next", { size: 20 })}</a></div>` : ""}
      ${all.length > 4 ? `<div class="gd-chips n-pad" role="group" aria-label="Which guides">${chips.map((f, k) => `<button type="button" class="u-chip${k ? "" : " on"}" data-gd="which" data-key="${f[0]}" aria-pressed="${!k}">${f[1]} ${counts[k]}</button>`).join("")}</div>` : ""}
      <div data-list>${list("all")}</div>
      <div data-ask></div><div class="n-group" data-kept hidden></div></div></div>`;
  const $ = (s) => page.querySelector(s);
  let gone = false, ready = [];
  const kept = () => { const html = keptRow(); $("[data-kept]").innerHTML = html; $("[data-kept]").hidden = !html; };
  const ask = () => questions(text, (g) => g.cat === i).then((q) => { if (!gone) { ready = q; $("[data-ask]").innerHTML = askCard(q); } }).catch(() => {});
  dress(page);
  const line = page.querySelector("[data-line]");
  if (line) crashLine(line).catch(() => { /* the row reads the same without the drawing */ });
  kept();
  ask();
  const show = (key) => {
    for (const b of page.querySelectorAll('[data-gd="which"]')) { b.classList.toggle("on", b.dataset.key === key); b.setAttribute("aria-pressed", b.dataset.key === key); }
    $("[data-list]").innerHTML = list(key);
    dress(page);
  };
  const acts = {
    back: () => goBack(go),
    which: (b) => show(b.dataset.key),
    every: () => show("all"),
    asks: () => askSelf(ready).then(ask),
    kept: () => keptSheet(go).then(() => { if (!gone) kept(); }),
  };
  const onClick = (e) => { const b = e.target.closest("[data-gd]"); if (b) acts[b.dataset.gd]?.(b); };
  const onScroll = () => document.documentElement.classList.toggle("u2-scrolled", window.scrollY > 90);
  page.addEventListener("click", onClick);
  window.addEventListener("scroll", onScroll, { passive: true });
  return () => { gone = true; page.removeEventListener("click", onClick); window.removeEventListener("scroll", onScroll); document.documentElement.classList.remove("u2-scrolled"); };
}
