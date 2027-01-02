// =============================================================================
// WHICH COMPANIES IS A STORY ABOUT? The one answer for the News page (both looks),
// Home and Saathi.
//
// newsMatch.js finds the names of listed companies in a piece of text. A name in
// a story is not yet a story about that company, so this reads the whole story,
// headline and summary together:
//
//   another meaning  "GSTAT allows ITC to Bharti Airtel": input tax credit.
//   only speaking    "Union Bank expects the rupee at 92": about the rupee.
//   only an example  "5 flexicap funds return 15%", one share named below it.
//
// and Saathi's note comes before all of that. The note is written from the full
// article and says in `about` whose news it is, by name. The name goes through
// the same finder, so only a listed company can come out of it, never a stock
// code the model made up. Notes from before 27 December 2026 have no `about`.
//
// When it is not sure, the answer is no company.
// =============================================================================

import { getAllInstruments, ensureUniverseLoaded } from "./universeLoader.js";
import { dropTwins } from "./newsFeed.js";
import { ADVISERS, breather, buildMatcher, cleanName, couldName } from "./newsMatch.js";

const words = (text) => new Set(text.trim().split(/\s+/));

// ---- Another meaning ------------------------------------------------------------
// Capitals that are also a word of taxes or sport. The story's own words decide.
const TAX = /\b(?:c|s|i)?gst(?:at|r|n|in)?\b|\btax (?:credits?|collected|collection|evasion)\b|\btaxpayers?\b|\b(?:tds|lrs|itr)\b|\bremittances?\b|\bincome[- ]tax\b/i;
const OTHER_MEANING = { ITC: TAX, TCS: TAX, IOC: /\bolympi|\bathletes?\b|\bmedals?\b/i };
// What follows the name when it is that other word: "ITC fraud", "ITC of ₹4 crore".
const AS_A_WORD = /^\s*(?:frauds?|claims?|claimed|denial|denied|availed|scams?|refunds?|reversals?|mismatch|eligib\w+|rules?|rates?|provisions?|of|on|for|to|worth|under|is|was)\b/i;
const FILLER = words("of and the & for in at on to a");

/** "input tax credit (ITC)": words in the story that spell the capitals, and are
 *  not the company's own name. */
function isSpelledOut(caps, text, own) {
  if (caps.length < 3) return false;
  const list = (text.toLowerCase().match(/[a-z]+/g) || []).filter((w) => !FILLER.has(w));
  const want = caps.toLowerCase();
  for (let i = 0; i + want.length <= list.length; i++) {
    let j = 0;
    while (j < want.length && list[i + j][0] === want[j] && list[i + j].length > 2) j++;
    if (j === want.length && !own.includes(list[i])) return true;
  }
  return false;
}

// ---- Only speaking ----------------------------------------------------------------
// A bank or a broker on the economy, on prices or on other companies.
const HOUSES = words("Banking NBFC Insurance Fintech");
const HOUSE_NAME = /\b(?:bank|securities|capital|broking|financial|finance|asset management|amc|wealth|ratings?|insurance)\b/i;
const TOPIC = /\b(?:rupee|dollar|gdp|inflation|cpi|repo|rate (?:cut|hike)s?|rbi|fed|fiscal|economy|economic|budget|monsoon|pay commission|fitment|salary|salaries|pension|gold|silver|crude|oil prices?|bullion|commodit(?:y|ies)|nifty|sensex|markets?|equities|fiis?|fpis?|exports?|imports?)\b/i;
const SPEAKS = /^(?:['’]s?)?\s*(?:md|ceo|cio|chief|economists?|research|report|analysts?|estimates?|says?|sees?|expects?|projects?|pegs?|forecasts?|predicts?|believes?|suggests?|warns?|flags?|survey|study|outlook|note|calculat\w+|\d+(?:\.\d+)?x? fitment)\b/i;
const OWN_NEWS = /^(?:['’]s?)?\s*(?:shares?|stock|q[1-4]|results?|profit|net|revenue|board|to (?:raise|sell|buy|acquire|launch)|raises|posts|reports|launches|appoints|cuts|hikes|gets|bags|wins|signs|completes|detects)\b/i;

const isHouse = (sym, name, sector) => ADVISERS.has(sym) || HOUSES.has(sector) || HOUSE_NAME.test(name);
// "SBI Healthcare" in a story about mutual funds is a fund, not the bank.
const FUNDS = /\bmutual funds?\b/i;
function isSpeaking(text, hit) {
  const after = text.slice(hit.to), before = text.slice(0, hit.from);
  if (OWN_NEWS.test(after)) return false;
  if (FUNDS.test(text) && /^\s+\p{Lu}/u.test(after)) return true;
  // A research house at the end or before "says" speaks whatever the subject is.
  if (!TOPIC.test(text) && !ADVISERS.has(hit.sym)) return false;
  return SPEAKS.test(after)
    || /^\s*:/.test(after) && !before.trim()                       // "Union Bank: rupee at 92"
    || (/^[\s.]*$/.test(after) && /[:|]\s*$/.test(before))          // "Rupee at 92: Union Bank"
    || /\b(?:says|according to|report by)\s*$/i.test(before);
}

// ---- Only an example ----------------------------------------------------------------
// A headline about the market or about a number of things nobody named.
const ROUNDUP = /\b(?:sensex|nifty|markets|stock market|d-street|dalal street|wall street)\b|\b(?:\d+|two|three|four|five|six|seven|eight|nine|ten|several|these|top|best)\s+(?:[\w-]+\s+){0,3}(?:stocks|funds|companies|firms|banks|nbfcs|lenders|ipos|airlines|picks|names)\b/i;
// A list of prices, rates or opening days: the shops and banks in it are examples.
// "Gold price rally lifts Muthoot Finance" is no list.
const PRICE_LIST = /^(?!.*\b(?:lifts?|boosts?|helps?|hurts?|drags?|weighs?|pushes|benefits?|(?:raised|hiked|cut|revised) by)\b)(?:(?:today['’]s\s+)?(?:gold|silver)(?:\s*(?:,|&|and)\s*(?:gold|silver))?\s+(?:rates?|prices?)\b|^(?:bank\s+)?(?:fds?|fixed deposits?)\s+(?:interest\s+)?rates?\b)|\bbranches\s+(?:closed|open)\b|\bbank\s+holidays?\b/i;
/** The company a sentence begins with: "Stylam Industries will split ...". */
function isSubject(text, hit) {
  const start = Math.max(...[...text.slice(0, hit.from).matchAll(/[.!?|]\s+/g)].map((m) => m.index + m[0].length), 0);
  const lead = text.slice(start, hit.from);
  return /^(?:(?:the|shares of|stock of|state-run|state-owned|\w+[- ]based|\w+ (?:major|maker|giant|firm))\s+){0,2}$/i.test(lead);
}

/**
 * Every listed company a story names: [{ sym, inHeadline, isBegun, isAbout }], the
 * ones it is about first; isBegun: the headline has the first two words of its name. match: from buildMatcher. info(sym): { name, sector }.
 * told: the companies of Saathi's note, or null when it does not say.
 */
export function readStory({ headline = "", summary = "" }, match, info = () => ({}), told = null) {
  const text = `${headline}. ${summary}`;
  const head = headline.toLowerCase();
  const hits = [];
  const look = (piece, inHeadline) => {
    for (const hit of match.at(piece)) {
      if (hits.some((h) => h.sym === hit.sym)) continue;
      const { name = "", sector = "" } = info(hit.sym);
      const raw = piece.slice(hit.from, hit.to);
      const after = piece.slice(hit.to);
      if (/^[A-Z&]{2,6}$/.test(raw)) {
        const own = cleanName(name).toLowerCase();
        if (isSpelledOut(raw, text, own)) continue;
        // At the start with a deed of its own, or "ITC's", it is the company.
        const isClear = OWN_NEWS.test(after) || /^['’]s/.test(after) || (!piece.slice(0, hit.from).trim() && !AS_A_WORD.test(after));
        if (OTHER_MEANING[raw]?.test(text) && !isClear) continue;
      }
      const isQuoted = isHouse(hit.sym, name, sector) && isSpeaking(piece, hit);
      // "Blue Dart expects ..." with "Blue Dart Express" below: the headline has
      // the beginning of the name.
      const two = cleanName(name).toLowerCase().split(" ").slice(0, 2).join(" ");
      const isBegun = !inHeadline && two.length >= 7 && two.includes(" ") && head.includes(two);
      const isListed = PRICE_LIST.test(headline) && !(inHeadline && OWN_NEWS.test(after));
      hits.push({ sym: hit.sym, inHeadline, isBegun, isAbout: !isQuoted && !isListed && (inHeadline || isBegun || isSubject(piece, hit)) });
    }
  };
  look(headline, true);
  look(summary, false);
  if (told) {
    for (const h of hits) h.isAbout = told.includes(h.sym);
    for (const sym of told) if (!hits.some((h) => h.sym === sym)) hits.push({ sym, inHeadline: false, isAbout: true });
    hits.sort((a, b) => (told.indexOf(a.sym) + 1 || 99) - (told.indexOf(b.sym) + 1 || 99));
    return hits;
  }
  // The lines below the headline count only when the headline names nobody, and
  // they are about one company, not a list of examples.
  const below = hits.filter((h) => !h.inHeadline);
  const isAlone = below.length === 1 && hits.length === 1 && !ROUNDUP.test(headline);
  for (const h of below) if (!h.isBegun && !isAlone) h.isAbout = false;
  return hits.sort((a, b) => b.isAbout - a.isAbout);
}

/** A reader for these stories: (story) => what readStory says. */
export async function storyReader(rows, stories, rest = () => {}) {
  const aboutOfNote = (n) => (Array.isArray(n.take?.about) ? n.take.about.map((x) => cleanName(x)).filter(Boolean) : null);
  // "shares rise": the note gave the name of a company, so no more proof is needed.
  const asText = (name) => `${name} shares rise`;
  const match = await buildMatcher(rows, stories.flatMap((n) => [n.headline, n.summary || "", ...(aboutOfNote(n) || []).map(asText)]), rest);
  const bySym = new Map();
  const info = (sym) => {
    if (!bySym.size) for (const r of rows) bySym.set(r.symbol, r);
    return bySym.get(sym) || {};
  };
  return (n) => {
    const names = aboutOfNote(n);
    const told = names && [...new Set(names.map((x) => match(asText(x))[0]).filter(Boolean))];
    return readStory(n, match, info, told);
  };
}

// ---- For the pages ------------------------------------------------------------------
const known = new WeakMap();   // story -> { about: its note's word on it, list }
const isRead = (n) => known.has(n) && known.get(n).about === (n.take?.about || null);

/**
 * Find out which companies these stories are about. The list of companies loads
 * on demand, so a page shows its stories at once and asks this beside it. All
 * answers arrive together, so a list is put in order once. Works in short pieces:
 * a tap is answered in between.
 */
export async function nameCompanies(stories) {
  if (stories.every(isRead)) return;
  try { if (!(await ensureUniverseLoaded())) return; } catch { return; }
  const todo = stories.filter((n) => !isRead(n));
  const rest = breather();
  const read = await storyReader(getAllInstruments(), todo, rest);
  const got = [];
  for (const n of todo) {
    got.push({ about: n.take?.about || null, list: read(n) });
    if (got.length % 10 === 0) await rest();
  }
  todo.forEach((n, i) => known.set(n, got[i]));
}

/** What is known about a story: [{ sym, inHeadline, isAbout }], [] before nameCompanies. */
export const companiesOf = (n) => known.get(n)?.list || [];
/** The companies a story is about. */
export const aboutOf = (n) => companiesOf(n).filter((c) => c.isAbout).map((c) => c.sym);
/** The companies it matters for: those, and the ones Saathi's note says it affects. */
export const touches = (n) => [...new Set([...aboutOf(n), ...(n.take?.impacts || []).map((x) => x.ticker)])];

/** Each event once: see dropTwins. Ask nameCompanies first, it tells two companies apart. */
export const withoutTwins = (stories, above = []) => dropTwins(stories, above, aboutOf);

/**
 * The stories on Home: `mine` (what storiesTouching found for the stocks held),
 * one per company. Where that leaves lines free that were full of the same
 * company before, the latest other stories follow. No event twice.
 */
export function homeStories(all, mine, held, max = 5) {
  const used = new Set();
  const companyOf = (n) => touches(n).find((s) => held.includes(s)) || aboutOf(n)[0] || "";
  const isNew = (n) => { const c = companyOf(n); if (c && used.has(c)) return false; used.add(c); return true; };
  const own = withoutTwins(mine).filter(isNew);
  const rest = own.length < Math.min(mine.length, max) || !mine.length ? withoutTwins(all.filter((n) => !mine.includes(n)), own).filter(isNew) : [];
  return [...own, ...rest].slice(0, mine.length ? Math.min(mine.length, max) : max);
}

/** The stories that matter for these stocks, in their order. Only stories that
 *  could name one of them are read, which is a small part of a long list. */
export async function storiesTouching(stories, syms) {
  if (!syms.length || !stories.length) return [];
  try { await ensureUniverseLoaded(); } catch { /* the notes still say something */ }
  const maybe = couldName(getAllInstruments().filter((r) => syms.includes(r.symbol)));
  await nameCompanies(stories.filter((n) => maybe(`${n.headline} ${n.summary || ""}`) || n.take?.about));
  return stories.filter((n) => touches(n).some((s) => syms.includes(s)));
}
