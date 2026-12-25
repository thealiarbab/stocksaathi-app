// Design guard (UI revamp, December 2026). Three jobs.
//
// 1. The new look follows its own rules exactly. css/ui.css may only style
//    under html[data-ui="2"], takes every colour, text size, corner and layer
//    from a named value, and has no gradient or blur. The new-look script
//    files carry no inline style and no colour typed by hand.
//
// 2. The old look does not grow. The number of different colours, text sizes
//    and corner sizes in the old stylesheets, the number of gradients, and
//    the number of inline style="" in page code may only go down. Today's
//    allowed numbers are in scripts/design-baseline.json. After removing
//    some, lower the numbers with:
//        node scripts/check-design-tokens.mjs --update
//
// 3. The start-up script in index.html and the code agree on the two storage
//    keys they share (the saved theme and the new-look switch).
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const read = (rel) => readFileSync(join(ROOT, rel), "utf8");
const problems = [];

// ---- a small CSS reader -------------------------------------------------
const noComments = (css) => css.replace(/\/\*[\s\S]*?\*\//g, "");

/** Split on a character, ignoring it inside brackets. */
function splitTop(text, sep) {
  const out = [];
  let depth = 0, cur = "";
  for (const ch of text) {
    if (ch === "(" || ch === "[") depth++;
    else if (ch === ")" || ch === "]") depth--;
    if (depth === 0 && (sep === " " ? /\s/.test(ch) : ch === sep)) { if (cur.trim()) out.push(cur.trim()); cur = ""; }
    else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/** Rules as { selector, decls: [[prop, value]], media: [at-rule text] }. */
function readRules(cssText) {
  const css = noComments(cssText);
  const rules = [], keyframes = [];
  let i = 0;
  function body() {
    let depth = 1, start = i;
    while (i < css.length && depth > 0) { if (css[i] === "{") depth++; else if (css[i] === "}") depth--; i++; }
    return css.slice(start, i - 1);
  }
  function block(media) {
    let buf = "";
    while (i < css.length) {
      const ch = css[i++];
      if (ch === "{") {
        const head = buf.trim().replace(/\s+/g, " ");
        buf = "";
        if (/^@(media|supports|container|layer)\b/.test(head)) block([...media, head]);
        else if (/^@keyframes\b/.test(head)) { keyframes.push(head.replace(/^@keyframes\s+/, "")); body(); }
        else if (head.startsWith("@")) body();
        else {
          const decls = splitTop(body(), ";").map((d) => {
            const at = d.indexOf(":");
            return at < 0 ? null : [d.slice(0, at).trim().toLowerCase(), d.slice(at + 1).trim()];
          }).filter(Boolean);
          rules.push({ selector: head, decls, media });
        }
      } else if (ch === "}") return;
      else if (ch === ";") buf = "";
      else buf += ch;
    }
  }
  block([]);
  return { rules, keyframes };
}

const RAW_COLOUR = /#[0-9a-f]{3,8}\b|\b(?:rgba?|hsla?|oklch|oklab|lab|lch|color-mix)\(/i;
const NAMED_COLOUR = /(?:^|[\s,(])(?:white|black|red|green|blue|gray|grey|orange|yellow|purple|pink)(?=$|[\s,)])/i;
const PAINTS = /color|background|border|outline|fill|stroke|shadow|caret|decoration/;

// ---- 1. the new look ----------------------------------------------------
const SCOPE = 'html[data-ui="2"]';
const VALUE_BLOCKS = new Set([SCOPE, SCOPE + '[data-theme="dark"]', SCOPE + '[data-theme="light"]']);
const WIDTHS = new Set(["600", "900", "1280"]);

function checkUiCss(rel) {
  const { rules, keyframes } = readRules(read(rel));
  const bad = (rule, msg) => problems.push(`${rel}: ${rule.selector.slice(0, 70)} { … }  ${msg}`);
  for (const name of keyframes) {
    if (!name.startsWith("u2-")) problems.push(`${rel}: @keyframes ${name}  name it u2-… so it cannot clash with the old look`);
  }
  for (const rule of rules) {
    const sels = splitTop(rule.selector, ",");
    if (!sels.every((s) => s.startsWith(SCOPE))) bad(rule, `every selector must start with ${SCOPE}`);
    for (const m of rule.media) {
      for (const hit of m.matchAll(/\(\s*(min|max)-width\s*:\s*([\d.]+)px\s*\)/g)) {
        if (hit[1] !== "min" || !WIDTHS.has(hit[2])) bad(rule, `layout widths are min-width 600, 900 or 1280 px only (found ${hit[0]})`);
      }
    }
    const inValueBlock = sels.every((s) => VALUE_BLOCKS.has(s));
    for (const [prop, value] of rule.decls) {
      const v = value.replace(/\s*!important$/, "");
      if (/gradient\(/i.test(v)) bad(rule, `${prop}: no gradients`);
      if (/blur\(|drop-shadow\(/i.test(v) || (prop === "backdrop-filter" && v.trim() !== "none") || prop === "text-shadow") bad(rule, `${prop}: no blur and no soft shadow`);
      if (RAW_COLOUR.test(v) && !(inValueBlock && prop.startsWith("--"))) bad(rule, `${prop}: ${v.slice(0, 40)}  use a named colour (raw colours live only in the value blocks at the top)`);
      if (prop.startsWith("--")) continue;
      if (PAINTS.test(prop) && NAMED_COLOUR.test(v)) bad(rule, `${prop}: ${v.slice(0, 40)}  use a named colour`);
      if (prop === "font") bad(rule, "font: set font-size, font-weight and line-height one by one");
      // --fs-rd, -l, -h: the text of a guide, three of the sizes times the size the student picked.
      if (prop === "font-size" && !/^(var\(--fs-\d+\)|var\(--fs-rd(-[lh])?\)|inherit|1em|min\(var\(--fs-\d+\), .+\))$/.test(v)) bad(rule, `font-size: ${v}  use one of the 8 sizes, var(--fs-…)`);
      if (/^border(-[a-z]+)*-radius$/.test(prop) && !splitTop(v.replace("/", " "), " ").every((t) => /^(var\(--rad-(s|m|l|xl|full)\)|0|50%|inherit)$/.test(t))) {
        bad(rule, `${prop}: ${v}  use one of the 5 corners, var(--rad-…)`);
      }
      if (prop === "z-index" && !/^(var\(--z-[a-z]+\)|calc\(var\(--z-[a-z]+\) [+-] \d\)|0|-1|auto)$/.test(v)) bad(rule, `z-index: ${v}  use a named layer, var(--z-…)`);
      if (prop === "box-shadow" && v !== "none") {
        for (const part of splitTop(v, ",")) {
          const lengths = splitTop(part, " ").filter((t) => t !== "inset").filter((t) => /^-?[\d.]+[a-z%]*$|^var\(--(wall|press)\)$|^calc\(/.test(t));
          if (lengths.length >= 3 && lengths[2] !== "0") bad(rule, `box-shadow: ${part}  the third number (blur) must be 0: depth is a solid wall`);
        }
      }
    }
  }
  return rules.length;
}

// Script files written for the new look. Add each new one here as it is made.
const NEW_SCRIPTS = ["js/components/icons.js", "js/features/ui2.js", "js/features/logos.js", "js/pages/stock/view2.js", "js/pages/stock/orderSteps.js", "js/pages/portfolio/view2.js", "js/pages/stocks/view2.js"];
function checkNewScript(rel) {
  const text = read(rel);
  text.split("\n").forEach((line, n) => {
    if (/\bstyle=["'`]/.test(line)) problems.push(`${rel}:${n + 1}: inline style. Give it a class in css/ui.css`);
    if (/#[0-9a-f]{6}\b|#[0-9a-f]{3}\b(?![0-9a-z])|\brgba?\(/i.test(line.replace(/\/\/.*$/, ""))) problems.push(`${rel}:${n + 1}: colour typed by hand. Use a class in css/ui.css`);
  });
}

const uiRules = checkUiCss("css/ui.css");
NEW_SCRIPTS.forEach(checkNewScript);

// ---- 2. the old look may only shrink -------------------------------------
function walk(dir, skip, out = []) {
  for (const name of readdirSync(join(ROOT, dir)).sort()) {
    const rel = dir + "/" + name;
    if (skip.has(rel)) continue;
    if (statSync(join(ROOT, rel)).isDirectory()) walk(rel, skip, out);
    else out.push(rel);
  }
  return out;
}
const normHex = (h) => {
  let x = h.slice(1).toLowerCase();
  if (x.length === 3 || x.length === 4) x = [...x].map((c) => c + c).join("");
  return "#" + x;
};
function countOld() {
  const colours = new Set(), textSizes = new Set(), corners = new Set();
  let gradients = 0, inlineStyles = 0;
  for (const rel of readdirSync(join(ROOT, "css")).filter((n) => n.endsWith(".css") && n !== "ui.css").map((n) => "css/" + n)) {
    const css = noComments(read(rel));
    for (const m of css.matchAll(/#[0-9a-fA-F]{3,8}\b/g)) if ([3, 4, 6, 8].includes(m[0].length - 1)) colours.add(normHex(m[0]));
    for (const m of css.matchAll(/\b(?:rgba?|hsla?)\([^)]*\)/gi)) colours.add(m[0].toLowerCase().replace(/\s+/g, ""));
    for (const m of css.matchAll(/(?:^|[;{\s])font-size\s*:\s*([^;}]+)/g)) textSizes.add(m[1].trim().toLowerCase().replace(/\s+/g, " "));
    for (const m of css.matchAll(/(?:^|[;{\s])border(?:-[a-z]+)*-radius\s*:\s*([^;}]+)/g)) corners.add(m[1].trim().toLowerCase().replace(/\s+/g, " "));
    gradients += (css.match(/gradient\(/gi) || []).length;
  }
  const skip = new Set(["js/vendor", "js/data", ...NEW_SCRIPTS]);
  for (const rel of walk("js", skip)) {
    if (!/\.(js|mjs)$/.test(rel)) continue;
    inlineStyles += (read(rel).match(/\bstyle=["']/g) || []).length;
  }
  return { colours: colours.size, textSizes: textSizes.size, corners: corners.size, gradients, inlineStyles };
}

const WORDS = {
  colours: ["different colours in the old stylesheets", "use a colour that is already there (the named values at the top of css/main.css)"],
  textSizes: ["different text sizes in the old stylesheets", "use one of the --text-* sizes in css/main.css"],
  corners: ["different corner sizes in the old stylesheets", "use one of the --r-* corners in css/main.css"],
  gradients: ["gradients in the old stylesheets", "use a flat colour (owner's rule: no colour washes)"],
  inlineStyles: ["inline style=\"\" in page code under js/", "give the element a class instead"],
};
const BASE = "scripts/design-baseline.json";
const now = countOld();
const allowed = existsSync(join(ROOT, BASE)) ? JSON.parse(read(BASE)) : null;
if (process.argv.includes("--update")) {
  const next = {};
  for (const k of Object.keys(WORDS)) next[k] = allowed && Number.isFinite(allowed[k]) ? Math.min(allowed[k], now[k]) : now[k];
  writeFileSync(join(ROOT, BASE), JSON.stringify(next, null, 2) + "\n");
  console.log("design baseline written: " + Object.keys(next).map((k) => `${k} ${next[k]}`).join(", "));
} else if (!allowed) {
  problems.push(`${BASE} is missing. Create it with: node scripts/check-design-tokens.mjs --update`);
} else {
  for (const k of Object.keys(WORDS)) {
    if (now[k] > allowed[k]) problems.push(`${now[k]} ${WORDS[k][0]}, ${allowed[k]} allowed: this change adds ${now[k] - allowed[k]}. Fix: ${WORDS[k][1]}.`);
  }
}

// ---- 3. the start-up script and the code share two storage keys ----------
const index = read("index.html");
for (const [key, file] of [["ss.ui2", "js/features/ui2.js"], ["ss.settings.v1", "js/state.js"]]) {
  if (!index.includes(`"${key}"`)) problems.push(`index.html: the start-up script no longer reads "${key}"`);
  if (!read(file).includes(`"${key}"`)) problems.push(`${file}: no longer uses "${key}", but the start-up script in index.html does`);
}
if (!/<script>\(function\(\)\{var d=document\.documentElement/.test(index.split("</head>")[0])) {
  problems.push("index.html: the start-up script that sets the theme before the first paint is missing from <head>");
}

if (problems.length) {
  console.error("Design guard failed:\n  " + problems.join("\n  "));
  process.exit(1);
}
const lower = allowed ? Object.keys(WORDS).filter((k) => now[k] < allowed[k]) : [];
console.log(`design guard: ok (ui.css ${uiRules} rules; old look: ` +
  Object.keys(WORDS).map((k) => `${k} ${now[k]}`).join(", ") + ")" +
  (lower.length ? `\n  lower now than allowed (${lower.join(", ")}): run node scripts/check-design-tokens.mjs --update` : ""));
