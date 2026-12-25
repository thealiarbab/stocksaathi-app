// Writes and checks .well-known/assetlinks.json: the file with which this site
// says "that Android app is ours", so that links to the site open the app.
//
//   node scripts/assetlinks.mjs FINGERPRINT [FINGERPRINT ...]   writes the file
//   node scripts/assetlinks.mjs --check                         checks the file that is there
//
// FINGERPRINT is the SHA-256 of a signing certificate: 32 pairs with colons (as
// Play Console and keytool show it) or 64 letters and digits (as apksigner shows
// it). It is public, every installed app carries it. Never put a keystore, a
// password or a private key near this file.
// --file PATH uses another file (tests).
import { readFileSync, writeFileSync } from "node:fs";

const APP = "com.stocksaathi";
const RELATION = "delegate_permission/common.handle_all_urls";
const PAGE = new URL("../.well-known/assetlinks.json", import.meta.url);
const PRINT = /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/;

/** The file nobody has filled in yet: only placeholders. It does nothing, so it is no mistake. */
export const notSetUp = (list) => Array.isArray(list) && list.length > 0 && list.every((s) => {
  const p = s?.target?.sha256_cert_fingerprints;
  return Array.isArray(p) && p.length > 0 && p.every((x) => String(x).startsWith("REPLACE_WITH_"));
});

export function problems(list) {
  const out = [];
  if (!Array.isArray(list) || !list.length) return ["the file is not a list with at least one entry"];
  for (const s of list) {
    const t = s?.target || {}, prints = Array.isArray(t.sha256_cert_fingerprints) ? t.sha256_cert_fingerprints : [];
    if (!Array.isArray(s?.relation) || !s.relation.includes(RELATION)) out.push("an entry does not have " + RELATION);
    if (t.namespace !== "android_app") out.push("namespace must be android_app");
    if (t.package_name !== APP) out.push(`package_name must be ${APP}, not ${t.package_name}`);
    if (!prints.length) out.push("no fingerprint");
    if (new Set(prints).size !== prints.length) out.push("the same fingerprint twice");
    for (const p of prints) {
      if (!PRINT.test(p)) out.push(`not a SHA-256 fingerprint: ${p}`);
      else if (new Set(p.split(":")).size < 8) out.push(`looks made up: ${p}`);
    }
  }
  return out;
}

const tidy = (p) => {
  const u = p.trim().toUpperCase();
  return /^[0-9A-F]{64}$/.test(u) ? u.match(/../g).join(":") : u;
};
export const statement = (prints) => [{
  relation: [RELATION],
  target: { namespace: "android_app", package_name: APP, sha256_cert_fingerprints: [...new Set(prints.map(tidy))] },
}];

function main(args) {
  const i = args.indexOf("--file"), file = i < 0 ? PAGE : args.splice(i, 2)[1];
  const checking = args.includes("--check");
  let list;
  if (checking) {
    try { list = JSON.parse(readFileSync(file, "utf8")); } catch (e) { console.error("assetlinks: " + e.message); return 1; }
    if (notSetUp(list)) { console.log("assetlinks: not set up yet, links open the browser"); return 0; }
  } else list = statement(args);
  const bad = problems(list);
  if (bad.length) { for (const b of bad) console.error("assetlinks: " + b); return 1; }
  if (!checking) writeFileSync(file, JSON.stringify(list, null, 2) + "\n");
  console.log(`assetlinks: ok (${APP}, fingerprints: ${list.flatMap((s) => s.target.sha256_cert_fingerprints).length})`);
  return 0;
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("/assetlinks.mjs")) process.exit(main(process.argv.slice(2)));
