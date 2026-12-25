// New look: search in the guides (/learn?find=). The meaning of a word the site
// explains stands first, then the guides, with the typed words marked. Names,
// summaries and key points are searched; the last two come from llms-full.txt,
// the site's own file with every guide's summary and key points.
import { icon } from "../../components/icons.js";
import { GUIDES } from "../../data/guideList.js";
import { GUIDE_WORDS } from "../../data/guideWords.js";
import { go } from "../../navigation.js";
import { guideArt, topicArt } from "./art.js";
import { askCard, askSaathi, askSelf, attr, dress, esc, goBack, item, items, keptRow, keptSheet, note, pb, plural, questions, sec } from "./parts.js";
import { get, inTopic, lately, slugOf, topicName } from "./store.js";

const TRY = ["P/E ratio", "Demat account", "SIP", "2008", "Panic selling", "Limit order"];
/** Small letters, "P/E" as one word, "what's" as "what is", 1,00,000 as 100000. */
const norm = (s) => String(s).toLowerCase().replace(/['\u2019]/g, "").replace(/\bwhats\b/g, "what is").replace(/([a-z])\/(?=[a-z])/g, "$1").replace(/(\d),(?=\d)/g, "$1").replace(/[^a-z0-9%+.]+/g, " ").replace(/\.(?!\d)/g, " ").replace(/\s+/g, " ").trim();

/** One pattern a word, each from the start of a word: "ratio" is not found in "preparation". One or two letters must be the whole word, except in the word still being typed. */
function wanted(q) {
  const words = norm(q).split(" ").filter(Boolean), open = !/[a-z]\/[a-z]\s*$/i.test(q);
  return words.map((w, i) => {
    const whole = w.length < 3 && !(open && i === words.length - 1);
    return { w, whole, re: `(?<![a-z0-9.])${w.split("").map((c) => c.replace(/[.+]/g, "\\$&")).join("[/',\u2019]?")}${whole ? "(?![a-z0-9])" : ""}` };
  });
}
/** The typed words, marked where they stand. The text is made safe piece by piece, so a mark never lands inside a code. */
const marked = (text, words) => String(text).split(new RegExp(`(${words.map((w) => w.re).join("|")})`, "ig")).map((x, i) => (i % 2 ? `<mark>${esc(x)}</mark>` : esc(x))).join("");

let points = null, asked = null;
/** slug -> the sentences of its summary and key points. Without it, names and one-line summaries are searched. */
const needPoints = () => asked || (asked = fetch("/llms-full.txt").then((r) => (r.ok ? r.text() : Promise.reject(new Error("http")))).then((t) => {
  points = {};
  for (const part of t.split(/\n## /).slice(1)) {
    const url = /^URL: (\S+)/m.exec(part);
    if (url) points[slugOf(url[1])] = part.slice(part.indexOf("\n")).split("\n").map((l) => l.replace(/^- /, "").trim()).filter((l) => l.length > 30 && !/^(URL|Updated|Key takeaways)\b/.test(l));
  }
}).catch(() => { asked = null; }));

function search(q) {
  const words = wanted(q);
  if (!words.length) return [];
  const tight = words.map((x) => x.w).join(""), out = [];
  const has = (x, w) => ` ${x} `.includes(" " + w.w + (w.whole ? " " : "")), all = (x) => words.every((w) => has(x, w));
  const run = (t) => tight.length > 2 && t.split(" ").some((_, i, a) => a.slice(i).join("").startsWith(tight));
  for (const g of GUIDES) {
    const t = norm(g.title), s = norm(g.sum);
    let n = 0, sub = null;
    if (all(t) || run(t)) n = 3;
    else if (all(`${t} ${s}`)) n = 2;
    else {
      const hit = (points?.[g.slug] || []).find((x) => all(norm(x)));
      if (hit) {
        n = 1;
        const at = Math.max(0, hit.search(new RegExp(words[0].re, "i"))), from = at < 50 ? 0 : hit.indexOf(" ", at - 40) + 1, to = hit.slice(from, from + 130);
        sub = (from ? "... " : "") + (from + 130 < hit.length ? to.replace(/\s\S*$/, "") + " ..." : to);
      }
    }
    if (n) out.push({ g, sub, words, n: n + (words.every((w) => ` ${t} `.includes(` ${w.w} `)) ? 0.5 : 0) });
  }
  return out.sort((a, b) => b.n - a.n);
}

/** A typed word that the site explains: its meaning stands first. */
function wordHit(q) {
  const t = norm(q);
  if (t.length < 2) return null;
  return GUIDE_WORDS.find((w) => norm(w[0]) === t || new RegExp(`^(?:${w[1]})$`, "i").test(q.trim())) || (t.length > 3 && GUIDE_WORDS.find((w) => norm(w[0]).startsWith(t))) || null;
}
/** One letter wrong, missing or extra: the word from the guides' names that he may have meant. */
function meant(q) {
  const t = norm(q);
  if (t.length < 4 || t.includes(" ")) return "";
  const near = (a, b) => {
    if (Math.abs(a.length - b.length) > 1) return false;
    let i = 0, x = a.length, y = b.length;
    while (i < x && a[i] === b[i]) i++;
    while (x > i && y > i && a[x - 1] === b[y - 1]) { x--; y--; }
    return (x - i <= 1 && y - i <= 1) || (x - i === 2 && y - i === 2 && a[i] === b[i + 1] && a[i + 1] === b[i]);
  };
  const pool = new Set([...GUIDES.flatMap((g) => norm(g.title).split(" ")), ...GUIDE_WORDS.flatMap((w) => norm(w[0]).split(" "))].filter((w) => w.length > 3));
  return [...pool].find((w) => near(t, w)) || "";
}

function results(q) {
  if (!norm(q)) {
    const read = lately().slice(0, 3);
    return `${sec("Words to look up", `<div class="gd-chips n-wrap n-pad">${TRY.map((t) => `<button type="button" class="u-chip" data-gd="try" data-q="${attr(t)}">${esc(t)}</button>`).join("")}</div>`)}
      ${read.length ? sec("Read lately", items(read, { line: "" })) : ""}<div data-ask></div>${keptRow() ? `<div class="n-group">${keptRow()}</div>` : ""}
      ${sec("Topics", `<div class="n-tlist">${[0, 1, 2, 3, 4, 5].map((i) => `<a class="n-row n-t${i}" href="/learn?topic=${i}" data-track="guide_topic"><span class="n-cover n-small" aria-hidden="true">${guideArt(topicArt(i), true)}</span><span>${esc(topicName(i))}</span><b class="u-num">${inTopic(i).length}</b>${icon("next", { size: 20 })}</a>`).join("")}</div>`)}`;
  }
  const list = search(q), w = wordHit(q);
  if (!list.length && !w) {
    const m = meant(q);
    return `<div class="n-none">${note("search", `No guide about "${q.trim().slice(0, 40)}"`, m ? "Check the spelling, or ask Saathi." : "Try a shorter word, or ask Saathi. It can explain a word that has no guide.")}<div class="n-two">${m ? pb("line", `Search "${esc(m)}"`, "try", `data-q="${attr(m)}"`) : ""}${pb("ask", "Ask Saathi", "ask")}</div></div>`;
  }
  return `${w ? `<section class="n-pad"><div class="n-meanbox n-t${get(w[2])?.cat ?? 0}"><h2>${esc(w[0])}</h2><p>${esc(w[3])}</p></div></section>` : ""}<p class="n-cnt n-pad" role="status">${plural(list.length, "guide")}</p>
    <ol class="n-items">${list.map((x) => item(x.g, { a: marked(x.g.title, x.words), line: marked(x.sub || x.g.sum, x.words), topic: true })).join("")}</ol>`;
}

export function mountSearch(page, first, text) {
  page.innerHTML = `<div class="gd gd-find"><div class="gd-top"><div class="gd-bar"><button type="button" class="u-tap" data-gd="back" aria-label="Back">${icon("back")}</button><h1 class="gd-hid">Search the guides</h1><label class="l-box">${icon("search", { size: 20 })}<input type="text" value="${attr(first)}" placeholder="Search guides" aria-label="Search guides" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="search"></label><button type="button" class="u-tap l-wipe" data-gd="wipe" aria-label="Clear" hidden>${icon("close")}</button></div></div>
    <div class="n-page l-found" tabindex="-1"></div></div>`;
  const input = page.querySelector("input"), out = page.querySelector(".l-found"), wipe = page.querySelector(".l-wipe");
  let gone = false, ready = [];
  const ask = () => questions(text).then((q) => { const box = out.querySelector("[data-ask]"); if (!gone && box) { ready = q; box.innerHTML = askCard(q); } }).catch(() => {});
  const show = () => {
    wipe.hidden = !input.value;
    out.innerHTML = results(input.value);
    dress(out);
    if (!norm(input.value)) ask();
    // The typed word stays in the address, so Back from a guide finds the same list.
    try { history.replaceState(history.state, "", `/learn?find=${encodeURIComponent(input.value.trim())}`); } catch { /* too many changes at once: the next one takes it */ }
  };
  const put = (v) => { input.value = v; show(); input.focus({ preventScroll: true }); };
  const acts = {
    back: () => goBack(go),
    wipe: () => put(""),
    try: (b) => put(b.dataset.q),
    ask: () => askSaathi(`Explain "${input.value.trim()}"`),
    asks: () => askSelf(ready).then(ask),
    kept: () => keptSheet(go).then(() => { if (!gone && !norm(input.value)) show(); }),
  };
  const onClick = (e) => { const b = e.target.closest("[data-gd]"); if (b) acts[b.dataset.gd]?.(b); };
  page.addEventListener("click", onClick);
  input.addEventListener("input", show);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") out.focus({ preventScroll: true }); });
  show();
  needPoints().then(() => { if (!gone && norm(input.value)) show(); });
  if (!first) setTimeout(() => { if (!gone) input.focus({ preventScroll: true }); }, 0);
  return () => { gone = true; page.removeEventListener("click", onClick); };
}
