// =============================================================================
// FIGURE WORDS: "P/E under 15", "dividend above 3%", "under 1 lakh".
//
// Read in one place for the Markets search box (stockSearch.js) and for Ask
// Saathi (sortedAsk.js). A number that stands with a figure of the company
// belongs to that figure and is never a share price. Above a sensible size it
// is a price after all: nobody means a dividend of 500%.
//
// Pure. scripts/test-share-search.mjs runs it in Node.
// =============================================================================

/** The typed words in one form: small letters, no signs. */
export function norm(s) {
  const t = english(s);
  return / (?:se|ke) |\brupaye\b/.test(t) ? t.replace(/\brupaye\b/g, "rupees").replace(THEN_UNDER, "under $1") : t;
}
function english(s) {
  return String(s || "")
    .toLowerCase()
    .normalize("NFKD").replace(/[̀-ͯ]/g, "")
    .replace(/\bp\s*\/\s*(e|b)\b/g, "p$1")   // "P/E" is one word: before the slash becomes a blank
    .replace(/\bd\s*\/\s*e\b/g, "debt to equity")
    .replace(/&/g, " and ")
    .replace(/[₹]/g, " rs ")
    .replace(/(\d),(?=\d)/g, "$1")   // "1,000" is 1000: before the next line turns commas into spaces
    .replace(/[^a-z0-9.%<>\s-]/g, " ")
    .replace(/\s+/g, " ")
    .replace(/\b(?:not|no) (?:less|lower) than\b|\bnot (?:under|below)\b/g, "at least")   // the other way round
    .replace(/\b(?:not|no) (?:more|higher|greater) than\b|\bnot (?:over|above)\b/g, "at most")
    .replace(/\bp e\b(?= ratio| stocks?| shares?| under| below| above| over| less| more|$| <| >| \d)/g, "pe")
    .trim();
}

const UNIT = String.raw`(?:lakh crores?|crores?|cr|lakhs?|lacs?|thousand|k)\b`;
export const AMT = String.raw`(?:rs\.?\s*|inr\s*)?(\d+(?:\.\d+)?\s*(?:${UNIT})?)(?:\s*(?:rs|rupees?|inr)\b)?`;
// "100 rupaye se kam", "100 se sasta", "100 ke andar": under 100. "3% se kam" as well.
const THEN_UNDER = new RegExp(String.raw`((?:\brs\.?\s*|\b)\d+(?:\.\d+)?\s*(?:%|${UNIT})?(?:\s*(?:rs|rupees?)\b)?)\s*\b(?:se (?:kam|niche|sast[aei])|ke (?:andar|niche))\b`, "g");

/** "5k", "2 lakh", "1.5 crore" in rupees; null for nothing or zero. */
export function parseAmount(raw) {
  const m = String(raw || "").toLowerCase().replace(/rs\.?|inr|rupees?|₹/g, "").trim().match(/^(\d+(?:\.\d+)?)\s*([a-z ]*)$/);
  if (!m) return null;
  const u = m[2].trim();
  const times = /^lakh cr/.test(u) ? 1e12 : /^cr/.test(u) ? 1e7 : /^la/.test(u) ? 1e5 : /^(k|thousand)$/.test(u) ? 1e3 : u ? 0 : 1;
  const n = parseFloat(m[1]) * times;
  return n > 0 ? n : null;
}

export function inr(n) {
  return "₹" + Number(n).toLocaleString("en-IN", { maximumFractionDigits: n < 10 ? 2 : 0 });
}
/** A size in crore, in words: "₹500 crore", "₹1.5 lakh crore". */
export function croreWord(cr) {
  return cr >= 1e5 ? `₹${+(cr / 1e5).toFixed(2)} lakh crore` : `₹${cr.toLocaleString("en-IN", { maximumFractionDigits: 2 })} crore`;
}

export const DEBT_NOTE = "We only know a company's debt compared with its own money, not in rupees. Try \"low debt\" or \"debt under 0.5\".";

// key: the column of the search snapshot. sane: above this the number is a price.
const FIGURES = [
  { key: "pe", name: "P/E", words: "pe(?: ratio)?|price to earnings(?: ratio)?|price earnings ratio", sane: 200 },
  { key: "pb", name: "Price to book", words: "pb(?! fintech)(?: ratio)?|price to book(?: value| ratio)?", sane: 100 },
  { key: "dy", name: "Dividend", words: "dividends?(?: yield)?|yield|payouts?", sane: 30, pct: true, after: " a year" },
  { key: "roe", name: "Return on equity", words: "roe|return on equity", sane: 300, pct: true },
  { key: "de", name: "Debt to equity", words: "debt to equity(?: ratio)?|debt equity ratio|debts?|leverage", sane: 20 },
  { key: "b", name: "Beta", words: "beta", sane: 5 },
  { key: "eps", name: "Profit per share", words: "eps|earnings per share", sane: Infinity },
];
export const FIGURE_NAME = Object.fromEntries(FIGURES.map((f) => [f.key, f.name]));
const UNDER = String.raw`(?:\b(?:under|below|less than|lower than|within|upto|up to|max|maximum|not more than|at most|andar)\b|<)`;
const OVER = String.raw`(?:\b(?:above|over|more than|greater than|higher than|at least|min|minimum)\b|>)`;
const NUM = String.raw`\s*(\d+(?:\.\d+)?)(?![\d.]*\d)(?!\s*(?:rs|rupees?|inr|${UNIT})\b)(?:\s*(%|percent\b|per cent\b)|\s*(?:x|times)\b)?`;
// Crores of something else than the size of a company: of a fund, or of what stands
// right beside the amount ("profit above 500 crore", "500 crore of debt").
const FUND_CRORES = /\b(?:aum|etfs?|exchange traded funds?|mutual|funds?|mfs?|sips?|elss|ipos?)\b/;
const MONEY = String.raw`(?:debts?|loans?|borrowings?|profits?|loss(?:es)?|sales|revenues?|turnover|incomes?|cash|reserves?|orders?(?: books?)?)`;
const FILL = String.raw`(?:\s+(?:is|of|that is|which is|with|a))?\s*`;
const HIGH = String.raw`(?:high|higher|highest|big|good|best|top|great)\s+`;
const LOW = String.raw`(?:low|lower|lowest|cheap|small)\s+`;

function label(f, min, max) {
  const n = (v) => `${v}${f.pct ? "%" : ""}`;
  const words = min != null && max != null ? `${n(min)} to ${n(max)}` : max != null ? `under ${n(max)}` : `above ${n(min)}`;
  return `${f.name} ${words}${f.after || ""}`;
}

/**
 * Every figure with a limit in the words (already through norm()).
 * Returns { rest, limits: [{ key, min, max, label, phrase }], debtInRupees }.
 * debtInRupees: "under" or "over" for "debt under 100 crore", else "".
 */
export function figureLimits(qn) {
  let rest = ` ${qn} `;
  const limits = [];
  const take = (m) => { rest = rest.replace(m[0], " "); return m[0].trim(); };
  let debtInRupees = "";
  // "No debt above 500 crore": nothing is owed, the crores are the size of the company.
  const NO_DEBT = /\b(?:no|zero|without)\s+(?:any\s+)?debts?\b/g, owing = rest.replace(NO_DEBT, (w) => "_".repeat(w.length));
  const owedFrom = owing.match(new RegExp(String.raw`\b(?:debts?|loans?|borrowings?)${FILL}(?:between|from)?\s*${AMT}\s*(?:and|to|-)\s*(?:rs\s*)?\d+(?:\.\d+)?\s*${UNIT}`));
  if (owedFrom) { take(owedFrom); debtInRupees = "under"; }
  const owed = owedFrom ? null : owing.match(new RegExp(String.raw`\b(?:debts?|loans?|borrowings?)${FILL}(?:(${UNDER})|${OVER})\s*(?:rs\s*)?\d+(?:\.\d+)?\s*${UNIT}`));
  if (owed) { take(owed); debtInRupees = owed[1] ? "under" : "over"; }
  for (const f of FIGURES) {
    const said = String.raw`\b((?:${HIGH})|(?:${LOW}))?(?:${f.words})\b`;
    const shares = String.raw`(?:\s+(?:stocks?|shares?|companies|company))?`;
    let min = null, max = null, phrase = null, m;
    const pair = `${NUM}\\s*(?:and|to|-)${NUM}`;
    const ok = (n, pct) => n <= f.sane || (pct && f.pct) || (pct && f.key === "de");
    const val = (n, pct) => (f.key === "de" && pct ? n / 100 : n);
    // "pe 10 to 20", "10 to 20 pe". "10 to 20 dividend stocks" is a price without the %.
    if (((m = rest.match(new RegExp(`${said}${FILL}(?:between|from)?${pair}`))) || ((m = rest.match(new RegExp(`(?:\\b(?:between|from))?()${pair}\\s*(?:${f.words})\\b`))) && (!f.pct || m[5])))
      && ok(+m[2], m[3]) && ok(+m[4], m[5])) {
      const a = val(+m[2], m[3] || m[5]), b = val(+m[4], m[5] || m[3]);
      min = Math.min(a, b); max = Math.max(a, b); phrase = take(m);
    } else {
      for (const [dir, isMax] of [[UNDER, true], [OVER, false]]) {
        // "pe under 15"; "low pe stocks under 300" and "high dividend under 20" speak of the price.
        m = rest.match(new RegExp(`${said}(${shares})${FILL}${dir}${NUM}`));
        if (m && ok(+m[3], m[4]) && !(m[2] && !m[4]) && !(m[1] && !m[4] && new RegExp(`^${isMax ? HIGH : LOW}$`).test(m[1]))) {
          if (isMax) max = val(+m[3], m[4]); else min = val(+m[3], m[4]);
          phrase = take(m);
          continue;
        }
        // "above 3% dividend", "under 15 pe". "Under 20 dividend stocks" is a price.
        m = rest.match(new RegExp(`${dir}${NUM}\\s*(?:${f.words})\\b`));
        if (m && ok(+m[1], m[2]) && (m[2] || !f.pct || !isMax)) {
          if (isMax) max = val(+m[1], m[2]); else min = val(+m[1], m[2]);
          phrase = take(m);
        }
      }
      // "3% dividend or more", "dividend 3%": at least that much.
      if (min == null && max == null && f.pct && ((m = rest.match(new RegExp(`${said}${FILL}(\\d+(?:\\.\\d+)?)\\s*%(?:\\s*(?:or more|plus)\\b)?`))) || (m = rest.match(new RegExp(`()\\b(\\d+(?:\\.\\d+)?)\\s*%\\s*(?:${f.words})\\b(?:\\s*(?:or more|plus)\\b)?`))))) {
        min = +m[2]; phrase = take(m);
      }
    }
    if (min != null || max != null) limits.push({ key: f.key, min, max, label: label(f, min, max), phrase });
  }
  // The size of the company, always in crore: "market cap above 10,000",
  // "companies under 500 crore", "companies worth 1 to 2 lakh crore".
  const size = String.raw`\b(?:market ?cap(?:itali[sz]ation)?|mcap|market value)\b`;
  // No share costs more than 1 crore, so "stocks between 100 and 200 crore" are
  // companies of that size. Up to 1 crore it is a size only beside such a word.
  const aboutCompanies = (cr) => /\b(compan(?:y|ies)|firms?|business(?:es)?|worth|size|market)\b/.test(rest) || (cr > 1 && !FUND_CRORES.test(rest));
  const ofMoney = (m) => new RegExp(`\\b${MONEY}${FILL}$`).test(rest.slice(0, m.index).replace(NO_DEBT, "_"))
    || new RegExp(`^\\s*(?:(?:of|in|as)\\s+)?${MONEY}\\b(?! (?:free|making|rich|less)\\b)`).test(rest.slice(m.index + m[0].length));
  const inCrore = (raw) => parseAmount(raw) / (/[a-z]/.test(raw) ? 1e7 : 1);
  let range = rest.match(new RegExp(`${size}${FILL}(?:between|from)?\\s*${AMT}\\s*(?:and|to|-)\\s*${AMT}`));
  if (!range && (range = rest.match(new RegExp(`(?:\\b(?:between|from|worth))?\\s+${AMT}\\s*(?:and|to|-)\\s*(?:rs\\s*)?(\\d+(?:\\.\\d+)?\\s*(?:lakh crores?|crores?|cr)\\b)`))) && ofMoney(range)) range = null;
  const to = range ? inCrore(range[2]) : 0;
  let from = range ? inCrore(range[1]) : 0;
  // "1 to 2 lakh crore" starts at 1 lakh crore, "500 to 1 lakh crore" at 500 crore,
  // "1.5 lakh and 2 lakh crore" at 1.5 lakh crore.
  if (from && !/cr/.test(range[1])) {
    const more = /[a-z]/.test(range[1]) ? 1e7 : /lakh cr/.test(range[2]) ? 1e5 : 1;
    if (from * more < to) from *= more;
  }
  // "Between 50 lakh and 2 crore" starts at a price.
  if (range && !new RegExp(size).test(range[0]) && !/lakh cr/.test(range[2]) && !aboutCompanies(from >= 1 ? to : 0)) range = from = null;
  if (from && to) {
    const min = Math.min(from, to), max = Math.max(from, to);
    limits.push({ key: "mc", min, max, label: `Company worth ${croreWord(min)} to ${croreWord(max)}`, phrase: take(range) });
  } else for (const [dir, isMax] of [[UNDER, true], [OVER, false]]) {
    let m = rest.match(new RegExp(`${size}${FILL}${dir}\\s*${AMT}`)), bare = true;
    if (!m && (m = rest.match(new RegExp(`${dir}\\s*(?:rs\\s*)?(\\d+(?:\\.\\d+)?\\s*(?:lakh crores?|crores?|cr)\\b)`)))) {
      bare = false;
      // A share of 1 crore does not exist, a company worth 500 crore does.
      if (ofMoney(m) || (!/lakh cr/.test(m[1]) && !aboutCompanies(inCrore(m[1])))) m = null;
    }
    if (!m) continue;
    const unit = /[a-z]/.test(m[1]);
    const cr = parseAmount(m[1]) / (unit || !bare ? 1e7 : 1);
    limits.push({ key: "mc", min: isMax ? null : cr, max: isMax ? cr : null, label: `Company worth ${isMax ? "under" : "over"} ${croreWord(cr)}`, phrase: take(m) });
  }
  return { rest: rest.replace(/\s+/g, " ").trim(), limits, debtInRupees };
}
