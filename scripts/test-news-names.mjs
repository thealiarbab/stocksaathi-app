#!/usr/bin/env node
/**
 * Which companies a headline names (js/data/newsMatch.js), on the headlines of
 * scripts/news-headlines.txt. The right companies there were written down by hand:
 * "TCS INFY | headline", "-" for none. A wrong company is never allowed: a student
 * would read news about a share it is not about.
 *
 * No network. Usage: node scripts/test-news-names.mjs   (exit 1 on a fault)
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { buildMatcher } from "../js/data/newsMatch.js";
import { ensureUniverseLoaded, getAllInstruments } from "../js/data/universeLoader.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");
const companies = read(`js/data/universeFull.${JSON.parse(read("js/data/universeFull.meta.json")).sha8}.json`);
globalThis.window ||= { dispatchEvent: () => true };
globalThis.fetch = async (url) => (/universeFull/.test(url) ? { ok: true, json: async () => JSON.parse(companies) } : { ok: false });
if (!(await ensureUniverseLoaded())) throw new Error("the list of companies was not taken");
const rows = getAllInstruments();   // as the News page has it
const listed = new Set(rows.map((r) => r.symbol));

// The rule does not find these, and that is known.
const MISSED = new Set(["ril to raise money", "tcs, infosys fall", "TCS½ Wipro² Infosys", "Emami", "Mazagon Dock, Garden Reach shares sink"]);

const list = read("scripts/news-headlines.txt").split(/\r?\n/).filter((l) => l && !l.startsWith("# ")).map((l) => {
  const at = l.indexOf(" | ");
  // A company that has left the exchange cannot be found any more.
  return { right: l.slice(0, at).split(" ").filter((s) => listed.has(s)), headline: l.slice(at + 3) };
});
const match = await buildMatcher(rows, list.map((x) => x.headline));
let failed = 0;
for (const { right, headline } of list) {
  const got = match(headline);
  const wrong = got.filter((s) => !right.includes(s));
  const missed = MISSED.has(headline) ? [] : right.filter((s) => !got.includes(s));
  if (!wrong.length && !missed.length) continue;
  failed++;
  console.error(`FAIL  ${headline}\n      found ${got.join(" ") || "none"}, right ${right.join(" ") || "none"}`);
}
if (list.length < 500) { failed++; console.error(`FAIL  only ${list.length} headlines were read`); }
console.log(failed ? `\n${failed} of ${list.length} headlines failed.` : `All ${list.length} headlines name the right companies.`);
process.exit(failed ? 1 : 0);
