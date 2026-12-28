#!/usr/bin/env node
/**
 * Large, mid or small by AMFI's list (scripts/company-sizes.mjs), on today's
 * list of companies. No network: a page and a sheet made up here stand in for
 * AMFI's. Usage: node scripts/test-company-sizes.mjs   (exit 1 on a fault)
 */
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";
import { KEPT, lastHalfYear, loadSizes, newestLink, readSheet, sizer } from "./company-sizes.mjs";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const rows = JSON.parse(readFileSync(path.join(ROOT, "js/data/universeFull.json"), "utf8"));
const kept = JSON.parse(readFileSync(KEPT, "utf8"));
const size = sizer(kept);
const of = (sym) => { const r = rows.find((x) => x.symbol === sym); return [size(r, r.mc).capBucket, size(r, r.mc).risk]; };

// The exchanges' biggest companies, new ones too.
for (const sym of ["RELIANCE", "TCS", "JPL", "NSE", "LICI"]) assert.deepEqual(of(sym), ["large", "low"], sym);
const listed = rows.filter((r) => r.kind === "EQUITY" && r.listed !== false);
const n = {};
for (const r of listed) { const x = size(r, r.mc).capBucket; n[x] = (n[x] || 0) + 1; }
assert.ok(n.large >= 95 && n.large <= 120 && n.mid >= 130 && n.mid <= 180 && n.small > 3500, JSON.stringify(n));
assert.deepEqual(Object.keys(n).sort(), ["large", "mid", "small"]);
// Nobody small by its value is large, and the other way round.
for (const r of listed) if (r.mc > 3 * kept.largeFrom) assert.equal(size(r, r.mc).capBucket, "large", r.symbol);
// A company that is on no list goes by its market value.
const fresh = { isin: "INE000000000", idx: 0 };
assert.deepEqual([200000, 50000, 900, null].map((mc) => size(fresh, mc).capBucket), ["large", "mid", "small", "small"]);
assert.deepEqual([size(fresh, 900).risk, size({ ...fresh, idx: 4 }, 900).risk], ["high", "med"]);

// ---- Reading AMFI's page and sheet
assert.equal(lastHalfYear(new Date("2026-12-28")), "2026-06-30");
assert.equal(lastHalfYear(new Date("2027-01-03")), "2026-12-31");
const link = (d) => `<a href="https://portal.amfiindia.com/spages/AverageMarketCapitalization${d}.xlsx">x</a>`;
const page = `${link("30Jun2026")}<a href="https://www.amfiindia.com/Themes/Theme1/downloads/AverageMarketCapitalizationoflistedcompaniesduringthesixmonthsended31Dec2023.xlsx">y</a>${link("31Dec2026")}${link("31Dec2025")}`;
assert.deepEqual(newestLink(page), { url: "https://portal.amfiindia.com/spages/AverageMarketCapitalization31Dec2026.xlsx", asOf: "2026-12-31" });

function zip(files) {
  const parts = [], dir = []; let at = 0;
  for (const [name, text] of files) {
    const data = zlib.deflateRawSync(Buffer.from(text)), nm = Buffer.from(name);
    const local = Buffer.alloc(30); local.writeUInt32LE(0x04034b50, 0); local.writeUInt16LE(8, 8); local.writeUInt16LE(nm.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(data.length, 20); c.writeUInt16LE(nm.length, 28); c.writeUInt32LE(at, 42);
    parts.push(local, nm, data); dir.push(c, nm); at += 30 + nm.length + data.length;
  }
  const d = Buffer.concat(dir), end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 10); end.writeUInt32LE(d.length, 12); end.writeUInt32LE(at, 16);
  return Buffer.concat([...parts, d, end]);
}
const words = ["Large Cap", "Mid Cap", "Small Cap"];
const isin = (i) => `INE${String(i).padStart(9, "0")}`;
const sheet = (count) => zip([
  ["xl/sharedStrings.xml", `<sst>${words.map((w) => `<si><t>${w}</t></si>`).join("")}${Array.from({ length: count }, (_, i) => `<si><t>${isin(i)}</t></si>`).join("")}</sst>`],
  ["xl/worksheets/sheet1.xml", `<sheetData>${Array.from({ length: count }, (_, i) => `<row r="${i + 1}"><c r="A${i}"><v>${i + 1}</v></c><c r="C${i}" t="s"><v>${i + 3}</v></c><c r="D${i}"/><c r="J${i}"><v>${1000000 / (i + 1)}</v></c><c r="K${i}" t="s"><v>${i < 100 ? 0 : i < 250 ? 1 : 2}</v></c></row>`).join("")}</sheetData>`],
]);
const got = readSheet(sheet(2400));
assert.deepEqual([got.large.length, got.mid.length, got.small.length, got.largeFrom, got.midFrom], [100, 150, 2150, 10000, 4000]);
assert.throws(() => readSheet(sheet(300)));                       // half a list is no list
assert.throws(() => readSheet(Buffer.from("<html>busy</html>")));

// ---- When it asks AMFI
let asked = 0;
const net = (body) => async (url) => { asked++; return { ok: true, text: async () => page, arrayBuffer: async () => body, url }; };
assert.equal((await loadSizes({ now: new Date(kept.asOf), get: net(sheet(2400)), save: false })).asOf, kept.asOf);
assert.equal(asked, 0);                                           // the kept one is the newest there can be
const later = new Date("2027-02-01");
if (kept.asOf < "2026-12-31") {
  assert.equal((await loadSizes({ now: later, get: net(sheet(2400)), save: false })).asOf, "2026-12-31");
  assert.equal((await loadSizes({ now: later, get: net(Buffer.from("no")), save: false })).asOf, kept.asOf);
  assert.equal((await loadSizes({ now: later, get: async () => { throw new Error("down"); }, save: false })).asOf, kept.asOf);
}
console.log(`Company sizes: ${n.large} large, ${n.mid} mid, ${n.small} small, all as AMFI has them.`);
