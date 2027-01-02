// =============================================================================
// SORTED ASK: "lowest P/E", "debt free companies", "price below 50".
//
// Ask Saathi answers these from figures and not from the AI, which has none.
// This file reads the words: which figure, which end of the list first, and
// which numbers are limits. /api/screener (handlers/screener.py) answers with
// the figures of last night; prices and funds are sorted on the page.
//
// Pure. scripts/test-share-search.mjs runs it in Node.
// =============================================================================

import { DEBT_NOTE, figureLimits, norm, parseAmount, AMT } from "./figureWords.js";

// In this order: the first that fits wins, unless a later one has a word like
// "highest" beside it and this one has none. key: as in figureWords.js.
const METRICS = [
  ["fifty_two_week_high", "hi", /\b(?:52[\s-]?(?:week|wk|w)|one[\s-]?year|1y|yearly|year)[\s-]?high\b/],
  ["fifty_two_week_low", "lo", /\b(?:52[\s-]?(?:week|wk|w)|one[\s-]?year|1y|yearly|year)[\s-]?low\b/],
  ["market_cap", "mc", /\bmarket[\s-]?(?:cap(?:itali[sz]ation)?|value)\b|\bmcap\b/],
  ["pe_ratio", "pe", /\bpe\b|\bprice[\s-]?to[\s-]?earnings\b/],
  ["pb_ratio", "pb", /\bpb\b(?![\s-]*fintech)|\bprice[\s-]?to[\s-]?book\b/],
  ["dividend_yield", "dy", /\b(?:dividends?|yield)\b/],
  ["beta", "b", /\bbeta\b/],
  ["roe", "roe", /\broe\b|\breturn[\s-]?on[\s-]?equity\b/],
  ["eps", "eps", /\beps\b|\bearnings[\s-]?per[\s-]?share\b/],
  ["debt_to_equity", "de", /\bdebts?\b|\bleveraged?\b/],
  ["aum", "aum", /\bassets[\s-]?under[\s-]?management\b|\baum\b/],
  ["expense_ratio", "cost", /\bexpense[\s-]?ratio\b|\bfees?\b|\bcheap(?:est)?[\s-]?etfs?\b/],
  ["tracking_error", "te", /\btracking[\s-]?error\b/],
  // The last price of one share. "Price to earnings" is another figure.
  ["price", "p", /\b(?:prices?|priced|priciest|costliest|most[\s-]?expensive|least[\s-]?expensive)\b(?![\s-]?(?:to|tag))/],
];

const UP = /^(?:low|lower|lowest|less|least|little|no|zero|free|without|small|smaller|smallest|fewest|cheap|cheaper|cheapest|minimum|bottom)$/;
const DOWN = /^(?:high|higher|highest|most|more|big|bigger|biggest|large|largest|great|greatest|good|best|top|maximum|priciest|costliest|expensive|strong)$/;
// "Highest 52 week high" is about the amount, "near 52 week high" about the distance.
const BY_AMOUNT = /^(?:highest|biggest|largest|greatest|lowest|smallest)$/;
// Words that only fill the sentence between "lowest" and "debt".
const NO_DEBT = 0.05;

// What may stand beside "worth over 1 lakh crore". With any other word, an
// industry say, the AI searches.
const ONLY_SIZE = /^(?:stocks?|shares?|compan(?:y|ies)|firms?|businesse?s?|worth|size|valued?|at|of|the|a|with|that|which|are|is|all|show|me|list|big|bigger|large|indian|in|india)$/;

// What may stand beside "price" in a question for a list. Any other word is a
// name: "tcs share price" is about TCS, and nothing is sorted.
const PRICE_TALK = /^(?:prices?|priced|share|stock|etfs?|wise|sort(?:ed)?|by|order|last|latest|current|live|today|todays|now|what|whats|for|and|on|to|give|which|please|rs|inr|an?|exchange|traded|funds?|markets?)$/;

const wordsOf = (s) => s.split(/[\s-]+/).filter(Boolean);

/** The word that says which end comes first: up to three words before the
 *  figure, or the one or two after it ("debt free", "P/E lowest first"). */
function besides(qn, at, len) {
  for (const w of wordsOf(qn.slice(0, at)).slice(-3).reverse()) if (UP.test(w) || DOWN.test(w)) return w;
  for (const w of wordsOf(qn.slice(at + len)).slice(0, 2)) if (UP.test(w) || DOWN.test(w)) return w;
  return null;
}

/**
 * What a question asks to be sorted, or null when it asks for something else
 * (then the AI searches):
 *   { metric, order: "asc" | "desc", kind: "STOCK" | "ETF" | "MF" | null,
 *     near, limits: [{ key, min, max, label }], note }
 * near: sorted by the distance to the highest or lowest price of the year.
 * note: a sentence to say with the list, or null.
 */
export function sortedAsk(query) {
  const qn = norm(query);
  const kind =
    /\bmutual[\s-]?funds?\b|\bmfs?\b|\bsips?\b|\belss\b/.test(qn) ? "MF" :
    /\betfs?\b|\bexchange[\s-]?traded[\s-]?funds?\b/.test(qn) ? "ETF" :
    /\b(?:stocks?|equit(?:y|ies)|shares?)\b/.test(qn.replace(/\b(?:earnings|per)[\s-]share\b|\breturn[\s-]?on[\s-]?equity\b|\bdebt[\s-]?to[\s-]?equity\b/g, " ")) ? "STOCK" :
    null;
  const { rest, limits, debtInRupees } = figureLimits(qn);

  // What is left over with a number is a price: "under 50", "price below 1 lakh".
  const price = { key: "p", min: null, max: null };
  let words = ` ${rest} `, m;
  const taken = (re) => { m = words.match(re); if (m) words = words.replace(m[0], " "); return m; };
  if (taken(new RegExp(String.raw`\b(?:between|from)\s+${AMT}\s+(?:and|to|-)\s+${AMT}`))) {
    const a = parseAmount(m[1]), b = parseAmount(m[2]);
    if (a && b) { price.min = Math.min(a, b); price.max = Math.max(a, b); }
  } else {
    if (taken(new RegExp(String.raw`(?:\b(?:under|below|less than|lower than|within|upto|up to|max|not more than|at most)\s*|<\s*)${AMT}`))) price.max = parseAmount(m[1]);
    if (taken(new RegExp(String.raw`(?:\b(?:above|over|more than|greater than|higher than|at least|min)\s*|>\s*)${AMT}`))) price.min = parseAmount(m[1]);
  }
  const all = price.min != null || price.max != null ? [...limits, price] : limits;

  // "At least 15" is a limit, not the least.
  const plain = qn.replace(/\bat (?:least|most)\b/g, (w) => "_".repeat(w.length));

  // Which figure. One with a word beside it goes before one without.
  let hit = null;
  for (const [metric, key, re] of METRICS) {
    const mm = qn.match(re);
    if (!mm) continue;
    const word = besides(plain, mm.index, mm[0].length) || (key === "p" || key === "cost" ? wordsOf(mm[0]).find((w) => UP.test(w) || DOWN.test(w)) : null);
    const limit = all.find((l) => l.key === key);
    // "Low" of "52 week low" says nothing about the P/E beside it.
    const said = { metric, key, word, limit, phrase: mm[0] };
    if (!hit || (!hit.word && !hit.limit && (word || limit) && key !== "p")) hit = said;
  }
  if (kind === "MF") hit = { metric: "nav", key: "p", word: hit?.word || null, limit: all.find((l) => l.key === "p") || null };
  // "Stocks worth over 1 lakh crore" names no figure, and means the size.
  const worth = limits.find((l) => l.key === "mc");
  if (!hit && worth && wordsOf(rest).every((w) => ONLY_SIZE.test(w))) hit = { metric: "market_cap", key: "mc", word: null, limit: worth };
  if (!hit) return null;
  if (hit.key === "p" && kind !== "MF" && !hit.word && !hit.limit) {
    const left = wordsOf(rest.replace(/\b(small|mid|large)[\s-]?caps?\b/g, "$1cap")).filter((w) => !ONLY_SIZE.test(w) && !PRICE_TALK.test(w));
    if (left.length && !left.some((w) => UP.test(w) || DOWN.test(w))) return null;
  }
  // "Not in debt", "do not have any debt".
  if (hit.key === "de" && !hit.word && !hit.limit && /\bnot\b(?: \w+){0,3} debts?\b/.test(qn)) hit.word = "no";
  const inRupees = hit.key === "de" && !hit.limit ? debtInRupees : "";

  const isYear = hit.key === "hi" || hit.key === "lo";
  const near = isYear && !BY_AMOUNT.test(hit.word || "");
  let order;
  if (near || inRupees === "under") order = "asc";
  else if (hit.word && UP.test(hit.word)) order = "asc";
  else if (hit.word && !/^(?:top|best|good)$/.test(hit.word)) order = "desc";
  else if (hit.limit && hit.limit.max != null) order = "asc";
  else {
    const other = wordsOf(plain).filter((w) => BY_AMOUNT.test(w) || /^(?:cheapest|bottom|least)$/.test(w));
    order = other.some((w) => UP.test(w)) && !other.some((w) => DOWN.test(w)) ? "asc" : "desc";
  }
  // "Debt free", "no debt": hardly any, the same line as in the search box.
  if (hit.key === "de" && !hit.limit && /^(?:no|zero|free|without)$/.test(hit.word || "")) {
    all.push({ key: "de", min: null, max: NO_DEBT, label: "Almost no debt" });
  }
  return { metric: hit.metric, order, kind, near, limits: all, note: inRupees ? DEBT_NOTE : null };
}

/** The address /api/screener is asked at. */
export function screenerUrl(ask, limit = 12) {
  const q = new URLSearchParams({ metric: ask.metric, order: ask.order, limit: String(limit) });
  if (ask.kind) q.set("kind", ask.kind);
  if (ask.near) q.set("near", "1");
  for (const l of ask.limits) {
    if (l.min != null) q.set(`min_${l.key}`, String(l.min));
    if (l.max != null) q.set(`max_${l.key}`, String(l.max));
  }
  return `/api/screener?${q}`;
}
