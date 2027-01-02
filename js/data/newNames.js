// Shares and ETFs that trade under a new name on the exchange. The list is
// written every evening from NSE's own (it only grows), so an old link, an old
// word in the search and Saathi all find the share. The holdings side is
// public.symbol_changes in the database (migration 2026-12-28h).
// { old name: [new name, first day] }. The app reads these lines too: keep their form.
// <names> written by scripts/sync_share_events.py --names
export const NEW_NAMES = {
  "AARVEEDEN": ["VGL", "2025-10-13"],
  "ABCOTS": ["ABCIND", "2026-11-02"],
  "ADORWELD": ["ADOR", "2025-04-11"],
  "AHL": ["AFSL", "2025-04-01"],
  "AKZOINDIA": ["JSWDULUX", "2026-04-15"],
  "AMBEY": ["DHANSA", "2026-06-01"],
  "AMIORG": ["ACUTAAS", "2025-06-02"],
  "AMIRCHAND": ["AEROPLANE", "2026-07-20"],
  "AMJUMBO": ["PARAMPARA", "2026-01-23"],
  "ARISINFRA": ["ARIS", "2026-02-09"],
  "ASHIKA": ["ASHIKAG", "2026-07-27"],
  "ASLIND": ["AVATAR", "2026-04-24"],
  "ATFL": ["SUNDROP", "2025-03-28"],
  "AURDIS": ["ALCODIS", "2025-11-18"],
  "AXISBNKETF": ["BNKETFAXIS", "2026-07-03"],
  "AXISCETF": ["CONSUMAXIS", "2026-07-03"],
  "AXISGOLD": ["GOLDAXIS", "2026-07-03"],
  "AXISHCETF": ["HEALTHAXIS", "2026-07-03"],
  "AXISILVER": ["SILVERAXIS", "2026-07-03"],
  "AXISNIFTY": ["NIFTYAXIS", "2026-07-03"],
  "AXISTECETF": ["ITAXIS", "2026-07-03"],
  "AXISVALUE": ["VALUEAXIS", "2026-07-03"],
  "AXSENSEX": ["SENSEXAXIS", "2026-07-03"],
  "BANKETFADD": ["BANKADD", "2025-12-15"],
  "BARBEQUE": ["UFBL", "2025-10-13"],
  "BINANIIND": ["BILVYAPAR", "2025-07-14"],
  "CAREERP": ["CPCAP", "2025-03-20"],
  "CHEMBONDIN": ["CHEMBONDCH", "2025-07-21"],
  "CREATIVE": ["CNL", "2025-12-10"],
  "EMAIN": ["EMAPARTNER", "2025-03-11"],
  "EXCEL": ["LANDSMILL", "2026-04-02"],
  "GANESHHOUC": ["GANESHHOU", "2025-09-15"],
  "GEPIL": ["GVPIL", "2025-08-28"],
  "GFSTEELS": ["TIKONA", "2026-10-15"],
  "GLS": ["ALIVUS", "2025-01-20"],
  "GOLDETFADD": ["GOLDADD", "2025-12-15"],
  "GOLDSHARE": ["GOLDBETA", "2025-12-24"],
  "GUJGASLTD": ["GUJENERGY", "2026-07-01"],
  "HEG": ["HEGAM", "2026-09-22"],
  "HEUBACHIND": ["SUDARCOLOR", "2026-01-20"],
  "HIL": ["BIRLANU", "2025-04-09"],
  "HOVS": ["HGM", "2025-09-03"],
  "ICICIPRULI": ["ICICILIFE", "2026-10-23"],
  "INDOSOLAR": ["WAAREEINDO", "2025-06-17"],
  "INFIBEAM": ["CCAVENUE", "2026-02-03"],
  "ITDCEM": ["CEMPRO", "2025-09-17"],
  "ITETFADD": ["ITADD", "2025-12-15"],
  "JACPL": ["JUBLCPL", "2025-07-03"],
  "JCHAC": ["BOSCH-HCIL", "2025-12-24"],
  "KAVVERITEL": ["KAVDEFENCE", "2025-06-23"],
  "KBCGLOBAL": ["DHARAN", "2025-06-26"],
  "KEL": ["VISDEM", "2026-08-06"],
  "LAL": ["MONTEIL", "2026-11-27"],
  "LAWSIKHO": ["ADDICTIVE", "2025-12-17"],
  "LEAP": ["LEAPIND", "2026-08-21"],
  "LTIM": ["LTM", "2026-02-27"],
  "LYPSAGEMS": ["AURUS", "2026-07-14"],
  "MAHSCOOTER": ["BAJAJNIV", "2026-12-08"],
  "MANBRO": ["KDGREEN", "2026-09-03"],
  "MEGASOFT": ["SIGMAADV", "2026-02-09"],
  "MIRCELECTR": ["ONIDA", "2026-06-19"],
  "MOM100": ["MOMID100", "2026-12-16"],
  "MOM50": ["MONIFTY", "2026-12-16"],
  "MRO-TEK": ["UMIYA-MRO", "2025-04-15"],
  "NIF10GETF": ["GILT10BETA", "2025-12-24"],
  "NIF5GETF": ["GILT5BETA", "2025-12-24"],
  "NIFITETF": ["ITBETA", "2025-12-24"],
  "NIFMID150": ["MIDCAPBETA", "2025-12-24"],
  "NIFTY50ADD": ["NIFTYADD", "2025-12-15"],
  "NOVARTIND": ["EVONILE", "2026-11-04"],
  "NTL": ["NEUEON", "2025-12-22"],
  "QUALITY": ["QUALITY30", "2025-07-18"],
  "RENOL": ["RNPL", "2025-08-06"],
  "ROML": ["RAJCC", "2026-12-07"],
  "RRL": ["RAYMONDREL", "2025-06-27"],
  "SABTNL": ["AQYLON", "2026-02-11"],
  "SAH": ["AERONEU", "2025-08-22"],
  "SANGINITA": ["AGASTYAEN", "2026-09-25"],
  "SASTASUNDR": ["HEALTHX", "2026-04-30"],
  "SATINDLTD": ["AEROENTER", "2025-06-25"],
  "SBIBPB": ["SBIPSUBNK", "2026-10-30"],
  "SBIETFCON": ["SBICONS", "2026-10-30"],
  "SBIETFIT": ["SBIIT", "2026-10-30"],
  "SBIETFPB": ["SBIPVTBNK", "2026-10-30"],
  "SBIETFQLTY": ["SBIQUALITY", "2026-10-30"],
  "SBINEQWETF": ["SBIEQLWT50", "2026-10-30"],
  "SBINMID150": ["SBIMID150", "2026-10-30"],
  "SELAN": ["ANTELOPUS", "2025-09-22"],
  "SEQUENT": ["VIYASH", "2026-01-23"],
  "SETF10GILT": ["SBI10YGILT", "2026-10-30"],
  "SETFNN50": ["SBINEXT50", "2026-10-30"],
  "SGLTL": ["SETL", "2026-01-19"],
  "SHUKRAPHAR": ["SHUKRAMED", "2026-11-20"],
  "SILLYMONKS": ["CRESTO", "2026-09-10"],
  "SILVERETF": ["SILVERBETA", "2025-12-24"],
  "SILVRETF": ["SILVERAG", "2025-09-15"],
  "SMLISUZU": ["SMLMAH", "2025-11-10"],
  "SMSLIFE": ["HALEOSLABS", "2025-11-26"],
  "SPENTEX": ["CLCIND", "2026-01-01"],
  "SUNDARMHLD": ["TSFINV", "2025-10-16"],
  "SURANI": ["SINGLON", "2026-12-11"],
  "SUVENPHAR": ["COHANCE", "2025-05-19"],
  "SWANENERGY": ["SWANCORP", "2025-09-04"],
  "TAJGVK": ["KRISHNAGVK", "2026-12-17"],
  "TATAMOTORS": ["TMPV", "2025-10-24"],
  "TCIEXP": ["TCIEXG", "2026-12-30"],
  "TCLCONS": ["TICL", "2025-02-07"],
  "TIMESGTY": ["TEAMGTY", "2025-08-13"],
  "UMIYA-MRO": ["MROTEK", "2026-11-26"],
  "URAVI": ["URAVIDEF", "2025-01-16"],
  "UTIBANKETF": ["BANKBETA", "2025-12-24"],
  "UTINEXT50": ["NEXT50BETA", "2025-12-24"],
  "UTINIFTETF": ["NIFTYBETA", "2025-12-24"],
  "UTISENSETF": ["SENSEXBETA", "2025-12-24"],
  "UTISXN50": ["SNXT50BETA", "2025-12-24"],
  "VERITASFI": ["VERITASFIN", "2026-12-15"],
  "VIRAT": ["BRAHMVIRAT", "2026-11-19"],
  "VISASTEEL": ["VISACHROME", "2026-05-20"],
  "WORTH": ["WORTHPERI", "2025-10-10"],
  "YAARI": ["IBULLSLTD", "2025-11-10"],
  "ZOMATO": ["ETERNAL", "2025-04-09"],
};
// </names>

// Not in NSE's list. Both names have the same ISIN, and the first day under the
// new name goes on from the last close of the old one.
const BY_HAND = {
  "SETFGOLD": ["SBIGOLD", "2026-10-30"],
  "SETFNIF50": ["SBINIFTY50", "2026-10-30"],
  "SETFNIFBK": ["SBIBANKNIF", "2026-10-30"],
};
const ALL = { ...BY_HAND, ...NEW_NAMES };
/** Every old name on file, for the search. */
export const oldNames = () => Object.keys(ALL);

// What the company was called under the old name, where that changed too: "Gujarat
// Gas" finds Gujarat Energy. Written by the same script.
// <companies>
const OLD_COMPANIES = {
  "AARVEEDEN": "Aarvee Denims & Exports Limited",
  "ABCOTS": "A B Cotspin India Limited",
  "AHL": "Abans Holdings Limited",
  "AKZOINDIA": "Akzo Nobel India Limited",
  "AMBEY": "Ambey Laboratories Limited",
  "AMIORG": "Ami Organics Limited",
  "ASHIKA": "Ashika Credit Capital Limited",
  "ATFL": "Agro Tech Foods Limited",
  "AURDIS": "Aurangabad Distillery Limited",
  "BARBEQUE": "Barbeque-Nation Hospitality Limited",
  "BINANIIND": "Binani Industries Limited",
  "CAREERP": "Career Point Limited",
  "EXCEL": "Excel Realty N Infra Limited",
  "GANESHHOUC": "Ganesh Housing Corporation Limited",
  "GFSTEELS": "Grand Foundry Limited",
  "GLS": "Glenmark Life Sciences Limited",
  "GUJGASLTD": "Gujarat Gas Limited",
  "HEG": "HEG Limited",
  "HEUBACHIND": "Heubach Colorants India Limited",
  "HIL": "HIL Limited",
  "HOVS": "HOV Services Limited",
  "ICICIPRULI": "ICICI Prudential Life Insurance Company Limited",
  "INFIBEAM": "Infibeam Avenues Limited",
  "ITDCEM": "ITD Cementation India Limited",
  "JCHAC": "Johnson Controls-Hitachi Air Conditioning India Limited",
  "KAVVERITEL": "Kavveri Telecom Products Limited",
  "KBCGLOBAL": "KBC Global Limited",
  "KEL": "Kundan Edifice Limited",
  "LAL": "Lorenzini Apparels Limited",
  "LTIM": "LTIMindtree Limited",
  "LYPSAGEMS": "Lypsa Gems & Jewellery Limited",
  "MAHSCOOTER": "Maharashtra Scooters Limited",
  "MEGASOFT": "Megasoft Limited",
  "MIRCELECTR": "MIRC Electronics Limited",
  "NOVARTIND": "Novartis India Limited",
  "NTL": "Neueon Towers Limited",
  "ROML": "Raj Oil Mills Limited",
  "SABTNL": "Sri Adhikari Brothers Television Network Limited",
  "SAH": "Sah Polymers Limited",
  "SANGINITA": "Sanginita Chemicals Limited",
  "SASTASUNDR": "Sastasundar Ventures Limited",
  "SATINDLTD": "SAT Industries Limited",
  "SELAN": "Selan Exploration Technology Limited",
  "SEQUENT": "Sequent Scientific Limited",
  "SGLTL": "Standard Glass Lining Technology Limited",
  "SHUKRAPHAR": "Shukra Pharmaceuticals Limited",
  "SILLYMONKS": "Silly Monks Entertainment Limited",
  "SMLISUZU": "SML Isuzu Limited",
  "SMSLIFE": "SMS Lifesciences India Limited",
  "SPENTEX": "Spentex Industries Limited",
  "SUNDARMHLD": "Sundaram Finance Holdings Limited",
  "SURANI": "Surani Steel Tubes Limited",
  "SUVENPHAR": "Suven Pharmaceuticals Limited",
  "SWANENERGY": "Swan Energy Limited",
  "TAJGVK": "Taj GVK Hotels & Resorts Limited",
  "TCLCONS": "Tantia Constructions Limited",
  "TIMESGTY": "Times Guaranty Limited",
  "UMIYA-MRO": "UMIYA BUILDCON LIMITED",
  "VIRAT": "Virat Industries Limited",
  "VISASTEEL": "Visa Steel Limited",
  "YAARI": "Yaari Digital Integrated Services Limited",
  "ZOMATO": "Zomato Limited",
};
// </companies>
/** The name of the company under this old ticker, or "". */
export const oldCompany = (symbol) => (Object.hasOwn(OLD_COMPANIES, symbol) ? OLD_COMPANIES[symbol] : "");

/** What this share is called now: { symbol, day: since when }, or null when it
 *  kept its name. A change counts from 08:50 of its day, as in the database. */
export function newName(symbol, now = Date.now(), names = ALL) {
  let at = symbol, day = "";
  const seen = new Set();
  while (at && Object.hasOwn(names, at) && !seen.has(at) && now >= Date.parse(`${names[at][1]}T08:50:00+05:30`)) {
    if (names[at][0] === symbol) break;      // back at the first name: a mistake in the list
    seen.add(at);
    [at, day] = names[at];
  }
  return day ? { symbol: at, day } : null;
}

/** For the page of a share that is still held under its old name. */
export function renamedWords(symbol, now = Date.now()) {
  const next = newName(symbol, now);
  if (!next) return "";
  const day = new Date(`${next.day}T12:00:00+05:30`).toLocaleDateString("en-IN", { day: "numeric", month: "long", year: "numeric", timeZone: "Asia/Kolkata" });
  return `${symbol} has a new name on the exchange since ${day}: ${next.symbol}. Your shares move there by themselves.`;
}
