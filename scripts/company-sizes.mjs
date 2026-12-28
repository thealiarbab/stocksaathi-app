/**
 * company-sizes.mjs: large, mid or small for every company.
 *
 * AMFI publishes the list twice a year, for the six months to 30 June and to
 * 31 December: the 1st to 100th company by average market value is large, the
 * 101st to 250th mid, all others small. A company that is not on it (listed
 * since, or a new ISIN after a split) goes by its own market value between the
 * values of the 100th and the 250th.
 *
 * Until 28 December 2026 the size came from the Nifty lists: Jio Platforms and
 * NSE were "micro" with high risk, LIC was "mid", and nothing was "small".
 *
 * universe-size.mjs calls this once a day. The list is kept in
 * scripts/data/company-sizes.json and asked for again only when a newer half
 * year is over. When AMFI does not answer the kept one is used.
 */
import fs from "node:fs/promises";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

export const KEPT = path.join(path.dirname(fileURLToPath(import.meta.url)), "data", "company-sizes.json");
const PAGE = "https://www.amfiindia.com/otherdata/categorisation-of-stocks";
const HEADERS = { "User-Agent": "Mozilla/5.0" };

/** The files inside an .xlsx (a zip): (name) => text. */
function unzip(buf) {
  let end = buf.length - 22;
  while (end >= 0 && buf.readUInt32LE(end) !== 0x06054b50) end--;
  if (end < 0) throw new Error("not a zip file");
  const at = new Map();
  let p = buf.readUInt32LE(end + 16);
  for (let n = buf.readUInt16LE(end + 10); n > 0; n--) {
    const nameLen = buf.readUInt16LE(p + 28);
    at.set(buf.toString("utf8", p + 46, p + 46 + nameLen), { method: buf.readUInt16LE(p + 10), size: buf.readUInt32LE(p + 20), from: buf.readUInt32LE(p + 42) });
    p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return (name) => {
    const f = at.get(name);
    if (!f) return "";
    const start = f.from + 30 + buf.readUInt16LE(f.from + 26) + buf.readUInt16LE(f.from + 28);
    const raw = buf.subarray(start, start + f.size);
    return (f.method ? zlib.inflateRawSync(raw, { maxOutputLength: 64 * 1024 * 1024 }) : raw).toString("utf8");
  };
}

/** AMFI's sheet as { large: [ISIN], mid: [ISIN], small: [ISIN], largeFrom, midFrom } in ₹ crore. */
export function readSheet(buf) {
  const file = unzip(buf);
  const plain = (xml) => [...xml.matchAll(/<t[^>]*>([^<]*)<\/t>/g)].map((m) => m[1]).join("");
  const strings = [...file("xl/sharedStrings.xml").matchAll(/<si>([\s\S]*?)<\/si>/g)].map((m) => plain(m[1]));
  const out = { large: [], mid: [], small: [], largeFrom: 0, midFrom: 0 };
  for (const [, row] of file("xl/worksheets/sheet1.xml").matchAll(/<row [^>]*>([\s\S]*?)<\/row>/g)) {
    const cells = [...row.matchAll(/<c r="[A-Z]+\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)]
      .map(([, kind, body = ""]) => { const v = body.match(/<v>([^<]*)<\/v>/)?.[1] ?? plain(body); return / t="s"/.test(kind) ? strings[+v] ?? "" : v; });
    // By what the cells hold, not by their column: AMFI has moved columns before.
    const isin = cells.find((c) => /^IN[A-Z0-9]{10}$/.test(String(c).trim()))?.trim();
    const size = cells.map((c) => String(c).trim().match(/^(large|mid|small) ?cap$/i)?.[1]?.toLowerCase()).find(Boolean);
    if (!isin || !size) continue;
    out[size].push(isin);
    const value = Math.max(0, ...cells.slice(3).map(Number).filter((n) => n > 0 && Number.isFinite(n)));
    if (size === "large") out.largeFrom = Math.round(value);
    if (size === "mid") out.midFrom = Math.round(value);
  }
  // The list is sorted by value, so the last large and the last mid one are the borders.
  if (out.large.length < 90 || out.large.length > 110 || out.mid.length < 140 || out.mid.length > 160 || out.small.length < 2000 || !(out.largeFrom > out.midFrom) || !(out.midFrom > 0)) {
    throw new Error(`the sheet has ${out.large.length} large, ${out.mid.length} mid, ${out.small.length} small`);
  }
  return out;
}

/** The end of the last half year before `now`: "2026-06-30". */
export function lastHalfYear(now = new Date()) {
  const y = now.getUTCFullYear();
  return now.getUTCMonth() >= 6 ? `${y}-06-30` : `${y - 1}-12-31`;
}

const MONTH = { jun: "06", dec: "12" };
/** The newest list the page links to: { url, asOf }. */
export function newestLink(html) {
  const all = [...String(html).matchAll(/https:\/\/[a-z.]*amfiindia\.com\/[\w./%-]*AverageMarketCapitalization[A-Za-z]*(30|31)(Jun|Dec)[a-z]*(\d{4})\.xlsx/gi)]
    .map((m) => ({ url: m[0], asOf: `${m[3]}-${MONTH[m[2].toLowerCase()]}-${m[1]}` }));
  return all.sort((a, b) => b.asOf.localeCompare(a.asOf))[0] || null;
}

/** The sizes to go by, newest first asked for, else the kept ones. */
export async function loadSizes({ now = new Date(), get = fetch, save = true } = {}) {
  let kept = null;
  try { kept = JSON.parse(await fs.readFile(KEPT, "utf8")); } catch { /* the first time */ }
  if (kept && kept.asOf >= lastHalfYear(now)) return kept;
  try {
    const ask = async (url) => { const r = await get(url, { headers: HEADERS, signal: AbortSignal.timeout(60_000) }); if (!r.ok) throw new Error("http " + r.status); return r; };
    const link = newestLink(await (await ask(PAGE)).text());
    if (!link) throw new Error("no list on AMFI's page");
    if (kept && link.asOf <= kept.asOf) return kept;   // the new one comes some days into the half year
    const fresh = { asOf: link.asOf, source: link.url, ...readSheet(Buffer.from(await (await ask(link.url)).arrayBuffer())) };
    if (save) await fs.writeFile(KEPT, JSON.stringify({ ...fresh, small: fresh.small.join(" ") }, null, 0) + "\n");
    console.log(`[size] AMFI's list of ${fresh.asOf}: large from ₹${fresh.largeFrom} crore, mid from ₹${fresh.midFrom} crore`);
    return fresh;
  } catch (e) {
    console.warn(`[size] AMFI's list: ${e.message}; ${kept ? "using the one of " + kept.asOf : "none kept"}`);
    return kept;
  }
}

const IDX_NIFTY500 = 4, IDX_MIDCAP150 = 8;
/** (row, market value in ₹ crore) => { capBucket, risk } for a company. */
export function sizer(sizes) {
  const known = new Map();
  for (const size of ["large", "mid", "small"]) for (const isin of Array.isArray(sizes[size]) ? sizes[size] : sizes[size].split(" ")) known.set(isin, size);
  return (row, mc) => {
    const capBucket = known.get(row.isin) || (mc >= sizes.largeFrom ? "large" : mc >= sizes.midFrom ? "mid" : "small");
    const risk = capBucket === "large" ? "low" : capBucket === "mid" || (row.idx & (IDX_NIFTY500 | IDX_MIDCAP150)) ? "med" : "high";
    return { capBucket, risk };
  };
}
