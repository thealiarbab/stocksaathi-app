// New look: the guides (/learn, /learn/<guide>, /learn-stock-market). The
// router comes here instead of staticPage.js only under <html data-ui="2">.
// Topic pages, the search and the full list are /learn with something after the "?".
import { go } from "../../navigation.js";
import { staticHtml, staticHtmlNow, takeReading } from "../staticPage.js";
import { goBack, note, pb } from "./parts.js";
import { guideBar, mountGuide, waitGuide } from "./guide.js";
import { parseGuide } from "./parse.js";
import { mountAll, mountRoad } from "./road.js";
import { mountSearch } from "./search.js";
import { get, hrefOf, slugOf, topicName } from "./store.js";
import { mountTopic } from "./topic.js";

const texts = new Map();
/** A guide's text by its address word, from the page the server has for it. */
async function text(slug) {
  if (!texts.has(slug)) {
    const g = parseGuide(await staticHtml(hrefOf(slug)));
    if (!g) throw new Error("no_guide");
    texts.set(slug, g);
  }
  return texts.get(slug);
}
function textNow(slug) {
  const html = texts.has(slug) ? null : staticHtmlNow(hrefOf(slug)), g = html && parseGuide(html);
  if (g) texts.set(slug, g);
  return texts.get(slug) || null;
}

export function renderLearn(main) {
  const path = location.pathname.replace(/\/+$/, ""), q = new URLSearchParams(location.search), root = document.documentElement;
  const topic = path === "/learn" && /^[0-5]$/.test(q.get("topic") || "") ? Number(q.get("topic")) : -1;
  const every = path === "/learn" && q.get("topic") === "all", find = path === "/learn" && topic < 0 && !every && q.has("find");
  let off = null, gone = false;
  main.innerHTML = `<div class="gd-page"></div>`;
  const page = main.firstElementChild;
  window.addEventListener("ss:navigate", () => {
    gone = true;
    off?.();
    if (!/^\/learn/.test(location.pathname)) root.removeAttribute("data-u2page");
  }, { once: true });

  root.setAttribute("data-u2page", "guide");
  if (topic >= 0) { document.title = `${topicName(topic)} | StockSaathi`; off = mountTopic(page, topic, text); return; }
  if (every) { document.title = "All guides | StockSaathi"; off = mountAll(page); return; }
  if (find) { document.title = "Search the guides | StockSaathi"; off = mountSearch(page, q.get("find") || "", text); return; }
  if (path === "/learn") { document.title = "Stock Market Guides for Beginners in India | StockSaathi"; off = mountRoad(page, text); return; }

  const slug = slugOf(path), m = get(slug), now = m && textNow(slug), from = takeReading(path);
  const draw = (g) => { document.title = document.title.startsWith("StockSaathi") ? `${m.title} | StockSaathi` : document.title; off = mountGuide(page, m, g, from); };
  if (now) return void draw(now);
  const shell = (inner) => { page.innerHTML = `<div class="gd gd-read"><div class="gd-top">${guideBar(null)}</div>${inner}</div>`; };
  page.addEventListener("click", (e) => { if (off) return; const b = e.target.closest("[data-gd]")?.dataset.gd; if (b === "back") goBack(go); else if (b === "again") load(); else if (b === "all") go("/learn"); });
  const load = () => {
    shell(waitGuide());
    text(slug).then((g) => { if (!gone) draw(g); }).catch(() => {
      if (gone) return;
      const none = navigator.onLine === false;
      shell(note("alert", none ? "No internet" : "This guide did not open", none ? "Check your connection and try again." : "Try again in a moment.", pb("line", "Try again", "again")));
    });
  };
  if (m) load();
  else shell(note("book", "This guide is not here", "It may have a new name.", pb("line", "See all guides", "all")));
}
