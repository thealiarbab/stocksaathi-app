// =============================================================================
// NEWS → STOCK MATCHING — which listed companies a headline is about.
//
// Built once from the stock list (universeFull.json, ~4,400 companies), so a
// headline about any of them is found. This is about NAMES in a piece of text.
// Whether the story is about that company is decided in newsAbout.js, the only
// file that uses this one.
//
// A wrong company is worse than none, so each name has a kind:
//   sure    picked by hand ("Asian Paints"): anywhere, in any letters.
//   name    a full name of two or more words ("Blue Star"): with capitals.
//   phrase  a full name that is also ordinary English ("Black Box"), and
//   picked  one of everyday words or a surname ("Indian Oil", "Kotak"): with
//           capitals; In Title Case only with "shares", "Q2", "Raises" after it.
//   firm    everyday words that together are only the company ("Oil India").
//   weak    one word or only common words ("Emami", "Star Cement"): the text
//           must also be about markets (shares, Q2, profit, crore, ...).
//   strict  also a first name or an everyday word ("Anup", "Focus"): "shares
//           fall", "Q2" or "gains 3%" must follow. "Anup shares his story" is
//           not about a share.
//   caps    TCS, NTPC: in capitals.
// The Indian share of a house abroad (PARENTS: Nestle, Siemens): news of the
// house is not news of the share. Rupees, India, "shares" or "Q2" must be there,
// and nothing of the world outside.
// Never: a state, a city or a trade alone ("Karnataka", "Solar"); a name that
// goes on ("Reliance Defence", "Trent Boult"); a surname after a first name
// ("Uday Kotak"). A longer name wins over a shorter one inside it, also when it
// does not count itself. In "Eternal, Swiggy shares" one name helps the other.
//
// The Android app has the same rule in Kotlin (NewsNameRule.kt). A change here
// needs the same change there; scripts/news-headlines.txt tests both.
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
pvt private public lifesciences specialty speciality industrial industrials mfg manufacturing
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
  IOC: ["IOC", "Indian Oil"],   // "Indian oil companies" is not the company: see PICKED_KIND
  GAIL: ["GAIL"],
  MCX: ["MCX"],
  CDSL: ["CDSL"],
  HDFCLIFE: ["HDFC Life"],
  SBILIFE: ["SBI Life"],
  SBICARD: ["SBI Card", "SBI Cards"],
  ICICILIFE: ["ICICI Prudential Life"],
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
  LTM: ["LTIMindtree"],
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

const words = (text) => new Set(text.trim().split(/\s+/));
const phrases = (text) => new Set(text.trim().split(/\s*,\s*/));

// Hand-picked names that are not safe in every text, and their kind.
const PICKED_KIND = {
  "Titan": "weak", "Eternal": "weak", "Trent": "weak", "Lupin": "weak", "Vedanta": "weak", "Naukri": "weak",
  "Indian Oil": "picked", "Power Grid": "picked", "Reliance": "picked", "Kotak": "picked", "Eicher": "picked",
  "Britannia": "picked",
  "Coal India": "firm", "MCX": "strict",
};
// More of them. Not in ALIASES: the news search on the server takes its search
// words from there.
const MORE_NAMES = [
  ["UNIONBANK", "Union Bank", "picked"], ["IDEA", "Idea", "strict"], ["NDTV", "NDTV", "caps"],
  ["NATIONALUM", "NALCO", "caps"], ["MEDANTA", "Medanta", "sure"], ["CONCOR", "Concor", "sure"],
  ["STARHEALTH", "Star Health", "name"], ["CAMS", "CAMS", "caps"],
  ["PRISMOYO", "OYO", "caps"], ["HONASA", "Mamaearth", "sure"], ["FIRSTCRY", "FirstCry", "sure"], ["EASEMYTRIP", "EaseMyTrip", "sure"],
  ["IXIGO", "ixigo", "sure"], ["BLACKBUCK", "BlackBuck", "name"], ["BANKINDIA", "BoI", "caps"], ["BANKINDIA", "BOI", "caps"],
  ["LTTS", "L&T Tech", "sure"], ["M&MFIN", "M&M Financial", "sure"], ["M&MFIN", "M&M Finance", "sure"], ["IOC", "IOCL", "caps"],
  ["MOTHERSON", "Motherson", "sure"], ["CROMPTON", "Crompton", "sure"], ["GROWW", "Groww", "sure"],
];
// Full names of common words that mean nothing else.
const FIRM = phrases(`
bank of india, central bank of india, union bank of india, south indian bank, city union bank, oil india,
india cements, united spirits, united breweries, engineers india, shipping corporation of india,
steel authority of india, life insurance corporation of india, general insurance corporation of india,
hindustan construction company, great eastern shipping company, national fertilizers, indian energy exchange
`);
const PICKED_FULL = phrases("indian bank");
const PHRASE = phrases(`
black box, blue star, just dial, data patterns, control print, go fashion, brand concepts, master trust,
on door concepts, service care, cell point, step two, prime fresh, trust fintech, share india securities,
asset reconstruction company, popular foundations, real growth corporation, capital trade links,
permanent magnets, we win, prime focus, creative eye, global surfaces, natural capsules, modern dairies,
modern threads, speciality restaurants, speciality medicines, true colors, luxury time, crazy snacks,
drone destination, toss the coin, indian phosphate, golden tobacco, royal sense, auto pins, asia capital,
healthy investments, sharp investments, global defence industries
`);

// Full names of one word that are also a first name or an ordinary word.
const ALSO_A_WORD = words(`
arvind atul suraj vipul amal yogi kaya ashima sandesh sangam trident cupid symphony skipper ethos nile
archies midwest mazda antarctica kross pakka take superhouse linc khaitan rane arshiya shrenik glottis
`);
// The first word of a company, but alone a place, a trade, an ordinary word or
// a bigger company abroad: never the company.
const NOT_ALONE = words(`
karnataka gujarat goa punjab kerala orissa odisha assam bengal bihar rajasthan maharashtra andhra tamil
tamilnadu madras chennai bombay mumbai delhi kolkata calcutta hyderabad mysore nagpur kanpur ludhiana vapi
saurashtra utkal magadh avadh ganges brahmaputra panchmahal terai asia pacific atlanta atlantaa boston oxford
cambridge california victoria austin midland benares davangere mp up ur gb ph bhagyanagar orient
solar coal tourism marine highway diamond metro container tube dredging graphite alkali vinyl granules
insecticides wheels chartered mercantile dollar heritage page force platinum total travel yes has looks
leading reliable generic command source onward choice mask explicit punctual moving mount eighty systematic
interactive action avatar scan ask dar tiger rain ruby coral marble gemstone sapphire orchid pine expo empire
summit bridge june olympic oracle honda hitachi novartis prudential franklin sumitomo minolta wework responsive
robust superior unified noble royal safari orbit plaza peoples hybrid intense excel endurance loyal makers
majestic magnum prospect retina shining signpost stellar vibrant wonder destiny frontline harmony epic danish
capital federal jammu kashmir sind nadu
`);
// Beginnings of names that are ordinary words or a state ("Blue Chip India").
const NOT_SHORT = phrases(`
blue chip, south asian, indo us, all time, my money, real growth, one point, asset reconstruction, capital small,
social worth, asian star, asian energy
`);

// Strings that contain a listed name but are about something else.
const MASK = [
  "reserve bank of india", "securities and exchange board of india",
  "national stock exchange", "bombay stock exchange", "bse sensex",
  "bse midcap", "bse smallcap", "bse 500", "bse-listed", "bse listed",
  "coal stocks", "self-reliance", "self reliance", "reliance group", "reliance adag", "reliance anil", "reliance capital",
  "reliance communications", "reliance home", "reliance securities", "reliance general", "reliance mutual",
  "anil ambani(?:['’]s|[- ](?:led|owned|backed|promoted|controlled|run))? reliance(?! (?:power|infra))",
  "kotak securities", "kotak institutional", "kotak mutual", "kotak amc", "kotak neo", "kotak alternate",
  "on bse", "on the bse", "nse and bse", "bse and nse", "nse, bse", "bse, nse",
];
const MASKED = MASK.map((m) => new RegExp(m, "gi"));

// Words that show a text is about a company's shares or results.
const CONTEXT = new Set(`
share shares stock stocks nse bse sensex nifty ipo q1 q2 q3 q4 quarter quarterly
results result profit profits loss revenue revenues earnings dividend crore cr rs
target brokerage buy sell rating order orders stake acquisition acquire acquires
merger board listing listed buyback bonus split sebi nclt ebitda margin margins
mcap investors investor shareholders fy26 fy27 fy25 rally surges jumps falls slumps
tanks soars plunges climbs gains rises declines outlook guidance deal contract
company firm ceo md chairman subsidiary plant capex
usfda factory factories demerge demerges demerged demerger
upside upgrade upgrades downgrade downgrades merge merges fy28 h1 h2
`.trim().split(/\s+/));

// "Reliance group", "Kotak Securities", "SBI Research": another house.
const HOUSE = words(`
group family foundation securities mutual amc institutional research ratings metlife pension university school
college academy trust venture ventures neo alternate sons chess marathon
`);
// "Reliance on imports", "TCS on foreign trips" (a tax), but "Reliance on Friday said".
// "Union Bank of Switzerland": "Union Bank of India" is a name of its own.
const NOT_BEFORE = new Map([["reliance", words("on upon")], ["tcs", words("on rate rates threshold")], ["union bank", words("of")]]);
const DAYS = words("monday tuesday wednesday thursday friday saturday sunday");
// Short capitals with a second meaning: two taxes, the Olympic committee.
const NOT_WITH = new Map([
  ["tcs", words("remittance remittances lrs tds tour")], ["itc", words("mismatch reversal claim claims gstr input refund refunds")],
  ["ioc", words("olympic olympics athletes athlete boxing")],
]);
// Cadets, training institutes, a cricket council, a deputy chief minister: only
// in a text about markets. The football league, the exchange in Karachi, families
// below the poverty line (BPL), ration rice (PDS), makers of electronics (EMS) and
// the like: only with "shares" or "Q2" after them.
const CAPS_WITH_MARKET = words("ncc iti acc ioc dcm icds sis grp til");
const CAPS_WITH_SHARES = words("epl kse mps bpl pds fdc dcw efc bsl avax ems");
// Some of them also count when the company does something ("FDC gets", "BPL to")
// and the text has a second sign of business, but not one of the other meaning.
const BUSINESS = words(`
usfda anda plant plants factory factories capacity capex stake acquire acquires acquisition subsidiary
revenue profit ebitda dividend buyback bonus demerger demerge merger qip ipo crore cr
`);
const OTHER_MEANING = new Map([
  ["bpl", words("family families card cards cardholders household households ration poor poverty lpg quota league team teams season cricket player players franchise franchises match final scheme beneficiaries women students")],
  ["fdc", words("dose combination combinations ban bans banned drugs film films festival")],
  ["dcw", words("chief women woman police rape swati maliwal member members notice")],
  ["pds", words("rice ration rations wheat grain grains kerosene shop shops dealers scam beneficiaries sugar dal")],
]);
// Houses abroad whose Indian company is on the exchange too.
const PARENTS = words(`
nestle nestlé siemens bosch pfizer abb whirlpool colgate hyundai timken hitachi wendt ksb castrol cummins gillette
glaxosmithkline ingersoll sanofi skf schaeffler procter astrazeneca honeywell goodyear abbott basf bayer kennametal
linde vesuvius huhtamaki heidelbergcement ge lg 3m oracle novartis honda
`);
const RUPEES = /₹|\brs\b|\b(?:crore|cr|lakh)\b/i;
const IN_INDIA = /\bindia\b|\bindian (?:unit|arm|market|operations|subsidiary)\b|\b(?:mumbai|delhi|gujarat|maharashtra|karnataka|tamil nadu|nifty|sensex|nse|bse|gst|sebi|nclt|fmcg)\b/i;
const ABROAD = /[$€£¥]|\bUS\b|\bU\.S\.|\bUK\b|\bEU\b|\b(?:worldwide|global|globally|wall street|nyse|nasdaq|billion|bn|swiss|switzerland|zurich|german|germany|frankfurt|europe|european|euros?|dollars?|america|american|britain|british|london|france|french|paris|japan|japanese|tokyo|china|chinese|korea|korean|seoul|egypt|brazil|mexico|canada|africa|australia|vietnam|indonesia|dow jones)\b/i;
// In A HEADLINE ALL IN CAPITALS these are words.
const CAPS_ALSO_A_WORD = words("sail rec hal bel gail take rites pakka sonam nava cams");
// Houses that write about other companies' shares.
export const ADVISERS = words("MOTILALOFS JMFINANCIL ANGELONE NUVAMA GEOJITFSL EMKAY ANANDRATHI ICRA CRISIL CARERATING CHOICEIN");
const ADVICE = words("target targets upside buy sell rating ratings picks sees says coverage upgrades downgrades recommends stocks");

const SHARE = words("share shares stock");
const MOVES = words(`
rise rises rose rising fall falls fell falling jump jumps jumped surge surges surged soar soars soared zoom zooms
rally rallies rallied gain gains gained climb climbs climbed drop drops dropped slip slips slipped slump slumps
slumped sink sinks sank tank tanks tanked tumble tumbles tumbled crash crashes crashed plunge plunges plunged
slide slides slid decline declines declined dip dips hit hits rebound rebounds recover recovers up down
`);
const AFTER_SHARES = words(`
higher lower flat steady end ends close closes open opens trade trades trading list lists listed debut under
today now after as ahead amid are were is
`);
// "in focus", "at record high".
const IN_WHAT = words("focus demand news red green");
const AT_WHAT = words("record lifetime all 52 multi rs");
// "Kartik shares gains from his first trade".
const GAINS_OF = words("from of with");
const FOLLOW = words("q1 q2 q3 q4 ltd limited ipo scrip counter");
// What a company does or has, In A Title Case Headline.
const DOES = words(`
results result profit net revenue earnings board ceo cfo md chairman dividend buyback bonus order to says wins
won bags gets secures signs buys acquires sells launches plans raises cuts hikes posts reports approves declares
announces appoints names commissions eyes unveils invests expands recalls bids files adds
`);
// Capitals that may stand before a name without being a part of it.
const BEFORE = words(`
why how what when where who which is are was will can should could may does did has have if as after before while
with without for in on at by from to & or of the vs buy sell hold shares share stocks stock brokerages analysts
breaking exclusive update watch now not but like unlike than lender explorer refiner jeweller automaker
`);
const MAY_FOLLOW = words(`
india january february march april may june july august september october november december
monday tuesday wednesday thursday friday saturday sunday
`);

const SMALL = words("of & the in for");
const SMALL_IN_TITLES = words("of & the in for on at to by with from as a an or is vs s");

const TOKEN = /[\p{L}\p{N}&]+/gu;

// One form for "Pharma" and "Pharmaceuticals", "and" and "&".
const SAME = new Map([["and", "&"], ["pharmaceuticals", "pharma"], ["pharmaceutical", "pharma"], ["laboratories", "labs"], ["infrastructure", "infra"], ["technologies", "tech"]]);
const keyOf = (word) => { const l = word.toLowerCase(); return SAME.get(l) || l; };

function tokens(text) {
  const out = [];
  for (const m of String(text || "").matchAll(TOKEN)) out.push({ raw: m[0], key: keyOf(m[0]), from: m.index, to: m.index + m[0].length });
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

const isShortCaps = (raw) => /^[A-Z0-9&]{2,5}$/.test(raw);
const isCapital = (raw) => (raw[0] >= "0" && raw[0] <= "9") || raw[0] !== raw[0].toLowerCase();
const isGeneric = (w) => GENERIC.has(w.key);
const said = (list) => list.map((w) => w.key).join(" ");

/** The kind of a full name, or null: not to be used. */
function kindOf(list) {
  const key = said(list);
  if (list.length === 1) {
    if (NOT_ALONE.has(key)) return null;
    if (COMMON_WORD.has(key) || ALSO_A_WORD.has(key)) return "strict";
    if (isShortCaps(list[0].raw)) return "caps";
    return key.length < 4 ? null : GENERIC.has(key) ? "strict" : "weak";
  }
  if (key.length < 5) return null;
  if (FIRM.has(key)) return "firm";
  if (PICKED_FULL.has(key)) return "picked";
  if (PHRASE.has(key)) return "phrase";
  return list.every(isGeneric) ? "weak" : "name";
}

/** Long work in small pieces: `await rest()` lets the page draw and answer a
 *  tap whenever 12 ms have gone by. Costs nothing before that. */
export function breather() {
  let t = performance.now();
  return () => (performance.now() - t < 12 ? undefined : new Promise((r) => setTimeout(() => { t = performance.now(); r(); }, 0)));
}

// Rights, partly paid shares and the like stand in the list under the company's name.
const RIGHTS = /-RE\d*$/;
const SECOND_PAPER = /PP$|DVR|CCPS$/;

/** (text) => could it name one of these companies? Quick and generous: it only
 *  saves reading the other stories. */
export function couldName(rows) {
  const first = new Set();
  const add = (name) => { const t = tokens(name)[0]; if (t) first.add(t.key); };
  const syms = new Set(rows.map((r) => r.symbol));
  for (const r of rows) { add(cleanName(r.name)); for (const n of ALIASES[r.symbol] || []) add(n); }
  for (const [sym, n] of MORE_NAMES) if (syms.has(sym)) add(n);
  return (text) => tokens(text).some((w) => first.has(w.key));
}

/**
 * Build a matcher from the stock list. rows: [{symbol, name, kind}].
 * texts: the headlines it will be asked about. Only companies whose first word
 * stands in one of them are looked at, which is 10 times faster and changes
 * nothing: two names can only be mistaken for each other when they begin with
 * the same word. rest: called now and then, may wait (see breather).
 * Resolves to (text) => [symbols]. match.at(text) also says where each name
 * stands the first time: [{sym, from, to}].
 */
export async function buildMatcher(rows, texts, rest = () => {}) {
  const inTexts = new Set(tokens(texts.join("\n")).map((w) => w.key));
  const byFirst = new Map();   // first word -> [{sym, list, key, kind}]
  const seen = new Set();
  const add = (sym, list, kind) => {
    const key = said(list);
    if (!kind || seen.has(sym + "|" + key)) return;
    seen.add(sym + "|" + key);
    if (!byFirst.has(list[0].key)) byFirst.set(list[0].key, []);
    byFirst.get(list[0].key).push({ sym, list, key, kind });
  };

  const all = rows.filter((r) => r && r.symbol && (r.kind || "EQUITY") === "EQUITY");
  const known = new Set(all.map((r) => r.symbol));
  await rest();
  // The hand-picked names first: the first entry of a name counts.
  const picked = new Set();
  const pick = (sym, name, kind) => {
    const list = tokens(name);
    picked.add(said(list));
    if (known.has(sym)) add(sym, list, kind);
  };
  for (const [sym, names] of Object.entries(ALIASES)) {
    for (const n of names) pick(sym, n, PICKED_KIND[n] || (/^[A-Z0-9&]{2,6}$/.test(n) ? "caps" : "sure"));
  }
  for (const [sym, n, kind] of MORE_NAMES) pick(sym, n, kind);

  let k = 0;
  const groups = new Map();   // first word -> the companies that begin with it
  for (const r of all) {
    if (++k % 50 === 0) await rest();
    if (RIGHTS.test(r.symbol)) continue;
    const list = tokens(cleanName(r.name));
    if (!list.length || !inTexts.has(list[0].key)) continue;
    if (!groups.has(list[0].key)) groups.set(list[0].key, []);
    groups.get(list[0].key).push({ sym: r.symbol, list, key: said(list) });
  }
  for (const group of groups.values()) {
    for (const c of group) {
      if (++k % 50 === 0) await rest();
      const same = group.filter((o) => o.key === c.key);
      const first = same.filter((o) => !SECOND_PAPER.test(o.sym));
      if (same.length > 1 && (first.length !== 1 || first[0] !== c)) continue;
      add(c.sym, c.list, kindOf(c.list));
      // "Emami Paper Mills" is also "Emami Paper", but not "Emami": a shorter
      // name counts only when no other company begins with it.
      for (let n = c.list.length - 1; n > 0 && isGeneric(c.list[n]); n--) {
        const list = c.list.slice(0, n);
        const key = said(list);
        if (list.every(isGeneric)) break;
        if (SMALL.has(list[n - 1].key) || picked.has(key) || NOT_SHORT.has(key)) continue;
        if (list.every((x) => NOT_ALONE.has(x.key) || SMALL.has(x.key)) || (n > 1 && key.length < n + 3)) continue;
        if (group.some((o) => o.key !== c.key && (o.key + " ").startsWith(key + " "))) break;
        add(c.sym, list, n > 1 ? "weak" : "strict");
      }
    }
  }

  // One piece of text at a time: call it for the headline and the summary
  // separately, because whether capitals mean anything depends on the piece.
  const at = (text) => companiesIn(String(text || ""), byFirst);
  const match = (text) => at(text).map((x) => x.sym);
  match.at = at;
  return match;
}

function companiesIn(text, byFirst) {
  const src = MASKED.reduce((t, m) => t.replace(m, (x) => "|".repeat(x.length)), text);
  const w = tokens(src);
  const between = (i) => src.slice(w[i - 1].to, w[i].from);
  const isNext = (i) => i > 0 && i < w.length && /^\s+$/.test(between(i));
  const isJoined = (i) => isNext(i) || /^[.\-'’]$/.test(between(i)) || (w[i - 1].raw.length <= 2 && /^\.\s+$/.test(between(i)));
  const has = (set, i) => i >= 0 && i < w.length && set.has(w[i].key);
  const isPercent = (i) => i < w.length && /^[0-9]/.test(w[i].raw) && /^(%| ?per ?cent)/.test(src.slice(w[i].to));

  // Every place where the words of a name stand, whatever the letters.
  const places = [];
  for (let a = 0; a < w.length; a++) {
    for (const c of byFirst.get(w[a].key) || []) {
      const b = a + c.list.length;
      if (b <= w.length && c.list.every((x, j) => x.key === w[a + j].key && (j === 0 || isJoined(a + j)))) places.push({ c, a, b, state: 0 });
    }
  }
  if (!places.length) return [];

  // In Title Case Headlines, and in CAPITALS, a capital proves nothing. The
  // names themselves, the first word and "GDP" say nothing about it.
  const isLoud = w.length >= 3 && src !== src.toLowerCase() && src === src.toUpperCase();
  const rest = w.filter((x, i) => i > 0 && !SMALL_IN_TITLES.has(x.key) && /^\p{L}/u.test(x.raw) && x.raw[0].toLowerCase() !== x.raw[0].toUpperCase()
    && !/^[A-Z0-9&]{2,}$/.test(x.raw) && !places.some((p) => p.a <= i && i < p.b));
  const isTitle = isLoud || rest.filter((x) => isCapital(x.raw)).length > 0.6 * rest.length;

  // The word after a name, also after "'s".
  const after = (b) => {
    if (b >= w.length) return -1;
    if (w[b].key === "s" && /^['’]$/.test(between(b))) return isNext(b + 1) ? b + 1 : -1;
    return isNext(b) || /^['’]\s+$/.test(between(b)) ? b : -1;
  };
  // "Anup shares fall", not "Anup shares his story".
  const isShares = (i) => {
    if (!has(SHARE, i)) return false;
    const j = i + 1;
    if (!isNext(j)) return j >= w.length || between(j) !== "-";
    if (has(MOVES, j)) return !(/^gains?$/.test(w[j].key) && has(GAINS_OF, j + 1));
    if (w[j].key === "&") return j + 1 < w.length && isCapital(w[j + 1].raw);
    if (w[j].key === "in") return has(IN_WHAT, j + 1);
    if (w[j].key === "at") return has(AT_WHAT, j + 1);
    return has(AFTER_SHARES, j) || isPercent(j) || (w[i].key !== "shares" && /^prices?$/.test(w[j].key));
  };
  const isAboutMarkets = (a, b) => src.includes("₹")
    || w.some((x, i) => (i < a || i >= b) && CONTEXT.has(x.key) && (i !== b || !/^(shares?|stocks?)$/.test(x.key) || isShares(i)));

  /** 2: it is the company. 1: only beside another one ("Eternal, Swiggy"). 0: no. */
  function judge({ c, a, b }) {
    const next = after(b);
    if (PARENTS.has(c.list[0].key) && !c.list.some((x) => x.key === "india") && !RUPEES.test(src)) {
      if (ABROAD.test(src)) return 0;
      if (!has(FOLLOW, next) && !isShares(next) && !IN_INDIA.test(src)) return 1;
    }
    if (has(HOUSE, next)) return 0;
    if (NOT_BEFORE.has(c.key) && has(NOT_BEFORE.get(c.key), next) && !has(DAYS, next + 1)) return 0;
    if (NOT_WITH.has(c.key) && w.some((x) => NOT_WITH.get(c.key).has(x.key))) return 0;
    const isFollowed = has(FOLLOW, next) || isShares(next);
    const isDoing = isFollowed || has(DOES, next);
    if (ADVISERS.has(c.sym) && !isFollowed && w.some((x, i) => (i < a || i >= b) && ADVICE.has(x.key))) return 0;
    if (c.kind === "sure") return 2;
    if (c.kind === "caps") {
      if (w[a].raw !== c.list[0].raw) return 0;
      if (isLoud && CAPS_ALSO_A_WORD.has(c.key)) return isDoing ? 2 : 1;
      if (CAPS_WITH_SHARES.has(c.key)) {
        const other = OTHER_MEANING.get(c.key);
        const isFirst = !isNext(a) || has(BEFORE, a - 1);
        return isFollowed || (other && isFirst && has(DOES, next) && w.some((x) => BUSINESS.has(x.key)) && !w.some((x) => other.has(x.key))) ? 2 : 1;
      }
      return !CAPS_WITH_MARKET.has(c.key) || isFollowed || isAboutMarkets(a, b) ? 2 : 1;
    }
    const own = w.slice(a, b);
    if (!own.every((x, i) => SMALL.has(x.key) || isCapital(x.raw) || x.raw === c.list[i].raw)) {
      return c.kind === "name" && !own.some((x) => isCapital(x.raw)) && isShares(next) ? 2 : 0;
    }
    if (c.kind === "name") return 2;
    if (c.kind === "phrase") return !isTitle || isDoing ? 2 : 1;
    // "Uday Kotak", "Exim Bank of India", "An Indian Bank", "Self-Reliance".
    if (a > 0 && between(a).endsWith("-")) return 0;
    if (isNext(a) && isCapital(w[a - 1].raw) && !has(BEFORE, a - 1) && (isLoud || !/^[A-Z0-9&]{2,}$/.test(w[a - 1].raw))) return 0;
    if (c.kind === "firm") return 2;
    // "Trent Boult", "Emami Agrotech".
    const goesOn = !isTitle && next === b && isCapital(w[b].raw) && !isDoing && !has(MAY_FOLLOW, b) && !/^[A-Z0-9&]{2,}$/.test(w[b].raw);
    if (goesOn && (c.list.length === 1 || (c.kind === "weak" && c.list.every(isGeneric)))) return 0;
    if (isFollowed || (has(MOVES, next) && [1, 2, 3, 4].some((j) => isPercent(next + j)))) return 2;
    if (c.kind === "strict") return 1;
    if (isTitle) return isDoing ? 2 : 1;
    return c.kind === "picked" || isAboutMarkets(a, b) ? 2 : 1;
  }

  places.sort((x, y) => (y.b - y.a) - (x.b - x.a));
  const taken = [];
  for (const p of places) {
    if (taken.some((t) => p.a < t.b && t.a < p.b && !(t.a === p.a && t.b === p.b) && t.c.sym !== p.c.sym)) continue;
    p.state = judge(p);
    taken.push(p);
  }
  const areListed = (x, y) => (x.b === y.a && /^\s*[,/]\s*$/.test(between(y.a)))
    || (x.b + 1 === y.a && w[x.b].key === "&" && isNext(y.a) && /^,?\s+$/.test(between(x.b)));
  for (let isMore = true; isMore;) {
    isMore = false;
    for (const p of taken) {
      if (p.state !== 1 || !taken.some((t) => t.state === 2 && (areListed(t, p) || areListed(p, t)))) continue;
      p.state = 2;
      isMore = true;
    }
  }
  const out = new Map();
  for (const p of taken) {
    if (p.state !== 2) continue;
    const from = w[p.a].from, had = out.get(p.c.sym);
    // In the order they were always given; the place is the first one in the text.
    if (!had) out.set(p.c.sym, { sym: p.c.sym, from, to: w[p.b - 1].to });
    else if (from < had.from) { had.from = from; had.to = w[p.b - 1].to; }
  }
  return [...out.values()];
}
