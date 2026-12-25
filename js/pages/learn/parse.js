// New look: a guide's page as the server sends it (partials/learn, built by
// scripts/prerender.py), taken apart into pieces the booklet can draw. The
// text stands in one place only, the page itself; nothing is rewritten here.
import { escapeHtml as esc } from "../stock/html.js";

const tidy = (s) => String(s || "").replace(/\s+/g, " ").trim();
const words = (el) => tidy(el?.textContent);
const cta = (el) => words(el).replace(/\s*→$/, "");

/** An element's text as safe markup: only bold stays. Links are gathered per part instead. */
function rich(node) {
  let out = "";
  for (const n of node.childNodes) {
    if (n.nodeType === 3) out += esc(n.data);
    else if (n.nodeType === 1) { const t = rich(n); out += /^(STRONG|EM|B)$/.test(n.tagName) && t.trim() ? `<b>${t}</b>` : t; }
  }
  return node.nodeType === 1 && /^(P|LI|DD)$/.test(node.tagName) ? tidy(out) : out;
}

// Headings whose content the booklet shows in its own way (questions, button, sources, related).
const OWN = new Set(["Frequently asked questions", "Sources", "Related guides", "Read next", "Try it on StockSaathi"]);
const inside = (el) => [...el.querySelectorAll("a[href^='/']")].map((a) => a.getAttribute("href").split("#")[0])
  .filter((h) => /^\/(learn\/|learn-stock-market|crash-replay|stocks\/)/.test(h));

/** main's HTML -> { h1, lede, date, take, body, faq, cta, replay, sources, related, lang } or null. */
export function parseGuide(html) {
  const doc = new DOMParser().parseFromString(html, "text/html");
  const art = doc.querySelector("article[data-static-page]");
  if (!art) return null;
  const g = { h1: words(art.querySelector("h1")), lede: words(art.querySelector(".lede")), date: art.querySelector("time")?.getAttribute("datetime") || "", take: [], body: [], faq: [], cta: null, replay: "", sources: [], related: [], lang: art.getAttribute("lang") || "" };
  let see = [];
  const flush = () => { if (see.length && g.body.length) g.body.push({ k: "see", list: [...new Set(see)] }); see = []; };
  const walk = (el) => {
    for (const n of el.children) {
      const tag = n.tagName, c = n.classList;
      if (tag === "NAV" || tag === "H1" || c.contains("lede") || c.contains("byline") || (tag === "P" && c.contains("muted"))) continue;
      if (c.contains("cta-line")) { const a = n.querySelector("a"); if (a) g.cta = { href: a.getAttribute("href"), label: cta(a) }; continue; }
      if (c.contains("learn-try")) { g.replay = n.getAttribute("href") || ""; continue; }
      if (c.contains("sources")) {
        g.sources = [...n.querySelectorAll("li")].map((li) => ({ href: li.querySelector("a")?.getAttribute("href") || "", name: words(li.querySelector("a") || li), read: (/\(accessed ([^)]+)\)/.exec(li.textContent) || [])[1] || "" }));
        continue;
      }
      if (c.contains("link-list")) { g.related = [...n.querySelectorAll("a")].map((a) => a.getAttribute("href").replace(/\/+$/, "").split("/").pop()); continue; }
      if (c.contains("key-takeaways")) { g.take = [...n.querySelectorAll("li")].filter(words).map(rich); continue; }
      if (c.contains("faq-item")) {
        const q = n.querySelector("h3");
        g.faq.push({ q: words(q), a: [...n.querySelectorAll("p")].map(rich).join(" "), lang: n.getAttribute("lang") || "" });
        continue;
      }
      if (tag === "H2") { flush(); if (!OWN.has(words(n))) g.body.push({ k: "h", text: words(n) }); continue; }
      if (tag === "H3") { g.body.push({ k: "h3", text: words(n) }); continue; }
      if (tag === "P") { if (words(n)) { g.body.push({ k: c.contains("try-line") ? "try" : "p", html: rich(n), text: words(n) }); see.push(...inside(n)); } continue; }
      if (tag === "UL" || tag === "OL") { g.body.push({ k: "ul", list: [...n.children].map(rich) }); see.push(...inside(n)); continue; }
      if (tag === "DL") {
        const dd = [...n.querySelectorAll("dd")];
        g.body.push({ k: "dl", list: [...n.querySelectorAll("dt")].map((t, i) => [words(t), words(dd[i])]) });
        continue;
      }
      if (tag === "FIGURE") {
        const rows = [...n.querySelectorAll("tr")].map((r) => [...r.children].map(words));
        if (rows.length > 1) g.body.push({ k: "t", head: rows[0], rows: rows.slice(1), note: words(n.querySelector("figcaption")) });
        continue;
      }
      walk(n);
    }
  };
  walk(art);
  flush();
  return g.h1 && g.body.length ? g : null;
}
