#!/usr/bin/env node
// Every relative import in js/ points at a file that exists.
//
// Run with:  node scripts/check-import-paths.mjs
//
// A wrong path in a dynamic import() fails only when that line runs, and most
// of ours sit in a try/catch or end in .catch(() => {}). On 3 Dec 2026 the
// order code moved one folder deeper with three such paths unchanged: the
// "Get a ping when it fills?" box never opened again and the cash refresh
// after a queued order stopped, with no error anywhere, for 19 days. The
// build does not stop on it either.
//
// Names are compared with their exact capitals: Windows would accept
// "PushAsk.js" for pushAsk.js, the live servers would not.
import { readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

function walk(dir, out = []) {
  for (const e of readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) walk(rel, out);
    else out.push(rel);
  }
  return out;
}

const files = walk("js");
const known = new Set(files);

// from "./x.js", import "./x.js", import("./x.js"). A path built at run time
// (`./${name}.js`) can't be checked here and is skipped.
const IMPORT = /(?:\bfrom\s*|\bimport\s*\(\s*|\bimport\s+)(["'`])(\.{1,2}\/[^"'`$\n]+)\1/g;

let checked = 0;
const broken = [];
for (const file of files) {
  if (!/\.m?js$/.test(file)) continue;
  const src = readFileSync(path.join(ROOT, file), "utf8");
  for (const m of src.matchAll(IMPORT)) {
    checked++;
    const target = path.posix.join(path.posix.dirname(file), m[2].split(/[?#]/)[0]);
    if (known.has(target)) continue;
    const line = src.slice(0, m.index).split("\n").length;
    broken.push(`${file}:${line}  "${m[2]}" -> ${target} does not exist`);
  }
}

if (checked < 100) {
  console.error(`import paths: only ${checked} found in js/, so this check is not reading the code any more.`);
  process.exit(1);
}
if (broken.length) {
  console.error(`\nBROKEN IMPORT PATHS (${broken.length}):\n`);
  for (const b of broken) console.error(`  ${b}`);
  console.error("");
  process.exit(1);
}
console.log(`import paths OK: ${checked} checked in ${files.length} files`);
