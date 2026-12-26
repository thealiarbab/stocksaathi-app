// =============================================================================
// NEWS → STOCK MATCHING — which listed companies a headline is about.
//
// Built once from the stock list (universeFull.json, ~4,400 companies), so a
// headline about any of them is tagged, not only the ~45 big names of the hand
// list in news.js. Used by the news page of the new look (news/view2.js).
//
// Three kinds of name, from safest to riskiest:
//   strong  "Bajaj Finance", "Asian Paints": matched anywhere, any case.
//   weak    one word or only common words ("Dabur", "Indian Bank"): must be
//           written with capitals, and the text must be about markets
//           (shares, Q2, profit, crore, ...). "an Indian bank" never matches.
//   strict  words that are also everyday or market words ("Eternal", "BSE"):
//           must be followed by shares/stock/Ltd/Q1-Q4/results.
// Short all-capital names (TCS, RIL, NTPC) must appear in capitals.
//   named   a hand-picked name of everyday words ("Indian Oil"): capitals.
// When two names overlap ("Bank of India" inside "Central Bank of India"),
// the longer one wins.
// =============================================================================

// Words that say little about which company it is.
const GENERIC = new Set(`
india indian bank banks industries industry corporation corp company co enterprises
enterprise finance financial finserv capital power steel steels global international
national united investments investment holdings holding services service systems
technologies technology tech solutions infra infrastructure projects products
chemicals chemical pharma pharmaceuticals foods food textiles textile motors motor
auto automotive energy energies gas oil cement cements sugar sugars paper papers
mills mill trading traders exports export agro life insurance housing realty
developers communications communication media entertainment hotels hotel resorts
logistics ports port new first general standard bharat hindustan electric electricals
electronics engineering engineers metals metal minerals mineral polymers plastics
fibres health healthcare hospital hospitals labs laboratories laboratory ventures
securities money credit leasing software digital network networks retail fashion
home homes land lands estate estates builders construction constructions shipping
airlines aviation transport group asset assets management consumer brands jewellers
gold glass tea dairy beverages breweries distilleries spirits tyres batteries cables
wires pipes tubes bearings forgings castings tools machines equipment devices
instruments lifestyle apparel garments fabrics yarn cotton jute rubber leather
ceramics tiles paints explosives fertilisers fertilizers seeds agri organics biotech
sciences research education info data cloud internet online commerce market markets
exchange stock south north east west central southern eastern western northern state
union city urban rural development commercial trust royal prime super star sun great
grand modern smart future premier supreme ultra max mega ideal one the of and & in
pvt private public lifesciences specialty speciality industrial industrials
`.trim().split(/\s+/));

// Single words that are ordinary English or market words: too risky to match
// on their own, even with capitals (headlines capitalise every word).
const COMMON_WORD = new Set(`
eternal bse titan trent ideal gland future value focus vision unity choice
genesis apex prime united delta alpha omega sterling star sigma vertex zen
`.trim().split(/\s+/));

// What headlines call a company when it is not its listed name. Symbol →
// names. Short capitals (RIL, TCS) are matched in capitals only.
export const ALIASES = {
  RELIANCE: ["RIL", "Reliance Industries", "Reliance", "Reliance Retail", "Reliance Jio"],
  TCS: ["TCS", "Tata Consultancy"],
  HDFCBANK: ["HDFC Bank"],
  INFY: ["Infosys"],
  ICICIBANK: ["ICICI Bank"],
  BHARTIARTL: ["Bharti Airtel", "Airtel"],
  SBIN: ["SBI", "State Bank of India"],
  PNB: ["PNB", "Punjab National Bank"],
  ITC: ["ITC"],
  LT: ["L&T", "Larsen & Toubro", "Larsen and Toubro"],
  HINDUNILVR: ["HUL", "Hindustan Unilever"],
  AXISBANK: ["Axis Bank"],
  KOTAKBANK: ["Kotak Mahindra Bank", "Kotak Bank", "Kotak"],
  BAJFINANCE: ["Bajaj Finance"],
  MARUTI: ["Maruti Suzuki", "Maruti"],
  TMPV: ["TMPV", "Tata Motors", "JLR", "Jaguar Land Rover"],
  TATASTEEL: ["Tata Steel"],
  JSWSTEEL: ["JSW Steel"],
  HINDALCO: ["Hindalco"],
  COALINDIA: ["Coal India"],
  ONGC: ["ONGC"],
  NTPC: ["NTPC"],
  POWERGRID: ["Power Grid"],
  SUNPHARMA: ["Sun Pharma"],
  DRREDDY: ["Dr Reddy's", "Dr. Reddy's", "Dr Reddy"],
  CIPLA: ["Cipla"],
  NESTLEIND: ["Nestle India", "Nestle", "Nestlé"],
  ASIANPAINT: ["Asian Paints"],
  TITAN: ["Titan Company", "Titan", "Tanishq"],
  ULTRACEMCO: ["UltraTech", "UltraTech Cement"],
  ADANIENT: ["Adani Enterprises"],
  ADANIPORTS: ["Adani Ports"],
  ETERNAL: ["Zomato", "Blinkit", "Eternal"],
  PAYTM: ["Paytm"],
  NYKAA: ["Nykaa"],
  DMART: ["DMart", "D-Mart", "Avenue Supermarts"],
  HCLTECH: ["HCLTech", "HCL Tech", "HCL Technologies"],
  WIPRO: ["Wipro"],
  TECHM: ["Tech Mahindra"],
  "BAJAJ-AUTO": ["Bajaj Auto"],
  EICHERMOT: ["Eicher Motors", "Royal Enfield", "Eicher"],
  "M&M": ["M&M", "Mahindra & Mahindra", "Mahindra and Mahindra"],
  IRCTC: ["IRCTC"],
  HAL: ["HAL", "Hindustan Aeronautics"],
  BEL: ["BEL", "Bharat Electronics"],
  BHEL: ["BHEL"],
  SAIL: ["SAIL"],
  LICI: ["LIC"],
  INDHOTEL: ["IHCL", "Indian Hotels"],
  JIOFIN: ["Jio Financial"],
  HUDCO: ["HUDCO"],
  IREDA: ["IREDA"],
  IRFC: ["IRFC"],
  RVNL: ["RVNL", "Rail Vikas Nigam"],
  BPCL: ["BPCL"],
  HINDPETRO: ["HPCL"],
  IOC: ["IOC", "Indian Oil"],   // "Indian oil companies" is not the company: see NAMED
  GAIL: ["GAIL"],
  MCX: ["MCX"],
  CDSL: ["CDSL"],
  HDFCLIFE: ["HDFC Life"],
  SBILIFE: ["SBI Life"],
  SBICARD: ["SBI Card", "SBI Cards"],
  ICICIPRULI: ["ICICI Prudential Life"],
  ICICIGI: ["ICICI Lombard"],
  HDFCAMC: ["HDFC AMC"],
  TATAPOWER: ["Tata Power"],
  TATACONSUM: ["Tata Consumer"],
  TATAELXSI: ["Tata Elxsi"],
  TATACOMM: ["Tata Communications"],
  TRENT: ["Trent", "Zudio"],
  VEDL: ["Vedanta"],
  HINDZINC: ["Hindustan Zinc"],
  GODREJCP: ["Godrej Consumer"],
  GODREJPROP: ["Godrej Properties"],
  BRITANNIA: ["Britannia"],
  DABUR: ["Dabur"],
  MARICO: ["Marico"],
  HEROMOTOCO: ["Hero MotoCorp"],
  TVSMOTOR: ["TVS Motor"],
  ZYDUSLIFE: ["Zydus"],
  LUPIN: ["Lupin"],
  BIOCON: ["Biocon"],
  INDIGO: ["IndiGo", "InterGlobe Aviation"],
  INDUSINDBK: ["IndusInd Bank"],
  YESBANK: ["Yes Bank"],
  IDEA: ["Vodafone Idea"],
  SWIGGY: ["Swiggy"],
  POLICYBZR: ["PB Fintech", "Policybazaar"],
  NAUKRI: ["Info Edge", "Naukri"],
  DIVISLAB: ["Divi's", "Divis Labs", "Divi's Laboratories"],
  APOLLOHOSP: ["Apollo Hospitals"],
  BAJAJFINSV: ["Bajaj Finserv"],
  SHRIRAMFIN: ["Shriram Finance"],
  ADANIGREEN: ["Adani Green"],
  ADANIPOWER: ["Adani Power"],
  ATGL: ["Adani Total Gas"],
  AMBUJACEM: ["Ambuja Cements", "Ambuja"],
  GRASIM: ["Grasim"],
  PIDILITIND: ["Pidilite"],
  DLF: ["DLF"],
  LTIM: ["LTIMindtree"],
  PERSISTENT: ["Persistent Systems"],
  MPHASIS: ["Mphasis"],
  COFORGE: ["Coforge"],
  OLAELEC: ["Ola Electric"],
  HYUNDAI: ["Hyundai Motor India"],
  SUZLON: ["Suzlon"],
  KALYANKJIL: ["Kalyan Jewellers"],
  DEVYANI: ["Devyani International"],
  LGEINDIA: ["LG Electronics India"],
  MAZDOCK: ["Mazagon Dock"],
  BANKBARODA: ["Bank of Baroda"],
  CGPOWER: ["CG Power"],
  MAXHEALTH: ["Max Healthcare"],
  PRESTIGE: ["Prestige Estates"],
  LALPATHLAB: ["Dr Lal PathLabs"],
  GRSE: ["GRSE", "Garden Reach Shipbuilders"],
  ADANIENSOL: ["Adani Energy Solutions"],
  PFC: ["PFC", "Power Finance Corporation"],
  RECLTD: ["REC"],
};

const NAMED = new Set(["Indian Oil", "Power Grid", "Coal India", "Reliance", "Kotak", "Eternal", "Eicher", "Titan"]);
// "MCX gold rates" is about gold: the exchange itself only with "shares" after it.
const ONLY_SHARES = new Set(["MCX"]);

// Strings that contain a listed name but are about something else.
const MASK = [
  "reserve bank of india", "securities and exchange board of india",
  "national stock exchange", "bombay stock exchange", "bse sensex",
  "bse midcap", "bse smallcap", "bse 500", "bse-listed", "bse listed",
  "coal stocks", "self-reliance", "self reliance", "reliance group", "reliance adag", "reliance anil", "reliance capital",
  "reliance communications", "reliance home", "reliance securities", "reliance general", "reliance mutual",
  "kotak securities", "kotak institutional", "kotak mutual", "kotak amc", "kotak neo", "kotak alternate",
  "on bse", "on the bse", "nse and bse", "bse and nse", "nse, bse", "bse, nse",
];

// Words that show a text is about a company's shares or results.
const CONTEXT = new Set(`
share shares stock stocks nse bse sensex nifty ipo q1 q2 q3 q4 quarter quarterly
results result profit profits loss revenue revenues earnings dividend crore cr rs
target brokerage buy sell rating order orders stake acquisition acquire acquires
merger board listing listed buyback bonus split sebi nclt ebitda margin margins
mcap investors investor shareholders fy26 fy27 fy25 rally surges jumps falls slumps
tanks soars plunges climbs gains rises declines outlook guidance deal contract
company firm ceo md chairman subsidiary plant capex
`.trim().split(/\s+/));

const FOLLOW = new Set(["share", "shares", "stock", "stocks", "ltd", "limited",
  "q1", "q2", "q3", "q4", "results", "ipo", "scrip", "counter"]);

const SMALL = new Set(["of", "and", "&", "the", "in", "for"]);

const TOKEN = /[\p{L}\p{N}&]+/gu;

function tokens(text) {
  const out = [];
  for (const m of String(text || "").matchAll(TOKEN)) out.push(m[0]);
  return out;
}

/** "Info Edge (India) Limited" → "Info Edge"; "360 ONE WAM LIMITED" → "360 ONE WAM". */
export function cleanName(name) {
  let s = String(name || "").replace(/\([^)]*\)/g, " ").replace(/\s+/g, " ").trim();
  for (;;) {
    const t = s.replace(/[\s,.-]+(limited|ltd\.?|ltd)$/i, "").trim();
    if (t === s) break;
    s = t;
  }
  return s.replace(/^the\s+/i, "").trim();
}

// Name minus trailing common words: "Dabur India" → "Dabur",
// "Britannia Industries" → "Britannia". Null when nothing useful is left.
function coreName(clean) {
  const w = clean.split(" ");
  while (w.length > 1 && GENERIC.has(w[w.length - 1].toLowerCase())) w.pop();
  const core = w.join(" ");
  if (core === clean) return null;
  if (w.every(x => GENERIC.has(x.toLowerCase()))) return null;
  return core;
}

function classify(words, raw) {
  const lw = words.map(w => w.toLowerCase());
  const letters = lw.join("");
  if (words.length === 1 && COMMON_WORD.has(lw[0])) return "strict";
  if (words.length === 1 && /^[A-Z0-9&]{2,5}$/.test(raw.replace(/[^A-Za-z0-9&]/g, ""))) return "caps";
  if (letters.length < 4) return null;   // too short to trust
  if (words.length === 1) return GENERIC.has(lw[0]) ? "strict" : "weak";
  if (lw.every(x => GENERIC.has(x))) return "weak";
  return "strong";
}

/** Long work in small pieces: `await rest()` lets the page draw and answer a
 *  tap whenever 12 ms have gone by. Costs nothing before that. */
export function breather() {
  let t = performance.now();
  return () => (performance.now() - t < 12 ? undefined : new Promise((r) => setTimeout(() => { t = performance.now(); r(); }, 0)));
}

const firstWord = (name) => /[\p{L}\p{N}&]+/u.exec(String(name || "").replace(/^\s*the\s+/i, ""))?.[0].toLowerCase();

/**
 * Build a matcher from the stock list. rows: [{symbol, name, kind}].
 * texts: the headlines it will be asked about. Only companies whose first word
 * stands in one of them are looked at, which is 10 times faster and changes
 * nothing: two names can only be mistaken for each other when they begin with
 * the same word. rest: called now and then, may wait (see breather).
 * Resolves to (text) => [symbols].
 */
export async function buildMatcher(rows, texts, rest = () => {}) {
  const said = new Set(texts.join("\n").toLowerCase().split(/[^\p{L}\p{N}&]+/u));
  const byFirst = new Map();   // first word (lower) → [{sym, words, tier}]
  const seen = new Set();
  function add(sym, phrase, tierOverride) {
    const words = tokens(phrase);
    if (!words.length) return;
    const tier = tierOverride || classify(words, phrase);
    if (!tier) return;
    const lw = words.map(w => w.toLowerCase());
    const key = sym + "|" + lw.join(" ");
    if (seen.has(key)) return;
    seen.add(key);
    const list = byFirst.get(lw[0]) || [];
    list.push({ sym, lw, words, tier });
    byFirst.set(lw[0], list);
  }

  const all = rows.filter(r => r && r.symbol && (r.kind || "EQUITY") === "EQUITY");
  const known = new Set(all.map(r => r.symbol));
  await rest();
  const equities = all.filter(r => said.has(firstWord(r.name)));
  // A shortened name is kept only when nothing else answers to it: "Godrej"
  // (five Godrej companies), "SBI" (the bank's own short name) and "PNB"
  // (PNB Housing, PNB Gilts and the bank) are all dropped.
  const counts = new Map();
  const bump = k => counts.set(k, (counts.get(k) || 0) + 1);
  const cleans = new Map();
  let k = 0;
  for (const r of equities) {
    if (++k % 50 === 0) await rest();
    const c = cleanName(r.name || "");
    if (!c) continue;
    cleans.set(r.symbol, c);
    bump(c.toLowerCase());
    bump("first:" + tokens(c)[0]?.toLowerCase());
    const core = coreName(c);
    if (core) bump(core.toLowerCase());
  }
  const aliasNames = new Set();
  for (const names of Object.values(ALIASES)) for (const n of names) aliasNames.add(tokens(n).join(" ").toLowerCase());
  // The hand-picked names first: the first entry of a name counts.
  for (const [sym, names] of Object.entries(ALIASES)) {
    if (!known.has(sym)) continue;
    for (const n of names) {
      const w = tokens(n);
      const caps = w.length === 1 && /^[A-Z0-9&]{2,6}$/.test(n.replace(/[^A-Za-z0-9&]/g, ""));
      // A hand-picked name is safe as written, except bare capitals (RIL,
      // TCS) which must appear in capitals.
      add(sym, n, ONLY_SHARES.has(n) ? "strict" : caps ? "caps" : NAMED.has(n) ? "named" : "strong");
    }
  }
  for (const [sym, c] of cleans) {
    if (++k % 50 === 0) await rest();
    if ((counts.get(c.toLowerCase()) || 0) === 1) add(sym, c);
    const core = coreName(c);
    if (!core) continue;
    const cw = tokens(core);
    const ck = cw.join(" ").toLowerCase();
    if (counts.get(core.toLowerCase()) !== 1 || aliasNames.has(ck)) continue;
    if (cw.length === 1 && (counts.get("first:" + ck) || 0) > 1) continue;
    const t = classify(cw, core);
    if (!t) continue;
    // A shortened name is never trusted as much as the full one, and a
    // one-word shortening ("Federal", "Anup", "Karnataka") is usually an
    // ordinary word or a person's name ("SMS" for SMS Pharmaceuticals), so it
    // needs "shares"/"Q2" after it.
    add(sym, core, cw.length === 1 ? "strict" : (t === "strong" ? "weak" : t));
  }

  // One piece of text at a time: call it for the headline and the summary
  // separately, because whether capitals mean anything depends on the piece.
  return function match(text) {
    let src = String(text || "");
    const lower = src.toLowerCase();
    if (MASK.some(m => lower.includes(m))) {
      let masked = src;
      for (const m of MASK) {
        let i;
        while ((i = masked.toLowerCase().indexOf(m)) !== -1) {
          masked = masked.slice(0, i) + " ".repeat(m.length) + masked.slice(i + m.length);
        }
      }
      src = masked;
    }
    const words = tokens(src);
    if (!words.length) return [];
    const lw = words.map(w => w.toLowerCase());
    // In Title Case Headlines every word has a capital, so capitals prove
    // nothing and a weak name needs "shares"/"Q2" after it, like a strict one.
    let big = 0, all = 0;
    for (let i = 0; i < words.length; i++) {
      if (SMALL.has(lw[i]) || !/^\p{L}/u.test(words[i])) continue;
      all++;
      if (words[i][0] !== lw[i][0]) big++;
    }
    const titleCase = all >= 4 && big / all > 0.6;
    let context = null;
    const hasContext = () => {
      if (context === null) context = lw.some(w => CONTEXT.has(w)) || src.includes("₹");
      return context;
    };
    const hits = [];
    for (let i = 0; i < lw.length; i++) {
      const cands = byFirst.get(lw[i]);
      if (!cands) continue;
      for (const c of cands) {
        const n = c.lw.length;
        if (i + n > lw.length) continue;
        let ok = true;
        for (let j = 1; j < n; j++) if (lw[i + j] !== c.lw[j]) { ok = false; break; }
        if (!ok) continue;
        if (c.tier === "caps") {
          if (words[i] !== c.words[0]) continue;
        } else if (c.tier !== "strong") {
          // Written as a name: every word capitalised (or a number).
          let capd = true;
          for (let j = 0; j < n; j++) {
            if (SMALL.has(lw[i + j])) continue;
            const ch = words[i + j][0];
            if (!(ch >= "0" && ch <= "9") && ch === ch.toLowerCase()) { capd = false; break; }
          }
          if (!capd) continue;
          if (c.tier === "named") { hits.push({ sym: c.sym, a: i, b: i + n }); continue; }
          if (!hasContext()) continue;
          if ((c.tier === "strict" || titleCase) && !FOLLOW.has(lw[i + n])) continue;
        }
        hits.push({ sym: c.sym, a: i, b: i + n });
      }
    }
    if (!hits.length) return [];
    // Longest name wins where two overlap.
    hits.sort((x, y) => (y.b - y.a) - (x.b - x.a));
    const taken = [];
    const out = [];
    for (const h of hits) {
      if (taken.some(t => h.a < t.b && t.a < h.b && !(t.a === h.a && t.b === h.b))) continue;
      taken.push(h);
      if (!out.includes(h.sym)) out.push(h.sym);
    }
    return out;
  };
}
