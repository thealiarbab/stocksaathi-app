// The logo files and the list the app reads must agree.
//
// The app asks for /logos/<SYMBOL>.webp for every stock that is not on the
// NO_LOGO list, so a stock missing from both would ask for a file that is
// not there on every page it appears on. Run by smoke.cmd and CI.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
// Loaded from its text so Node reads it as a module without a package.json "type".
const listSource = fs.readFileSync(path.join(root, "js/data/logoList.js"), "utf8");
const { LOGO_SET, NO_LOGO, AMC_FILE, ETF_HOUSE } = await import("data:text/javascript;base64," + Buffer.from(listSource).toString("base64"));
const universe = JSON.parse(fs.readFileSync(path.join(root, "js/data/universeFull.json"), "utf8"));
const fileName = (s) => s.toUpperCase().replace(/[^A-Z0-9]/g, "_");
const has = (rel) => fs.existsSync(path.join(root, "logos", rel));
const errors = [];

if (!Number.isInteger(LOGO_SET) || LOGO_SET < 1) errors.push("LOGO_SET is not a whole number above 0");
let withLogo = 0;
for (const r of universe) {
  if (r.kind === "ETF") continue;
  const file = has(fileName(r.symbol) + ".webp");
  if (file && NO_LOGO.has(r.symbol)) errors.push(`${r.symbol} has a file and is on NO_LOGO`);
  if (!file && !NO_LOGO.has(r.symbol)) errors.push(`${r.symbol} has no file and is not on NO_LOGO`);
  if (file) withLogo++;
}
for (const house of new Set([...Object.values(AMC_FILE), ...ETF_HOUSE.values()])) {
  if (!has(`amc/${house}.webp`)) errors.push(`fund house file missing: amc/${house}.webp`);
}
let files = 0;
const walk = (dir) => {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) { walk(p); continue; }
    files++;
    const b = fs.readFileSync(p);
    if (!e.name.endsWith(".webp") || b.length < 30 || b.toString("latin1", 0, 4) !== "RIFF" || b.toString("latin1", 8, 12) !== "WEBP") errors.push(`not a WebP file: ${path.relative(root, p)}`);
    else if (b.length > 16000) errors.push(`over 16 KB: ${path.relative(root, p)}`);
  }
};
if (fs.existsSync(path.join(root, "logos"))) walk(path.join(root, "logos"));

if (errors.length) {
  console.error(`check-logos: ${errors.length} problem(s)`);
  for (const e of errors.slice(0, 20)) console.error("  " + e);
  process.exit(1);
}
console.log(`check-logos: ok (${files} files, ${withLogo} stocks with a logo, set ${LOGO_SET})`);
