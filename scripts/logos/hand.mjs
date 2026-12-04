// Step 2c of the logo build: a picture chosen by hand.
//
// For a company where the automatic steps picked the wrong picture (a
// campaign logo, a product, an icon the site itself crops), the right file
// on the company's own site is named in picks.json and fetched here.
// make.py then uses it ahead of everything else.
//
// usage: node scripts/logos/hand.mjs <work_dir>
//   reads  <work_dir>/picks.json    { "<KEY or SYMBOL>": "<address of the picture>" }
//          <work_dir>/targets.json
//   writes <work_dir>/raw/<key>/hand.<ext> and hand.json
// Safe to run again: a pick whose address has not changed is skipped.
import fs from "node:fs";
import path from "node:path";
import crypto from "node:crypto";

const WORK = path.resolve(process.argv[2]);
const UA = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
const MAX_BYTES = 2_500_000;

function sniff(buf) {
  if (buf.length < 12) return "";
  if (buf[0] === 0x89 && buf[1] === 0x50) return "png";
  if (buf[0] === 0xff && buf[1] === 0xd8) return "jpg";
  if (buf.slice(0, 3).toString() === "GIF") return "gif";
  if (buf.slice(0, 4).toString() === "RIFF" && buf.slice(8, 12).toString() === "WEBP") return "webp";
  if (buf[0] === 0 && buf[1] === 0 && buf[2] === 1 && buf[3] === 0) return "ico";
  if (buf.slice(4, 12).toString().includes("ftypavif")) return "avif";
  if (buf.slice(0, 600).toString("utf8").toLowerCase().includes("<svg")) return "svg";
  return "";
}

const picks = JSON.parse(fs.readFileSync(path.join(WORK, "picks.json"), "utf8"));
const targets = JSON.parse(fs.readFileSync(path.join(WORK, "targets.json"), "utf8"));
const find = (id) => targets.find((t) => t.key === id) || targets.find((t) => t.symbol === id) || targets.find((t) => t.symbols.includes(id));
let got = 0, kept = 0, failed = 0;
for (const [id, url] of Object.entries(picks)) {
  const t = find(id);
  if (!t) { console.log("no such company:", id); failed++; continue; }
  const dir = path.join(WORK, "raw", t.key);
  fs.mkdirSync(dir, { recursive: true });
  const recPath = path.join(dir, "hand.json");
  for (const f of fs.readdirSync(dir)) if (/^hand\./.test(f) && !url) fs.rmSync(path.join(dir, f));
  if (!url) continue;      // an emptied pick takes the hand picture away
  if (fs.existsSync(recPath) && JSON.parse(fs.readFileSync(recPath, "utf8")).url === url) { kept++; continue; }
  try {
    const res = await fetch(url, { headers: { "User-Agent": UA, Accept: "image/avif,image/webp,image/png,image/svg+xml,image/*,*/*;q=0.8", Referer: new URL(url).origin + "/" }, redirect: "follow", signal: AbortSignal.timeout(20000) });
    const buf = Buffer.from(await res.arrayBuffer());
    const ext = res.ok && buf.length >= 70 && buf.length <= MAX_BYTES ? sniff(buf) : "";
    if (!ext) { console.log("not a picture:", id, res.status, url); failed++; continue; }
    for (const f of fs.readdirSync(dir)) if (/^hand\./.test(f)) fs.rmSync(path.join(dir, f));
    fs.writeFileSync(path.join(dir, "hand." + ext), buf);
    fs.writeFileSync(recPath, JSON.stringify({ url, file: "hand." + ext, sha: crypto.createHash("sha1").update(buf).digest("hex").slice(0, 12) }));
    got++;
  } catch (e) { console.log("did not load:", id, String(e.cause?.code || e.name || e).slice(0, 40), url); failed++; }
}
console.log("picked by hand: fetched", got, "| unchanged", kept, "| failed", failed);
