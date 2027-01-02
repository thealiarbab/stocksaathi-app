// Gate for crash-replay rows in the shared cache (ai_response_cache, bucket
// crash_replay). A replay is built in the browser (js/features/customCrash.js)
// and written by the first signed-in user who asks for it; everyone who asks
// the same thing later is served that row. So the row is checked here, on
// write and again on read, as strictly as if the server had written it:
//
// - the key is the hash of the query it is filed under (same canonical form
//   as queryHash() in customCrash.js and scripts/pregen-crashes.mjs), so a row
//   can only answer the question it states;
// - every piece of text shown to readers (title, labels, description,
//   narrations, the query) passes textLooksSafe(): no links, handles, phone
//   numbers or markup, no tip-selling wording, nothing the client's own
//   query filter blocks;
// - the shape is exactly what buildScenario() makes: known fields only, the
//   id built from title and key, portfolio values that follow from the
//   prices, a panic line that stops moving on the panic day.
// Pure functions; scripts/test-crash-gate.mjs covers them.

// Same patterns as HARD_BLOCK_PATTERNS in js/features/customCrash.js.
const HARD_BLOCK = [
  /\b(porn|pornhub|xxx|nsfw|nude|naked|erotic|onlyfans|escort|hentai|cam\s*girl)\b/i,
  /\b(sex(ual|y)?|fuck(ing|ed|er)?|cock|dick|pussy|boob|tits|ass\s*hole|bitch|whore|slut)\b/i,
  /\b(rape|molest|paedo|pedo|child\s*porn)\b/i,
];
// Contact details, links and markup: the ways planted text sells something.
const CONTACT = [
  /https?:|www\.|\b[a-z0-9-]+\.(com|in|net|org|io|co|me|ly|xyz|app|link|site|info|biz)\b/i,
  /\bt\.me\b|telegram|whats\s*app|wa\.me|instagram|youtube|discord|signal\s+group/i,
  /[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}/i,
  /(^|\s)@[a-z0-9_]{3,}/i,
  /(?:\+?91[\s-]?)?\b[6-9]\d{4}[\s-]?\d{5}\b/,
  /<\s*\/?\s*[a-z!]/i,
];
// Tip-selling and promises. A replay explains a past fall; it never tells
// anyone what to buy.
const ADVICE = /\b(buy now|sell now|target price|multi-?baggers?|guaranteed (returns?|profits?)|sure[\s-]?shot|strong buy|stock tips?|paid (tips|calls|group)|join (our|my|the) (group|channel)|dm me|call me|contact us|free tips|100% (profit|returns?))\b/i;

export function textLooksSafe(s, max) {
  if (typeof s !== "string") return false;
  if (s.length > max) return false;
  // Printable text only: no control characters or bidi overrides.
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F‪-‮⁦-⁩]/.test(s)) return false;
  if (HARD_BLOCK.some((rx) => rx.test(s))) return false;
  if (CONTACT.some((rx) => rx.test(s))) return false;
  return !ADVICE.test(s);
}

// queryHash() from js/features/customCrash.js, word for word.
export async function crashQueryHash(desc) {
  const tokens = String(desc || "")
    .replace(/([a-zA-Z])(\d)/g, "$1 $2")
    .replace(/(\d)([a-zA-Z])/g, "$1 $2")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  const canonical = Array.from(new Set(tokens)).sort().join(" ").slice(0, 400);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(canonical));
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}

const TOP_KEYS = new Set(["id", "title", "subtitle", "description", "startLabel", "endLabel", "finalDelta", "heldEnd",
  "panicEnd", "indexDrop", "recoveryDays", "frames", "narrations", "dates", "isCustom", "symbol", "_promptVersion", "_verified"]);
const FRAME_KEYS = new Set(["day", "nifty", "held", "panic", "n"]);
const num = (v) => typeof v === "number" && Number.isFinite(v);

// The one prompt version in use: CURRENT_PROMPT_VERSION in customCrash.js and
// pregen-crashes.mjs (scripts/test-crash-gate.mjs keeps the three equal). A
// row naming any other version is refused, so a good row is never replaced.
export const CRASH_VERSION = "v2.2026-05-03";

// null if the row may be stored and served, else the first reason it may not.
export async function crashRowProblem({ key, display, payload: p }) {
  if (!p || typeof p !== "object" || Array.isArray(p)) return "payload";
  for (const k of Object.keys(p)) if (!TOP_KEYS.has(k)) return "field " + k.slice(0, 20);
  if (p._promptVersion !== CRASH_VERSION) return "version";
  if (typeof display !== "string" || !display.trim() || !textLooksSafe(display, 200)) return "query";
  if (key !== await crashQueryHash(display)) return "key";
  // Saved before 2 January 2027 it began on the day after the fall, or showed
  // the Nifty. Read as a miss, so the next build takes its place. The same rule
  // in js/features/customCrash.js.
  const from = p.dates?.[0] || "2009-01-07";
  if (/(?:^|[^a-z])satyam(?![a-z])/i.test(display) && from > "2009-01-06" && from < "2009-02-01") return "starts after the fall";
  if (!textLooksSafe(p.title, 80) || !p.title.trim()) return "title";
  for (const f of ["subtitle", "startLabel", "endLabel"]) if (p[f] != null && !textLooksSafe(p[f], 80)) return f;
  if (!textLooksSafe(p.description, 2000)) return "description";
  // id = "CUSTOM_" + slug of the title at generation + "_" + key[:12]. Titles
  // were tidied after generation on 23 Oct 2026, so the slug may not follow
  // the title shown now; the key suffix must match, and the slug's words pass
  // the same filter as the rest.
  const idm = typeof p.id === "string" && p.id.match(/^CUSTOM_([A-Z0-9_]{1,24})_([a-f0-9]{12})$/);
  if (!idm || idm[2] !== key.slice(0, 12) || !textLooksSafe(idm[1].replace(/_/g, " "), 30)) return "id";
  if (p.isCustom !== true) return "isCustom";
  if (p.symbol != null && !(typeof p.symbol === "string" && /^[A-Za-z0-9.^-]{1,24}$/.test(p.symbol))) return "symbol";
  // Provenance stamp added to every row on 23 Oct 2026 (where the closes
  // were checked); the app never shows it, but it is text all the same.
  if (p._verified != null) {
    const v = p._verified;
    if (typeof v !== "object" || Array.isArray(v)) return "_verified";
    for (const [k, val] of Object.entries(v)) {
      if (!["source", "symbol", "checked"].includes(k) || typeof val !== "string" || val.length > 200
          || /[<>]|[\u0000-\u001F]/.test(val)) return "_verified";
    }
  }

  const fr = p.frames;
  if (!Array.isArray(fr) || fr.length < 3 || fr.length > 2000) return "frames";
  const narr = p.narrations == null ? {} : p.narrations;
  if (typeof narr !== "object" || Array.isArray(narr)) return "narrations";
  const nKeys = Object.keys(narr);
  if (nKeys.length > 40) return "narrations";
  for (const k of nKeys) {
    if (!/^n_custom_\d{1,4}$/.test(k) || !textLooksSafe(narr[k], 600)) return "narration";
  }
  const base = fr[0]?.nifty;
  if (!num(base) || base <= 0) return "frames";
  // held = 100000 x close / first close. Rows from before 2 January 2027 have
  // the closes in whole numbers: allow that rounding, and a rupee either way.
  const tol = (n) => 100000 * (0.5 / base) * (1 + n / base) + 2;
  let panicDay = -1;
  for (let i = 0; i < fr.length; i++) {
    const f = fr[i];
    if (!f || typeof f !== "object") return "frame";
    for (const k of Object.keys(f)) if (!FRAME_KEYS.has(k)) return "frame field";
    if (f.day !== i || !num(f.nifty) || f.nifty <= 0 || !num(f.held) || !num(f.panic)) return "frame " + i;
    if (Math.abs(f.held - 100000 * f.nifty / base) > tol(f.nifty)) return "held " + i;
    if (f.n != null && !(f.n in narr)) return "frame narration " + i;
    if (panicDay < 0 && f.panic !== f.held) panicDay = i;
    if (panicDay >= 0 && i > panicDay && f.panic !== fr[i - 1].panic) return "panic " + i;
  }
  for (const k of nKeys) if (!fr.some((f) => f.n === k)) return "unused narration";
  const last = fr[fr.length - 1];
  if (p.heldEnd !== last.held || p.panicEnd !== last.panic) return "ends";
  if (!num(p.finalDelta) || Math.abs(p.finalDelta - Math.round(((last.held - last.panic) / last.panic) * 1000) / 10) > 0.1) return "finalDelta";
  if (!num(p.indexDrop) || p.indexDrop >= 0 || p.indexDrop < -95) return "indexDrop";
  if (p.recoveryDays != null && (!Number.isInteger(p.recoveryDays) || p.recoveryDays < 0)) return "recoveryDays";
  if (p.dates != null) {
    if (!Array.isArray(p.dates) || p.dates.length !== fr.length) return "dates";
    for (const d of p.dates) if (typeof d !== "string" || d.length > 30 || !textLooksSafe(d, 30)) return "dates";
  }
  return null;
}
