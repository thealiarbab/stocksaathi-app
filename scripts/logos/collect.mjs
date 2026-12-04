// Step 2 of the logo build: open each company's own website and save the
// logo files it offers (touch icon, favicons, manifest icons, the logo
// picture in the page header). Nothing is chosen here: make.py looks at the
// files and picks one.
//
// usage: node scripts/logos/collect.mjs <repo_root> <work_dir> [--only=KEY,KEY] [--retry]
//   reads  <work_dir>/sites_bse.json   { "<bse code>": "<address>" }
//          <work_dir>/sites_extra.json { "<SYMBOL>": "<address>" }   (optional)
//   writes <work_dir>/raw/<key>/meta.json and the files beside it
//          <work_dir>/targets.json     every company, its key and its address
// Safe to stop and run again. --retry asks again where the site did not open.
//
// What is saved is untrusted: only make.py reads it, with PIL, and re-encodes.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const ROOT = path.resolve(process.argv[2]);
const WORK = path.resolve(process.argv[3]);
const ONLY = (process.argv.find((a) => a.startsWith("--only=")) || "").slice(7).split(",").filter(Boolean);
const RETRY = process.argv.includes("--retry");
const RAW = path.join(WORK, "raw");
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const MAX_BYTES = 2_500_000;
const WORKERS = 20;
const RULES = 3;        // raise when the rules for choosing candidates change: every page is read again

// One file per issuer: the first 7 characters of the ISIN name the company
// and stay the same through a split or a face-value change.
export const issuerKey = (isin) => (isin.startsWith("IN9") ? "INE" + isin.slice(3, 7) : isin.slice(0, 7));

function targets() {
  const uni = JSON.parse(fs.readFileSync(path.join(ROOT, "js/data/universeFull.json"), "utf8"));
  const bse = JSON.parse(fs.readFileSync(path.join(WORK, "sites_bse.json"), "utf8"));
  const extraPath = path.join(WORK, "sites_extra.json");
  const extra = fs.existsSync(extraPath) ? JSON.parse(fs.readFileSync(extraPath, "utf8")) : {};
  // A company's current address, when known, comes before the one in BSE's file (sites_sa.py).
  const firstPath = path.join(WORK, "sites_first.json");
  const first = fs.existsSync(firstPath) ? JSON.parse(fs.readFileSync(firstPath, "utf8")) : {};
  const by = new Map();
  for (const r of uni) {
    if (r.kind === "ETF" || !r.isin || r.listed === false) continue;
    const key = issuerKey(r.isin);
    const t = by.get(key) || { key, symbol: r.symbol, name: r.name, mc: -1, sites: [], symbols: [] };
    t.symbols.push(r.symbol);
    if ((r.mc || 0) > t.mc) { t.mc = r.mc || 0; t.symbol = r.symbol; t.name = r.name; }
    for (const raw of [first[r.symbol], r.bseScripCd && bse[String(r.bseScripCd)], extra[r.symbol]]) {
      for (const s of cleanSites(raw)) if (!t.sites.includes(s)) t.sites.push(s);
    }
    by.set(key, t);
  }
  // Fund houses: one logo each, shown on every fund and ETF of that house.
  const houses = JSON.parse(fs.readFileSync(path.join(ROOT, "scripts/logos/fund_houses.json"), "utf8"))
    .map((h) => ({ key: h.key, symbol: h.key.slice(4), name: h.amc, mc: 0, sites: cleanSites(h.site), symbols: [], house: true }));
  return [...by.values()].sort((a, b) => b.mc - a.mc).concat(houses);
}

function cleanSites(raw) {
  if (!raw || raw.startsWith("!")) return [];
  return raw.split(/[\s,;|]+/).map((s) => s.trim().replace(/^https?:\/\//i, "").replace(/\/+$/, "").replace(/^[.:/]+/, ""))
    .filter((s) => /^[a-z0-9-]+(\.[a-z0-9-]+)+(\/[^\s]*)?$/i.test(s) && !s.includes("@") && !/^(n\.?a\.?|nil|none)$/i.test(s))
    .map((s) => s.toLowerCase().startsWith("www.") || s.split("/")[0].split(".").length > 2 ? s : s);
}

async function get(url, ms = 15000, accept = "text/html,application/xhtml+xml,*/*;q=0.8", referer = "") {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), ms);
  try {
    // A site's own pictures are asked for the way its page asks: with the page as the referer. Some sites refuse them otherwise.
    const headers = { "User-Agent": UA, Accept: accept, "Accept-Language": "en-IN,en;q=0.9" };
    if (referer) headers.Referer = referer;
    const res = await fetch(url, { headers, redirect: "follow", signal: ctl.signal });
    const len = Number(res.headers.get("content-length") || 0);
    if (len > MAX_BYTES) return { ok: false, status: 413, url: res.url };
    const buf = Buffer.from(await res.arrayBuffer());
    return { ok: res.ok && buf.length <= MAX_BYTES, status: res.status, url: res.url, type: res.headers.get("content-type") || "", buf };
  } catch (e) {
    return { ok: false, status: 0, err: String(e.cause?.code || e.name || e).slice(0, 40) };
  } finally { clearTimeout(timer); }
}

function attrs(tag) {
  const o = {};
  for (const m of tag.matchAll(/([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*("([^"]*)"|'([^']*)'|([^\s"'>]+))/g)) o[m[1].toLowerCase()] = (m[3] ?? m[4] ?? m[5] ?? "").replace(/&amp;/g, "&");
  return o;
}

const BLOCK = /trust-?seal|indiamart|award|certif|iso[-_ ]?\d|badge|partner|client|brands|our-?brand|product|member|associat|sponsor|testimonial|customer|vendor|subsidiar|carousel|thumb|gallery|news|event|career|\bcsr\b|campaign|offer|promo|payment|visa|mastercard|rupay|\bupi\b|google|facebook|twitter|linkedin|instagram|youtube|whatsapp|telegram|flag|banner|slider|slide|arrow|menu|search|loader|loading|sprite|footer|\bbse\b|\bnse\b|sebi|scores|play-?store|app-?store|qr|captcha|pixel|track|avatar|placeholder|icon-|-icon|make-?in-?india|azadi|g20|swachh/i;
const GENERIC = new Set(["limited", "ltd", "india", "indian", "industries", "industry", "company", "corporation", "corp", "enterprises", "enterprise", "international", "the", "and", "services", "service", "technologies", "technology", "solutions", "holdings", "holding", "finance", "financial", "bank", "group", "global", "products", "private", "pvt", "infra", "infrastructure", "projects", "engineering", "chemicals", "pharma", "pharmaceuticals", "steel", "power", "energy", "capital", "investments", "trading", "exports", "textiles", "mills"]);

function nameTokens(name) {
  return name.toLowerCase().replace(/[^a-z0-9 ]+/g, " ").split(/\s+/).filter((w) => w.length >= 4 && !GENERIC.has(w)).slice(0, 2);
}

function spans(html, re) {
  const out = [];
  for (const m of html.matchAll(re)) out.push([m.index, m.index + m[0].length]);
  return out;
}

function candidates(html, base, name, symbol) {
  const abs = (u) => { try { return new URL(u, base).href; } catch { return ""; } };
  const baseTag = html.match(/<base\b[^>]*href\s*=\s*["']?([^"'\s>]+)/i);
  if (baseTag) { try { base = new URL(baseTag[1], base).href; } catch { /* keep */ } }
  const out = [];
  let manifest = "";
  for (const m of html.matchAll(/<link\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    const rel = (a.rel || "").toLowerCase();
    if (!a.href || a.href.startsWith("data:")) continue;
    const size = parseInt((a.sizes || "").split(/x/i)[0], 10) || 0;
    if (rel.includes("apple-touch-icon")) out.push({ kind: "apple", url: abs(a.href), declared: size || 180 });
    else if (rel.includes("mask-icon")) continue;
    else if (/\bicon\b/.test(rel)) out.push({ kind: /\.svg(\?|$)/i.test(a.href) || (a.type || "").includes("svg") ? "svgicon" : "icon", url: abs(a.href), declared: size });
    else if (rel === "manifest") manifest = abs(a.href);
  }
  for (const m of html.matchAll(/<meta\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    if ((a.name || "").toLowerCase() === "msapplication-tileimage" && a.content) out.push({ kind: "tile", url: abs(a.content), declared: 144 });
  }
  // The logo picture in the page. It must be called a logo (its file, alt
  // text, class or id) or sit inside something called one: a picture that
  // merely comes early in the page is a banner or a button far too often.
  // The site's own logo is nearly always the first such picture.
  const isLogo = (t) => /logo/i.test(t) && !/logout|log-out|catalogo/i.test(t);
  const tokens = nameTokens(name);
  if (symbol && symbol.length >= 3) tokens.push(symbol.toLowerCase().replace(/[^a-z0-9]/g, ""));
  const heads = [...spans(html, /<header\b[\s\S]*?<\/header>/gi), ...spans(html, /<nav\b[\s\S]*?<\/nav>/gi)];
  const imgs = [];
  let n = 0;
  for (const m of html.matchAll(/<img\b[^>]*>/gi)) {
    const a = attrs(m[0]);
    const src = a["data-src"] || a["data-lazy-src"] || a["data-original"] || a.src || "";
    if (!src) continue;
    const file = src.startsWith("data:") ? "" : src.split(/[?#]/)[0].split("/").slice(-2).join("/");
    const words = file + " " + (a.alt || "") + " " + (a.class || "") + " " + (a.id || "") + " " + (a.title || "");
    const before = html.slice(Math.max(0, m.index - 260), m.index);
    const named = isLogo(words);
    const inside = isLogo(before) || /navbar-brand|site-title|site-branding/i.test(before);
    if (!named && !inside) continue;
    const idx = n++;
    let score = 3 + (named && inside ? 1 : 0);
    if (tokens.some((t) => words.toLowerCase().replace(/[^a-z0-9]/g, "").includes(t))) score += 2;
    if (heads.some(([s, e]) => m.index >= s && m.index < e)) score += 2;
    score += idx === 0 ? 2 : idx === 1 ? 1 : 0;
    if (BLOCK.test(words)) score -= 6;
    if (/footer/i.test(before)) score -= 2;
    if (/white|light|inverse|reverse|negative/i.test(file)) score -= 0.5;   // drawn for a dark header
    if (/\.(gif)(\?|$)/i.test(src)) score -= 1;
    if (score >= 3) imgs.push({ score, idx, src });
  }
  imgs.sort((a, b) => b.score - a.score || a.idx - b.idx);
  for (const im of imgs.slice(0, 3)) out.push({ kind: "page", url: im.src.startsWith("data:") ? im.src : abs(im.src), declared: 0, score: im.score });
  return { list: out, manifest, base };
}

function sniff(buf) {
  if (buf.length < 12) return "";
  if (buf[0] === 0x89 && buf[1] === 0x50) return "png";
  if (buf[0] === 0xff && buf[1] === 0xd8) return "jpg";
  if (buf.slice(0, 3).toString() === "GIF") return "gif";
  if (buf.slice(0, 4).toString() === "RIFF" && buf.slice(8, 12).toString() === "WEBP") return "webp";
  if (buf[0] === 0 && buf[1] === 0 && buf[2] === 1 && buf[3] === 0) return "ico";
  if (buf[0] === 0x42 && buf[1] === 0x4d) return "bmp";
  if (buf.slice(4, 12).toString().includes("ftypavif")) return "avif";
  const head = buf.slice(0, 600).toString("utf8").toLowerCase();
  if (head.includes("<svg")) return "svg";
  return "";
}

async function one(t) {
  const dir = path.join(RAW, t.key);
  const metaPath = path.join(dir, "meta.json");
  const pagePath = path.join(dir, "page.html");
  let old = null;
  if (fs.existsSync(metaPath)) {
    old = JSON.parse(fs.readFileSync(metaPath, "utf8"));
    if (old.rules === RULES && !(RETRY && !old.up)) return old;
  }
  fs.mkdirSync(dir, { recursive: true });
  for (const f of fs.readdirSync(dir)) if (/^\d+\./.test(f)) fs.rmSync(path.join(dir, f));
  const meta = { key: t.key, symbol: t.symbol, name: t.name, sites: t.sites, up: false, files: [], rules: RULES };
  let page = null;
  // The page is kept, so a change of rules reads it again without asking the site.
  if (old && old.up && old.final && fs.existsSync(pagePath) && !RETRY) page = { url: old.final, buf: fs.readFileSync(pagePath), kept: true, site: old.site };
  if (page) meta.site = page.site;
  else outer: for (const site of t.sites) {
    const bare = site.replace(/^www\./, "");
    for (const url of ["https://" + site, "http://" + site, site.startsWith("www.") ? "https://" + bare : "https://www." + site]) {
      const r = await get(url);
      meta.status = r.status || r.err;
      if (r.ok && r.buf.length > 200) { page = r; meta.site = site; break outer; }
    }
  }
  if (page) {
    meta.up = true;
    meta.final = page.url;
    const html = page.buf.toString("utf8").slice(0, 900_000);
    if (!page.kept) fs.writeFileSync(pagePath, html);
    const { list, manifest, base } = candidates(html, page.url, t.name, t.symbol);
    if (manifest) {
      const m = await get(manifest, 10000, "application/json,*/*", page.url);
      if (m.ok) {
        try {
          const icons = (JSON.parse(m.buf.toString("utf8")).icons || []).map((i) => ({ url: new URL(i.src, m.url).href, declared: parseInt(String(i.sizes || "").split(/x/i)[0], 10) || 0, maskable: /maskable/.test(i.purpose || "") }))
            .filter((i) => i.declared <= 512 && !i.maskable).sort((a, b) => b.declared - a.declared);
          if (icons[0]) list.push({ kind: "manifest", url: icons[0].url, declared: icons[0].declared });
        } catch { /* not JSON */ }
      }
    }
    // Keep: the touch icon, the largest declared icon, an SVG icon, the manifest icon, the tile, two page logos, and the plain favicon last.
    const icons = list.filter((c) => c.kind === "icon").sort((a, b) => b.declared - a.declared);
    const want = [list.find((c) => c.kind === "apple"), icons[0], list.find((c) => c.kind === "svgicon"), list.find((c) => c.kind === "manifest"), list.find((c) => c.kind === "tile"), ...list.filter((c) => c.kind === "page")].filter(Boolean);
    if (!icons.length) want.push({ kind: "favicon", url: new URL("/favicon.ico", base).href, declared: 0 });
    const seen = new Set();
    let n = 0;
    for (const c of want) {
      if (!c.url || seen.has(c.url)) continue;
      seen.add(c.url);
      let buf = null;
      if (c.url.startsWith("data:")) {
        const m = c.url.match(/^data:image\/[a-z+.-]+;base64,(.+)$/is);
        if (m) buf = Buffer.from(m[1], "base64");
      } else {
        const r = await get(c.url, 12000, "image/avif,image/webp,image/png,image/svg+xml,image/*,*/*;q=0.8", page.url);
        if (r.ok) buf = r.buf;
      }
      if (!buf || buf.length < 70 || buf.length > MAX_BYTES) continue;
      const ext = sniff(buf);
      if (!ext) continue;
      const file = `${n++}.${ext}`;
      fs.writeFileSync(path.join(dir, file), buf);
      meta.files.push({ file, kind: c.kind, declared: c.declared, url: c.url.startsWith("data:") ? "inline in the page" : c.url, bytes: buf.length, sha: crypto.createHash("sha1").update(buf).digest("hex").slice(0, 12), score: c.score });
    }
  }
  fs.writeFileSync(metaPath, JSON.stringify(meta));
  return meta;
}

const all = targets();
fs.mkdirSync(RAW, { recursive: true });
fs.writeFileSync(path.join(WORK, "targets.json"), JSON.stringify(all.map((t) => ({ key: t.key, symbol: t.symbol, name: t.name, mc: t.mc, sites: t.sites, symbols: t.symbols }))));
const todo = (ONLY.length ? all.filter((t) => ONLY.includes(t.key) || ONLY.includes(t.symbol)) : all).filter((t) => t.sites.length);
console.log("companies", all.length, "| with a website address", all.filter((t) => t.sites.length).length, "| to do now", todo.length);
let i = 0, done = 0, up = 0, withFile = 0;
async function worker() {
  while (i < todo.length) {
    const t = todo[i++];
    let m;
    try { m = await one(t); } catch (e) { m = { up: false, files: [] }; }
    done++; if (m.up) up++; if (m.files && m.files.length) withFile++;
    if (done % 200 === 0) console.log("done", done, "of", todo.length, "| site opened", up, "| gave a file", withFile);
  }
}
await Promise.all(Array.from({ length: WORKERS }, worker));
console.log("FINISHED", done, "| site opened", up, "| gave at least one file", withFile);
