// Mutual funds, put in order: which versions belong to one fund, what kind of
// fund it is, and which goal it serves.
//
// AMFI's list has a row for every version of a fund (Direct or Regular, growth
// or payout, daily or monthly), about four times as many rows as there are
// funds. The pages show one row per fund and let the student switch version.
// Orders and holdings keep the code of the one version they were made with.
//
// The same rules run in the Android app (FundNames.kt, FundFamilies.kt,
// FundGroups.kt). scripts/test-funds.mjs holds both to the same answers.
// No imports: the test and the list builder use this file as it is.

// The list says the same things thousands of times ("Direct Plan - Growth", one
// date, 80 categories), so what a text means is worked out once.
const remember = (work) => {
  const seen = new Map();
  return (k) => { let v = seen.get(k); if (v === undefined) seen.set(k, v = work(k)); return v; };
};

// ── Has the fund ended? ─────────────────────────────────────────────────────
// No NAV for a year, or a NAV of nothing: wound up.
const dayOf = remember((date) => new Date(date).getTime());
export function fundHasEnded(inst, nowMs = Date.now()) {
  if (!inst || inst.kind !== "MF") return false;
  if (typeof inst.nav === "number" && inst.nav < 0.01) return true;
  if (inst.nav_date) {
    const t = dayOf(inst.nav_date);
    if (!Number.isNaN(t) && (nowMs - t) / 86400000 > 365) return true;
  }
  return false;
}

// ── Does it still take money? ───────────────────────────────────────────────
// An ended or merged fund gets no NAV any more, so an order for it would never
// fill. Counted from the newest NAV of the whole list and not from today: a
// list that stops coming in closes no fund. The server has the same rule
// (_fund_quiet_since).
export const QUIET_DAYS = 10;
/** The newest NAV day of the list up to today. Liquid funds publish those of a weekend before it. */
export function newestNavDay(list, nowMs = Date.now()) {
  const today = new Date(nowMs + 19800000).toISOString().slice(0, 10);
  let day = "";
  for (const r of list) if (r.nav_date > day && r.nav_date <= today) day = r.nav_date;
  return day;
}
/** The day of its last NAV when the fund takes no new money, else "". */
export function fundQuietSince(inst, newestDay) {
  if (!inst?.nav_date || !newestDay) return "";
  return Date.parse(newestDay) - Date.parse(inst.nav_date) > QUIET_DAYS * 86400000 ? inst.nav_date : "";
}

// ── Until when an order counts for the same day ─────────────────────────────
// Minutes of the day in India, the same times as the server's
// _mf_nav_from_date. From this minute on the order counts for the next day.
export function fundCutoff(inst, side) {
  const c = String(inst?.category || "").toLowerCase();
  const overnight = c.includes("overnight");
  if (side === "SELL") return overnight ? 19 * 60 : 15 * 60;
  return overnight || c.includes("liquid") ? 13 * 60 + 30 : 15 * 60;
}

/** Is the NAV a waiting order gets out already? Then it cannot be cancelled (cancel_limit_order has the same rule). */
export function orderNavIsOut(order, inst, nowMs = Date.now()) {
  const day = order?.nav_from_date, have = inst?.nav_date;
  if (!day || !have || !String(order.symbol).startsWith("MF_")) return false;
  return have >= day && have <= new Date(nowMs + 19800000 + 7 * 86400000).toISOString().slice(0, 10);
}

/** What the page says about the day an order placed now counts for. clock24: "13:30", else "1:30 PM". */
export function fundOrderNote(inst, side, { minute, shut, clock24 = false, nowMs = Date.now() }) {
  const cut = fundCutoff(inst, side), h = Math.floor(cut / 60), m = String(cut % 60).padStart(2, "0");
  const at = clock24 ? `${h}:${m} IST` : `${h > 12 ? h - 12 : h}:${m} ${h >= 12 ? "PM" : "AM"} IST`;
  const by = clock24 ? "23:00 IST" : "11 PM IST";
  // Real money for these two arrives in the morning and gets the price of the day before.
  const daily = /liquid|overnight/i.test(inst?.category || ""), early = side === "BUY" && daily;
  // On Saturday the page can show Sunday's NAV already, and that can be the one the order gets.
  const from = new Date(nowMs + 19800000 + (minute >= cut ? 86400000 : 0)).toISOString().slice(0, 10);
  if (shut && daily && inst.nav_date >= from) {
    const day = (d) => new Date(d).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
    return `Markets are shut today. This order gets this fund's first NAV of ${day(from)} or later. The one of ${day(inst.nav_date)} on this page can be it.`;
  }
  if (shut) return `Markets are shut today, so this order gets the next ${daily ? "NAV this fund publishes" : "business day's NAV"} (declared by ${by} per SEBI).`;
  const real = early ? " A real liquid or overnight fund usually gives the NAV of the day before." : "";
  return minute < cut
    ? `Order before ${at} today gets today's NAV (declared by ${by} per SEBI).${real}`
    : `After the ${at} cut-off, this order gets the next day's NAV.${real}`;
}

// ── Group and risk, from AMFI's category in words ───────────────────────────
// Order matters: a gold ETF is a commodity before it is an index fund.
export function fundGroupFor(category) {
  const c = String(category || "").toLowerCase();
  if (/gold|silver/.test(c)) return "Commodity";
  if (/fund of fund|overseas|international|fof/.test(c)) return "FoF";
  if (/index fund|etf|exchange traded/.test(c)) return "Index";
  if (/^equity scheme|^growth\/equity oriented scheme|equity fund/.test(c)) return "Equity";
  if (/^debt scheme|^income\/debt oriented scheme|debt fund|liquid fund|gilt|bond fund|duration fund|money market|overnight/.test(c)) return "Debt";
  if (/^hybrid scheme|hybrid fund|balanced|arbitrage|equity savings|conservative hybrid|aggressive hybrid|multi asset|dynamic asset/.test(c)) return "Hybrid";
  if (/solution|retirement|children|life cycle fund/.test(c)) return "Solution";
  if (c === "income") return "Debt";
  if (c === "growth" || c === "elss") return "Equity";
  return "Other";
}

// Our own guess, never shown: SEBI's Riskometer is set by the fund house every
// month and is often another level (an index fund of the Nifty 50: Very High).
// The list still carries the field for the app.
export function fundRiskFor(category, group) {
  const c = String(category || "").toLowerCase();
  if (/sectoral|thematic|small cap|micro cap/.test(c)) return "high";
  if (group === "Equity") return /large cap|focused|elss|dividend yield|value/.test(c) ? "med" : "high";
  if (group === "Hybrid") return /aggressive hybrid|equity savings|multi asset/.test(c) ? "med" : /conservative|arbitrage/.test(c) ? "low" : "med";
  if (group === "Debt") return /credit risk|long duration|long term fund|gilt fund$/.test(c) && !/10 year/.test(c) ? "med" : "low";
  return "med";
}

// ── Benchmark ──────────────────────────────────────────────────────────────
// AMFI's own list (amfiindia.com/otherdata/listofbenchmarkindices, read on 28
// December 2026): two indices for each kind of fund, the fund house takes one.
// The first line that fits counts, so "large & mid" stands before "mid". A kind
// that is not on the list has no benchmark here: index funds, ETFs, one sector,
// funds of funds, and the debt funds AMFI renamed in 2026.
// The same table runs on the server (handlers/admin-sync-mf.py); the test
// scripts/fixtures/amfi-list.txt holds both to the same answers.
const BENCHMARKS = [
  [/large (?:&|and) mid cap/, "NIFTY LargeMidcap 250", "BSE 250 LargeMidCap"],
  [/multi cap fund/, "NIFTY 500 Multicap 50:25:25", "BSE 500"],
  [/large cap fund/, "NIFTY 100", "BSE 100"],
  [/mid cap fund/, "NIFTY Midcap 150", "BSE Midcap 150"],
  [/small cap fund/, "NIFTY Smallcap 250", "BSE 250 SmallCap"],
  [/flexi cap|elss|dividend yield|value fund|contra fund|focused fund/, "NIFTY 500", "BSE 500"],
  [/conservative hybrid/, "NIFTY 50 Hybrid Composite Debt 15:85", "CRISIL Hybrid 85+15 Conservative"],
  [/balanced hybrid|balanced advantage|dynamic asset/, "NIFTY 50 Hybrid Composite Debt 50:50", "CRISIL Hybrid 50+50 Moderate"],
  [/aggressive hybrid/, "NIFTY 50 Hybrid Composite Debt 65:35", "CRISIL Hybrid 35+65 Aggressive"],
  [/arbitrage/, "NIFTY 50 Arbitrage", "CRISIL Arbitrage"],
  [/equity savings/, "NIFTY Equity Savings", "CRISIL Equity Savings"],
  [/overnight fund/, "NIFTY 1D Rate", "CRISIL Liquid Overnight"],
  [/liquid fund/, "NIFTY Liquid A-I", "CRISIL Liquid Debt A-I"],
  [/money market fund/, "NIFTY Money Market A-I", "CRISIL Money Market A-I"],
  [/ultra short (?:duration|term) fund/, "NIFTY Ultra Short Duration Debt A-I", "CRISIL Ultra Short Duration Debt A-I"],
  [/low duration fund/, "NIFTY Low Duration Debt A-I", "CRISIL Low Duration Debt A-I"],
  [/- short duration fund/, "NIFTY Short Duration Debt A-II", "CRISIL Short Duration Debt A-II"],
  [/- medium duration fund/, "NIFTY Medium Duration Debt A-III", "CRISIL Medium Duration Debt A-III"],
  [/medium to long duration fund/, "NIFTY Medium to Long Duration Debt A-III", "CRISIL Medium to Long Duration Debt A-III"],
  [/- long duration fund/, "NIFTY Long Duration Debt A-III", "CRISIL Long Duration Debt A-III"],
  [/dynamic bond/, "NIFTY Composite Debt A-III", "CRISIL Dynamic Bond A-III"],
  [/corporate bond fund/, "NIFTY Corporate Bond A-II", "CRISIL Corporate Debt A-II"],
  [/credit risk fund/, "NIFTY Credit Risk Bond B-II", "CRISIL Credit Risk Debt B-II"],
  [/banking and psu/, "NIFTY Banking & PSU Debt A-II", "CRISIL Banking and PSU Debt A-II"],
  [/10-year constant maturity gilt/, "NIFTY 10 yr Benchmark G-Sec", "CRISIL 10 Year Gilt"],
  [/gilt fund/, "NIFTY All Duration G-Sec", "CRISIL Dynamic Gilt"],
];
/** "NIFTY 100 or BSE 100", or null when the index is not known. */
export function fundBenchFor(category) {
  const c = String(category || "").toLowerCase();
  if (/index funds|etf|fund of funds|fof /.test(c)) return null;
  const hit = BENCHMARKS.find(b => b[0].test(c));
  return hit ? `${hit[1]} or ${hit[2]}` : null;
}

// ── A fund's name and its version ───────────────────────────────────────────
const AFTER_PLAN = "growth|idcw|dividend|bonus|option|monthly|quarterly|daily|weekly|annual|half|fortnightly|payout|reinvest";
// "Regular Savings Fund" is a fund's own name, so the word alone is not enough.
const PLAN_MARK = new RegExp(`[\\s\\-(]+(?:direct|regular)(?=\\s+plan(?![a-z])|\\s*[-)]|\\s+(?:${AFTER_PLAN})|\\s*$)`, "i");
const SPLIT_REINVEST = /(?<![a-z])re\s*-\s*invest/gi;
// Money nobody collected, kept apart by the fund house: "IDCW Up to 3 Yrs".
const UNCLAIMED = /unclaimed|redemption|(?<![a-z])(?:up ?to|less than|more than|greater than|beyond|below)(?![a-z]).*(?<![a-z])(?:years?|yrs?)(?![a-z])/i;
// Words that name only a version. The misspelt ones are in AMFI's list.
const VERSION_WORDS = new Set(("growth option options optio plan idcw idcws idwc dcw dividend div payout ayout reinvestment reinvest of and income distribution cum capital "
  + "withdrawal daily weekly fortnightly monthly quarterly quaterly half yearly annual annually semi periodic flexi normal bonus cumulative "
  + "discretionary standard adhoc discontinued direct regular institutional institution super retail the others cash").split(" "));
const SHORTEST_NAME = 4;

const wordsOf = (text) => String(text).toLowerCase().match(/[a-z0-9\u0080-\uffff]+/g) || [];
const isUnclaimed = (version) => UNCLAIMED.test(version);
const namesAVersion = remember((part) => {
  if (!part.trim()) return true;
  const w = wordsOf(part);
  return (w.length > 0 && w.every(x => VERSION_WORDS.has(x))) || isUnclaimed(part);
});

/** "Axis Focused Fund - Direct Plan - IDCW Option" -> { fund: "Axis Focused Fund", version: "Direct Plan - IDCW Option" } */
export function splitFundName(name) {
  let s = String(name || "").replace(/\s+/g, " ").trim();
  if (/invest/i.test(s)) s = s.replace(SPLIT_REINVEST, "Reinvest");
  const mark = s.search(PLAN_MARK);
  let end = mark > 0 ? mark : s.length;
  for (;;) {
    const part = s.slice(0, end).replace(/[ )]+$/, "");
    const cut = Math.max(part.lastIndexOf("-"), part.lastIndexOf("("));
    if (cut < SHORTEST_NAME || !namesAVersion(part.slice(cut + 1))) break;
    end = cut;
  }
  return { fund: s.slice(0, end).replace(/[ \-.]+$/, ""), version: s.slice(end).replace(/^[ -]+/, "") };
}

// A fund house spells its own fund in more than one way.
const fundKey = remember((houseAndFund) => {
  const at = houseAndFund.indexOf("|");
  const f = houseAndFund.slice(at + 1).toLowerCase().replace(/\((?:formerly|erstwhile|earlier)[^)]*\)/g, " ").replace(/&/g, " and ");
  return houseAndFund.slice(0, at).toLowerCase() + "|" + wordsOf(f).join(" ");
});

// ── The versions of one fund ────────────────────────────────────────────────
const NO_OPTION = new Set(["option", "plan", "direct", "regular"]);
const PAYS_OUT = new Set(["idcw", "idcws", "idwc", "dcw", "dividend", "div", "payout", "reinvestment", "reinvest", "distribution", "withdrawal"]);
const FILLING = new Set(["income", "cum", "capital", "of", "and"]);

const planOf = (inst) => inst.plan_type || (/\bdirect\b/i.test(inst.name || "") ? "Direct" : "Regular");

const readVersion = remember((words) => {
  const optionWords = words.replace(/^\(?(?:direct|regular)(?: plan)?\)?/i, "").replace(/^[ -]+|[ -]+$/g, "");
  const key = wordsOf(optionWords).filter(w => !NO_OPTION.has(w));
  const pays = key.some(w => PAYS_OUT.has(w));
  const kind = [...new Set(key.filter(w => !PAYS_OUT.has(w) && !FILLING.has(w)).concat(pays ? ["idcw"] : []))].sort().join(" ");
  return {
    words, optionWords,
    saysPlan: wordsOf(words).some(w => w === "direct" || w === "regular"),
    forNewMoney: !isUnclaimed(words) && !wordsOf(words).includes("discontinued"),
    key: key.join(" "), keyLength: key.length, kind,
    // The name knows better than the list, which files "Monthly - Income
    // Distribution cum capital withdrawal" as a Growth option.
    growthRank: pays || key.includes("bonus") ? 3 : key.some(w => w === "growth" || w === "cumulative") ? 0 : key.length ? 2 : 1,
  };
});

/** The version a row or page starts with: the wanted plan if the fund has it, and of those the plain growth option. */
export function opensOn(family, plan = "Direct") {
  const rank = (v) => [v.forNewMoney ? 0 : 1, v.plan === plan ? 0 : 1, v.growthRank, v.keyLength];
  let best = family.versions[0], r = rank(best);
  for (const v of family.versions.slice(1)) {
    const q = rank(v);
    const i = q.findIndex((x, k) => x !== r[k]);
    if (i >= 0 && q[i] < r[i]) { best = v; r = q; }
  }
  return best;
}

/** The same option in the other plan, else what that plan opens on. */
export function inPlan(family, plan, now) {
  if (now.plan === plan) return now;
  const there = family.versions.filter(v => v.plan === plan);
  return there.find(v => v.key === now.key) || there.find(v => v.kind === now.kind) || opensOn(family, plan);
}

/** Puts funds together one row at a time: add(inst), then done(). */
export function fundGrouper(nowMs = Date.now()) {
  const byKey = new Map(), bySymbol = new Map();
  const add = (inst) => {
    if (inst.kind !== "MF" || fundHasEnded(inst, nowMs)) return;
    const { fund, version } = splitFundName(inst.name || inst.symbol);
    const k = fundKey(`${inst.amc || ""}|${fund}`);
    let f = byKey.get(k);
    if (!f) byKey.set(k, f = { name: fund, versions: [] });
    f.versions.push({ inst, plan: planOf(inst), ...readVersion(version) });
    bySymbol.set(inst.symbol, f);
  };
  return { add, done: () => ({ all: [...byKey.values()], of: (symbol) => bySymbol.get(symbol) || null }) };
}

/**
 * Funds put together, in the order of their first version.
 * -> { all: [{ name, versions }], of(symbol) }
 */
export function fundFamilies(list, nowMs = Date.now()) {
  const g = fundGrouper(nowMs);
  for (const inst of list) g.add(inst);
  return g.done();
}

// "Monthly - Income Distribution cum capital withdrawal option" -> "Monthly IDCW"
const optionLabel = (v) => {
  // "ETF - Growth - Direct Plan - Growth" says it twice.
  if (v.growthRank <= 1 && (v.keyLength <= 1 || v.kind === "growth")) return "Growth";
  return v.optionWords.replace(/income distribution (cum|and) capital withdrawal( option)?/i, "IDCW").replace(/\s*-\s*/g, " ").replace(/\s+(option|plan)$/i, "").trim() || v.inst.option_type || "Growth";
};

/** "Direct plan, Growth" for the version list on a fund's page. */
export const versionLabel = (v) => `${v.saysPlan ? `${v.plan} plan, ` : ""}${optionLabel(v)}`;

/** A fund in a list: its own name, and the line under it. */
export const fundRowName = (inst) => splitFundName(inst.name || inst.symbol).fund || inst.symbol;
export const versionIn = (inst) => ({ inst, plan: planOf(inst), ...readVersion(splitFundName(inst.name).version) });
/** "Direct", or nothing for a fund without plans (an ETF). */
export const fundRowPlan = (inst) => { const v = versionIn(inst); return v.saysPlan ? v.plan : ""; };
/** "Regular, Growth": tells two versions of one fund apart in the search box. */
export const fundRowVersion = (inst) => { const v = versionIn(inst); return [v.saysPlan ? v.plan : "", optionLabel(v)].filter(Boolean).join(", "); };
/** "Flexi cap"; "Monthly IDCW, Flexi cap" for a version that pays out. */
export function fundRowLine(inst) {
  const option = optionLabel(versionIn(inst));
  return [option === "Growth" ? "" : option, fundKindWord(inst)].filter(Boolean).join(", ");
}

// ── Kinds, goals and categories in words ────────────────────────────────────
// [id, what a row says, AMFI's category, the fund's name if the category is not enough]. All in small letters.
const BONDS = /bond|gilt|g-sec|sdl|crisil|debt/;
const KINDS = [
  ["liquid", "Liquid", /liquid fund/],
  ["short", "Short term debt", /- short (term|duration) fund$/],
  ["corporate", "Corporate bond", /corporate bond fund/],
  ["gilt", "Gilt", /gilt fund$/],
  ["balanced", "Balanced advantage", /balanced advantage|dynamic asset allocation/],
  ["aggressive", "Aggressive hybrid", /aggressive hybrid/],
  ["multiasset", "Multi asset", /multi asset allocation/],
  ["index", "Index", /other scheme - index funds|index funds - equity funds/, (n) => !BONDS.test(n)],
  ["flexi", "Flexi cap", /flexi cap/],
  ["large", "Large cap", /large cap fund/],
  ["mid", "Mid cap", /- mid cap fund/],
  ["small", "Small cap", /small cap fund/],
  ["elss", "Tax saver", /elss/],
  ["gold", "Gold", /fof domestic|\(domestic\)/, (n) => /gold/.test(n) && !/silver/.test(n)],
  // Two interval funds are filed under "Retirement" by mistake; the name knows.
  ["retirement", "Retirement", /retirement fund/, (n) => /retire/.test(n)],
  ["children", "Children's", /children/],
  ["lifecycle", "Life cycle", /life cycle/],
];
const KIND_WORD = new Map(KINDS.map(k => [k[0], k[1]]));

const kindByCategory = remember((category) => { const c = category.toLowerCase(); return KINDS.find(k => k[2].test(c)) || null; });

/** The kind of a fund that has a goal, or null. */
export function fundKind(inst) {
  const k = kindByCategory(String(inst.category || ""));
  return k && (!k[3] || k[3](String(inst.name || "").toLowerCase())) ? k[0] : null;
}
export const kindWord = (id) => KIND_WORD.get(id) || "";

export const FUND_GOALS = [
  { id: "park", name: "Keep money for a few months", icon: "shield", kinds: ["liquid", "short"], held: "Days to 1 year", swings: "Very small",
    fact: "These funds lend money for short periods. Their price moves very little from one day to the next." },
  { id: "lend", name: "Earn interest from loans", icon: "bank", kinds: ["corporate", "gilt"], held: "1 to 3 years", swings: "Small",
    fact: "Bond funds lend to companies or to the government and collect the interest. Gilt funds lend only to the government. Their price falls when interest rates rise." },
  { id: "mix", name: "Shares and bonds in one fund", icon: "scale", kinds: ["balanced", "aggressive", "multiasset"], held: "3 years or more", swings: "Medium",
    fact: "A hybrid fund splits the money between shares and bonds. A multi asset fund also holds gold or other things." },
  { id: "index", name: "Follow the whole market", icon: "pie", kinds: ["index"], held: "5 years or more", swings: "Large",
    fact: "An index fund buys every company in a list such as the Nifty 50. Nobody picks the companies, so the fund moves with the list." },
  { id: "grow", name: "Grow money over many years", icon: "sprout", kinds: ["flexi", "large", "mid", "small"], held: "5 years or more", swings: "Large",
    fact: "These funds buy company shares that a fund manager chooses. Large cap funds hold the biggest companies. Mid and small cap funds hold smaller ones, and their prices swing more." },
  { id: "tax", name: "Save tax", icon: "lock", kinds: ["elss"], held: "3 years or more", swings: "Large", locked: "3 years in real life",
    fact: "Tax saver funds (ELSS) buy company shares. In real life the money is locked in for 3 years. Here the money is virtual, so no tax is saved." },
  { id: "gold", name: "Hold gold", icon: "gold", kinds: ["gold"], held: "No set period", swings: "Medium",
    fact: "These funds follow the price of gold. Gold pays no interest and earns no profit, so the price is all there is." },
  { id: "date", name: "Money for a set date", icon: "calendar", kinds: ["retirement", "children", "lifecycle"], held: "5 to 30 years", swings: "Depends on the fund",
    fact: "Retirement and children's funds are made for one purpose. A life cycle fund ends on a set date, 5, 10, 15 or 30 years after it starts." },
];
export const fundGoal = (id) => FUND_GOALS.find(g => g.id === id) || null;

// Filter by category: AMFI's groups in plain words. "LifeCycle" is ours: a life
// cycle fund is never called a retirement fund.
export const FUND_CATEGORIES = [
  ["Equity", "Equity"], ["Index", "Index"], ["Hybrid", "Hybrid"], ["Debt", "Debt"], ["Commodity", "Gold and silver"],
  ["Solution", "Retirement and children's"], ["LifeCycle", "Life cycle"], ["FoF", "Funds that buy other funds"],
];
const CATEGORY_WORD = new Map(FUND_CATEGORIES);
export function fundCategory(inst) {
  if (/life cycle/i.test(inst.category || "")) return "LifeCycle";
  return !inst.category_bucket || inst.category_bucket === "Other" ? fundGroupFor(inst.category) : inst.category_bucket;
}
export const categoryWord = (id) => CATEGORY_WORD.get(id) || (id === "Other" || !id ? "" : id);

/** What kind of fund it is, for the line under its name: "Flexi cap", "Ultra short term debt", "Sector or theme". */
export function fundKindWord(inst) {
  if (inst.scheme_kind === "Interval" || /interval fund/i.test(inst.name || "")) return "Interval fund";
  const kind = fundKind(inst);
  if (kind) return kindWord(kind);
  const c = String(inst.category || "");
  const group = fundCategory(inst);
  if (group === "FoF") return /overseas/i.test(c) ? "Invests abroad" : "Buys other funds";
  if (group === "Commodity") return /silver/i.test(c) ? "Silver ETF" : "Gold ETF";
  if (group === "Index") return /etf/i.test(c) ? "ETF" : /hybrid/i.test(c) ? "Index of shares and bonds" : "Index of bonds";
  if (/sectoral|thematic/i.test(c) && group === "Equity") return "Sector or theme";
  if (!c.includes(" - ") || group === "Solution") return categoryWord(group);
  let w = c.slice(c.lastIndexOf(" - ") + 3).replace(/\s*(fund|scheme)$/i, "").trim().toLowerCase()
    .replace(/\bpsu\b/, "PSU").replace(/^floating interest rates?$/, "floating rate");
  if (group === "Debt" && !/debt|bond|gilt|money market|overnight|fixed term plan/.test(w)) w += " debt";
  return w ? w[0].toUpperCase() + w.slice(1) : categoryWord(group);
}

// ── One row per fund ────────────────────────────────────────────────────────
const byName = new Intl.Collator("en", { sensitivity: "base", numeric: true });
export const sortByName = (families) => families.slice().sort((a, b) => byName.compare(a.name, b.name));

/** The funds of a goal, A to Z. */
export function goalFunds(fams, goal, kind = "all") {
  const want = new Set(kind === "all" ? goal.kinds : [kind]);
  return sortByName(fams.all.filter(f => want.has(fundKind(f.versions[0].inst))));
}

/** Does this version take money from anyone new? Not the ones for unclaimed or old money. */
export const takesNewMoney = (inst) => readVersion(splitFundName(inst?.name || "").version).forNewMoney;

/**
 * The versions a fund's page offers, Direct first, plain growth before payouts.
 * Empty when there is nothing to choose. The one on screen is always in it.
 */
export function versionChoices(fams, inst) {
  const list = (fams.of(inst.symbol)?.versions || []).filter(v => v.forNewMoney || v.inst.symbol === inst.symbol);
  return list.length < 2 ? [] : list.sort((a, b) => (a.plan === "Direct" ? 0 : 1) - (b.plan === "Direct" ? 0 : 1) || a.growthRank - b.growthRank || a.keyLength - b.keyLength);
}

const shown = new WeakMap();
/** Is this the version its fund is listed under? */
export function isListedVersion(fams, inst) {
  let s = shown.get(fams);
  if (!s) shown.set(fams, s = new Set(fams.all.map(f => opensOn(f).inst.symbol)));
  return s.has(inst.symbol);
}

/**
 * Search results with each fund once, in the order of its best match. The row
 * is the version the fund opens on, unless the words asked for another one
 * ("... regular", "... idcw") and that version did not match.
 */
export function oncePerFund(results, fams, plan = "Direct") {
  const matched = new Set(results.map(i => i.symbol)), seen = new Set(), out = [];
  for (const inst of results) {
    const f = inst.kind === "MF" ? fams.of(inst.symbol) : null;
    if (!f) { out.push(inst); continue; }
    if (seen.has(f)) continue;
    seen.add(f);
    const first = opensOn(f, plan).inst;
    out.push(matched.has(first.symbol) ? first : inst);
  }
  return out;
}
