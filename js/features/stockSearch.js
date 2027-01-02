// =============================================================================
// MARKETS SEARCH ENGINE — runs in the browser, answers in a few milliseconds.
//
// Two layers:
//   1. Understanding: phrases like "under ₹100", "low budget", "best
//      performing", "high dividend", "debt free", "bluechip banks", "stocks
//      like TCS" become filters and a sort order, each shown to the student as
//      a removable chip so they can see how the box read their words.
//   2. Matching: what is left of the query is matched against tickers,
//      company names, initials (SBI, TCS, HUL) and everyday brand names (Jio,
//      Zomato, DMart), tolerating typos ("relaince"), and ranked by how well
//      it matched, with bigger companies first on ties.
//
// Prices and fundamentals come from one cached file (search_snapshot() via
// /api/ai?op=search-snapshot), refreshed after the nightly NSE import; live
// quotes on screen override its price.
// =============================================================================

import { getCanonicalCategory, getInstrument } from "../data/universe.js";
import { serverNow } from "../data/serverTime.js";
import { sharesSince } from "../data/shareEvents.js";
import { dayRule, ofDay } from "../data/dayMoves.js";
import { sizeOf } from "../data/companySize.js";
import { isDefence } from "../data/defence.js";
import { newName, oldCompany, oldNames } from "../data/newNames.js";
import { AMT, DEBT_NOTE, figureLimits, inr, norm, parseAmount } from "./figureWords.js";

// ---------------------------------------------------------------------------
// Snapshot: symbol -> { p, d, r2w, mc, pe, dy, roe, de, b, hi, lo }
let _snap = null;
let _snapAsOf = null;
let _snapPromise = null;
const _snapListeners = new Set();

export function loadSearchSnapshot() {
  if (_snap) return Promise.resolve(_snap);
  if (_snapPromise) return _snapPromise;
  // v=3 (v2 = one char per day; bumped to skip CDN copies cached before BSE closes).
  _snapPromise = fetch("/api/ai?op=search-snapshot&v=3")
    .then(r => (r.ok ? r.json() : Promise.reject(new Error("http_" + r.status))))
    .then(d => {
      const cols = d.cols || [];
      const m = new Map();
      for (const row of d.rows || []) {
        const o = {};
        for (let i = 1; i < cols.length; i++) if (row[i] != null) o[cols[i]] = row[i];
        m.set(row[0], o);
      }
      _snap = m;
      _snapAsOf = d.asOf || null;
      for (const fn of _snapListeners) { try { fn(); } catch {} }
      return m;
    })
    .catch(e => { _snapPromise = null; throw e; });
  return _snapPromise;
}
export function onSearchSnapshot(fn) { _snapListeners.add(fn); return () => _snapListeners.delete(fn); }
export function searchSnapshotReady() { return !!_snap; }
export function searchSnapshotAsOf() { return _snapAsOf; }
/** On the morning of a split the closes in the file are for the old share. */
export function snapOf(sym) {
  const s = _snap?.get(sym) || null, f = s && _snapAsOf ? sharesSince(sym, Date.parse(`${_snapAsOf}T15:30:00+05:30`), +serverNow()) : 1;
  if (f === 1) return s;
  const cut = (v) => (v > 0 ? Math.floor(v * 100 / f + 0.5 + 1e-9) / 100 : v);
  return { ...s, p: cut(s.p), d: 0, hi: cut(s.hi), lo: cut(s.lo) };
}

// Real NSE daily closes for the last ~3 weeks, as a 0-35 shape (the server
// packs each day into one 0-9a-z character). Enough for the small list
// charts, which only show the shape and whether it ended up or down.
const _shapes = new Map();
export function dailyShape(sym) {
  const hit = _shapes.get(sym);
  if (hit) return hit;
  const sk = _snap?.get(sym)?.sk;
  if (!sk || sk.length < 2) return [];
  const out = new Array(sk.length);
  for (let i = 0; i < sk.length; i++) out[i] = parseInt(sk[i], 36);
  _shapes.set(sym, out);
  return out;
}

// ---------------------------------------------------------------------------
// Text helpers (norm, amounts and "P/E under 15" are in figureWords.js)
const NAME_DROP = new Set(["limited", "ltd", "ltd.", "pvt", "private", "the", "co", "corpn", "inc", "plc"]);
const ACRO_SKIP = new Set(["and", "of", "the", "limited", "ltd", "india", "co", "company"]);
function nameWords(name) {
  return norm(name).replace(/[.\-]/g, " ").split(" ").filter(w => w && !NAME_DROP.has(w));
}

// Optimal-string-alignment distance, stops early once it can't be <= max.
function editDistance(a, b, max) {
  const la = a.length, lb = b.length;
  if (Math.abs(la - lb) > max) return max + 1;
  let prev2 = null, prev = new Array(lb + 1), cur = new Array(lb + 1);
  for (let j = 0; j <= lb; j++) prev[j] = j;
  for (let i = 1; i <= la; i++) {
    cur[0] = i;
    let rowMin = cur[0];
    for (let j = 1; j <= lb; j++) {
      const cost = a.charCodeAt(i - 1) === b.charCodeAt(j - 1) ? 0 : 1;
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + cost);
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur[j] = v;
      if (v < rowMin) rowMin = v;
    }
    if (rowMin > max) return max + 1;
    const t = prev2 || new Array(lb + 1);
    prev2 = prev; prev = cur; cur = t;
  }
  return prev[lb];
}

const OTHER_LETTERS = /[^\p{Script=Latin}\P{L}]/u;   // Hindi, Bengali, Tamil ...

// ---------------------------------------------------------------------------
// Everyday names students type -> NSE symbols. Entries whose symbol is not in
// the loaded universe are ignored, so a wrong guess here can't show junk.
const BRANDS = {
  jio: ["JPL", "JIOFIN"], "reliance jio": ["JPL"], "jio platforms": ["JPL"], "jio financial": ["JIOFIN"], ril: ["RELIANCE"],
  airtel: ["BHARTIARTL"], bharti: ["BHARTIARTL"],
  sbi: ["SBIN"], "state bank": ["SBIN"], hul: ["HINDUNILVR"], unilever: ["HINDUNILVR"],
  "l and t": ["LT"], lnt: ["LT"], larsen: ["LT"], "m and m": ["M&M"], mahindra: ["M&M"],
  maruti: ["MARUTI"], suzuki: ["MARUTI"], infosys: ["INFY"], hcl: ["HCLTECH"], "tech mahindra": ["TECHM"],
  "m m fin": ["M&MFIN"], "mahindra fin": ["M&MFIN"],   // "m&m finance": the "and" is gone by then
  "bajaj finance": ["BAJFINANCE"], "bajaj finserv": ["BAJAJFINSV"], "bajaj auto": ["BAJAJ-AUTO"],
  paytm: ["PAYTM"], zomato: ["ETERNAL"], blinkit: ["ETERNAL"], eternal: ["ETERNAL"], swiggy: ["SWIGGY"],
  nykaa: ["NYKAA"], policybazaar: ["POLICYBZR"], dmart: ["DMART"], "d mart": ["DMART"],
  "tata motors": ["TMPV", "TMCV"], tatamotors: ["TMPV", "TMCV"], tanishq: ["TITAN"],
  maggi: ["NESTLEIND"], nestle: ["NESTLEIND"], colgate: ["COLPAL"], fevicol: ["PIDILITIND"], pidilite: ["PIDILITIND"],
  "ola electric": ["OLAELEC"], ola: ["OLAELEC"], vedanta: ["VEDL"], "power grid": ["POWERGRID"],
  "coal india": ["COALINDIA"], bel: ["BEL"], "bharat electronics": ["BEL"], hal: ["HAL"],
  "hindustan aeronautics": ["HAL"], "mazagon dock": ["MAZDOCK"], mazagon: ["MAZDOCK"],
  vodafone: ["IDEA"], "vodafone idea": ["IDEA"], vi: ["IDEA"], "rail vikas": ["RVNL"], lic: ["LICI"],
  indigo: ["INDIGO"], interglobe: ["INDIGO"], zudio: ["TRENT"], westside: ["TRENT"],
  hero: ["HEROMOTOCO"], "royal enfield": ["EICHERMOT"], enfield: ["EICHERMOT"], eicher: ["EICHERMOT"],
  oyo: ["PRISMOYO"], taj: ["INDHOTEL"], "taj hotels": ["INDHOTEL"], "taj hotel": ["INDHOTEL"],
  ultratech: ["ULTRACEMCO"], "sun pharma": ["SUNPHARMA"], "dr reddy": ["DRREDDY"], "dr reddys": ["DRREDDY"],
  apollo: ["APOLLOHOSP"], jockey: ["PAGEIND"], dominos: ["JUBLFOOD"], "dominos pizza": ["JUBLFOOD"],
  zee: ["ZEEL"], pvr: ["PVRINOX"], inox: ["PVRINOX"], "angel one": ["ANGELONE"], "angel broking": ["ANGELONE"],
  "asian paints": ["ASIANPAINT"], "hdfc bank": ["HDFCBANK"], "icici bank": ["ICICIBANK"], "kotak bank": ["KOTAKBANK"],
  "axis bank": ["AXISBANK"], "yes bank": ["YESBANK"], "tata steel": ["TATASTEEL"], "tata power": ["TATAPOWER"],
  "jsw steel": ["JSWSTEEL"], "adani ports": ["ADANIPORTS"], "adani green": ["ADANIGREEN"], "adani power": ["ADANIPOWER"],
  "adani enterprises": ["ADANIENT"], "indian oil": ["IOC"], iocl: ["IOC"], bpcl: ["BPCL"], hpcl: ["HINDPETRO"],
  "bank of baroda": ["BANKBARODA"], bob: ["BANKBARODA"], pnb: ["PNB"], "punjab national": ["PNB"],
  "hindustan zinc": ["HINDZINC"], "bharat petroleum": ["BPCL"], mrf: ["MRF"], groww: ["GROWW"],
  "urban company": ["URBANCO"], lenskart: ["LENSKART"], mobikwik: ["MOBIKWIK"], "hyundai": ["HYUNDAI"],
  "tata consultancy": ["TCS"], "tata elxsi": ["TATAELXSI"], "tata chemicals": ["TATACHEM"],
  "tata communications": ["TATACOMM"], "tata consumer": ["TATACONSUM"], "tata tea": ["TATACONSUM"],
};
// Old names that teens still search by.
const FORMER = { zomato: ["ETERNAL"], ltimindtree: ["LTM"], tatamotors: ["TMPV", "TMCV"], "tata motors": ["TMPV", "TMCV"], "one97": ["PAYTM"], "fsn": ["NYKAA"], "pb fintech": ["POLICYBZR"] };

// ---------------------------------------------------------------------------
// Understanding layer. Each rule turns a phrase into a filter or sort and a
// chip. `ambiguous` rules (sector words) only filter when no other words are
// left, so "tata power" still finds Tata Power by name.
const SECTOR_WORDS = [
  [/\b(banks?|banking|psu banks?|private banks?)\b/, "Banking"],
  [/\b(it|tech|technology|software|saas|it services)\b/, "IT"],
  [/\b(pharma|pharmaceuticals?|drugs?|medicines?)\b/, "Pharma"],
  [/\b(auto|automobiles?|cars?|vehicles?|ev|evs|electric vehicles?|bikes?|two wheelers?)\b/, "Auto"],
  [/\b(fmcg|consumer goods|food|foods|beverages?)\b/, "FMCG"],
  [/\b(metals?|steel|aluminium|aluminum|copper|mining|zinc)\b/, "Metals"],
  [/\b(oil|gas|oil and gas|petroleum|refiners?|refinery)\b/, "Oil & Gas"],
  [/\b(power|electricity|utilities|utility|renewables?|solar|green energy|energy)\b/, "Power"],
  [/\b(real estate|realty|property|housing|builders?)\b/, "Real Estate"],
  [/\b(cement)\b/, "Cement"],
  [/\b(telecom|telecommunications?|5g)\b/, "Telecom"],
  [/\b(insurance|insurers?)\b/, "Insurance"],
  [/\b(nbfcs?|lenders?|lending|finance companies)\b/, "NBFC"],
  [/\b(chemicals?|specialty chemicals?|fertili[sz]ers?|agro ?chemicals?|paints?)\b/, "Chemicals"],
  [/\b(infra|infrastructure|construction|epc|railways?|rail)\b/, "Infrastructure"],
  [/\b(defen[cs]e|military)\b/, "Defence"],
  [/\b(healthcare|hospitals?|diagnostics?)\b/, "Healthcare"],
  [/\b(retail|retailers?|e ?commerce|shopping)\b/, "Retail"],
  [/\b(aviation|airlines?)\b/, "Aviation"],
  [/\b(textiles?|apparel|clothing)\b/, "Textiles"],
  [/\b(jewell?ery|gold jewell?ery)\b/, "Jewellery"],
  [/\b(consumer durables|electronics|appliances?)\b/, "Consumer Durables"],
  [/\b(financial services|brokers?|exchanges?|amcs?|fintech)\b/, "Financial Services"],
];

const STOP = new Set(("best good great top nice stock stocks share shares equity equities company companies firm firms " +
  "buy buying to for in on of the a an with and or me show list find give which what whats some any should i can " +
  "invest investing investment investments now right currently india indian nse bse market markets rate " +
  "beginner beginners student students new newbie long short term longterm shortterm this year years month months week " +
  "worth recommended recommend suggest suggestions options option kaun konsa kon sa accha acche achha achhe " +
  "wala wale ke ki ka me hai mein sabse that are is be to my portfolio buy sell " +
  "most least more less very much many highest lowest high low max min maximum minimum lot lots amount " +
  "has have having who whose where how why does do did get got from by at as it's its their them they " +
  "please pls plz tell know about all price prices priced").split(" "));


const FUND_WORDS = /\b(etfs?|exchange traded funds?|mfs?|sips?|elss|funds?)\b/;

// "Nifty 50 etf": funds whose name says they follow that index. "Nifty 500",
// "Nifty Next 50" and "Nifty 50 Equal Weight" are other indices; the last kind
// is shown too when the student types such a word.
const OFFSHOOT = "equal|value|next|shariah";
const followRe = (index, offshoots) => new RegExp(index + "(?![0-9]" + (offshoots ? "" : "|" + OFFSHOOT) + ")");
const joinedName = (it) => String(it.name || "").toLowerCase().replace(/[^a-z0-9]/g, "");

// "Index fund" means the index mutual funds and the ETFs that follow an index.
// The list has no field for that. An ETF is named after what it follows.
const NO_INDEX = ["gold", "silver", "liq", "commodity", "overnight", "1d rate"];
export function followsAnIndex(it) {
  if (it.kind === "ETF") {
    const t = `${it.symbol} ${it.name || ""}`.toLowerCase();
    return !NO_INDEX.some(w => t.includes(w));
  }
  return it.kind === "MF" && (it.category === "Index" || /index fund/i.test(it.category || ""));
}

// "Small cap", "quality" and the like stand in the names of funds. Beside "fund"
// or the name of a fund house they are part of the name, not the size or the
// figures of a company, and no fund has those.
const IN_FUND_NAMES = /\b(?:(?:small|mid|large) ?caps?|blue ?chips?|nifty ?100|quality|momentum|low volatility|dividend yield)\b/g;
const oneWord = (w) => w.replace(/^(small|mid|large|blue) ?(cap|chip)s?$/, "$1$2");
const PLAIN = { chips: [], f: { limits: [] }, sort: null, kind: null, note: null, like: null, sectors: [], sharesOnly: false };

// "Top 10 stocks", "10 best banks": how many, not a name. "Nifty Top 10 Equal
// Weight" is an index, "Nifty 50 stocks" too. The Sensex always has 30.
function withoutCount(s) {
  if (/\b(?:equal|(?:nifty|bse) top)\b/.test(s)) return s;
  return s.replace(/\bsensex 30\b/g, "sensex").replace(/\b(top|best|first|biggest|largest) \d{1,3}\b/g, "$1").replace(/\b\d{1,3} (?=(?:top|best|biggest|largest)\b)/g, "")
    .replace(/(\b(?:nifty|next|bse|sensex) )?\b\d{1,3} (?=(?:stocks?|shares?|companies|banks)\b)/g, (all, index) => (index ? all : ""));
}

function understand(qn, aFund = FUND_WORDS.test(qn)) {
  const names = [];
  let rest;
  const chips = [];
  const f = {};          // filters
  let sort = null;       // { key, dir, label }
  let kind = null;
  let note = null;
  const take = (re) => {
    const m = rest.match(re);
    if (!m) return null;
    rest = rest.replace(m[0], " ");
    return m;
  };

  // "P/E under 15", "dividend above 3%": the number belongs to the figure.
  // A figure with a limit is no part of a fund's name: "dividend yield above 3% etf".
  const figures = figureLimits(qn), words = figures.limits.length || figures.debtInRupees ? figures.rest : qn;
  rest = ` ${aFund ? words.replace(IN_FUND_NAMES, (w) => `~${names.push(oneWord(w)) - 1}~`) : words} `;
  if (figures.debtInRupees) note = DEBT_NOTE;
  f.limits = [];
  for (const l of figures.limits) {
    if (l.key === "eps" || l.key === "pb") {
      note = `This list has no ${l.key === "eps" ? "profit per share" : "price to book"}. Type "highest ${l.key === "eps" ? "EPS" : "price to book"}" and tap Ask Saathi.`;
      continue;
    }
    f.limits.push(l);
    chips.push({ id: { dy: "div", de: "debt", b: "beta", mc: "worth" }[l.key] || l.key, label: l.label, phrase: l.phrase });
    if (l.key === "dy" && l.min != null) sort = { key: "dy", dir: -1, label: "Highest dividend first" };
  }
  const limited = (key) => f.limits.some((l) => l.key === key);

  // Price range
  let m;
  if ((m = take(new RegExp(String.raw`\b(?:between|from)\s+${AMT}\s+(?:and|to|-)\s+${AMT}`)))) {
    const a = parseAmount(m[1]), b = parseAmount(m[2]);
    if (a && b) { f.pMin = Math.min(a, b); f.pMax = Math.max(a, b); chips.push({ id: "price", label: `Price ${inr(f.pMin)}–${inr(f.pMax)}`, phrase: m[0].trim() }); }
  }
  // "50 to 100", "50-100", "5-10k"
  if (f.pMax == null && (m = rest.match(new RegExp(String.raw`(?:^|\s)${AMT}\s*(?:to|-)\s*${AMT}(?!\s*(?:%|per|years?|yrs?|months?|weeks?|days?|x\b))(?=\s|$)`))) && !/\b(?:nifty|next|bse|sensex|top|fy)$/.test(rest.slice(0, m.index))) {
    const b = parseAmount(m[2]), unit = /[a-z]+$/.exec(m[2].trim())?.[0];
    const a = parseAmount(unit && /^\d+(?:\.\d+)?$/.test(m[1].trim()) && parseFloat(m[1]) < parseFloat(m[2]) ? m[1].trim() + unit : m[1]);
    if (a < b) { rest = rest.replace(m[0], " "); f.pMin = a; f.pMax = b; chips.push({ id: "price", label: `Price ${inr(a)}–${inr(b)}`, phrase: m[0].trim() }); }
  }
  if (f.pMax == null && (m = take(new RegExp(String.raw`(?:\b(?:under|below|less than|lower than|within|upto|up to|max|maximum|cheaper than|at most|andar)\s*|<\s*)${AMT}`)))) {
    const a = parseAmount(m[1]);
    if (a) { f.pMax = a; chips.push({ id: "price", label: `Price under ${inr(a)}`, phrase: m[0].trim() }); }
  }
  if (f.pMin == null && (m = take(new RegExp(String.raw`(?:\b(?:above|over|more than|greater than|min|minimum|at least|costlier than)\s*|>\s*)${AMT}`)))) {
    const a = parseAmount(m[1]);
    if (a) { f.pMin = a; chips.push({ id: "pricemin", label: `Price over ${inr(a)}`, phrase: m[0].trim() }); }
  }
  if (f.pMax == null && (m = rest.match(new RegExp(String.raw`\b${AMT}\s*(?:rs|rupees?|rupay|ka|ke|wale|wala)?\s*(?:stocks?|shares?)\b`))) && /rs|rupee|rupay|ka|ke|wal/.test(m[0])) {
    take(m[0]);
    const a = parseAmount(m[1]);
    if (a) { f.pMax = a; chips.push({ id: "price", label: `Price under ${inr(a)}`, phrase: m[0].trim() }); }
  }
  if (!limited("pe") && (m = take(/\b(low|cheap)[\s-]*(p\/?e|pe ratio|valuations?)\b|\b(undervalued|value stocks?|value picks?)\b/))) {
    f.peMax = 18; chips.push({ id: "pe", label: "P/E under 18", phrase: m[0].trim() });
  }
  if ((m = take(/\bpenny\b(\s+stocks?)?/))) {
    f.pMax = Math.min(f.pMax ?? 1e9, 20);
    chips.push({ id: "price", label: "Penny stocks: under ₹20, very risky", phrase: m[0].trim() });
  }
  if (f.pMax == null && (m = take(/\b(low|small|tight|limited|less|kam)\s*(budget|money|paisa|price|priced|cost)\b|\b(budget|affordable|cheap|cheapest|inexpensive|pocket friendly|sasta|saste|sasti|low price|low priced|lowest price)\b/))) {
    f.pMax = 500;
    chips.push({ id: "price", label: "Price under ₹500", phrase: m[0].trim() });
    if (!sort) note = "Cheaper shares aren't better value by themselves. These are sorted biggest company first, so well-known names come before tiny ones.";
  }
  else if (f.pMax != null) take(/\b(?:sasta|saste|sasti|cheap|cheapest|affordable|low price|low priced)\b/);   // the price says it
  rest = withoutCount(rest);
  if ((m = take(/\b(expensive|costly|costliest|priciest|highest price|high price|mehenga|mehnge)\b/))) {
    sort = { key: "p", dir: -1, label: "Highest share price first" };
    chips.push({ id: "sort", label: sort.label, phrase: m[0].trim() });
  }

  // Performance / movement
  if ((m = take(/\b(?:today ?s? )?(top )?(gainers?|gaining|up today|green today|rising today|winners today|best today|today'?s? (top(?!\s+losers?)|best|winners|gainers))(?:\s+(?:of\s+)?today)?\b/))) {
    sort = { key: "d", dir: -1, label: ofDay("Up the most", dayRule(_snapAsOf).word) };
    chips.push({ id: "sort", label: sort.label, phrase: m[0].trim() });
  } else if ((m = take(/\b(?:today ?s? )?(top )?(losers?|losing|falling|fell|down today|red today|crash(ing|ed)?|worst today|today'?s? (worst|losers))(?:\s+(?:of\s+)?today)?\b/))) {
    sort = { key: "d", dir: 1, label: ofDay("Down the most", dayRule(_snapAsOf).word) };
    chips.push({ id: "sort", label: sort.label, phrase: m[0].trim() });
  } else if ((m = take(/\b(high|best|top|strong|good|great)[\s-]*(perform\w*|returns?|growth|growing|gain\w*)\b|\b(perform(ing|ers?)|outperform\w*|momentum|trending|hot|rising|going up|uptrend|bullish|multibaggers?|winners|growing fast|fast growing|high growth|rocket(ing)?)\b/))) {
    sort = { key: "r2w", dir: -1, label: "Up the most in 2 weeks" };
    chips.push({ id: "sort", label: sort.label, phrase: m[0].trim() });
    note = "Past gains don't predict the future. A stock that jumped in the last 2 weeks can just as easily fall next.";
  } else if ((m = take(/\b(worst|poor|bad|weak)[\s-]*(perform\w*|returns?)\b|\b(underperform\w*|downtrend|bearish|beaten down)\b/))) {
    sort = { key: "r2w", dir: 1, label: "Down the most in 2 weeks" };
    chips.push({ id: "sort", label: sort.label, phrase: m[0].trim() });
  }
  if ((m = take(/\b(near|at|close to|hitting)?\s*(52[\s-]?(week|wk|w)[\s-]?high|year high|all[\s-]?time[\s-]?high|ath)\b/))) {
    sort = { key: "nearHi", dir: -1, label: "Closest to 52-week high" };
    chips.push({ id: "sort", label: sort.label, phrase: m[0].trim() });
    if (/all|ath/.test(m[2])) note = "We know the highest price of the last year, not of all time. This list goes by the last year.";
  } else if ((m = take(/\b(near|at|close to|hitting)?\s*(52[\s-]?(week|wk|w)[\s-]?low|year low)\b|\b(discount(ed)?|dips?|fallen|beaten|bottomed|sale)\b/))) {
    sort = { key: "nearLo", dir: -1, label: "Closest to 52-week low" };
    chips.push({ id: "sort", label: sort.label, phrase: m[0].trim() });
  }

  // "company with most debt", "highest pe", "lowest roe", "least volatile":
  // a direction word, up to three filler words, then a measure.
  const METRICS = [
    [/(debts?|loans?|borrowings?|borrowed|leverage[d]?|debt to equity|d\/?e)/, "de", "debt", "Most debt first (debt compared to the company's own money)", "Least debt first (debt compared to the company's own money)"],
    [/(p\/?e|pe ratio|price to earnings|valuations?)/, "pe", "pe", "Highest P/E first", "Lowest P/E first"],
    [/(roe|return on equity|profitab\w*)/, "roe", "roe", "Highest return on equity first", "Lowest return on equity first"],
    [/(dividends?|dividend yield|yield|payouts?)/, "dy", "div", "Highest dividend first", "Lowest dividend first"],
    [/(volatil\w*|beta|risk\w*|swings?)/, "b", "beta", "Swings the most first", "Swings the least first"],
    [/(valuable|valued|market cap\w*|mcap|market value)/, "mc", "size", "Biggest company first", "Smallest company first"],
  ];
  for (const [mre, key, id, hiLabel, loLabel] of METRICS) {
    const re = new RegExp(String.raw`\b(most|highest|max(?:imum)?|biggest|largest|more|greatest|top|least|lowest|min(?:imum)?|smallest|fewest|less)\s+(?:\w+\s+){0,3}?` + mre.source + String.raw`\b`);
    if ((m = take(re))) {
      const up = !/^(least|lowest|min|minimum|smallest|fewest|less)$/.test(m[1]);
      sort = { key, dir: up ? -1 : 1, label: up ? hiLabel : loLabel };
      chips.push({ id: "sort", label: sort.label, phrase: m[0].trim() });
      break;
    }
  }

  // Size / quality / income
  if ((m = take(/\bnifty ?50\b|\bsensex\b/))) {
    if (aFund) {
      // Funds are in no index, so the size filter hid them all.
      f.follows = m[0] === "sensex" ? "sensex" : "nifty50";
      f.offshoots = new RegExp("\\b(" + OFFSHOOT + ")\\b").test(rest);
      chips.push({ id: "index", label: f.follows === "sensex" ? "Sensex funds" : "Nifty 50 funds", phrase: m[0].trim() });
    } else {
      f.tierMin = 5; chips.push({ id: "size", label: "Nifty 50 companies", phrase: m[0].trim() });
      if (m[0] === "sensex") note = "We have no list of the 30 Sensex companies. These are the 50 of the Nifty 50.";
    }
  } else if ((m = take(/\b(large|mega) ?caps?\b/))) {
    f.cap = "large"; chips.push({ id: "size", label: "Large companies", phrase: m[0].trim() });
  } else if ((m = take(/\b(blue ?chips?|big|biggest|largest|giants?|top companies|well known|famous|established|safe|safest|stable|reliable|trusted|for beginners?|beginner friendly|nifty ?100)\b/))) {
    f.tierMin = 4; chips.push({ id: "size", label: "Big, established companies", phrase: m[0].trim() });
  } else if ((m = take(/\bmid ?caps?\b/))) {
    f.cap = "mid"; chips.push({ id: "size", label: "Mid-sized companies", phrase: m[0].trim() });
  } else if ((m = take(/\bsmall ?caps?\b|\bsmall companies\b|\bmicro ?caps?\b/))) {
    f.cap = "small"; chips.push({ id: "size", label: "Small companies", phrase: m[0].trim() });
  }
  if (!limited("dy") && (m = take(/\b(high )?(dividends?|dividend yield|yield|passive income|income|payouts?)\b/))) {
    f.dyMin = 2; if (!sort) sort = { key: "dy", dir: -1, label: "Highest dividend first" };
    chips.push({ id: "div", label: "Dividend 2%+ a year", phrase: m[0].trim() });
  }
  if (!limited("de") && (m = take(/\b(low|less|little|zero|no|without|without any|not in)[\s-]*(debt|loans?|borrowings?)\b|\bdebt[\s-]*free\b/))) {
    f.deMax = /zero|no|free|without/.test(m[0]) ? 0.05 : 0.3;
    chips.push({ id: "debt", label: f.deMax < 0.1 ? "Almost no debt" : "Low debt", phrase: m[0].trim() });
  }
  if (!limited("roe") && (m = take(/\b(high )?(roe|return on equity)\b|\b(profitable|quality|efficient|strong fundamentals|good fundamentals)\b/))) {
    f.roeMin = 15; chips.push({ id: "roe", label: "Return on equity 15%+", phrase: m[0].trim() });
  }
  if ((m = take(/\b(low|less|lower)[\s-]*(risk|volatility|volatile|beta)\b|\b(defensive|steady)\b/))) {
    f.betaMax = 0.9; chips.push({ id: "beta", label: "Moves less than the market", phrase: m[0].trim() });
  } else if ((m = take(/\b(high|more|higher)[\s-]*(risk|volatility|beta)\b|\b(risky|volatile|aggressive)\b/))) {
    f.betaMin = 1.3; chips.push({ id: "beta", label: "Moves more than the market", phrase: m[0].trim() });
  }

  if ((m = take(/\b(all|any|every)[\s-]*(sizes?|companies)\b|\binclude small\b/))) f.allSizes = true;

  // Kind
  if ((m = take(/\b(mutual funds?|mfs?|sips?)\b/))) { kind = "MF"; chips.push({ id: "kind", label: "Mutual funds", phrase: m[0].trim() }); }
  // "elss" stays in the words: it is in the funds' names. Taken out, it listed every fund.
  else if ((m = rest.match(/\belss\b/))) { kind = "MF"; chips.push({ id: "kind", label: "Mutual funds", phrase: "elss" }); }
  else if ((m = take(/\b(etfs?|exchange traded funds?|index funds?)\b/) || (f.follows && take(/\bfunds?\b/)))) {
    kind = m[0].startsWith("e") ? "ETF" : "INDEX";
    chips.push({ id: "kind", label: kind === "INDEX" ? "Index funds" : "ETFs", phrase: m[0].trim() });
  }
  rest = rest.replace(/~(\d+)~/g, (_, i) => names[i]);
  // "stocks"/"shares" stay in the text (they are filler words) but mean
  // companies only: no funds in "low budget stocks". Of an index we do not know
  // ("nifty 500 stocks") the funds are all there is.
  const aList = !kind && /\b(stocks?|shares?|equit(y|ies)|compan(y|ies))\b/.test(rest), ofIndex = aList && /\b(?:nifty|bse \d)/.test(rest), sharesOnly = aList && !ofIndex;

  // "stocks like TCS" / "similar to infosys" / "alternatives to zomato"
  let like = null;
  if ((m = take(/\b(?:like|similar to|similar|alternatives? (?:to|for)|competitors? (?:of|to)|peers? (?:of|to)|rivals? (?:of|to))\s+([a-z0-9&.\- ]{2,30}?)\s*$/))) {
    like = m[1].trim();
  }

  // Sector words: soft unless nothing else is left.
  const sectors = [];
  for (const [re, cat] of SECTOR_WORDS) {
    const mm = rest.match(re);
    if (mm) sectors.push({ cat, phrase: mm[0], re });
  }
  return { rest: rest.replace(/\s+/g, " ").trim(), chips, f, sort, kind, note, like, sectors, sharesOnly, aKind: ofIndex || kind === "INDEX" || (kind === "ETF" && names.length > 0) };
}

// ---------------------------------------------------------------------------
// Index over the instrument list (rebuilt when the list changes).
let _idx = null;

// A generator, so that warming it up can pause between slices (warmSearchIndex).
function* indexSteps(list) {
  const vocab = new Map();          // word -> [[id, field], ...]
  const add = (w, id, field) => {
    if (!w) return;
    let p = vocab.get(w);
    if (!p) { p = []; vocab.set(w, p); }
    p.push(id, field);
  };
  const bySym = new Map();
  const compact = new Array(list.length);
  const symc = new Array(list.length);
  const words = new Array(list.length);
  // Whole names and tickers of companies, and what a name starts with in whole words.
  const names = new Map(), starts = new Map(), tickers = [];
  const into = (map, key, id) => { const ids = map.get(key); if (!ids) map.set(key, [id]); else if (!ids.includes(id)) ids.push(id); };
  const learn = (key, id) => into(names, key, id);
  const learnStarts = (ws, id) => { for (let i = 2, s = ws[0]; i < ws.length; i++) into(starts, s += " " + ws[i - 1], id); };
  for (let id = 0; id < list.length; id++) {
    if (id % 100 === 99) yield;
    const it = list[id];
    const sym = String(it.symbol || "").toLowerCase();
    bySym.set(it.symbol, id);
    const ws = nameWords(it.name || it.symbol);
    words[id] = ws;
    compact[id] = ws.join("");
    symc[id] = it.kind === "MF" ? "" : sym.replace(/[^a-z0-9]/g, "");
    if (it.kind !== "MF") add(sym, id, 4);
    const symClean = sym.replace(/[^a-z0-9]/g, "");
    if (symClean !== sym && it.kind !== "MF") add(symClean, id, 4);
    ws.forEach((w, i) => add(w.replace(/[.\-]/g, ""), id, i === 0 ? 3 : 2));
    if (it.kind === "EQUITY") {
      learn(compact[id], id);
      learnStarts(ws, id);
      tickers.push([sym.includes("&") ? sym.replace(/&/g, "and").replace(/[^a-z0-9]/g, "") : symc[id], id]);
    } else ws.forEach((w, i) => {
      // "Small Cap" and "Smallcap" are one word, "Nifty100" is two. Large cap funds
      // were called bluechip funds.
      const cap = /^(small|mid|large)(cap)?$/.exec(w);
      if (cap && (cap[2] || ws[i + 1] === "cap")) {
        if (!cap[2]) add(cap[1] + "cap", id, 2);
        if (cap[1] === "large" && !ws.some(x => x.startsWith("mid"))) add("bluechip", id, 2);
      } else if (/^nifty\d/.test(w)) { add("nifty", id, 2); add(w.slice(5), id, 2); }
    });
    const acro = ws.filter(w => !ACRO_SKIP.has(w)).map(w => w[0]).join("");
    if (acro.length >= 2 && acro.length <= 6 && it.kind !== "MF") add(acro, id, 1);
  }
  const aliasHits = new Map();      // alias phrase -> ids
  for (const [phrase, syms] of [...Object.entries(BRANDS), ...Object.entries(FORMER)]) {
    const ids = syms.map(s => bySym.get(s)).filter(x => x != null);
    if (ids.length) aliasHits.set(phrase, ids);
    if (ids.length && !phrase.includes(" ")) for (const id of ids) add(phrase, id, 5);
  }
  // A share with a new name is found by its old one too. The old company name
  // stands in newNames.js, or for a year in the list.
  const oldWords = [];
  for (const old of oldNames()) {
    const id = bySym.get(newName(old)?.symbol);
    if (id == null || bySym.has(old)) continue;
    add(old.toLowerCase(), id, 5);
    aliasHits.set(old.toLowerCase(), [id]);
    const was = getInstrument(old), name = oldCompany(old) || (was?._stub || was?.kind !== "EQUITY" ? "" : was.name);
    if (!name) continue;
    const ws = nameWords(name);
    oldWords.push([id, ws]);
    for (const w of ws) if (!words[id].includes(w)) add(w, id, 2);
  }
  // A name of today goes before a ticker, and both before a name that was given up.
  for (const [key, id] of tickers) if (!names.has(key)) learn(key, id);
  for (const [id, ws] of oldWords) {
    const was = ws.join(" ");
    // "Career Point" is also how the name of its daughter starts: then both fit.
    if (starts.get(was)?.some(x => x !== id)) into(starts, was, id); else if (!names.has(ws.join(""))) learn(ws.join(""), id);
    learnStarts(ws, id);
  }
  const sorted = [...vocab.keys()].sort();
  const byLen = [];
  for (const w of sorted) (byLen[w.length] || (byLen[w.length] = [])).push(w);
  return { list, vocab, sorted, byLen, bySym, compact, symc, words, names, starts, oldWords: new Map(oldWords), aliasHits, n: list.length, first: list[0], last: list[list.length - 1] };
}
const indexed = (list) => !!_idx && _idx.n === list.length && _idx.first === list[0] && _idx.last === list[list.length - 1];
function indexFor(list) {
  if (!indexed(list)) { const it = indexSteps(list); let r; do r = it.next(); while (!r.done); _idx = r.value; }
  return _idx;
}

// "what is the price of tcs", "nse share price": the words around a name. Not
// "stocks" and "shares", those mean a list.
const BEFORE = /^(?:what|whats|is|the|current|live|todays?|share|stock|price|rate|of|show|me|tell|about)$/;
const AFTER = /^(?:share|stock|price|rate|today|now|live|current)$/;

/** The words of a company's whole name, a former one, its ticker or the start
 *  of its name: { words, ids, whole, asPrice }, or null. Such a name
 *  goes before filler, industry and figure words: "Bank of India", "NSE". */
function companyName(ix, qn) {
  const typed = nameWords(qn), ltd = /\b(?:limited|ltd)\b/.test(qn), forms = [typed];
  let bare = typed;
  const less = (off, rest) => { const was = bare; while (bare.length > 1 && off(bare)) bare = rest(bare); if (bare !== was) forms.push(bare); };
  less((w) => AFTER.test(w[w.length - 1]), (w) => w.slice(0, -1));
  less((w) => BEFORE.test(w[0]), (w) => w.slice(1));      // after that: "Share India Securities share price"
  for (const words of forms) {
    // "Blue chip" is a size, and the ticker of a tiny company.
    if (!words.join(" ").replace(IN_FUND_NAMES, "").trim()) continue;
    const ids = ix.names.get(words.join("")), asPrice = words !== typed;
    if (ids && (words.length > 1 || ltd || STOP.has(words[0]) || SECTOR_WORDS.some(([re]) => words[0].match(re)?.[0] === words[0]))) return { words, ids, whole: true, asPrice, both: words.length === 1 && !ltd && !STOP.has(words[0]) };
    const begin = !ids && words.length > 1 && ix.starts.get(words.join(" "));
    if (begin) return { words, ids: begin, whole: false, asPrice };
  }
  return null;
}

const TODAY = new Set(["today", "aaj"]);
// "sbi small cap", "uti nifty 50", "nifty 100 quality 30": with a fund or ETF that carries all the words.
function isFundName(ix, qn) {
  if (FUND_WORDS.test(qn)) return true;
  if (/\b(stocks?|shares?|equit(y|ies)|compan(y|ies))\b/.test(qn) || !/\b((small|mid|large) ?caps?|blue ?chips?|nifty ?\d+|sensex)\b/.test(qn)) return false;
  const words = qn.replace(/\bnifty(\d+)\b/g, "nifty $1").replace(IN_FUND_NAMES, oneWord).split(" ").filter(w => !STOP.has(w) && !TODAY.has(w));
  // The number of the index itself is nothing of its own, the 150 in "nifty midcap 150" is.
  const own = words.join(" ").replace(/\bnifty \d+\b/g, "nifty").split(" ").filter(w => !/^((small|mid|large)cap|bluechip|nifty|50|sensex|30)$/.test(w)).join(" ");
  if (!own || !SECTOR_WORDS.reduce((s, [re]) => s.replace(new RegExp(re.source, "g"), " "), own).trim()) return false;
  const withWord = words.map((w) => {
    const p = ix.vocab.get(w) || [], ids = new Set();
    for (let i = 0; i < p.length; i += 2) if (ix.list[p[i]].kind !== "EQUITY") ids.add(p[i]);
    return ids;
  });
  return [...withWord[0]].some(id => withWord.every(s => s.has(id)));
}

function lowerBound(arr, x) {
  let lo = 0, hi = arr.length;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (arr[mid] < x) lo = mid + 1; else hi = mid; }
  return lo;
}

const INSIDE = 30;
const FIELD_W = { 5: 1.0, 4: 1.0, 3: 0.85, 2: 0.7, 1: 0.8 };

// Scores for one query word: Map id -> best score.
function matchToken(ix, t, allowFuzzy) {
  const out = new Map();
  const put = (w, base) => {
    const p = ix.vocab.get(w);
    if (!p) return;
    for (let i = 0; i < p.length; i += 2) {
      const s = base * FIELD_W[p[i + 1]];
      if ((out.get(p[i]) || 0) < s) out.set(p[i], s);
    }
  };
  // exact
  put(t, 100);
  // prefix
  if (t.length >= 1) {
    let i = lowerBound(ix.sorted, t);
    let n = 0;
    for (; i < ix.sorted.length && ix.sorted[i].startsWith(t) && n < 4000; i++, n++) {
      const w = ix.sorted[i];
      if (w === t) continue;
      put(w, 45 + 35 * (t.length / w.length));
    }
  }
  // inside joined names and tickers: "bajajfin", "hdfcbank", "bees" in NIFTYBEES
  if (t.length >= 3) {
    for (let id = 0; id < ix.compact.length; id++) {
      if (out.has(id)) continue;
      if ((t.length >= 4 && ix.compact[id].includes(t)) || ix.symc[id].includes(t)) out.set(id, INSIDE);
    }
  }
  // typos
  if (allowFuzzy && t.length >= 3 && !/^\d+$/.test(t)) {
    const max = t.length >= 8 ? 2 : 1;
    for (let len = t.length - max; len <= t.length + max; len++) {
      for (const w of ix.byLen[len] || []) {
        if (w[0] !== t[0] && w[1] !== t[1]) continue;
        const d = editDistance(t, w, max);
        if (d > 0 && d <= max) put(w, d === 1 ? 38 : 24);
        // One letter off in a long word, the first letter right: surely meant.
        if (d === 1 && t.length >= 5 && w[0] === t[0]) ix.vocab.get(w).forEach((id, i) => { if (i % 2 === 0) (out.meant ||= new Set()).add(id); });
      }
    }
  }
  return out;
}

function suggestWord(ix, t) {
  if (t.length < 3) return null;
  let best = null, bestD = 3, bestN = 0;
  for (let len = Math.max(3, t.length - 2); len <= t.length + 2; len++) {
    for (const w of ix.byLen[len] || []) {
      if (w[0] !== t[0] && w[1] !== t[1] && w[0] !== t[1]) continue;
      const d = editDistance(t, w, 2);
      if (d > 2) continue;
      // A short word with another letter in it is another word: "amul" is no "atul".
      if (t.length < 5 ? new Set(t + w).size !== new Set(t).size : t.length === 5 && d > 1) continue;
      const n = ix.vocab.get(w).length;
      if (d < bestD || (d === bestD && n > bestN)) { best = w; bestD = d; bestN = n; }
    }
  }
  return bestD <= 2 ? best : null;
}

function tierOf(it) {
  const n = Number(it.idx) || 0;
  if (n & 1) return 5; if (n & 2) return 4; if (n & 8) return 3; if (n & 4) return 2; if (n & 16) return 1; return 0;
}
function prominence(it, s) {
  return tierOf(it) * 4 + (s?.mc ? Math.log10(s.mc + 1) * 1.5 : 0) + (it.kind === "MF" ? -25 : 0)
    - (it.kind === "EQUITY" && /DVR/.test(it.symbol) ? 1 : 0);   // the ordinary share before its twin with other votes
}

// ---------------------------------------------------------------------------
/**
 * search(query, universe, { filter, priceOf, changeOf })
 *   universe: the full instrument list (a stable array, indexed once).
 *   filter:   optional instrument -> bool for the open tab / sector pill.
 * Returns { results, chips, sortLabel, note, didYouMean, kind, needsSnapshot,
 *           strong, understood }
 */
/** Build the index ahead of the first keystroke, 12 ms at a time: in one go it
 *  held a phone for more than a second, and a tap in that second had to wait. */
let _warm = 0;
export function warmSearchIndex(list) {
  if (!list?.length || indexed(list)) return;
  const mine = ++_warm, it = indexSteps(list);
  const step = () => {
    if (mine !== _warm || indexed(list)) return;     // a newer list, or a search needed it at once
    const until = performance.now() + 12;
    let r;
    do r = it.next(); while (!r.done && performance.now() < until);
    if (r.done) _idx = r.value; else setTimeout(step, 16);
  };
  step();
}

export function search(query, list, opts = {}) {
  const keep = opts.filter || null;
  const t0 = performance.now();
  const qn = norm(query).replace(/\b(price|rate|share|stock) (?:today|now)\b/g, "$1");   // "tcs price today"
  const res = { results: [], chips: [], sortLabel: null, note: null, didYouMean: null, kind: null, needsSnapshot: false, strong: false, understood: false, ms: 0 };
  if (!String(query || "").trim()) { res.results = keep ? list.filter(keep) : list; return res; }
  // "रिलायंस", "???": nothing readable is left, and that is not every share.
  if (!/[a-z0-9]/.test(qn) || (OTHER_LETTERS.test(query) && qn.split(" ").every(w => STOP.has(w)))) {
    res.note = "Type the name in English letters, like \"Reliance\" or \"Tata Steel\".";
    res.unread = true;
    return res;
  }

  const ix = indexFor(list);
  const named = companyName(ix, qn);
  // "Oil" is an industry and the ticker of one big company: that one comes first
  // in the list of the industry.
  const both = !!named?.both;
  const u = named && !both ? { ...PLAIN, rest: named.words.join(" "), sharesOnly: named.asPrice } : understand(qn, isFundName(ix, qn));
  res.chips = u.chips.slice();
  res.note = u.note;
  res.kind = u.kind;
  const priceOf = (it) => opts.priceOf?.(it.symbol) ?? snapOf(it.symbol)?.p ?? (it.kind === "MF" ? it.nav : null);
  const rule = dayRule(_snapAsOf);
  const changeOf = (it) => rule.of(it.symbol, opts.changeOf?.(it.symbol), snapOf(it.symbol)?.d);

  // Words left after the understood phrases.
  let tokens = u.rest.replace(/\btoday s\b/g, "today").split(" ").map(w => w.replace(/^[.\-]+|[.\-]+$/g, "")).filter(Boolean);
  const raw = tokens.slice();
  tokens = tokens.filter(w => (named && !both ? w !== "and" : !STOP.has(w)));
  // "Stocks under 100 today": a name only alone ("today", "india today": TV Today).
  if (!named && (raw.length > 1 || res.chips.length) && !/^(?:india today|today tv)$/.test(raw.join(" "))) tokens = tokens.filter(w => !TODAY.has(w));
  // Only sector words left → it's a sector filter ("it stocks under 500"). Funds are
  // in no industry, it stands in their names: "pharma etf".
  const aTheme = !!u.kind && tokens.every(w => /^(?:gold|silver|psu|private)$/.test(w) || SECTOR_WORDS.some(([re]) => w.match(re)?.[0] === w));
  let sectorFilter = null;
  if (u.sectors.length && !u.kind) {
    let leftover = " " + tokens.join(" ") + " ";
    for (const s of u.sectors) leftover = leftover.replace(new RegExp(s.re.source, "g"), " ");
    if (!leftover.trim()) {
      sectorFilter = new Set(u.sectors.map(s => s.cat));
      tokens = [];
      for (const s of u.sectors) res.chips.push({ id: "sector:" + s.cat, label: s.cat, phrase: s.phrase.trim() });
    }
  }
  // "like X": find X, then show its sector.
  let likeOf = null;
  if (u.like) {
    const lr = search(u.like, list, { ...opts, filter: (it) => it.kind === "EQUITY" });
    likeOf = lr.results[0] || null;
    if (likeOf) {
      const cat = getCanonicalCategory(likeOf) || likeOf.sector;
      res.chips.push({ id: "like", label: `Same sector as ${likeOf.symbol}: ${cat}`, phrase: "" });
      sectorFilter = new Set([cat]);
    }
  }
  if (!tokens.length && raw.length && !res.chips.length) {
    // Only filler words ("best stocks"): show the biggest companies and say so.
    res.chips.push({ id: "size", label: "Biggest companies first", phrase: raw.join(" ") });
    res.note ||= "There's no single \"best\" stock. Here are the biggest companies; try \"best performing\", \"high dividend\" or \"under ₹500\".";
  }
  res.understood = res.chips.length > 0;

  // Text matching
  let scores = null, unsure = () => false;
  if (tokens.length) {
    const qj = tokens.join(" ");
    // Multi-word brand names first ("tata motors", "asian paints").
    const aliasIds = new Map();   // -> the first company of a brand comes first: "jio" is Jio Platforms
    for (const [phrase, ids] of ix.aliasHits) {
      if (phrase.length >= 2 && (qj === phrase || (phrase.includes(" ") && qj.includes(phrase)))) ids.forEach((id, i) => aliasIds.set(id, Math.max(aliasIds.get(id) || 0, i ? 260 : 290)));
    }
    const perToken = tokens.map(t => matchToken(ix, t, false));
    // Retry the words that matched nothing, allowing typos.
    const guessed = new Set();
    tokens.forEach((t, i) => { if (perToken[i].size === 0) { perToken[i] = matchToken(ix, t, true); guessed.add(i); } });
    // The only hit is not always the right one: "gaadi" is no Aadi Industries and
    // "chandi" no Tara Chand. Letters inside a word count only where a name or a
    // ticker starts with them.
    unsure = (id) => res.partial || tokens.some((t, i) => guessed.has(i) ? !perToken[i].meant?.has(id)
      : perToken[i].get(id) === INSIDE && !ix.compact[id].startsWith(t) && !ix.symc[id].startsWith(t));
    // One word of the old company name and one of today's are no name: "green infra"
    // is not Landsmill Green, once Excel Realty N Infra.
    const begins = (ws, t) => ws.some(w => w.startsWith(t));
    const mixed = (id) => {
      const was = ix.oldWords.get(id), is = was && [...ix.words[id], ix.symc[id]];
      return !!was && tokens.some(t => begins(was, t) && !begins(is, t)) && tokens.some(t => begins(is, t) && !begins(was, t));
    };
    scores = new Map();
    const need = perToken.filter(m => m.size > 0);
    if (need.length) {
      // every word must match (AND); if that leaves nothing, any word (OR)
      const base = need.reduce((a, b) => (a.size <= b.size ? a : b));
      for (const id of base.keys()) {
        let s = 0, ok = true;
        for (const m of need) { const v = m.get(id); if (v == null) { ok = false; break; } s += v; }
        if (ok && !mixed(id)) scores.set(id, s);
      }
      res.partial = need.length < perToken.length;
      if (!scores.size && need.length > 1 && !named?.whole) {
        res.partial = true;
        for (const m of need) for (const [id, v] of m) scores.set(id, (scores.get(id) || 0) + v * 0.6);
      }
    }
    for (const [id, more] of aliasIds) scores.set(id, (scores.get(id) || 0) + more);
    // Whole query as one word: "hdfcbank", "hdfc bank", "bajaj finance"
    const qc = tokens.join("");
    // A whole name word ("tata", "adani") is a group: rank the group by size,
    // not by whose ticker happens to start with it.
    const qcIsWord = ix.vocab.has(qc) && !ix.bySym.has(qc.toUpperCase());
    if (qc.length >= 2) {
      for (const [id, s] of scores) {
        const it = list[id];
        const sym = it.symbol.toLowerCase().replace(/[^a-z0-9]/g, "");
        if (sym === qc) scores.set(id, s + 300);
        else if (sym.startsWith(qc) && !qcIsWord) scores.set(id, s + 60);
        if (ix.compact[id] === qc) scores.set(id, scores.get(id) + 200);
        else if (ix.compact[id].startsWith(qc) && !qcIsWord) scores.set(id, scores.get(id) + 70);
      }
    }
    if (named?.whole && !both) for (const id of named.ids) scores.set(id, (scores.get(id) || 0) + 1000);
    // Typos the student can fix in one tap.
    const dym = tokens.map((t, i) => {
      if (perToken[i].size && [...perToken[i].values()].some(v => v >= 45)) return t;
      const w = suggestWord(ix, t);
      return w && w.length >= t.length ? w : t;
    });
    if (dym.join(" ") !== tokens.join(" ")) res.didYouMean = dym.join(" ");
  }

  // Filters
  const f = u.f;
  const follows = f.follows ? followRe(f.follows, f.offshoots) : null;
  const needsSnap = f.limits.length > 0 || f.pMax != null || f.pMin != null || f.dyMin != null || f.deMax != null || f.roeMin != null || f.peMax != null || f.betaMax != null || f.betaMin != null || (u.sort && u.sort.key !== "d");
  if (needsSnap && !_snap) { res.needsSnapshot = true; loadSearchSnapshot().catch(() => {}); }
  const metricFilter = f.limits.length > 0 || f.dyMin != null || f.deMax != null || f.roeMin != null || f.peMax != null || f.betaMax != null || f.betaMin != null
    || (u.sort && u.sort.key !== "d" && u.sort.key !== "p");
  const pass = (it) => {
    if (keep && !keep(it)) return false;
    if (u.kind === "INDEX" ? !followsAnIndex(it) : u.kind && it.kind !== u.kind) return false;
    if (follows && (it.kind === "EQUITY" || !follows.test(joinedName(it)))) return false;
    // Funds have a unit value (NAV), not a share price: price words never mean them.
    if (it.kind === "MF" && !u.kind && (u.sharesOnly || f.pMax != null || f.pMin != null || u.sort)) return false;
    if (u.sharesOnly && it.kind === "ETF") return false;
    if (sectorFilter && !sectorFilter.has(getCanonicalCategory(it)) && !(sectorFilter.has("Defence") && isDefence(it))) return false;
    if (likeOf && it.symbol === likeOf.symbol) return false;
    if (f.tierMin && tierOf(it) < f.tierMin) return false;
    if (f.cap && sizeOf(it) !== f.cap) return false;
    if (!_snap) return true;   // price-based filters wait for the snapshot
    const s = snapOf(it.symbol) || {};
    const p = priceOf(it);
    // Fundamentals rows with no NSE close are often another company's numbers
    // under a stray ticker; never rank on them.
    if (metricFilter && s.p == null) return false;
    if (f.pMax != null && !(p > 0 && p <= f.pMax)) return false;
    if (f.pMin != null && !(p >= f.pMin)) return false;
    for (const l of f.limits) {
      const v = s[l.key];
      if (v == null || (l.key === "pe" && !(v > 0))) return false;
      if ((l.max != null && !(v <= l.max)) || (l.min != null && !(v >= l.min))) return false;
    }
    if (f.dyMin != null && !(s.dy >= f.dyMin)) return false;
    if (f.deMax != null && !(s.de != null && s.de <= f.deMax)) return false;
    if (f.roeMin != null && !(s.roe >= f.roeMin)) return false;
    if (f.peMax != null && !(s.pe > 0 && s.pe <= f.peMax)) return false;
    if (f.betaMax != null && !(s.b != null && s.b <= f.betaMax)) return false;
    if (f.betaMin != null && !(s.b >= f.betaMin)) return false;
    return true;
  };

  let out;
  if (scores) {
    out = [];
    const begins = new Set(named && !named.whole ? named.ids : []);
    for (const [id, s] of scores) { const it = list[id]; if (pass(it)) out.push([it, s + (begins.has(id) ? 150 : 0) + prominence(it, snapOf(it.symbol))]); }
  } else {
    out = [];
    for (const it of list) if (pass(it)) out.push([it, prominence(it, snapOf(it.symbol))]);
  }

  // Order
  const sort = u.sort;
  if (sort) {
    const val = (it) => {
      const s = snapOf(it.symbol) || {};
      switch (sort.key) {
        case "d": return changeOf(it);
        case "r2w": return s.r2w;
        case "p": return priceOf(it);
        case "dy": return s.dy;
        case "de": return s.de;
        case "pe": return s.pe > 0 ? s.pe : null;
        case "roe": return s.roe;
        case "b": return s.b;
        case "mc": return s.mc;
        case "nearHi": { const p = priceOf(it); return s.hi > 0 && p > 0 ? p / s.hi : null; }
        case "nearLo": { const p = priceOf(it); return s.lo > 0 && p > 0 ? s.lo / p : null; }
        default: return null;
      }
    };
    // Ranked lists (top gainers, best performing, highest dividend...): only
    // companies in a Nifty index or worth ₹10,000 crore+, unless the student
    // asked for small ones or typed "all sizes". Tiny thinly traded shares
    // otherwise fill the top with one-off jumps.
    if (!f.cap && !f.tierMin && !f.allSizes && !scores && f.pMax == null) {
      out = out.filter(([it]) => it.kind !== "EQUITY" || tierOf(it) >= 1 || (snapOf(it.symbol)?.mc || 0) >= 10000);
      res.chips.push({ id: "floor", label: "Bigger companies only", phrase: "", add: "all sizes" });
    }
    out = out.map(([it, s]) => [it, s, val(it)]).filter(r => r[2] != null && Number.isFinite(r[2]));
    if (sort.dir === 1) out.sort((a, b) => a[2] - b[2] || b[1] - a[1]);
    else out.sort((a, b) => b[2] - a[2] || b[1] - a[1]);
    res.sortLabel = sort.label;
    res.byDay = sort.key === "d";
  } else {
    out.sort((a, b) => b[1] - a[1]);
    res.sortLabel = scores ? "Best match first" : "Biggest first";
  }
  res.results = out.map(r => r[0]);
  if (both && !sort) {
    const first = res.results.findIndex(it => named.ids.some(id => list[id] === it) && (tierOf(it) || it.mc >= 10000));
    if (first > 0) res.results.unshift(...res.results.splice(first, 1));
  }
  if (scores && res.results.length) {
    const top = scores.get(ix.bySym.get(res.results[0].symbol)) || 0;
    const second = res.results[1] ? (scores.get(ix.bySym.get(res.results[1].symbol)) || 0) : 0;
    res.strong = named?.whole && !both && named.ids.some(id => list[id] === res.results[0]) ? true : res.results.length === 1 ? !unsure(ix.bySym.get(res.results[0].symbol)) : !u.aKind && !aTheme && (top >= 300 || (top >= 180 && top > second * 1.4));
    // The plans of one fund are one hit. Two that fit as well as each other are none.
    if (res.strong && !named?.whole) {
      const nameOf = (it) => (it.kind === "MF" ? it.name.split(" - ")[0].toLowerCase() : it.symbol), one = nameOf(res.results[0]);
      res.strong = !res.results.some(it => nameOf(it) !== one && scores.get(ix.bySym.get(it.symbol)) >= top);
    }
  }
  if (res.results.length && res.didYouMean && scores && [...scores.values()].some(v => v >= 100)) res.didYouMean = null;
  // The first hit is another company than the guess ("sunfarma"): no question.
  if (res.results.length && res.didYouMean) {
    const first = ix.bySym.get(res.results[0].symbol), typed = new Set(tokens);
    const asks = res.didYouMean.split(" ").filter(w => !typed.has(w));
    if (!asks.every(w => { const p = ix.vocab.get(w) || []; return p.some((id, i) => i % 2 === 0 && id === first); })) res.didYouMean = null;
  }
  // Nothing in the open tab: say where it is ("1 match in ETFs").
  if (!res.results.length && keep && !opts._inner) {
    const all = search(query, list, { ...opts, filter: opts.elsewhereFilter || null, _inner: true });
    const by = {};
    for (const it of all.results) by[it.kind] = (by[it.kind] || 0) + 1;
    if (all.results.length) res.elsewhere = { by, top: all.results.slice(0, 3) };
  }
  res.ms = Math.round((performance.now() - t0) * 10) / 10;
  return res;
}

/** "TCS share price", "what is the price of max healthcare": the one share or ETF
 *  it is about, or null. */
export function priceAskedOf(query, all) {
  if (!/\b(?:prices?|rate)\b/i.test(String(query || ""))) return null;
  const r = search(query, all, { filter: (it) => it.kind !== "MF" });   // the same list, so the index stays
  if (!r.strong || r.chips.length || r.partial) return null;
  // Whole words only: "repo rate" is no Repono, "fair price" no Fairchem.
  const ix = indexFor(all), id = ix.bySym.get(r.results[0].symbol);
  const whole = (w) => (ix.vocab.get(w) || []).some((x, i) => i % 2 === 0 && x === id);
  return nameWords(query).every((w) => whole(w) || STOP.has(w) || AFTER.test(w) || /^\d+$/.test(w)) || companyName(ix, norm(query))?.whole ? r.results[0] : null;
}

/**
 * The one listed share or ETF a name means ("relaince", "oyo", "mod thread",
 * "HDFC Bank"): { sym }, or { choices } (up to three symbols) when several
 * fit, or {} when none does. For a name somebody wrote, not for a search box:
 * "best stocks" or "banks" name no company.
 */
export function companyNamed(text, all) {
  const list = listOfShares(all);
  const q = String(text || "").trim();
  if (!/[a-z0-9]{2}/i.test(q)) return {};
  const r = search(q, list);
  const found = r.results.filter((it) => it.kind !== "MF");
  if (r.chips.length || r.partial || !found.length) return {};   // "Foo Corp" is not every "... Corp"
  return r.strong || found.length === 1 ? { sym: found[0].symbol } : { choices: found.slice(0, 3).map((it) => it.symbol) };
}
/** The shares and ETFs that fit what is typed so far, best first. */
export function sharesLike(text, all, n) {
  return search(String(text || ""), listOfShares(all)).results.slice(0, n).map((it) => it.symbol);
}
let _shares = null, _sharesOf = null;
function listOfShares(all) {   // one array for one list: the index is built per array
  if (_sharesOf !== all) { _sharesOf = all; _shares = all.filter((it) => it.kind !== "MF"); }
  return _shares;
}

/** Query text with the phrase behind one chip removed. */
export function removeChipFromQuery(query, chip) {
  if (chip?.add) return (norm(query) + " " + chip.add).trim();
  if (!chip?.phrase) return "";
  const typed = norm(query), qn = typed.includes(chip.phrase) ? typed : withoutCount(typed);
  return qn.replace(chip.phrase, " ").replace(/\s+/g, " ").trim();
}

// ---------------------------------------------------------------------------
// Recent searches (this browser only).
const RECENT_KEY = "ss.search.recent.v1";
export function recentSearches() {
  try { return JSON.parse(localStorage.getItem(RECENT_KEY) || "[]").slice(0, 6); } catch { return []; }
}
export function rememberSearch(q) {
  const s = String(q || "").trim();
  if (s.length < 2 || s.length > 80) return;
  try {
    const list = recentSearches().filter(x => x.toLowerCase() !== s.toLowerCase());
    list.unshift(s);
    localStorage.setItem(RECENT_KEY, JSON.stringify(list.slice(0, 6)));
  } catch {}
}
export function forgetSearches() { try { localStorage.removeItem(RECENT_KEY); } catch {} }

/** Only "mutual funds", "best sip": nothing to search for, so the page shows the goals. */
export function onlyMeansFunds(query) {
  const qn = norm(query);
  if (!qn) return false;
  const u = understand(qn);
  return u.kind === "MF" && u.chips.length === 1 && !u.like && !u.sectors.length
    && u.rest.split(" ").every(w => !w || STOP.has(w) || /^\d+$/.test(w));
}

/** "ETF" / "MF" / "INDEX" when the words ask for that kind of instrument, else null. */
export function queryKind(query) {
  const qn = norm(query);
  return qn ? understand(qn).kind : null;
}
