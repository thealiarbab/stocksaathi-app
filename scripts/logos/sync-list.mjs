// A new listing has no logo yet: put it on NO_LOGO so its pin keeps its
// letters and asks for no file.
//
// The daily universe refresh adds stocks; the logo build (publish.py) runs by
// hand, days or weeks later. In between a new stock was on neither side, the
// app asked for a file that is not there, and scripts/check-logos.mjs failed
// CI on every push (28 stocks by 13 Dec 2026). The refresh runs this right
// after it rebuilds the universe. publish.py takes a stock off the list again
// when it ships that stock's file.
//
// Only adds. Writes the list the way publish.py does (sorted, 118 wide), so
// the next logo build changes nothing but its own stocks.
//
// Run: node scripts/logos/sync-list.mjs
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const listPath = path.join(root, "js/data/logoList.js");
const source = fs.readFileSync(listPath, "utf8");
const block = /export const NO_LOGO = new Set\(`\n([\s\S]*?)\n`\.trim\(\)\.split\(\/\\s\+\/\)\);/;
const m = block.exec(source);
if (!m) { console.error("sync-list: the NO_LOGO list was not found in js/data/logoList.js"); process.exit(1); }

const listed = new Set(m[1].trim().split(/\s+/).filter(Boolean));
const universe = JSON.parse(fs.readFileSync(path.join(root, "js/data/universeFull.json"), "utf8"));
const fileName = (s) => s.toUpperCase().replace(/[^A-Z0-9]/g, "_");   // as check-logos.mjs
const added = [];
for (const r of universe) {
  if (r.kind === "ETF" || listed.has(r.symbol)) continue;
  if (fs.existsSync(path.join(root, "logos", fileName(r.symbol) + ".webp"))) continue;
  listed.add(r.symbol);
  added.push(r.symbol);
}
if (!added.length) { console.log("sync-list: nothing to add"); process.exit(0); }

const wrap = (words, width = 118) => {
  const lines = [];
  let line = "";
  for (const w of words) {
    if (line && line.length + 1 + w.length > width) { lines.push(line); line = w; }
    else line = (line + " " + w).trim();
  }
  if (line) lines.push(line);
  return lines.map((x) => "  " + x).join("\n");
};
const words = [...listed].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
const next = source.replace(block, () => "export const NO_LOGO = new Set(`\n" + wrap(words) + "\n`.trim().split(/\\s+/));");
fs.writeFileSync(listPath, next);
console.log(`sync-list: ${added.length} new stock(s) on NO_LOGO: ${added.join(" ")}`);
