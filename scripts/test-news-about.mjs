#!/usr/bin/env node
/**
 * Which companies a story is ABOUT (js/data/newsAbout.js), with the real company
 * list. The stories are real ones the site showed under a wrong company until
 * 27 December 2026, their opposites, and the notes of Saathi that decide.
 *
 * No network. Usage: node scripts/test-news-about.mjs   (exit 1 on a fault)
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { storyReader } from "../js/data/newsAbout.js";
import { getNews, nameCompanies, aboutOf, storiesTouching } from "../js/data/news.js";
import { getAllInstruments, ensureUniverseLoaded } from "../js/data/universeLoader.js";

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const read = (rel) => readFileSync(path.join(ROOT, rel), "utf8");
const companies = read(`js/data/universeFull.${JSON.parse(read("js/data/universeFull.meta.json")).sha8}.json`);
globalThis.window ||= { dispatchEvent: () => true };
let feed = [];
const asked = [];
globalThis.fetch = async (url) => {
  asked.push(String(url));
  if (/universeFull/.test(url)) return { ok: true, json: async () => JSON.parse(companies) };
  if (/\/api\/news/.test(url) && feed.length) return { ok: true, text: async () => JSON.stringify({ ok: true, items: feed }) };
  return { ok: false, text: async () => "", json: async () => ({}) };
};

let failed = 0, count = 0;
const check = (name, got, want) => {
  count++;
  if (JSON.stringify(got) === JSON.stringify(want)) return;
  failed++;
  console.error(`FAIL  ${name}\n      got ${JSON.stringify(got)}, right ${JSON.stringify(want)}`);
};

// right | headline | summary. The list of companies is the real one and changes every day: a company that is
// off it has no page and is no answer (SpiceJet, 10 to 28 December 2026).
const onList = new Set(JSON.parse(companies).filter((c) => c.listed !== false).map((c) => c.symbol));
const STORIES = `
BHARTIARTL | GSTAT allows ITC to Bharti Airtel for goods and services used at cell sites | Patna bench rules denial of credit unsustainable
- | Fake ITC racket worth Rs 200 crore busted by GST officers |
- | ITC fraud: CGST arrests two in Pune |
- | Can you claim ITC on car purchase? | Input tax credit rules under GST explained
- | GST Council: relief on ITC for insurers | Insurers will be able to claim credit
ITC | ITC gets GST notice of Rs 50 crore |
ITC | ITC shares fall 3% as GST on cigarettes goes up |
GODFRYPHLP ITC | ITC, Godfrey Phillips fall as govt raises GST on cigarettes |
- | TCS on foreign travel cut to 2% | tax collected at source
INFY TCS | TCS, Infosys staff get income tax notices |
- | Rupee likely to hover near 92-94/$ as dollar stays firm: UBI | Union Bank expects the rupee to trade between 92 and 94 per dollar next month.
- | 8th Pay Commission: Motilal Oswal estimates ₹2.8 lakh crore fiscal cost; Budget 2027 may offer clarity on pay revision |
- | 8th Pay Commission: Axis Bank's 1.83 fitment factor could raise ₹40,000 basic pension to ₹73,200; check calculations |
- | SBI sees GDP growth at 6.9% in Q3 |
SBIN | SBI Q3 profit rises 12% as economy grows |
SBIN | SBI hikes MCLR after RBI rate hike |
- | HDFC Bank says rupee may weaken to 95 |
HDFCBANK | HDFC Bank says it will raise Rs 10,000 crore |
IDFCFIRSTB | IDFC First Bank shares slip as RBI holds repo rate |
BANKINDIA CSBBANK INDIANB MAHABANK | Banking cyber attack: Bank of Maharashtra, Indian Bank, CSB, Bank of India; stocks to watch when market opens on Monday |
MEDANTA PAYTM | Market Trading Guide: Paytm, Medanta among 3 stocks to buy on Thursday for solid returns |
- | Helios Flexi Cap and 4 other flexicap mutual funds deliver up to 15% annualised returns in 3 years | Five flexicap mutual funds have delivered returns of up to 14.7%. While Bajaj Finserv Flexi Cap came second, others followed.
- | Sensex slumps over 600 points as IT, FMCG stocks drag; Nifty near 25,300 | Hindustan Unilever led the Nifty50 losers, falling 2.96 per cent to ₹2,124.20.
- | Govt weighs easing pilot, fleet and route rules to attract new airlines | The measures could lower entry barriers to a market where IndiGo and Air India control most seats.
STYLAMIND | Stock split: Sunil Singhania's Abakkus portfolio stock to split into 5 shares, up 40% in 1 yr | Stylam Industries will split each ₹5 share into five ₹1 shares.
BLUEDART | Blue Dart expects market to grow over 10%, aims to outpace industry | Blue Dart Express MD RS Subramanian expects the logistics market to grow over 10%.
VGINFOTECH | Nagpur tech firm launches tool to block data leaks across email, browsers and AI | Nagpur-based Virtual Galaxy Infotech has launched NEXIVAULT.
- | Mehul Choksi's appeal rejected by court in Belgium |
SBILIFE | SBI Life shares gain 2% |
- | India cuts its reliance on imported crude |
KTKBANK | Karnataka Bank shares slip 3% |
- | Affordable housing financiers to see stronger margin gains in FY28: Crisil |
CRISIL | Crisil shares jump 6% after Q3 profit beats estimates |
- | Pharma mutual funds performance: SBI Healthcare, HDFC Pharma, Nippon India Pharma and more |
BHARTIARTL ETERNAL SBIN | HDFC Mutual Fund: Eternal, SBI, Bharti Airtel among top 10 stock holdings in November |
PRISMOYO | OYO share price zooms 18%, up 37% against issue price |
EASEMYTRIP SPICEJET | Flight cancelled but no alert? Consumer forum orders SpiceJet, EaseMyTrip to pay over 50,000 |
- | Karnataka shares water with Tamil Nadu |
- | Gold rate today Noida: 22K and 24K prices at Tanishq, Kalyan Jewellers on January 1 |
- | Gold rates today in Chennai | Tanishq sold 22K gold at Rs 12,000 a gram.
TITAN | Titan shares slip 3% as gold rate hits a record |
TITAN | Gold rate at a record: Titan shares slip 3% |
HINDZINC | Silver price jump boosts Hindustan Zinc |
MANAPPURAM MUTHOOTFIN | Gold price rally lifts Muthoot Finance, Manappuram Finance |
- | Are SBI, HDFC, ICICI and PNB branches closed on New Year's Day? |
- | FD Interest Rates 2027: 5 private banks that beat SBI, HDFC Bank, ICICI Bank |
SBIN | SBI cuts FD interest rates by 25 basis points |
`.trim().split("\n").map((l) => { const [right, headline, summary] = l.split(" | ").map((x) => x.replace(/\s*\|\s*$/, "").trim()); return { right: right === "-" ? [] : right.split(" ").filter((s) => onList.has(s)), headline, summary: summary || "" }; });

if (!(await ensureUniverseLoaded())) throw new Error("the list of companies was not taken");
const rows = getAllInstruments();
const about = (reader, n) => reader(n).filter((c) => c.isAbout).map((c) => c.sym);
const readAll = await storyReader(rows, STORIES);
for (const n of STORIES) check(n.headline, about(readAll, n).sort(), n.right);

// Saathi's note has read the article: its word counts, but only a listed company comes out.
const NOTED = [
  ["names one the text does not", { headline: "Tech firm launches a tool", take: { about: ["Virtual Galaxy Infotech Ltd"] } }, ["VGINFOTECH"]],
  ["says it is nobody's news", { headline: "TCS shares rise with the market", take: { about: [] } }, []],
  ["names a company that is not listed", { headline: "Samsonite sharpens its export push", take: { about: ["Samsonite"] } }, []],
  ["a made-up code", { headline: "Carlsberg India shares list at 20% premium", take: { about: ["CARLSBRG"] } }, []],
  ["one of two", { headline: "TCS, Infosys: who won the order", take: { about: ["Infosys"] } }, ["INFY"]],
  ["short capitals", { headline: "Lender raises rates", take: { about: ["SBI"] } }, ["SBIN"]],
  ["an old note says nothing about it", { headline: "Carlsberg India shares list at 20% premium", take: { impacts: [{ ticker: "UBL" }] } }, ["CARLINDIA"]],
];
const readNoted = await storyReader(rows, NOTED.map((x) => x[1]));
for (const [name, n, right] of NOTED) check(`note: ${name}`, about(readNoted, n), right);

// The door the pages use.
const now = Date.now();
feed = [
  { h: "TCS wins an order in the UK", s: "", src: "Mint", u: "https://example.test/1", ts: now - 1000 },
  { h: "Group is up on supply hopes", s: "", src: "Mint", u: "https://example.test/2", ts: now - 2000 },
  { h: "Gold loan lenders ask for time", s: "", src: "Mint", u: "https://example.test/3", ts: now - 3000, take: { sentiment: "bearish", tldr: "x", impacts: [{ ticker: "MUTHOOTFIN" }], about: [] } },
];
const list = await getNews({ limit: 1000 });
check("no note, no good or bad", list.map((n) => n.sentiment), [null, null, "bearish"]);
check("before anyone asked", list.map(aboutOf), [[], [], []]);
await nameCompanies(list);
check("after", list.map(aboutOf), [["TCS"], [], []]);
check("what matters to a holder", (await storiesTouching(list, ["MUTHOOTFIN"])).map((n) => n.headline), [feed[2].h]);
check("nothing held", await storiesTouching(list, []), []);
feed = [];
asked.length = 0;
check("the server is down", await getNews({ limit: 1000, force: true }), []);
check("nobody else is asked", asked.filter((u) => !u.startsWith("/api/news")), []);

console.log(failed ? `\n${failed} of ${count} failed.` : `news about a company: ${count} checks passed`);
process.exit(failed ? 1 : 0);
