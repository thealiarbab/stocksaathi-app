// New look: one guide as a booklet: its cover, the key points, then part by
// part. The text is the server's own page (parse.js). A tap on a paragraph
// keeps, asks or copies it; a dotted word opens its meaning.
import { icon } from "../../components/icons.js";
import { openSheet } from "../../components/pickSheet.js";
import { toast } from "../../components/toast.js";
import { GUIDE_WORDS } from "../../data/guideWords.js";
import { getHoldingsValue, getPortfolioValue, getRealPricePaise, getState } from "../../state.js";
import { formatPct } from "../../money.js";
import { go } from "../../navigation.js";
import { guideArt } from "./art.js";
import { allBars, asTable, figure, pickCol, readDay } from "./figures.js";
import { aria, askSheet, attr, bar, big, booklet, dress, esc, findLink, goBack, halves, item, nowOf, pb, plural, sec, short, steps, takeJump } from "./parts.js";
import { doneIn, get, hrefOf, inTopic, isKept, isRead, keep, mark, own, place, said, save, SIZES, slugOf, topicName } from "./store.js";

const calm = () => matchMedia("(prefers-reduced-motion: reduce)").matches;
const day = (d) => (d ? new Date(d + "T00:00:00Z").toLocaleDateString("en-IN", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "");
const bare = (s) => s.replace(/^\d+\. /, "");

/** The words the site explains, underlined where they first stand in a part. Never two in paragraphs that touch, so each keeps its room for a finger. */
const WORDS = GUIDE_WORDS.map(([name, how, from, say]) => ({ name, from, say, re: new RegExp(`(^|[^A-Za-z0-9*-])(${how})(?![A-Za-z0-9-])`) }));
function wordMarker(slug) {
  const main = WORDS.find((w) => w.from === slug), done = new Set(main ? [main.name] : []);
  let last = -9;
  return (html, i) => {
    if (i - last < 2) return html;
    for (const w of WORDS) {
      if (done.has(w.name)) continue;
      const m = w.re.exec(html);
      if (!m || /<[^>]*$/.test(html.slice(0, m.index + 1))) continue;
      done.add(w.name); last = i;
      const at = m.index + m[1].length;
      return `${html.slice(0, at)}<button type="button" class="n-word" data-gd="word" data-w="${attr(w.name)}">${m[2]}</button>${html.slice(at + m[2].length)}`;
    }
    return html;
  };
}

// Where a link of the text leads, by name. A finger needs more room than a word in a sentence, so links stand under their part.
const REPLAYS = { COVID_2020: "COVID crash replay", GFC_2008: "2008 crash replay", DEMO_2016: "Demonetisation replay" };
function linkName(h) {
  if (h.startsWith("/learn")) return get(slugOf(h))?.title || "";
  if (h.startsWith("/crash-replay")) return REPLAYS[h.split("/")[2]] || "Crash replays";
  const sym = /^\/stocks\/([A-Z0-9&-]+)/.exec(h);
  return sym ? `${sym[1]} share` : "";
}
function block(b, skip) {
  if (b.k === "h3") return `<h3>${esc(b.text)}</h3>`;
  if (b.k === "try") return `<p class="l-tryp">${b.html}</p>`;
  if (b.k === "ul") return `<ul>${b.list.map((x) => `<li>${x}</li>`).join("")}</ul>`;
  if (b.k === "dl") return `<dl>${b.list.map(([t, d]) => `<dt>${esc(t)}</dt><dd>${esc(d)}</dd>`).join("")}</dl>`;
  const list = b.list.filter((h) => !skip.has(h) && linkName(h)).slice(0, 3);
  for (const h of list) skip.add(h);
  return list.length ? `<div class="l-see">${list.map((h) => `<a href="${attr(h)}" data-track="guide_link">${icon(h.startsWith("/crash") ? "replay" : h.startsWith("/stocks") ? "markets" : "book", { size: 18 })}<span>${esc(linkName(h))}</span></a>`).join("")}</div>` : "";
}

/** A crash guide leads to its replay, right under the key points. */
function tryIt(g) {
  if (!g.replay.startsWith("/crash-replay")) return "";
  const id = g.replay.split("/")[2] || "";
  return `<a class="l-try l-card" href="${attr(g.replay)}" data-track="guide_replay"><span class="l-row-t"><b>${id ? "Replay this crash" : "Replay a real market crash"}</b><span class="l-sub">Day by day with ₹1,00,000.00 of virtual money</span></span><span data-line="${attr(id || "COVID_2020")}"></span>${icon("next", { size: 20 })}</a>`;
}
/** The Nifty's own line of that replay; the prices come with the replay's file. */
export async function crashLine(box) {
  const { CRASH_BY_ID } = await import("../../data/crashes.js"), f = CRASH_BY_ID[box.dataset.line]?.frames;
  if (!f) return;
  const w = 92, h = 44, p = f.map((x) => x.nifty), end = f[f.length - 1].day, lo = Math.min(...p), hi = Math.max(...p);
  const x = (i) => (3 + (f[i].day / end) * (w - 6)).toFixed(1), y = (v) => (5 + ((hi - v) / (hi - lo)) * (h - 10)).toFixed(1), at = p.indexOf(lo);
  box.innerHTML = `<svg class="l-ln" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}" aria-hidden="true"><path class="l-ln-b" d="M3 ${y(p[0])}H${w - 3}"/><path class="l-ln-p" pathLength="1" d="${p.map((v, i) => `${i ? "L" : "M"}${x(i)} ${y(v)}`).join("")}"/><circle class="l-ln-d" cx="${x(at)}" cy="${y(lo)}" r="3"/></svg>`;
}

/** One card where the guide is about something he can see in his own account. Nothing bought, or no price yet: no card. */
function mine(slug) {
  if (!["concentration-risk", "disposition-effect"].includes(slug)) return "";
  const s = getState(), list = Object.entries(s.holdings || {}).filter(([, h]) => h.qty > 0).map(([symbol, h]) => ({ symbol, px: getRealPricePaise(symbol), qty: h.qty, avg: h.avgCostPaise }));
  if (!s.isAuthed || !list.length || list.some((x) => !Number.isFinite(x.px) || x.px <= 0)) return "";
  const card = (ic, title, line, more, href) => `<a class="n-mine" href="${href}" data-track="guide_mine"><span class="l-badge">${icon(ic, { size: 20 })}</span><span class="n-item-t"><b>${title}</b><span class="n-line">${line}</span>${more}</span>${icon("next", { size: 20 })}</a>`;
  if (slug === "disposition-effect") {
    const up = list.filter((x) => x.px > x.avg).length;
    return card("scale", "Your holdings now", `${up} above what you paid, ${list.length - up} not`, steps(up, list.length), "/portfolio");
  }
  const top = list.sort((a, b) => b.px * b.qty - a.px * a.qty)[0], total = getPortfolioValue(s);
  if (!(total > 0) || !(getHoldingsValue(s) > 0)) return "";
  const share = (top.px * top.qty) / total;
  return card("pie", "Your largest holding", `<span data-name="${attr(top.symbol)}">${esc(top.symbol)}</span>, ${formatPct(share).replace("+", "")} of everything you have`,
    `<span class="n-meter" aria-hidden="true"><i data-fx="width:${Math.min(100, share * 100).toFixed(1)}%"></i></span>`, `/stocks/${encodeURIComponent(top.symbol)}`);
}
async function realName(el) {
  const [u, l] = await Promise.all([import("../../data/universe.js"), import("../../data/universeLoader.js")]);
  await l.ensureUniverseLoaded();
  const name = u.getInstrument(el.dataset.name)?.name;
  if (name && el.isConnected) el.textContent = name.replace(/[\s,]+(Limited|Ltd\.?)$/i, "");
}

function article(m, g) {
  const mark2 = wordMarker(m.slug), parts = [], [a, b] = halves(g.h1), topic = inTopic(m.cat);
  const skip = new Set([hrefOf(m.slug), g.replay, ...g.related.map(hrefOf)]);
  g.body.forEach((x, i) => {
    if (x.k === "h") return void parts.push({ name: x.text, html: "" });
    if (!parts.length) parts.push({ name: "", html: "" });
    parts[parts.length - 1].html += x.k === "p" ? `<p class="n-p${isKept(m.slug, x.text) ? " n-held" : ""}" data-p="${i}">${mark2(x.html, i)}</p>` : x.k === "t" ? figure(x, i) : block(x, skip);
  });
  const n = parts.filter((p) => p.name).length + (g.faq.length ? 1 : 0), at = topic.indexOf(m);
  const next = topic.slice(at + 1).concat(topic).find((x) => x !== m && !isRead(x)) || topic[(at + 1) % topic.length];
  const related = [...new Set(g.related.map(get).filter((x) => x && x !== m))].slice(0, 6);
  let k = 0;
  const over = () => `<span class="n-over">Part ${k} of ${n}</span>`;
  return `<article class="n-art1 n-t${m.cat} n-s${own().size}${own().words ? "" : " n-nowords"}"${g.lang ? ` lang="${attr(g.lang)}"` : ""}>
    <header class="n-pad"><div class="n-hero n-title"><a class="n-eye" href="/learn?topic=${m.cat}" data-track="guide_topic">${esc(topicName(m.cat))}</a>${big(a, "h1")}${b ? `<span class="n-b">${esc(b)}</span>` : ""}<span class="n-pic">${guideArt(m.slug)}</span></div>
      <p class="n-by"><b>${m.min} min</b>${g.date ? `<span>Updated ${day(g.date)}</span>` : ""}<span>By <a href="/about" rel="author">Ali Arbab</a>, founder of StockSaathi</span></p></header>
    <div class="n-text n-pad"><p class="n-lede">${esc(g.lede)}</p>
      ${g.take.length ? `<section class="n-take" aria-label="Key points"><h2>Key points</h2><ol>${g.take.map((x) => `<li><span>${x}</span></li>`).join("")}</ol></section>` : ""}
      ${tryIt(g)}${mine(m.slug)}
      ${parts.map((p) => (p.name ? `<section class="n-part" data-part="${++k}" data-name="${attr(p.name)}">${over()}<h2>${esc(bare(p.name))}</h2>${p.html}</section>` : p.html)).join("")}
      ${g.faq.length ? `<section class="n-part" data-part="${++k}" data-name="Questions people ask">${over()}<h2>Questions people ask</h2><p class="n-hint">Answer in your head first, then open it.</p>${g.faq.map((x, i) => `<div class="n-q"${x.lang ? ` lang="${attr(x.lang)}"` : ""}><button type="button" data-gd="fold" aria-expanded="false"><span>${esc(x.q)}</span>${icon("unfold", { size: 20 })}</button><div class="n-qa" hidden><p>${x.a}</p><div class="n-two">${pb("line", "Not yet", "said", `data-k="${m.slug}:${i}" data-s="no" aria-pressed="false"`)}${pb("line", "Knew it", "said", `data-k="${m.slug}:${i}" data-s="yes" aria-pressed="false"`)}</div></div></div>`).join("")}</section>` : ""}
      <div class="n-cta" data-cta>${g.cta ? `<a class="u-pb buy" href="${attr(g.cta.href)}" data-track="guide_cta">${esc(g.cta.label)}</a>` : ""}</div></div>
    ${next && next !== m ? `<div class="n-pad"><a class="n-hero n-nextup n-t${next.cat}" href="${hrefOf(next.slug)}" aria-label="Next guide: ${aria(next)}" data-track="guide_next"><span class="n-eye">Next in ${esc(topicName(next.cat))}</span>${big(halves(next.title)[0], "b")}<span class="n-pic">${guideArt(next.slug)}</span><span class="n-foot"><b>${nowOf(next)}</b><i class="n-play">${icon("next", { size: 24 })}</i></span></a></div>` : ""}
    ${related.length ? sec("Close to this one", `<div class="n-shelf" role="group" aria-label="Related guides">${related.map(booklet).join("")}</div>`) : ""}
    <div class="n-group"><a class="n-row" href="/learn?topic=${m.cat}">${icon("book", { size: 22 })}<span>${esc(topicName(m.cat))}</span><b class="u-num">${doneIn(topic)} of ${topic.length} read</b>${icon("next", { size: 20 })}</a>${g.sources.length ? `<button type="button" class="n-row" data-gd="sources">${icon("info", { size: 22 })}<span>Sources</span><b class="u-num">${g.sources.length}</b>${icon("next", { size: 20 })}</button>` : ""}</div>
    <p class="n-end n-pad">StockSaathi is an educational simulator with virtual money. Nothing here is investment advice.</p></article>`;
}

const tool = (gd, ic, label, id = "") => `<button type="button" class="n-tool" data-gd="${gd}">${icon(ic, { size: 20 })}<span ${id}>${label}</span></button>`;
export const waitGuide = () => `<div class="gd"><div class="n-pad n-wait" role="status" aria-label="Loading"><i class="skeleton n-w1"></i><i class="skeleton n-w2"></i><i class="skeleton n-w3"></i><i class="skeleton n-w3"></i><i class="skeleton n-w2"></i></div></div>`;
export const guideBar = (m) => bar(m ? esc(halves(m.title)[0]) : "Guide", `${findLink}${m ? `<button type="button" class="u-tap n-aa" data-gd="size" aria-label="Text size and words"><span aria-hidden="true">A<small>A</small></span></button>` : ""}`, !!m);

/** Draws the guide into page and wires it. Returns what to do when the page goes. */
export function mountGuide(page, m, g) {
  const n = g.body.filter((b) => b.k === "h").length + (g.faq.length ? 1 : 0);
  page.innerHTML = `<div class="gd gd-read n-t${m.cat}"><div class="gd-top">${guideBar(m)}<div class="n-prog" aria-hidden="true">${"<i><i></i></i>".repeat(n)}</div></div>
    <div class="n-in">${article(m, g)}</div>
    <div class="gd-foot"><div class="n-bar1" data-reading><button type="button" class="n-where" data-gd="parts" data-track="guide_parts">${icon("sort", { size: 22 })}<span><small data-no>${plural(n, "part")}</small><b data-title>In this guide</b></span></button><button type="button" class="u-pb ask" data-gd="askpart" aria-label="Ask Saathi about this part">${icon("saathi", { size: 20 })}Ask</button></div>
      <div class="n-bar1" data-picked hidden>${tool("keep", "save", "Keep", "data-keepword")}${tool("askp", "saathi", "Ask")}${tool("copy", "card", "Copy")}<button type="button" class="u-tap" data-gd="unpick" aria-label="Done with this paragraph">${icon("close")}</button></div></div></div>`;
  dress(page);
  const $ = (s) => page.querySelector(s), secs = [...page.querySelectorAll(".n-part")], bits = [...page.querySelectorAll(".n-prog > i > i")], cta = $("[data-cta]"), root = document.documentElement;
  const head = () => $(".gd-top").offsetHeight + 8, topOf = (el) => el.getBoundingClientRect().top + window.scrollY;
  const jump = (el, soft) => window.scrollTo({ top: Math.max(0, topOf(el) - head()), behavior: soft && !calm() ? "smooth" : "instant" });
  const was = place(m), done = isRead(m), line = takeJump(m.slug);
  let now = -1, picked = null, moved = false, queued = false, gone = false;
  mark(m.slug, null);
  save();

  const read = () => {
    queued = false;
    if (gone || !page.isConnected) return;
    const y = window.scrollY, h = window.innerHeight, end = Math.max(1, topOf(cta) - h + 60), at = y + h * 0.45, far = Math.max(0, Math.min(1, y / end));
    let part = 0;
    secs.forEach((s, i) => {
      const a = topOf(s), z = i + 1 < secs.length ? topOf(secs[i + 1]) : topOf(cta), p = far >= 1 ? 1 : Math.max(0, Math.min(1, (at - a) / (z - a)));
      bits[i].style.transform = `scaleX(${p.toFixed(3)})`;
      bits[i].parentNode.classList.toggle("on", p >= 1);
      if (at >= a) part = i + 1;
    });
    root.classList.toggle("u2-scrolled", y > 150);
    if (moved) mark(m.slug, far);
    if (part !== now) {
      now = part;
      $("[data-no]").textContent = part ? `Part ${part} of ${secs.length}` : plural(secs.length, "part");
      $("[data-title]").textContent = part ? bare(secs[part - 1].dataset.name) : "In this guide";
      if (moved) save();
    }
  };
  const onScroll = () => { moved = moved || window.scrollY > 8; if (!queued) { queued = true; requestAnimationFrame(read); } };

  const pick = (p) => {
    picked?.classList.remove("n-picked");
    picked = p && p !== picked ? p : null;
    picked?.classList.add("n-picked");
    $("[data-reading]").hidden = !!picked;
    $("[data-picked]").hidden = !picked;
    if (picked) $("[data-keepword]").textContent = picked.classList.contains("n-held") ? "Kept" : "Keep";
  };
  const textOf = (p) => g.body[p.dataset.p].text;

  const acts = {
    back: () => goBack(go),
    sources: () => void openSheet({ title: "Sources", className: "gd-sheet", html: `<ol class="gd n-srcs">${g.sources.map((s) => `<li>${s.href ? `<a href="${attr(s.href)}" rel="noopener" target="_blank">${esc(s.name)}</a>` : esc(s.name)}${s.read ? `<small>Read on ${esc(s.read)}</small>` : ""}</li>`).join("")}</ol>` }),
    parts: () => void openSheet({
      title: "In this guide", className: "gd-sheet gd-flush",
      html: `<ol class="gd n-jump n-t${m.cat}"><li><button type="button" data-to="-1"><i>${icon("back", { size: 16 })}</i><span>Start of the guide</span></button></li>${secs.map((x, i) => { const full = bits[i].parentNode.classList.contains("on"); return `<li><button type="button" data-to="${i}"${i + 1 === now ? ' aria-current="true"' : ""}><i class="u-num${full ? " n-full" : ""}">${full ? icon("check", { size: 16 }) : i + 1}</i><span>${esc(bare(x.dataset.name))}</span>${i + 1 === now ? "<small>Here</small>" : ""}</button></li>`; }).join("")}</ol>`,
      onMount(card, close) {
        card.querySelector("[aria-current]")?.scrollIntoView({ block: "nearest" });
        card.addEventListener("click", (e) => { const b = e.target.closest("[data-to]"); if (b) { close(null); if (b.dataset.to === "-1") window.scrollTo({ top: 0, behavior: calm() ? "instant" : "smooth" }); else jump(secs[b.dataset.to], true); } });
      },
    }),
    size: () => void openSheet({
      title: "Reading", className: "gd-sheet",
      html: `<div class="gd n-size"><p class="n-sample n-s${own().size}">${esc(short(g.lede, 120))}</p><div class="n-sizes" role="group" aria-label="Text size">${Array.from({ length: SIZES }, (_, i) => `<button type="button" data-i="${i}" aria-pressed="${i === own().size}" aria-label="Size ${i + 1} of ${SIZES}"><span class="n-s${i}">A</span></button>`).join("")}</div>
        <label class="n-setrow"><span><b>Explain words</b><small>Underlined words open their meaning</small></span><span class="switch"><input type="checkbox" role="switch"${own().words ? " checked" : ""}><span class="slider"></span></span></label></div>`,
      onMount(card) {
        const art = $(".n-art1");
        card.querySelector("input").addEventListener("change", (e) => { own().words = e.target.checked; save(); art.classList.toggle("n-nowords", !e.target.checked); });
        card.querySelector(".n-sizes").addEventListener("click", (e) => {
          const b = e.target.closest("button");
          if (!b) return;
          own().size = Number(b.dataset.i); save();
          for (const x of b.parentNode.children) x.setAttribute("aria-pressed", x === b);
          // The line he is reading stays where it is while the text grows around it.
          const near = [...art.querySelectorAll(".n-p, h2")].find((x) => x.getBoundingClientRect().bottom > head()), y = near?.getBoundingClientRect().top;
          for (const x of [art, card.querySelector(".n-sample")]) { x.classList.remove("n-s0", "n-s1", "n-s2", "n-s3", "n-s4", "n-s5"); x.classList.add(`n-s${own().size}`); }
          if (near) window.scrollBy({ top: near.getBoundingClientRect().top - y, behavior: "instant" });
        });
      },
    }),
    word(b) {
      const w = WORDS.find((x) => x.name === b.dataset.w), from = get(w.from);
      openSheet({
        title: w.name, className: "gd-sheet",
        html: `<div class="gd n-mean"><p>${esc(w.say)}</p>${from && from !== m ? `<ol class="n-items">${item(from, { line: "" })}</ol>` : ""}<button type="button" class="u-pb plain n-wide" data-ok>Got it</button></div>`,
        onMount(card, close) { card.addEventListener("click", (e) => { if (e.target.closest("a, [data-ok]")) close(null); }); },
      });
    },
    askpart: () => askSheet(m, now > 0 ? bare(secs[now - 1].dataset.name) : m.title, true),
    askp: () => askSheet(m, textOf(picked), false),
    keep() {
      const p = picked, on = keep(m.slug, textOf(p));
      p.classList.toggle("n-held", on);
      pick(null);
      toast({ message: on ? "Kept. You find it on the topic's page and in the guide search." : "Taken out of your kept lines." });
    },
    copy() {
      const t = textOf(picked);
      pick(null);
      (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => toast({ message: "Copied" }), () => toast({ message: "This browser did not allow copying." }));
    },
    unpick: () => pick(null),
    fold(b) { const open = b.getAttribute("aria-expanded") !== "true"; b.setAttribute("aria-expanded", open); b.nextElementSibling.hidden = !open; },
    said(b) { said(b.dataset.k, b.dataset.s); for (const x of b.parentNode.children) { x.classList.toggle("n-chosen", x === b); x.setAttribute("aria-pressed", x === b); } },
    astable: asTable,
    col: (b) => pickCol(b, g.body),
    allbars: (b) => allBars(b, g.body),
  };
  const onClick = (e) => {
    const b = e.target.closest("[data-gd]");
    if (b) return void acts[b.dataset.gd]?.(b);
    if (e.target.closest("a, button") || !e.target.closest(".n-art1") || String(getSelection() || "")) return;
    const p = e.target.closest(".n-p");
    if (p || picked) pick(p);
  };
  const onKey = (e) => { if (e.key === "Escape" && picked && !document.querySelector(".term-pop-overlay")) pick(null); };
  const onPoint = (e) => readDay(e, g.body);
  page.addEventListener("click", onClick);
  page.addEventListener("pointermove", onPoint);
  page.addEventListener("pointerdown", onPoint);
  document.addEventListener("keydown", onKey);
  window.addEventListener("scroll", onScroll, { passive: true });
  window.addEventListener("resize", onScroll);
  for (const x of page.querySelectorAll("[data-line]")) crashLine(x).catch(() => {});
  for (const x of page.querySelectorAll("[data-name]:not(.n-part)")) realName(x).catch(() => {});

  // The router moves every new page to its top first, so the old place is taken up after that.
  setTimeout(() => {
    if (gone) return;
    const p = line && [...page.querySelectorAll(".n-p")].find((x) => textOf(x) === line);
    if (p) { window.scrollTo({ top: Math.max(0, topOf(p) - head() - 60), behavior: "instant" }); p.classList.add("n-found"); }
    else if (!done && was > 0.04 && was < 0.92) {
      window.scrollTo({ top: was * Math.max(1, topOf(cta) - window.innerHeight + 60), behavior: "instant" });
      toast({ message: "Back where you stopped" });
    }
    read();
  }, 60);

  return () => {
    gone = true;
    save();
    root.classList.remove("u2-scrolled");
    page.removeEventListener("click", onClick);
    page.removeEventListener("pointermove", onPoint);
    page.removeEventListener("pointerdown", onPoint);
    document.removeEventListener("keydown", onKey);
    window.removeEventListener("scroll", onScroll);
    window.removeEventListener("resize", onScroll);
  };
}
